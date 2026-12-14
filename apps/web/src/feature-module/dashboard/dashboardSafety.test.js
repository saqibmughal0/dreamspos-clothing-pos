import { describe, it, expect } from "vitest";
import { normalizeOverview, normalizeInventoryOverview } from "./dashboardHelpers";

describe("Dashboard Data Safety & Normalization (Prevents Undefined .length Crashes)", () => {
  it("1. normalizeOverview safely handles null, undefined, empty object, and malformed array recentTransactions", () => {
    for (const input of [null, undefined, {}, { recentTransactions: [] }, { kpis: null, topCategories: null }]) {
      const normalized = normalizeOverview(input);
      expect(Array.isArray(normalized.recentTransactions.all)).toBe(true);
      expect(Array.isArray(normalized.recentTransactions.sales)).toBe(true);
      expect(Array.isArray(normalized.recentTransactions.purchase)).toBe(true);
      expect(Array.isArray(normalized.recentTransactions.expenses)).toBe(true);
      expect(Array.isArray(normalized.topSellingProducts)).toBe(true);
      expect(Array.isArray(normalized.lowStockProducts)).toBe(true);
      expect(Array.isArray(normalized.recentSales)).toBe(true);
      expect(Array.isArray(normalized.topCustomers)).toBe(true);
      expect(Array.isArray(normalized.topCategories)).toBe(true);
      expect(Array.isArray(normalized.orderHeatmap)).toBe(true);
      expect(Array.isArray(normalized.salesAndPurchaseChart.sales)).toBe(true);
      expect(Array.isArray(normalized.salesAndPurchaseChart.purchase)).toBe(true);
      expect(Array.isArray(normalized.salesStatistics.revenue)).toBe(true);
      expect(Array.isArray(normalized.salesStatistics.expenses)).toBe(true);
      expect(typeof normalized.kpis.changes.salesPct).toBe("number");
    }
  });

  it("2. normalizeInventoryOverview safely handles empty, null, partial, and populated Inventory payloads", () => {
    for (const input of [null, undefined, {}, { inventoryKpis: null, lowStockProducts: null }]) {
      const normalized = normalizeInventoryOverview(input);
      expect(normalized.roleScope).toBe("INVENTORY");
      expect(normalized.inventoryKpis.totalProducts).toBe(0);
      expect(normalized.inventoryKpis.currentStock).toBe(0);
      expect(normalized.inventoryKpis.availableStock).toBe(0);
      expect(Array.isArray(normalized.lowStockProducts)).toBe(true);
      expect(Array.isArray(normalized.stockByLocation)).toBe(true);
      expect(Array.isArray(normalized.recentStockMovements)).toBe(true);
    }

    const populated = normalizeInventoryOverview({
      roleScope: "INVENTORY",
      locationScoped: true,
      authorizedLocationsCount: 2,
      inventoryKpis: {
        totalProducts: 18,
        currentStock: 250,
        availableStock: 240,
        lowStockCount: 2,
        outOfStockCount: 1,
        inTransitStock: 30,
        damagedStock: 4,
        pendingReceivingCount: 1,
      },
      lowStockProducts: [{ id: "p1", name: "Kurta", stockQty: 3 }],
      stockByLocation: [{ id: "w1", name: "Main Warehouse", physicalQty: 250, availableQty: 240 }],
      recentStockMovements: [{ id: "m1", type: "TRANSFER_OUT", quantity: -10 }],
    });

    expect(populated.inventoryKpis.totalProducts).toBe(18);
    expect(populated.inventoryKpis.currentStock).toBe(250);
    expect(populated.lowStockProducts).toHaveLength(1);
    expect(populated.stockByLocation).toHaveLength(1);
    expect(populated.recentStockMovements).toHaveLength(1);
  });
});
