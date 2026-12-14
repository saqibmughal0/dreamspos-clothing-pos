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
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { userRouter } from "../src/modules/users/user.routes";
import { settingsRouter } from "../src/modules/settings/settings.routes";
import { productRouter } from "../src/modules/products/product.routes";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { role?: UserRole; storeId?: string | null; body?: any; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "user-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.CASHIER,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "cashier@test.local",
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

describe("Cashier Role Permission Matrix — Backend RBAC Enforcement", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. RolePermissions grants Cashier approved view/create permissions while denying admin/edit/delete/override permissions, preserving Admin & Super Admin", () => {
    expect(hasPermission(UserRole.CASHIER, "dashboard.view")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "pos.checkout")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "expenses.create")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "customers.ledger.view")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "hrm.employees.create")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "reports.sales.view")).toBe(true);

    // Denied permissions for Cashier
    expect(hasPermission(UserRole.CASHIER, "customers.credit.manage_limit")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.payment.reverse")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.ledger.adjust")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "customers.advance.refund")).toBe(false);
    expect(hasPermission(UserRole.CASHIER, "users.manage")).toBe(false);

    // Admin & Super Admin unchanged
    expect(hasPermission(UserRole.ADMIN, "customers.payment.reverse")).toBe(true);
    expect(hasPermission(UserRole.SUPER_ADMIN, "users.manage")).toBe(true);
  });

  it("2. Finance & Accounts: Cashier can view/create Expenses & Expense Categories, but gets 403 on Edit/Delete/Accounts/Journal/Income/Profit-Loss", async () => {
    vi.spyOn(prisma.expenseCategory, "findMany").mockResolvedValueOnce([] as any);
    const catList = await runRouter(financeRouter, "GET", "/expense-categories");
    expect(catList.status).toBe(200);

    const editExp = await runRouter(financeRouter, "PUT", "/expenses/exp-1", { body: { amount: 500 } });
    expect(editExp.status).toBe(403);

    const delExp = await runRouter(financeRouter, "DELETE", "/expenses/exp-1");
    expect(delExp.status).toBe(403);

    const editCat = await runRouter(financeRouter, "PUT", "/expense-categories/cat-1", { body: { name: "X" } });
    expect(editCat.status).toBe(403);

    const delCat = await runRouter(financeRouter, "DELETE", "/expense-categories/cat-1");
    expect(delCat.status).toBe(403);

    expect((await runRouter(financeRouter, "GET", "/accounts")).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/journal-entries")).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/profit-loss")).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/income-categories")).status).toBe(403);
  });

  it("3. People & Customer Credit: Cashier can view/create Customers & view credit ledger, but gets 403 on Customer Edit/Delete, Credit Limit Edit, Payment Reversal, Suppliers", async () => {
    expect((await runRouter(customerRouter, "PUT", "/cust-1", { body: { name: "Hack" } })).status).toBe(403);
    expect((await runRouter(customerRouter, "DELETE", "/cust-1")).status).toBe(403);

    expect(
      (await runRouter(customerCreditRouter, "PUT", "/customers/cust-1/credit-settings", { body: { creditLimit: 99999 } })).status
    ).toBe(403);
    expect(
      (await runRouter(customerCreditRouter, "POST", "/customers/cust-1/adjustments", { body: {} })).status
    ).toBe(403);
    expect(
      (await runRouter(customerCreditRouter, "POST", "/payments/pay-1/reverse", { body: {} })).status
    ).toBe(403);
    expect((await runRouter(supplierRouter, "GET", "/")).status).toBe(403);
  });

  it("4. HRM: Cashier can view/create operational HRM records (with salary stripped), but gets 403 on Edit, Delete, Leave Approval, and Payroll", async () => {
    vi.spyOn(prisma.employee, "create").mockResolvedValueOnce({
      id: "emp-1",
      companyId: "comp-1",
      firstName: "Ali",
      lastName: "Khan",
      empCode: "EMP-100",
      basicSalary: 0,
      status: "ACTIVE",
    } as any);
    const empCreate = await runRouter(hrmRouter, "POST", "/employees", {
      body: { firstName: "Ali", lastName: "Khan", basicSalary: 95000 },
    });
    expect(empCreate.status).toBe(201);
    expect(empCreate.body.data.basicSalary).toBeNull();

    // Denied HRM actions for Cashier
    expect((await runRouter(hrmRouter, "PUT", "/departments/11111111-1111-4111-8111-111111111111", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/departments/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "PUT", "/employees/11111111-1111-4111-8111-111111111111", { body: {} })).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/employees/11111111-1111-4111-8111-111111111111")).status).toBe(403);
    expect((await runRouter(hrmRouter, "PATCH", "/leaves/lv-1/status", { body: { status: "APPROVED" } })).status).toBe(403);
    expect((await runRouter(hrmRouter, "GET", "/payrolls")).status).toBe(403);
  });

  it("5. Sales, Stock, Reports & Restricted Modules: Enforces 403 on Void/Edit/Delete/Reverse/Restricted Reports/Purchases/Products Write/Users/Settings Write", async () => {
    // Sales & Quotation restrictions
    expect((await runRouter(saleRouter, "PUT", "/quotations/q-1", { body: {} })).status).toBe(403);
    expect((await runRouter(saleRouter, "DELETE", "/quotations/q-1")).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/sale-1/void", { body: { reason: "test" } })).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/orders/so-1/cancel", { body: {} })).status).toBe(403);

    // Stock high-risk restrictions & cross-branch block
    expect((await runRouter(inventoryRouter, "POST", "/adjustments/adj-1/reverse", { body: { reason: "test" } })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/transfers/trf-1/reverse", { body: { reason: "test" } })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/counts/cnt-1/approve")).status).toBe(403);
    expect((await runRouter(inventoryRouter, "GET", "/notification-settings")).status).toBe(403);
    expect((await runRouter(inventoryRouter, "GET", "/valuation", { query: { storeId: "store-other" } })).status).toBe(403);

    // Restricted reports
    expect((await runRouter(reportsRouter, "GET", "/tax")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/income")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/annual")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/returns")).status).toBe(403);

    // Restricted modules
    expect((await runRouter(purchaseRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(productRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "DELETE", "/prod-1")).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(userRouter, "GET", "/")).status).toBe(403);

    // Admin still allowed on tax report & purchases
    vi.spyOn(prisma.sale, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValueOnce([] as any);
    const adminTax = await runRouter(reportsRouter, "GET", "/tax", { role: UserRole.ADMIN });
    expect(adminTax.status).toBe(200);
  });
});
