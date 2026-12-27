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

describe("Stock Movement History Super Admin Edit & Reversal", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, false);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const inventoryToken = makeToken(UserRole.INVENTORY, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks ADMIN, CASHIER, INVENTORY, and non-system SUPER_ADMIN (403) from PUT and DELETE /movements/:id", async () => {
    for (const token of [adminToken, cashierToken, inventoryToken, fakeSuperToken]) {
      const putRes = await runRouter("PUT", "/movements/mv-1", token, {
        notes: "Attempt",
        correctionReason: "Unauthorized edit",
      });
      expect(putRes.status).toBe(403);

      const delRes = await runRouter("DELETE", "/movements/mv-1", token, {
        reason: "Unauthorized delete",
      });
      expect(delRes.status).toBe(403);
    }
  });

  it("allows genuine Super Admin to correct a standalone adjustment via offsetting ledger entry & balance update", async () => {
    const existing = {
      id: "mv-adj-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      productId: "prod-1",
      type: "ADJUSTMENT_ADD",
      quantity: 10,
      previousQuantity: 20,
      resultingQuantity: 30,
      stockBucket: "SELLABLE",
      referenceType: "MANUAL",
      referenceId: null,
      notes: "Initial adjustment",
    };

    const upsertSpy = vi.fn().mockResolvedValue({ quantity: 27 });
    const createMvSpy = vi.fn().mockResolvedValue({ id: "mv-corr-1", quantity: -3 });
    const auditSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma.stockMovement, "findFirst").mockResolvedValue(existing as any);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockMovement: {
          update: vi.fn().mockResolvedValue({ ...existing, notes: "Fixed count" }),
          create: createMvSpy,
        },
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 30 }),
          upsert: upsertSpy,
        },
        auditLog: { create: auditSpy },
      };
      return fn(tx);
    });

    const res = await runRouter("PUT", "/movements/mv-adj-1", superToken, {
      correctedQuantity: 7,
      notes: "Fixed count",
      correctionReason: "Counted 7 instead of 10",
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: 27 },
      })
    );
    expect(createMvSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "ADJUSTMENT_SUB",
          quantity: -3,
          referenceType: "MOVEMENT_CORRECTION",
          referenceId: "mv-adj-1",
        }),
      })
    );
    expect(auditSpy).toHaveBeenCalled();
  });

  it("returns 409 guidance when Super Admin tries to directly mutate quantity or reverse a linked TRANSFER/SALE movement", async () => {
    const linkedTransfer = {
      id: "mv-tr-1",
      companyId: "comp-1",
      warehouseId: "wh-1",
      productId: "prod-1",
      type: "TRANSFER_DISPATCH",
      quantity: -5,
      stockBucket: "SELLABLE",
      referenceType: "STOCK_TRANSFER",
      referenceId: "ST-2026-01",
      notes: "Dispatched",
    };

    vi.spyOn(prisma.stockMovement, "findFirst").mockResolvedValue(linkedTransfer as any);

    const putRes = await runRouter("PUT", "/movements/mv-tr-1", superToken, {
      correctedQuantity: 3,
      correctionReason: "Trying to edit linked transfer qty",
    });
    expect(putRes.status).toBe(409);
    expect(putRes.body.code).toBe("LINKED_MOVEMENT_GUIDANCE");
    expect(putRes.body.sourceRoute).toBe("/stock-transfer");

    const delRes = await runRouter("DELETE", "/movements/mv-tr-1", superToken, {
      reason: "Trying to delete linked transfer",
    });
    expect(delRes.status).toBe(409);
    expect(delRes.body.code).toBe("LINKED_MOVEMENT_GUIDANCE");
    expect(delRes.body.sourceRoute).toBe("/stock-transfer");
  });

  it("reverses a standalone adjustment atomically and blocks duplicate reversals (409) & negative inventory (409)", async () => {
    const standalone = {
      id: "mv-adj-2",
      companyId: "comp-1",
      warehouseId: "wh-1",
      productId: "prod-1",
      type: "ADJUSTMENT_ADD",
      quantity: 10,
      stockBucket: "SELLABLE",
      referenceType: null,
      referenceId: null,
      notes: "Extra stock",
    };

    // Case 1: Duplicate reversal -> 409
    vi.spyOn(prisma.stockMovement, "findFirst")
      .mockResolvedValueOnce(standalone as any)
      .mockResolvedValueOnce({ id: "mv-rev-existing" } as any);

    const dupRes = await runRouter("DELETE", "/movements/mv-adj-2", superToken, {
      reason: "Duplicate attempt",
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.message).toContain("already been reversed");

    // Case 2: Negative resulting balance -> 409
    vi.spyOn(prisma.stockMovement, "findFirst")
      .mockResolvedValueOnce(standalone as any)
      .mockResolvedValueOnce(null);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 4 }),
        },
      };
      return fn(tx);
    });

    const negRes = await runRouter("DELETE", "/movements/mv-adj-2", superToken, {
      reason: "Would go negative",
    });
    expect(negRes.status).toBe(409);
    expect(negRes.body.message).toContain("negative");

    // Case 3: Successful reversal
    const createRevSpy = vi.fn().mockResolvedValue({ id: "mv-rev-1", quantity: -10 });
    const upsertSpy = vi.fn().mockResolvedValue({ quantity: 5 });
    vi.spyOn(prisma.stockMovement, "findFirst")
      .mockResolvedValueOnce(standalone as any)
      .mockResolvedValueOnce(null);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 15 }),
          upsert: upsertSpy,
        },
        stockMovement: { create: createRevSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });

    const okRes = await runRouter("DELETE", "/movements/mv-adj-2", superToken, {
      reason: "Mistaken manual stock add",
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ update: { quantity: 5 } }));
    expect(createRevSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "ADJUSTMENT_SUB",
          quantity: -10,
          referenceType: "MOVEMENT_REVERSAL",
          referenceId: "mv-adj-2",
        }),
      })
    );
  });
});
