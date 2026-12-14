import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { reportsRouter } from "../src/modules/reports/reports.routes";
import { financeRouter } from "../src/modules/finance/finance.routes";
import { financeService } from "../src/modules/finance/finance.service";
import { dashboardRouter } from "../src/modules/dashboard/dashboard.routes";
import { dashboardService } from "../src/modules/dashboard/dashboard.service";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";
import { productRouter } from "../src/modules/products/product.routes";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { posRouter } from "../src/modules/pos/pos.routes";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { customerRouter } from "../src/modules/customers/customer.routes";
import { customerCreditRouter } from "../src/modules/customer-credit/customerCredit.routes";
import { supplierRouter } from "../src/modules/suppliers/supplier.routes";
import { billerRouter } from "../src/modules/people/billers.routes";
import { hrmRouter } from "../src/modules/hrm/hrm.routes";
import { userRouter } from "../src/modules/users/user.routes";
import { settingsRouter } from "../src/modules/settings/settings.routes";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { role?: UserRole; storeId?: string | null; body?: any; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "sup-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.SUPERVISOR,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "supervisor@test.local",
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

describe("Supervisor Role Permission Matrix — Strictly Read-Only Reports RBAC", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. RolePermissions grants SUPERVISOR strictly read-only Dashboard & all 12 Report permissions while preserving existing roles", () => {
    expect(hasPermission(UserRole.SUPERVISOR, "dashboard.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.sales.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.purchase.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.inventory.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.stock_history.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.sold_stock.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.invoice.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.supplier.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.customer.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.product.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.expense.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.income.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.tax.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.profit_loss.view")).toBe(true);
    expect(hasPermission(UserRole.SUPERVISOR, "reports.annual.view")).toBe(true);

    // Strictly denied for SUPERVISOR
    expect(hasPermission(UserRole.SUPERVISOR, "pos.access")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "pos.checkout")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "sales.create")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "products.create")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "products.edit")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "products.delete")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "inventory.adjust")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "inventory.transfer")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "expenses.create")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "users.manage")).toBe(false);
    expect(hasPermission(UserRole.SUPERVISOR, "settings.manage")).toBe(false);

    // Existing roles preserved
    expect(hasPermission(UserRole.CASHIER, "pos.access")).toBe(true);
    expect(hasPermission(UserRole.ACCOUNTANT, "pos.access")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "products.edit")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "products.delete")).toBe(false);
    expect(hasPermission(UserRole.ADMIN, "products.delete")).toBe(true);
    expect(hasPermission(UserRole.SUPER_ADMIN, "users.manage")).toBe(true);
  });

  it("2. Approved read-only Reports, Profit & Loss, Dashboard, and Supporting Store/Warehouse filters succeed (200) & cross-branch is blocked (403)", async () => {
    // Supporting read-only Store & Warehouse dropdowns
    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(catalogRouter, "GET", "/stores")).status).toBe(200);

    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(catalogRouter, "GET", "/warehouses")).status).toBe(200);

    // Approved reports
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([] as any);
    expect((await runRouter(reportsRouter, "GET", "/inventory")).status).toBe(200);

    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([] as any);
    expect((await runRouter(reportsRouter, "GET", "/tax")).status).toBe(200);

    // Profit & Loss report endpoint
    vi.spyOn(financeService, "getProfitAndLoss").mockResolvedValueOnce({
      totalSales: 0,
      totalPurchases: 0,
      totalExpenses: 0,
      netProfit: 0,
    } as any);
    expect((await runRouter(financeRouter, "GET", "/profit-loss")).status).toBe(200);

    // Dashboard overview allowed
    vi.spyOn(dashboardService, "getOverview").mockResolvedValueOnce({ period: "1Y", kpis: {} } as any);
    expect((await runRouter(dashboardRouter, "GET", "/overview")).status).toBe(200);

    // Cross-branch report request blocked (403)
    const crossBranchRes = await runRouter(reportsRouter, "GET", "/best-sellers", {
      storeId: "store-canal",
      query: { storeId: "store-azam" },
    });
    expect(crossBranchRes.status).toBe(403);
  });

  it("3. POS, Cash Register, All Write/Edit/Delete Operations, and All Restricted Modules strictly return 403", async () => {
    // POS & Cash Register strictly 403
    expect((await runRouter(posRouter, "POST", "/checkout", { body: {} })).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/receipt/latest")).status).toBe(403);
    expect((await runRouter(posRouter, "POST", "/register/open", { body: {} })).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/register/active")).status).toBe(403);

    // Product, Catalog & Stock writes/deletes strictly 403
    expect((await runRouter(productRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "PUT", "/p-1", { body: {} })).status).toBe(403);
    expect((await runRouter(productRouter, "DELETE", "/p-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/categories", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/categories/c-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/stores", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/warehouses", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "GET", "/valuation")).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/adjustments", { body: {} })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/transfers/draft", { body: {} })).status).toBe(403);

    // All operational management modules strictly 403
    expect((await runRouter(saleRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(purchaseRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(purchaseRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/expenses")).status).toBe(403);
    expect((await runRouter(financeRouter, "POST", "/expenses", { body: {} })).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/accounts")).status).toBe(403);
    expect((await runRouter(customerRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(customerCreditRouter, "GET", "/dashboard")).status).toBe(403);
    expect((await runRouter(supplierRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(billerRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(hrmRouter, "GET", "/employees")).status).toBe(403);
    expect((await runRouter(hrmRouter, "GET", "/payrolls")).status).toBe(403);
    expect((await runRouter(userRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(dashboardRouter, "GET", "/transactions")).status).toBe(403);
    expect((await runRouter(dashboardRouter, "GET", "/cash-register")).status).toBe(403);
  });
});
