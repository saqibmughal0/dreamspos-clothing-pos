import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { financeRouter } from "../src/modules/finance/finance.routes";
import { hrmRouter } from "../src/modules/hrm/hrm.routes";
import { reportsRouter } from "../src/modules/reports/reports.routes";
import { customerRouter } from "../src/modules/customers/customer.routes";
import { customerCreditRouter } from "../src/modules/customer-credit/customerCredit.routes";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { supplierRouter } from "../src/modules/suppliers/supplier.routes";
import { billerRouter } from "../src/modules/people/billers.routes";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";
import { userRouter } from "../src/modules/users/user.routes";
import { settingsRouter } from "../src/modules/settings/settings.routes";
import { productRouter } from "../src/modules/products/product.routes";
import { posRouter } from "../src/modules/pos/pos.routes";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { role?: UserRole; storeId?: string | null; body?: any; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "acct-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.ACCOUNTANT,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "accountant@test.local",
    },
    config.jwt.secret
  );
  const queryString = opts.query ? "?" + new URLSearchParams(opts.query).toString() : "";
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: `${path}${queryString}`,
      originalUrl: `${path}${queryString}`,
      path,
      headers: { authorization: `Bearer ${token}` },
      body: opts.body || {},
      query: opts.query || {},
      params: {},
    };
    const res: any = new EventEmitter();
    res.statusCode = 200;
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };
    router.handle(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Accountant Role Permission Matrix — Backend RBAC Enforcement", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. RolePermissions grants Accountant approved View/Create/Edit/Report/Payroll permissions while preserving Cashier, Admin, and Super Admin", () => {
    expect(hasPermission(UserRole.ACCOUNTANT, "dashboard.view")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "sales.edit")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "purchases.create")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "expenses.edit")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "incomes.edit")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "finance.statements.view")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "hrm.payroll.edit")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "reports.profit_loss.view")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "reports.annual.view")).toBe(true);

    // Denied permissions for Accountant
    expect(hasPermission(UserRole.ACCOUNTANT, "pos.access")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "pos.checkout")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "customers.credit.manage_limit")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "customers.payment.reverse")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "customers.ledger.adjust")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "inventory.adjust")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "inventory.transfer")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "products.create")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "users.manage")).toBe(false);

    // Cashier permissions unchanged (still no purchases, no payroll, no profit-loss)
    expect(hasPermission(UserRole.CASHIER, "purchases.view")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "hrm.payroll.view")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "reports.profit_loss.view")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "expenses.create")).toBe(true);

    // Admin & Super Admin unchanged
    expect(hasPermission(UserRole.ADMIN, "products.delete")).toBe(true);
    expect(hasPermission(UserRole.SUPER_ADMIN, "users.manage")).toBe(true);
  });

  it("2. Finance & Accounts: Accountant can access Accounts, Income, Statements & Edit Expenses, but gets 403 on ALL Delete & Journal Entry writes", async () => {
    vi.spyOn(prisma.account, "findFirst").mockResolvedValue({ id: "acc-1" } as any);
    vi.spyOn(prisma.account, "findMany").mockResolvedValueOnce([
      {
        id: "acc-1",
        companyId: "comp-1",
        accountNumber: "1010",
        name: "Cash on Hand",
        type: "ASSET",
        balance: 0,
        isActive: true,
        createdAt: new Date(),
      },
    ] as any);
    expect((await runRouter(financeRouter, "GET", "/accounts")).status).toBe(200);

    vi.spyOn(prisma.account, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(financeRouter, "GET", "/trial-balance")).status).toBe(200);

    // Deletes strictly 403
    expect((await runRouter(financeRouter, "DELETE", "/expenses/exp-1")).status).toBe(403);
    expect((await runRouter(financeRouter, "DELETE", "/expense-categories/cat-1")).status).toBe(403);
    expect((await runRouter(financeRouter, "DELETE", "/incomes/inc-1")).status).toBe(403);
    expect((await runRouter(financeRouter, "DELETE", "/income-categories/icat-1")).status).toBe(403);
    expect((await runRouter(financeRouter, "POST", "/journal-entries", { body: {} })).status).toBe(403);
  });

  it("3. People, Purchases & Sales: Accountant can access Suppliers/Purchases/Stores/Warehouses, but gets 403 on ALL Delete/Void/Cancel/Credit-Reverse", async () => {
    vi.spyOn(prisma.supplier, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.supplier, "count").mockResolvedValueOnce(0);
    expect((await runRouter(supplierRouter, "GET", "/")).status).toBe(200);

    // All deletes/voids/cancellations strictly 403
    expect((await runRouter(customerRouter, "DELETE", "/cust-1")).status).toBe(403);
    expect((await runRouter(supplierRouter, "DELETE", "/sup-1")).status).toBe(403);
    expect((await runRouter(billerRouter, "DELETE", "/bil-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/stores/st-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/warehouses/wh-1")).status).toBe(403);
    expect((await runRouter(saleRouter, "DELETE", "/quotations/q-1")).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/sale-1/void", { body: { reason: "x" } })).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/orders/so-1/cancel", { body: {} })).status).toBe(403);
    expect((await runRouter(purchaseRouter, "DELETE", "/po-1")).status).toBe(403);
    expect((await runRouter(purchaseRouter, "POST", "/po-1/cancel", { body: {} })).status).toBe(403);
    expect((await runRouter(customerCreditRouter, "POST", "/payments/pay-1/reverse", { body: {} })).status).toBe(403);
    expect((await runRouter(customerCreditRouter, "PUT", "/customers/c-1/credit-settings", { body: {} })).status).toBe(403);
  });

  it("4. HRM & Payroll: Accountant can view salaries & payroll, prevents duplicate salary payment (409), and gets 403 on ALL Delete & Leave Approval", async () => {
    vi.spyOn(prisma.payroll, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(hrmRouter, "GET", "/payrolls")).status).toBe(200);

    // Duplicate payroll payment protection (409)
    vi.spyOn(prisma.payroll, "findFirst").mockResolvedValueOnce({
      id: "pay-1",
      companyId: "comp-1",
      status: "PAID",
    } as any);
    expect((await runRouter(hrmRouter, "PATCH", "/payrolls/pay-1/pay")).status).toBe(409);

    // Deletes & leave approval strictly 403
    expect((await runRouter(hrmRouter, "DELETE", "/employees/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/departments/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/designations/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/shifts/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/holidays/hol-1")).status).toBe(403);
    expect((await runRouter(hrmRouter, "PATCH", "/leaves/lv-1/status", { body: { status: "APPROVED" } })).status).toBe(403);
  });

  it("5. Reports allowed read-only (including Tax/Income) while Stock, Inventory writes, Settings write, and User Management return 403", async () => {
    vi.spyOn(prisma.sale, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(reportsRouter, "GET", "/tax")).status).toBe(200);

    // Restricted modules strictly 403
    expect((await runRouter(inventoryRouter, "GET", "/valuation")).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/adjustments", { body: {} })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/transfers/draft", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "PUT", "/prod-1", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "DELETE", "/prod-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/categories", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/brands", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/units", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(userRouter, "GET", "/")).status).toBe(403);

    // POS billing & checkout strictly 403 for Accountant
    expect((await runRouter(posRouter, "POST", "/checkout", { body: {} })).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/receipt/latest")).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/today-sales-summary")).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/today-profit-summary")).status).toBe(403);
  });
});
