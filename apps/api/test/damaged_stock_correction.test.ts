import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { prisma } from "@dreamspos/database";

function makeToken(role: UserRole, isSystemRole = true) {
  return jwt.sign(
    {
      id: "user-1",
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

describe("Damaged Stock Super Admin Edit, Correction & Reversal", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const inventoryToken = makeToken(UserRole.INVENTORY, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks ADMIN, CASHIER, and INVENTORY (403) from Edit and Delete on Damaged Stock", async () => {
    for (const token of [adminToken, cashierToken, inventoryToken]) {
      expect((await runRouter("PUT", "/damaged/dmg-1", token, { resolutionStatus: "OPEN", correctionReason: "test" })).status).toBe(403);
      expect((await runRouter("DELETE", "/damaged/dmg-1", token, { reason: "test" })).status).toBe(403);
    }
  });

  it("reopens accidental RETURNED_TO_SUPPLIER back to OPEN (remainingQty=2) WITHOUT modifying sellable stock", async () => {
    const existingRecord = {
      id: "dmg-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      productId: "prod-1",
      damageNumber: "DMG-TEST-001",
      quantity: 2,
      remainingQty: 0,
      reason: "Fabric Damage",
      description: null,
      resolutionStatus: "RETURNED_TO_SUPPLIER",
      resolvedAt: new Date(),
      resolvedById: "user-2",
    };

    vi.spyOn(prisma.damagedStock, "findFirst").mockResolvedValue(existingRecord as any);

    const stockBalanceUpdateSpy = vi.fn();
    const stockMovementCreateSpy = vi.fn().mockResolvedValue({ id: "mv-1" });
    const damagedUpdateSpy = vi.fn().mockResolvedValue({
      ...existingRecord,
      remainingQty: 2,
      resolutionStatus: "OPEN",
      resolvedAt: null,
    });
    const auditCreateSpy = vi.fn().mockResolvedValue({ id: "aud-1" });

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        stockBalance: { update: stockBalanceUpdateSpy, findFirst: vi.fn(), upsert: vi.fn() },
        stockMovement: { create: stockMovementCreateSpy },
        damagedStock: { update: damagedUpdateSpy },
        auditLog: { create: auditCreateSpy },
      })
    );

    // Without correctionReason -> 400
    const badRes = await runRouter("PUT", "/damaged/dmg-1", superToken, {
      resolutionStatus: "OPEN",
      correctionReason: "",
    });
    expect(badRes.status).toBe(400);

    // With valid correctionReason -> 200
    const okRes = await runRouter("PUT", "/damaged/dmg-1", superToken, {
      resolutionStatus: "OPEN",
      correctionReason: "Accidentally marked Returned to Supplier; 2 pcs are still in store",
    });

    expect(okRes.status).toBe(200);
    expect(okRes.body.data.remainingQty).toBe(2);
    expect(okRes.body.data.resolutionStatus).toBe("OPEN");
    // CRITICAL: Sellable stock must NOT be incremented when reversing RETURNED_TO_SUPPLIER
    expect(stockBalanceUpdateSpy).not.toHaveBeenCalled();
    expect(stockMovementCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "DAMAGED_RESOLUTION_REVERSAL",
          quantity: 2,
          stockBucket: "DAMAGED",
        }),
      })
    );
    expect(auditCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "DAMAGED_STOCK_CORRECTED",
          entityType: "DAMAGED_STOCK",
        }),
      })
    );
  });

  it("prevents duplicate reversal on an already REVERSED damaged stock record (409)", async () => {
    vi.spyOn(prisma.damagedStock, "findFirst").mockResolvedValue({
      id: "dmg-rev-1",
      companyId: "comp-1",
      damageNumber: "DMG-TEST-002",
      quantity: 2,
      remainingQty: 0,
      resolutionStatus: "REVERSED",
    } as any);

    const res = await runRouter("DELETE", "/damaged/dmg-rev-1", superToken, {
      reason: "Duplicate attempt",
    });
    expect(res.status).toBe(409);
  });

  it("blocks reversing RESTORED status if sellable stock is insufficient (prevents negative inventory)", async () => {
    vi.spyOn(prisma.damagedStock, "findFirst").mockResolvedValue({
      id: "dmg-rest-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      productId: "prod-1",
      damageNumber: "DMG-TEST-003",
      quantity: 5,
      remainingQty: 0,
      resolutionStatus: "RESTORED",
    } as any);

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        stockBalance: { findFirst: vi.fn().mockResolvedValue({ id: "sb-1", quantity: 2 }) },
        stockMovement: { create: vi.fn() },
        damagedStock: { update: vi.fn() },
        auditLog: { create: vi.fn() },
      })
    );

    const res = await runRouter("PUT", "/damaged/dmg-rest-1", superToken, {
      resolutionStatus: "OPEN",
      correctionReason: "Attempting reverse when stock already sold",
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/only 2 unit/i);
  });
});
