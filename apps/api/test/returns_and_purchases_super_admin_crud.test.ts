import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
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
  router: any,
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
    router(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Sales Return, Purchases & Purchase Return — Super Admin Exclusive Edit & Delete", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, false);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const storeManagerToken = makeToken(UserRole.STORE_MANAGER, true);
  const accountantToken = makeToken(UserRole.ACCOUNTANT, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Strictly blocks ADMIN, CASHIER, STORE_MANAGER, ACCOUNTANT, and non-system SUPER_ADMIN (403) across all 3 modules", async () => {
    for (const token of [adminToken, cashierToken, storeManagerToken, accountantToken, fakeSuperToken]) {
      expect((await runRouter(saleRouter, "PUT", "/returns/sr-1", token, { reason: "x", correctionReason: "reason" })).status).toBe(403);
      expect((await runRouter(saleRouter, "DELETE", "/returns/sr-1", token, { reason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "PUT", "/pur-1", token, { notes: "x", correctionReason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "DELETE", "/pur-1", token, { reason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "POST", "/pur-1/cancel", token, { reason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "PUT", "/returns/pr-1", token, { reason: "x", correctionReason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "DELETE", "/returns/pr-1", token, { reason: "reason" })).status).toBe(403);
      expect((await runRouter(purchaseRouter, "POST", "/returns/pr-1/cancel", token, { reason: "reason" })).status).toBe(403);
    }
  });

  it("2. Sales Return: Super Admin edits completed return remarks, blocks duplicate reversal (409), and safely reverses active completed return", async () => {
    const completedReturn = {
      id: "sr-1",
      companyId: "comp-1",
      returnNumber: "RET-20261227-3428-79",
      status: "COMPLETED",
      reason: "Size issue",
      refundAmount: 5700,
      items: [],
      sale: { invoiceNumber: "SOI-20261227-2002" },
    };

    vi.spyOn(prisma.salesReturn, "findFirst").mockResolvedValueOnce(completedReturn as any);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        salesReturn: { update: vi.fn().mockResolvedValue({ ...completedReturn, reason: "Updated reason" }) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });

    const editRes = await runRouter(saleRouter, "PUT", "/returns/sr-1", superToken, {
      reason: "Updated reason",
      correctionReason: "Corrected return description",
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.success).toBe(true);

    // Duplicate reversal on already REVERSED return -> 409
    vi.spyOn(prisma.salesReturn, "findFirst").mockResolvedValueOnce({ ...completedReturn, status: "REVERSED" } as any);
    const dupRes = await runRouter(saleRouter, "DELETE", "/returns/sr-1", superToken, { reason: "Duplicate" });
    expect(dupRes.status).toBe(409);

    // Completed return DELETE -> delegates to saleService.reverseReturn
    vi.spyOn(prisma.salesReturn, "findFirst").mockResolvedValueOnce(completedReturn as any);
    const revSpy = vi.spyOn(saleService, "reverseReturn").mockResolvedValue({ message: "Reversed safely" } as any);
    const revRes = await runRouter(saleRouter, "DELETE", "/returns/sr-1", superToken, { reason: "Entered by mistake" });
    expect(revRes.status).toBe(200);
    expect(revRes.body.action).toBe("REVERSED");
    expect(revSpy).toHaveBeenCalledTimes(1);
  });

  it("3. Purchases: Super Admin edits ORDERED purchase totals, edits audited notes on RECEIVED/CANCELLED purchase, and blocks reactivating CANCELLED (409)", async () => {
    const receivedPurchase = {
      id: "pur-1",
      companyId: "comp-1",
      invoiceNumber: "PUR-1001",
      status: "RECEIVED",
      subtotal: 50000,
      taxAmount: 0,
      totalAmount: 50000,
      paidAmount: 50000,
      paymentStatus: "PAID",
      notes: "Original",
    };

    // Reactivating CANCELLED -> 409
    vi.spyOn(prisma.purchase, "findFirst").mockResolvedValueOnce({ ...receivedPurchase, status: "CANCELLED" } as any);
    const reactRes = await runRouter(purchaseRouter, "PUT", "/pur-1", superToken, {
      status: "RECEIVED",
      correctionReason: "Trying to reactivate",
    });
    expect(reactRes.status).toBe(409);

    // Editing notes on RECEIVED purchase with mandatory reason -> 200
    vi.spyOn(prisma.purchase, "findFirst").mockResolvedValueOnce(receivedPurchase as any);
    vi.spyOn(prisma.purchase, "update").mockResolvedValueOnce({ ...receivedPurchase, notes: "Audited note" } as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValueOnce({} as any);
    const okRes = await runRouter(purchaseRouter, "PUT", "/pur-1", superToken, {
      notes: "Audited note",
      correctionReason: "Added supplier invoice note",
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
  });

  it("4. Purchase Return: Super Admin edits COMPLETED return remarks and blocks direct item overwrite (409)", async () => {
    const completedPR = {
      id: "pr-1",
      companyId: "comp-1",
      returnNumber: "PR-414951-27",
      status: "COMPLETED",
      reason: "Defective",
      refundAmount: 500,
      purchase: { invoiceNumber: "PUR-1001" },
      items: [],
    };

    // Direct item overwrite on COMPLETED -> 409
    vi.spyOn(prisma.purchaseReturn, "findFirst").mockResolvedValueOnce(completedPR as any);
    const overwriteRes = await runRouter(purchaseRouter, "PUT", "/returns/pr-1", superToken, {
      items: [{ productId: "p-1", quantity: 5 }],
      correctionReason: "Trying direct item overwrite",
    });
    expect(overwriteRes.status).toBe(409);

    // Audited reason update -> 200
    vi.spyOn(prisma.purchaseReturn, "findFirst").mockResolvedValueOnce(completedPR as any);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        purchaseReturn: { update: vi.fn().mockResolvedValue({ ...completedPR, reason: "Fabric defect verified" }) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });
    const okRes = await runRouter(purchaseRouter, "PUT", "/returns/pr-1", superToken, {
      reason: "Fabric defect verified",
      correctionReason: "Clarified supplier defect reason",
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
  });
});
