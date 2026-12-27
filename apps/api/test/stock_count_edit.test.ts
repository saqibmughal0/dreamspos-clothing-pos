import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { prisma } from "@dreamspos/database";

function makeToken(role: UserRole, isSystemRole = true) {
  return jwt.sign(
    {
      id: "user-sa-1",
      companyId: "comp-1",
      email: "owner@bilalofficial.com",
      role,
      isSystemRole,
    },
    config.jwt.secret
  );
}

async function runRouter(
  method: string,
  url: string,
  token: string,
  body: any = {}
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: { authorization: `Bearer ${token}` },
      body,
      query: {},
      params: {},
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      setHeader() {},
    };
    inventoryRouter(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Stock Count / Audit Super Admin Edit & Completed Reconciliation", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, false);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const storeManagerToken = makeToken(UserRole.STORE_MANAGER, true);
  const inventoryToken = makeToken(UserRole.INVENTORY, true);
  const accountantToken = makeToken(UserRole.ACCOUNTANT, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks ADMIN, CASHIER, STORE_MANAGER, INVENTORY, ACCOUNTANT, and non-system SUPER_ADMIN (403) from PUT /counts/:id", async () => {
    for (const token of [adminToken, cashierToken, storeManagerToken, inventoryToken, accountantToken, fakeSuperToken]) {
      const res = await runRouter("PUT", "/counts/cnt-1", token, {
        countType: "SELECTED",
        items: [{ productId: "prod-1", physicalQty: 50 }],
      });
      expect(res.status).toBe(403);
    }
  });

  it("edits a DRAFT stock count without modifying inventory balances or stock movements", async () => {
    const draftCount = {
      id: "cnt-draft-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      auditNumber: "AUD-20261228-1001",
      countType: "SELECTED",
      status: "DRAFT",
      notes: "Old note",
      warehouse: { id: "wh-1", name: "Main Warehouse", store: null },
      items: [
        {
          id: "ci-1",
          productId: "prod-1",
          systemQty: 100,
          physicalQty: 90,
          shortageQty: 10,
          excessQty: 0,
          variance: -10,
          remarks: null,
          product: { id: "prod-1", name: "Cotton Kurta", unit: { shortName: "Pcs" } },
        },
      ],
    };

    const deleteItemsSpy = vi.fn().mockResolvedValue({ count: 1 });
    const updateCountSpy = vi.fn().mockResolvedValue({
      ...draftCount,
      countType: "CYCLE",
      notes: "Updated draft note",
    });
    const balanceUpsertSpy = vi.fn();
    const movementCreateSpy = vi.fn();
    const auditCreateSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValue(draftCount as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: "prod-1", name: "Cotton Kurta", unit: { shortName: "Pcs" } },
    ] as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([
      { productId: "prod-1", warehouseId: "wh-1", quantity: 100 },
    ] as any);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockCountItem: { deleteMany: deleteItemsSpy },
        stockCount: { update: updateCountSpy },
        stockBalance: { upsert: balanceUpsertSpy },
        stockMovement: { create: movementCreateSpy },
        auditLog: { create: auditCreateSpy },
      };
      return fn(tx);
    });

    const res = await runRouter("PUT", "/counts/cnt-draft-1", superToken, {
      countType: "CYCLE",
      notes: "Updated draft note",
      items: [{ productId: "prod-1", physicalQty: 96, remarks: "Recounted" }],
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(deleteItemsSpy).toHaveBeenCalledWith({ where: { stockCountId: "cnt-draft-1" } });
    expect(updateCountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          countType: "CYCLE",
          notes: "Updated draft note",
          items: {
            create: [
              expect.objectContaining({
                productId: "prod-1",
                systemQty: 100,
                physicalQty: 96,
                shortageQty: 4,
                excessQty: 0,
                variance: -4,
              }),
            ],
          },
        }),
      })
    );
    expect(balanceUpsertSpy).not.toHaveBeenCalled();
    expect(movementCreateSpy).not.toHaveBeenCalled();
    expect(auditCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "STOCK_COUNT_EDITED" }),
      })
    );
  });

  it("reconciles a COMPLETED stock count (sys 1000, wrong physical 900 -> corrected 950 => +50 atomic ledger adjustment)", async () => {
    const completedCount = {
      id: "cnt-done-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      auditNumber: "AUD-20261228-2002",
      countType: "FULL",
      status: "ADJUSTMENT_POSTED",
      notes: "Original audit",
      warehouse: { id: "wh-1", name: "Main Warehouse", store: null },
      items: [
        {
          id: "ci-done-1",
          productId: "prod-1",
          systemQty: 1000,
          physicalQty: 900,
          shortageQty: 100,
          excessQty: 0,
          variance: -100,
          remarks: "Initial count",
          product: { id: "prod-1", name: "Cotton Kurta", unit: { shortName: "Pcs" } },
        },
      ],
    };

    const balanceUpsertSpy = vi.fn().mockResolvedValue({ quantity: 950 });
    const movementCreateSpy = vi.fn().mockResolvedValue({ id: "mv-reconcile-1", quantity: 50 });
    const itemUpdateSpy = vi.fn().mockResolvedValue({});
    const countUpdateSpy = vi.fn().mockResolvedValue({ ...completedCount, status: "ADJUSTMENT_POSTED" });
    const auditCreateSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValue(completedCount as any);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 900 }),
          upsert: balanceUpsertSpy,
        },
        stockMovement: { create: movementCreateSpy },
        stockCountItem: { update: itemUpdateSpy },
        stockCount: { update: countUpdateSpy },
        auditLog: { create: auditCreateSpy },
      };
      return fn(tx);
    });

    const res = await runRouter("PUT", "/counts/cnt-done-1", superToken, {
      notes: "Corrected after recount",
      correctionReason: "50 pieces were in the back rack",
      items: [{ productId: "prod-1", physicalQty: 950, remarks: "Verified 950 pcs" }],
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(balanceUpsertSpy).toHaveBeenCalledWith(expect.objectContaining({ update: { quantity: 950 } }));
    expect(movementCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "ADJUSTMENT_ADD",
          quantity: 50,
          previousQuantity: 900,
          resultingQuantity: 950,
          referenceType: "STOCK_COUNT_CORRECTION",
          referenceId: "AUD-20261228-2002",
        }),
      })
    );
    expect(itemUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "ci-done-1" },
        data: expect.objectContaining({
          physicalQty: 950,
          shortageQty: 50,
          excessQty: 0,
          variance: -50,
        }),
      })
    );
    expect(auditCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "STOCK_COUNT_CORRECTED" }),
      })
    );
  });

  it("blocks completed stock count correction without reason (400) or if resulting balance would go negative (409)", async () => {
    const completedCount = {
      id: "cnt-done-2",
      companyId: "comp-1",
      warehouseId: "wh-1",
      auditNumber: "AUD-20261228-3003",
      countType: "SELECTED",
      status: "COMPLETED",
      notes: null,
      warehouse: { id: "wh-1", name: "Main Warehouse", store: null },
      items: [
        {
          id: "ci-done-2",
          productId: "prod-1",
          systemQty: 100,
          physicalQty: 100,
          shortageQty: 0,
          excessQty: 0,
          variance: 0,
          remarks: null,
          product: { id: "prod-1", name: "Cotton Kurta", unit: { shortName: "Pcs" } },
        },
      ],
    };

    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValue(completedCount as any);

    // Missing reason -> 400
    const noReasonRes = await runRouter("PUT", "/counts/cnt-done-2", superToken, {
      items: [{ productId: "prod-1", physicalQty: 80 }],
    });
    expect(noReasonRes.status).toBe(400);

    // Subsequent sales left only 10 pcs in stock, trying to reduce by 20 -> 409 negative inventory
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 10 }),
        },
      };
      return fn(tx);
    });

    const negRes = await runRouter("PUT", "/counts/cnt-done-2", superToken, {
      correctionReason: "Lower count discovered",
      items: [{ productId: "prod-1", physicalQty: 80 }],
    });
    expect(negRes.status).toBe(409);
    expect(negRes.body.message).toContain("negative");
  });
});
