import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { config } from "../src/config";
import { errorHandler } from "../src/middleware/errorHandler";
import { customerCreditRouter } from "../src/modules/customer-credit/customerCredit.routes";
import { customerCreditService } from "../src/modules/customer-credit/customerCredit.service";

async function runRouter(
  router: express.Router,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: any; query?: Record<string, any> } = {}
): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: Object.fromEntries(
        Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
      ),
      body: opts.body || {},
      query: opts.query || {},
      params: {},
      cookies: {},
      get(name: string) {
        return this.headers[name.toLowerCase()];
      },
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
      send(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      setHeader() {
        return this;
      },
    };
    (router as any)(req, res, (err: any) => {
      if (err) {
        errorHandler(err, req, res, () => {});
      } else {
        resolve({ status: 404, body: { success: false, message: "Not found" } });
      }
    });
  });
}

describe("Cashier Customer Credit Settings & Adjustments RBAC", () => {
  const companyId = "comp-mbilal";
  const storeId = "store-any";
  const customerId = "cust-123";

  const makeToken = (role: UserRole, id: string) =>
    jwt.sign({ id, companyId, storeId, role, email: `${role.toLowerCase()}@bilal.pk` }, config.jwt.secret, {
      expiresIn: "1h",
    });

  const cashierHdr = { authorization: `Bearer ${makeToken(UserRole.CASHIER, "u-cashier")}` };
  const adminHdr = { authorization: `Bearer ${makeToken(UserRole.ADMIN, "u-admin")}` };
  const superAdminHdr = { authorization: `Bearer ${makeToken(UserRole.SUPER_ADMIN, "u-sa")}` };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Cashier lacks all credit management, adjustment, advance refund, and credit override permissions", () => {
    expect(hasPermission(UserRole.CASHIER, "customers.credit.view")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "customers.ledger.view")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "customers.payment.receive")).toBe(true);

    expect(hasPermission(UserRole.CASHIER, "customers.credit.manage_limit")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.ledger.adjust")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.advance.refund")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.credit.override_limit")).toBe(false);
  });

  it("2. Cashier receives HTTP 403 Forbidden on credit-settings, adjustments, advance-refund, and backfill endpoints", async () => {
    const resSettings = await runRouter(
      customerCreditRouter,
      "PUT",
      `/customers/${customerId}/credit-settings`,
      { headers: cashierHdr, body: { creditLimit: 50000, openingBalance: 1000 } }
    );
    expect(resSettings.status).toBe(403);

    const resAdj = await runRouter(
      customerCreditRouter,
      "POST",
      `/customers/${customerId}/adjustments`,
      { headers: cashierHdr, body: { type: "CREDIT", amount: 500, reason: "Unauthorized attempt" } }
    );
    expect(resAdj.status).toBe(403);

    const resRefund = await runRouter(
      customerCreditRouter,
      "POST",
      `/customers/${customerId}/advance-refund`,
      { headers: cashierHdr, body: { amount: 500, paymentMethod: "CASH", reason: "Unauthorized refund" } }
    );
    expect(resRefund.status).toBe(403);

    const resBackfill = await runRouter(
      customerCreditRouter,
      "POST",
      `/backfill`,
      { headers: cashierHdr, body: { dryRun: true } }
    );
    expect(resBackfill.status).toBe(403);
  });

  it("3. Cashier retains access to view customer credit summary, ledger, and receive payment", async () => {
    vi.spyOn(customerCreditService, "getCustomerFinancialSummary").mockResolvedValueOnce({
      customer: { id: customerId, name: "Walk-in" },
      summary: { currentOutstanding: 1000 },
    } as any);
    vi.spyOn(customerCreditService, "getCustomerLedger").mockResolvedValueOnce({
      entries: [],
      closingBalance: 1000,
    } as any);
    vi.spyOn(customerCreditService, "receivePayment").mockResolvedValueOnce({
      id: "pay-1",
      amount: 500,
    } as any);

    const resSummary = await runRouter(
      customerCreditRouter,
      "GET",
      `/customers/${customerId}/summary`,
      { headers: cashierHdr }
    );
    expect(resSummary.status).toBe(200);

    const resLedger = await runRouter(
      customerCreditRouter,
      "GET",
      `/customers/${customerId}/ledger`,
      { headers: cashierHdr }
    );
    expect(resLedger.status).toBe(200);

    const resPay = await runRouter(customerCreditRouter, "POST", `/payments`, {
      headers: cashierHdr,
      body: { customerId, amount: 500, paymentMethod: "CASH" },
    });
    expect(resPay.status).toBe(201);
  });

  it("4. Admin and Super Admin retain full access to credit settings, adjustments, and advance refunds", async () => {
    vi.spyOn(customerCreditService, "updateCreditSettings").mockResolvedValueOnce({ id: customerId } as any);
    vi.spyOn(customerCreditService, "postLedgerAdjustment").mockResolvedValueOnce({ id: "adj-1" } as any);
    vi.spyOn(customerCreditService, "refundAdvance").mockResolvedValueOnce({ id: "ref-1" } as any);

    const resAdminSettings = await runRouter(
      customerCreditRouter,
      "PUT",
      `/customers/${customerId}/credit-settings`,
      { headers: adminHdr, body: { creditLimit: 50000 } }
    );
    expect(resAdminSettings.status).toBe(200);

    const resSaAdj = await runRouter(
      customerCreditRouter,
      "POST",
      `/customers/${customerId}/adjustments`,
      { headers: superAdminHdr, body: { type: "DEBIT", amount: 500, reason: "Approved correction" } }
    );
    expect(resSaAdj.status).toBe(201);

    const resSaRefund = await runRouter(
      customerCreditRouter,
      "POST",
      `/customers/${customerId}/advance-refund`,
      { headers: superAdminHdr, body: { amount: 250, paymentMethod: "CASH", reason: "Customer requested refund" } }
    );
    expect(resSaRefund.status).toBe(200);
  });
});
