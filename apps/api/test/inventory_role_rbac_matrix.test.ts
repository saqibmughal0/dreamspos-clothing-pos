import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { productRouter } from "../src/modules/products/product.routes";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { reportsRouter } from "../src/modules/reports/reports.routes";
import { dashboardRouter } from "../src/modules/dashboard/dashboard.routes";
import { dashboardService } from "../src/modules/dashboard/dashboard.service";
import { posRouter } from "../src/modules/pos/pos.routes";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { financeRouter } from "../src/modules/finance/finance.routes";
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
      id: "inv-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.INVENTORY,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "inventory@test.local",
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
    res.headers = {};
    res.setHeader = (k: string, v: any) => {
      res.headers[k.toLowerCase()] = v;
      return res;
    };
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };
    res.send = (data: any) => {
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

describe("Inventory Role Permission Matrix — Backend RBAC Enforcement", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. RolePermissions grants INVENTORY approved Inventory/Stock/Inventory-Report permissions while preserving existing roles", () => {
    // Allowed for INVENTORY
    expect(hasPermission(UserRole.INVENTORY, "dashboard.view")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "products.view")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "products.create")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "products.edit")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "categories.edit")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "brands.edit")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "units.edit")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.view")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.adjust")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.transfer")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.receive")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.count")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "inventory.damaged")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "reports.inventory.view")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "reports.stock_history.view")).toBe(true);
    expect(hasPermission(UserRole.INVENTORY, "reports.sold_stock.view")).toBe(true);

    // Denied for INVENTORY
    expect(hasPermission(UserRole.INVENTORY, "products.delete")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "categories.delete")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "brands.delete")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "units.delete")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "pos.access")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "pos.checkout")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "sales.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "purchases.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "expenses.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "customers.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "suppliers.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "hrm.employees.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "users.manage")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "settings.manage")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "reports.sales.view")).toBe(false);
    expect(hasPermission(UserRole.INVENTORY, "reports.profit_loss.view")).toBe(false);

    // Existing roles preserved
    expect(hasPermission(UserRole.CASHIER, "pos.access")).toBe(true);
    expect(hasPermission(UserRole.CASHIER, "products.create")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "pos.access")).toBe(false);
    expect(hasPermission(UserRole.ACCOUNTANT, "finance.statements.view")).toBe(true);
    expect(hasPermission(UserRole.ADMIN, "products.delete")).toBe(true);
    expect(hasPermission(UserRole.SUPER_ADMIN, "users.manage")).toBe(true);
  });

  it("2. Allowed read-only endpoints work (Inventory Reports, Read-Only Stores/Warehouses, Financial-Redacted Dashboard)", async () => {
    // Read-only catalog stores & warehouses for dropdowns
    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(catalogRouter, "GET", "/stores")).status).toBe(200);

    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([] as any);
    expect((await runRouter(catalogRouter, "GET", "/warehouses")).status).toBe(200);

    // Inventory Reports (allowed read-only)
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([] as any);
    expect((await runRouter(reportsRouter, "GET", "/inventory")).status).toBe(200);

    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([] as any);
    expect((await runRouter(reportsRouter, "GET", "/stock-history")).status).toBe(200);

    vi.spyOn(prisma.saleItem, "findMany").mockResolvedValue([] as any);
    expect((await runRouter(reportsRouter, "GET", "/sold-stock")).status).toBe(200);

    // Dashboard summary & overview return dedicated Inventory-only payload (ZERO financial fields exposed)
    vi.spyOn(dashboardService, "getInventoryOverview").mockResolvedValue({
      roleScope: "INVENTORY",
      locationScoped: true,
      authorizedLocationsCount: 1,
      inventoryKpis: {
        totalProducts: 42,
        totalCategories: 6,
        currentStock: 500,
        reservedStock: 20,
        availableStock: 480,
        lowStockCount: 3,
        outOfStockCount: 1,
        inTransitStock: 40,
        damagedStock: 5,
        pendingReceivingCount: 2,
      },
      lowStockProducts: [{ id: "p1", name: "Kurta", sku: "K-1", articleCode: "ART-1", stockQty: 2, availableQty: 2, lowStockAlert: 5 }],
      lowStockTotalCount: 3,
      stockByLocation: [{ id: "w1", name: "Azam Market (STR-INV)", locationType: "STORE", physicalQty: 500, reservedQty: 20, availableQty: 480 }],
      recentStockMovements: [],
    } as any);

    const dashSummaryRes = await runRouter(dashboardRouter, "GET", "/summary");
    expect(dashSummaryRes.status).toBe(200);
    expect(dashSummaryRes.body.data.roleScope).toBe("INVENTORY");
    expect(dashSummaryRes.body.data.totalProducts).toBe(42);
    expect(dashSummaryRes.body.data.currentStock).toBe(500);
    expect(dashSummaryRes.body.data.availableStock).toBe(480);
    expect(dashSummaryRes.body.data.lowStockCount).toBe(3);
    expect(dashSummaryRes.body.data.totalSales).toBeUndefined();
    expect(dashSummaryRes.body.data.profit).toBeUndefined();

    const dashOverviewRes = await runRouter(dashboardRouter, "GET", "/overview");
    expect(dashOverviewRes.status).toBe(200);
    expect(dashOverviewRes.body.data.roleScope).toBe("INVENTORY");
    expect(dashOverviewRes.body.data.inventoryKpis.totalProducts).toBe(42);
    expect(dashOverviewRes.body.data.inventoryKpis.currentStock).toBe(500);
    expect(dashOverviewRes.body.data.inventoryKpis.availableStock).toBe(480);
    expect(dashOverviewRes.body.data.inventoryKpis.inTransitStock).toBe(40);
    expect(dashOverviewRes.body.data.inventoryKpis.damagedStock).toBe(5);
    expect(dashOverviewRes.body.data.inventoryKpis.pendingReceivingCount).toBe(2);
    expect(Array.isArray(dashOverviewRes.body.data.lowStockProducts)).toBe(true);
    expect(Array.isArray(dashOverviewRes.body.data.stockByLocation)).toBe(true);
    expect(Array.isArray(dashOverviewRes.body.data.recentStockMovements)).toBe(true);
    // Confidential financial fields must NOT exist on the response at all
    expect(dashOverviewRes.body.data.kpis).toBeUndefined();
    expect(dashOverviewRes.body.data.salesAndPurchaseChart).toBeUndefined();
    expect(dashOverviewRes.body.data.salesStatistics).toBeUndefined();
    expect(dashOverviewRes.body.data.topCustomers).toBeUndefined();
    expect(dashOverviewRes.body.data.recentSales).toBeUndefined();
    expect(dashOverviewRes.body.data.recentTransactions).toBeUndefined();
  });

  it("2b. dashboardService.getInventoryOverview handles empty and populated datasets accurately without double-counting", async () => {
    // Empty dataset
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.category, "count").mockResolvedValueOnce(0 as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValueOnce([] as any);

    const emptyRes = await dashboardService.getInventoryOverview("comp-1", null);
    expect(emptyRes.inventoryKpis.totalProducts).toBe(0);
    expect(emptyRes.inventoryKpis.currentStock).toBe(0);
    expect(emptyRes.lowStockProducts).toEqual([]);
    expect(emptyRes.stockByLocation).toEqual([]);
    expect(emptyRes.recentStockMovements).toEqual([]);

    // Populated dataset (warehouse + store internal warehouse, no double counting)
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      { id: "w-main", name: "Main Warehouse", code: "WH-MAIN", storeId: null, store: null },
      { id: "w-store", name: "STR-INV-AZAM", code: "STR-INV-AZAM", storeId: "st-azam", store: { id: "st-azam", name: "Azam Market" } },
    ] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([
      { id: "p-1", name: "Lawn Suit", sku: "LS-01", articleCode: "ART-01", alertQuantity: 10 },
      { id: "p-2", name: "Silk Dupatta", sku: "SD-02", articleCode: "ART-02", alertQuantity: 5 },
      { id: "p-3", name: "Chiffon 3pc", sku: "CH-03", articleCode: "ART-03", alertQuantity: 5 },
    ] as any);
    vi.spyOn(prisma.category, "count").mockResolvedValueOnce(3 as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValueOnce([
      { productId: "p-1", warehouseId: "w-main", quantity: 100, reservedQuantity: 15 },
      { productId: "p-1", warehouseId: "w-store", quantity: 20, reservedQuantity: 0 },
      { productId: "p-2", warehouseId: "w-store", quantity: 4, reservedQuantity: 1 },
    ] as any);
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValueOnce([
      {
        id: "tr-1",
        transferNumber: "TRF-001",
        fromWarehouseId: "w-main",
        toWarehouseId: "w-store",
        status: "IN_TRANSIT",
        items: [{ quantity: 15, dispatchedQty: 15, receivedSellableQty: 5, receivedDamagedQty: 0, missingResolvedQty: 0 }],
      },
    ] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValueOnce([
      { remainingQty: 3, quantity: 3 },
    ] as any);
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValueOnce([] as any);

    const popRes = await dashboardService.getInventoryOverview("comp-1", null);
    expect(popRes.inventoryKpis.totalProducts).toBe(3);
    expect(popRes.inventoryKpis.currentStock).toBe(124); // 100 + 20 + 4 (no double-count)
    expect(popRes.inventoryKpis.reservedStock).toBe(16); // 15 + 1
    expect(popRes.inventoryKpis.availableStock).toBe(108); // 124 - 16
    expect(popRes.inventoryKpis.lowStockCount).toBe(1); // p-2 has 4 <= 5
    expect(popRes.inventoryKpis.outOfStockCount).toBe(1); // p-3 has 0
    expect(popRes.inventoryKpis.inTransitStock).toBe(10); // 15 - 5
    expect(popRes.inventoryKpis.damagedStock).toBe(3);
    expect(popRes.inventoryKpis.pendingReceivingCount).toBe(1);
    expect(popRes.stockByLocation).toHaveLength(2);
  });

  it("3. All Delete, Stock Reversal, Legacy Transfer, and Store/Warehouse Write endpoints return 403", async () => {
    // Catalog & Product deletes strictly 403
    expect((await runRouter(productRouter, "DELETE", "/prod-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/categories/cat-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/subcategories/sub-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/brands/br-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/units/un-1")).status).toBe(403);

    // Stock reversals, legacy immediate transfer, and notification settings strictly 403
    expect((await runRouter(inventoryRouter, "POST", "/adjustments/adj-1/reverse", { body: {} })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/transfers/tr-1/reverse", { body: {} })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "POST", "/transfers", { body: {} })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "PUT", "/notification-settings", { body: {} })).status).toBe(403);

    // Store & Warehouse create/update/delete/configure-inventory strictly 403
    expect((await runRouter(catalogRouter, "POST", "/stores", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "PUT", "/stores/st-1", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/stores/st-1")).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/stores/st-1/configure-inventory", { body: {} })).status).toBe(403);
    expect((await runRouter(catalogRouter, "POST", "/warehouses", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "PUT", "/warehouses/wh-1", { body: { name: "X" } })).status).toBe(403);
    expect((await runRouter(catalogRouter, "DELETE", "/warehouses/wh-1")).status).toBe(403);
  });

  it("4. POS, Cash Register, Sales, Purchases, Finance, People, HRM, Users, Settings, and Non-Inventory Reports return 403", async () => {
    // POS & Cash Register strictly 403
    expect((await runRouter(posRouter, "POST", "/checkout", { body: {} })).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/receipt/latest")).status).toBe(403);
    expect((await runRouter(posRouter, "POST", "/register/open", { body: {} })).status).toBe(403);
    expect((await runRouter(posRouter, "GET", "/register/active")).status).toBe(403);

    // Sales, Purchases, Finance, People, HRM, Users, Settings strictly 403
    expect((await runRouter(saleRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(saleRouter, "POST", "/", { body: {} })).status).toBe(403);
    expect((await runRouter(purchaseRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/expenses")).status).toBe(403);
    expect((await runRouter(financeRouter, "GET", "/accounts")).status).toBe(403);
    expect((await runRouter(customerRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(customerCreditRouter, "GET", "/dashboard")).status).toBe(403);
    expect((await runRouter(supplierRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(billerRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(hrmRouter, "GET", "/employees")).status).toBe(403);
    expect((await runRouter(hrmRouter, "GET", "/payrolls")).status).toBe(403);
    expect((await runRouter(userRouter, "GET", "/")).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/", { body: {} })).status).toBe(403);

    // Non-inventory Reports & financial dashboard endpoints strictly 403
    expect((await runRouter(reportsRouter, "GET", "/sales")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/purchases")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/expenses")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/tax")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/annual")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/returns")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/best-sellers")).status).toBe(403);
    expect((await runRouter(reportsRouter, "GET", "/export/sales")).status).toBe(403);
    expect((await runRouter(dashboardRouter, "GET", "/transactions")).status).toBe(403);
    expect((await runRouter(dashboardRouter, "GET", "/cash-register")).status).toBe(403);
  });
});
