import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { customerCreditRouter } from "../src/modules/customer-credit/customerCredit.routes";
import { customerCreditService } from "../src/modules/customer-credit/customerCredit.service";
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
    customerCreditRouter(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Customer Credit & AR Super Admin Exclusive Edit, Delete & Advance Correction", () => {
  const superToken = makeToken(UserRole.SUPER_ADMIN, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, false);
  const adminToken = makeToken(UserRole.ADMIN, true);
  const cashierToken = makeToken(UserRole.CASHIER, true);
  const storeManagerToken = makeToken(UserRole.STORE_MANAGER, true);
  const accountantToken = makeToken(UserRole.ACCOUNTANT, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks ADMIN, CASHIER, STORE_MANAGER, ACCOUNTANT, and non-system SUPER_ADMIN (403) from all new Super Admin endpoints", async () => {
    for (const token of [adminToken, cashierToken, storeManagerToken, accountantToken, fakeSuperToken]) {
      expect((await runRouter("PUT", "/customers/c-1/account", token, { creditLimit: 50000, correctionReason: "test" })).status).toBe(403);
      expect((await runRouter("DELETE", "/customers/c-1/account", token, { reason: "test" })).status).toBe(403);
      expect((await runRouter("PUT", "/payments/p-1/correct", token, { correctedAmount: 1000, correctionReason: "test" })).status).toBe(403);
      expect((await runRouter("POST", "/ledger/le-1/reverse", token, { reason: "test" })).status).toBe(403);
    }
  });

  it("protects credit accounts with non-zero balance or advance from deletion (409) and safely archives zero-balance accounts without deleting Customer master", async () => {
    // Account with Rs 133,000 advance -> 409 BALANCE_RECONCILIATION_REQUIRED
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: "cust-talha",
      companyId: "comp-1",
      name: "talha",
      currentBalance: 0,
      advanceBalance: 133000,
      creditAccountStatus: "ACTIVE",
      creditLimit: 0,
      creditNotes: null,
      _count: { sales: 0, customerPayments: 1, ledgerEntries: 1 },
    } as any);

    const blockedRes = await runRouter("DELETE", "/customers/cust-talha/account", superToken, {
      reason: "Attempt archive with active advance",
    });
    expect(blockedRes.status).toBe(409);
    expect(blockedRes.body.code).toBe("BALANCE_RECONCILIATION_REQUIRED");

    // Account with zero balance & historical transactions -> safely archived, customer.delete NOT called
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: "cust-zero",
      companyId: "comp-1",
      name: "Zero Bal Customer",
      currentBalance: 0,
      advanceBalance: 0,
      creditAccountStatus: "ACTIVE",
      creditLimit: 10000,
      creditNotes: null,
      _count: { sales: 2, customerPayments: 2, ledgerEntries: 4 },
    } as any);

    const updateSpy = vi.fn().mockResolvedValue({});
    const deleteSpy = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        customer: { update: updateSpy, delete: deleteSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return fn(tx);
    });

    const okRes = await runRouter("DELETE", "/customers/cust-zero/account", superToken, {
      reason: "Close inactive credit line",
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.action).toBe("ARCHIVED");
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ allowCredit: false, creditAccountStatus: "ARCHIVED" }),
      })
    );
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("corrects an incorrect advance payment (Rs 133,000 -> Rs 13,300, diff -119,700) via audited reverse-and-replace and blocks if advance was already used (409)", async () => {
    const incorrectAdvancePayment = {
      id: "pay-adv-1",
      companyId: "comp-1",
      storeId: "st-1",
      customerId: "cust-talha",
      receiptNumber: "RCP-20261228-001",
      amount: 133000,
      allocatedAmount: 0,
      advanceAmount: 133000,
      paymentMethod: "CASH",
      allocationMethod: "FIFO",
      referenceNumber: null,
      status: "POSTED",
      customer: { id: "cust-talha", name: "talha", advanceBalance: 133000 },
      allocations: [],
    };

    vi.spyOn(prisma.customerPayment, "findFirst").mockResolvedValueOnce(incorrectAdvancePayment as any);
    const reverseSpy = vi.spyOn(customerCreditService, "reversePayment").mockResolvedValue({ id: "pay-adv-1", status: "REVERSED" } as any);
    const receiveSpy = vi.spyOn(customerCreditService, "receivePayment").mockResolvedValue({
      payment: { id: "pay-adv-2", receiptNumber: "RCP-20261228-002", amount: 13300 },
    } as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({} as any);

    const okRes = await runRouter("PUT", "/payments/pay-adv-1/correct", superToken, {
      correctedAmount: 13300,
      correctionReason: "Entered 133,000 instead of 13,300",
    });

    expect(okRes.status).toBe(200);
    expect(okRes.body.action).toBe("REVERSED_AND_REPLACED");
    expect(okRes.body.data.difference).toBe(-119700);
    expect(reverseSpy).toHaveBeenCalledTimes(1);
    expect(receiveSpy).toHaveBeenCalledWith(
      "comp-1",
      "user-sa-1",
      "st-1",
      expect.objectContaining({ customerId: "cust-talha", amount: 13300 })
    );

    // If advance was already partially utilized (customer.advanceBalance < origAdvance) -> 409
    vi.spyOn(prisma.customerPayment, "findFirst").mockResolvedValueOnce({
      ...incorrectAdvancePayment,
      customer: { id: "cust-talha", name: "talha", advanceBalance: 50000 },
    } as any);

    const utilizedRes = await runRouter("PUT", "/payments/pay-adv-1/correct", superToken, {
      correctedAmount: 13300,
      correctionReason: "Attempt after partial utilization",
    });
    expect(utilizedRes.status).toBe(409);
    expect(utilizedRes.body.message).toContain("already been allocated or refunded");
  });

  it("reverses a standalone ledger adjustment via offsetting entry and blocks linked SALE ledger entries (409)", async () => {
    vi.spyOn(prisma.customerLedgerEntry, "findFirst")
      .mockResolvedValueOnce({
        id: "le-sale-1",
        companyId: "comp-1",
        customerId: "c-1",
        entryNumber: "CL-001",
        entryType: "SALE_INVOICE",
        sourceType: "SALE",
        sourceId: "sale-1",
        referenceNumber: "INV-001",
        debit: 5000,
        credit: 0,
      } as any);

    const saleRes = await runRouter("POST", "/ledger/le-sale-1/reverse", superToken, {
      reason: "Trying to reverse sale in ledger",
    });
    expect(saleRes.status).toBe(409);
    expect(saleRes.body.message).toContain("Sales List");

    vi.spyOn(prisma.customerLedgerEntry, "findFirst")
      .mockResolvedValueOnce({
        id: "le-adj-1",
        companyId: "comp-1",
        customerId: "c-1",
        entryNumber: "CL-002",
        entryType: "DEBIT_ADJUSTMENT",
        sourceType: "MANUAL_ADJUSTMENT",
        sourceId: "adj-1",
        referenceNumber: "ADJ-001",
        debit: 2000,
        credit: 0,
      } as any)
      .mockResolvedValueOnce(null);

    const adjSpy = vi.spyOn(customerCreditService, "postLedgerAdjustment").mockResolvedValue({ id: "le-rev-1" } as any);

    const adjRes = await runRouter("POST", "/ledger/le-adj-1/reverse", superToken, {
      reason: "Mistaken debit charge",
    });
    expect(adjRes.status).toBe(200);
    expect(adjSpy).toHaveBeenCalledWith(
      "comp-1",
      "user-sa-1",
      null,
      "c-1",
      expect.objectContaining({ type: "CREDIT", amount: 2000 })
    );
  });
});
