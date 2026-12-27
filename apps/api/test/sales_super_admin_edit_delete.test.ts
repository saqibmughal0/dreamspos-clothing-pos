import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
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
    saleRouter(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Sales List Super Admin Exclusive Edit & Delete/Archive", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, false);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const storeManagerToken = makeToken(UserRole.STORE_MANAGER, true);
  const accountantToken = makeToken(UserRole.ACCOUNTANT, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks ADMIN, CASHIER, STORE_MANAGER, ACCOUNTANT, and non-system SUPER_ADMIN (403) from PUT/PATCH/DELETE /sales/:id", async () => {
    for (const token of [adminToken, cashierToken, storeManagerToken, accountantToken, fakeSuperToken]) {
      expect((await runRouter("PUT", "/sale-1", token, { notes: "edit", correctionReason: "reason" })).status).toBe(403);
      expect((await runRouter("PATCH", "/sale-1", token, { notes: "edit", correctionReason: "reason" })).status).toBe(403);
      expect((await runRouter("DELETE", "/sale-1", token, { reason: "reason" })).status).toBe(403);
    }
  });

  it("allows genuine Super Admin to update audited metadata on a sale, while blocking reactivation of VOIDED sales (409)", async () => {
    const voidedSale = {
      id: "sale-void-1",
      companyId: "comp-1",
      storeId: "st-1",
      invoiceNumber: "ONL-20261228-3709-84",
      channel: "ONLINE",
      status: "VOIDED",
      paymentStatus: "PAID",
      totalAmount: 5700000,
      paidAmount: 5700000,
      dueAmount: 0,
      saleDate: new Date("2026-12-28T05:00:00.000Z"),
      customerId: null,
      notes: "Voided: wrong entry",
      items: [],
      payments: [],
      returns: [],
    };

    vi.spyOn(prisma.sale, "findFirst").mockResolvedValue(voidedSale as any);

    // Trying to reactivate VOIDED -> COMPLETED must be blocked (409)
    const reactivateRes = await runRouter("PUT", "/sale-void-1", superToken, {
      status: "COMPLETED",
      correctionReason: "Attempting reactivation",
    });
    expect(reactivateRes.status).toBe(409);
    expect(reactivateRes.body.message).toContain("Cannot reactivate");

    // Updating metadata/notes on VOIDED sale succeeds with audit log
    const updateSpy = vi.fn().mockResolvedValue({ ...voidedSale, notes: "Updated audit note" });
    const auditSpy = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        sale: { update: updateSpy },
        auditLog: { create: auditSpy },
      };
      return fn(tx);
    });

    const okRes = await runRouter("PUT", "/sale-void-1", superToken, {
      notes: "Updated audit note",
      correctionReason: "Clarified void audit remarks",
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "SALE_EDITED" }),
      })
    );
  });

  it("archives an already VOIDED sale via DELETE with ZERO duplicate stock restoration or payment reversals", async () => {
    const voidedSale = {
      id: "sale-void-1",
      companyId: "comp-1",
      storeId: "st-1",
      invoiceNumber: "ONL-20261228-3709-84",
      status: "VOIDED",
      paymentStatus: "PAID",
      totalAmount: 5700000,
      paidAmount: 5700000,
      dueAmount: 0,
      notes: "Voided: accidental entry",
      items: [{ id: "si-1", productId: "prod-1", quantity: 10 }],
      payments: [{ id: "pay-1", amount: 5700000 }],
      returns: [],
      registerSession: null,
    };

    const voidSaleSpy = vi.spyOn(saleService, "voidSale");
    const updateSaleSpy = vi.fn().mockResolvedValue({ ...voidedSale, status: "ARCHIVED" });
    const auditSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma.sale, "findFirst").mockResolvedValue(voidedSale as any);
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([{ id: "mv-void-1" }] as any);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        sale: { update: updateSaleSpy },
        auditLog: { create: auditSpy },
      };
      return fn(tx);
    });

    const res = await runRouter("DELETE", "/sale-void-1", superToken, {
      reason: "Remove voided test sale from active list",
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.action).toBe("ARCHIVED");
    expect(res.body.duplicateReversalPrevented).toBe(true);
    expect(voidSaleSpy).not.toHaveBeenCalled();
    expect(updateSaleSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "ARCHIVED" }),
      })
    );
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "SALE_ARCHIVED" }),
      })
    );
  });

  it("permanently deletes an unposted DRAFT sale (0 paid) and safely voids+archives an active COMPLETED sale", async () => {
    const draftSale = {
      id: "sale-draft-1",
      companyId: "comp-1",
      storeId: "st-1",
      invoiceNumber: "DFT-001",
      status: "DRAFT",
      totalAmount: 1500,
      paidAmount: 0,
      dueAmount: 1500,
      items: [],
      payments: [],
      returns: [],
      registerSession: null,
    };

    const deleteSpy = vi.fn().mockResolvedValue(draftSale);
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce(draftSale as any);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        sale: { delete: deleteSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });

    const draftRes = await runRouter("DELETE", "/sale-draft-1", superToken, {
      reason: "Abandoned draft",
    });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.action).toBe("DELETED");
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: "sale-draft-1" } });

    // Active COMPLETED sale -> calls saleService.voidSale once, then archives
    const activeSale = {
      id: "sale-comp-1",
      companyId: "comp-1",
      storeId: "st-1",
      invoiceNumber: "INV-002",
      status: "COMPLETED",
      totalAmount: 2500,
      paidAmount: 2500,
      dueAmount: 0,
      items: [],
      payments: [{ id: "p-1", amount: 2500 }],
      returns: [],
      registerSession: null,
    };

    const voidSaleSpy = vi.spyOn(saleService, "voidSale").mockResolvedValue({
      message: "Voided",
      sale: { id: "sale-comp-1", invoiceNumber: "INV-002", status: "VOIDED" },
    } as any);
    const archiveSpy = vi.fn().mockResolvedValue({ ...activeSale, status: "ARCHIVED" });
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce(activeSale as any);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        sale: { update: archiveSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });

    const compRes = await runRouter("DELETE", "/sale-comp-1", superToken, {
      reason: "Entered duplicate sale",
    });
    expect(compRes.status).toBe(200);
    expect(compRes.body.action).toBe("VOIDED_AND_ARCHIVED");
    expect(voidSaleSpy).toHaveBeenCalledTimes(1);
    expect(archiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "ARCHIVED" } })
    );
  });
});
