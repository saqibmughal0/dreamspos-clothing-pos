import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  deriveRowStoreDisplay,
  filterManageStockRows,
  formatStoreOptionLabel,
  getAuthorizedStores,
  getWarehousesForStore,
  isCentralInventoryUser,
  isMultiBranchUser,
  resolveWarehouseAfterStoreChange,
} from "./manageStockFilters";

describe("Manage Stock Component Regression", () => {
  const filePath = path.resolve(__dirname, "managestock.jsx");
  const source = fs.readFileSync(filePath, "utf-8");

  it("does not reference undefined Store identifier (fixes ReferenceError: Store is not defined)", () => {
    expect(source).not.toMatch(/options=\{Store\}/);
    expect(source).not.toMatch(/\{Store\}/);
  });

  it("does not contain hardcoded demo inventory fallbacks or broken sorters", () => {
    expect(source).not.toMatch(/Inventory Manager/);
    expect(source).not.toMatch(/user-08\.jpg/);
    expect(source).not.toMatch(/a\.Email\.length/);
    expect(source).not.toMatch(/a\.createdby\.length/);
    expect(source).not.toMatch(/selectOption/);
  });

  it("wires PDF/Excel export, RefreshIcon, hideSearch, and real inventory/store/warehouse APIs", () => {
    expect(source).toContain('"/inventory/valuation"');
    expect(source).toContain('apiClient.get("/catalog/warehouses")');
    expect(source).toContain('apiClient.get("/catalog/stores")');
    expect(source).toContain("onPdf={handleExportPdf}");
    expect(source).toContain("onExcel={handleExportExcel}");
    expect(source).toContain("onClick={handleRefresh}");
    expect(source).toContain("hideSearch");
  });

  it("removes Variants column and Standard label, updates subtitle, search placeholder, and Action header", () => {
    expect(source).not.toContain("Variants (Color / Size)");
    expect(source).not.toContain(">Standard<");
    expect(source).toContain("View and adjust real warehouse stock");
    expect(source).toContain('placeholder="Search product, SKU, article code"');
    expect(source).toContain('title: "Action"');
  });

  it("places All Stores dropdown immediately before All Warehouses and resets table pagination on filter changes", () => {
    const searchIdx = source.indexOf('placeholder="Search product, SKU, article code"');
    const storeIdx = source.indexOf('aria-label="Filter by store"');
    const warehouseIdx = source.indexOf('aria-label="Filter by warehouse"');
    const statusIdx = source.indexOf('aria-label="Filter by stock status"');

    expect(searchIdx).toBeGreaterThan(-1);
    expect(storeIdx).toBeGreaterThan(searchIdx);
    expect(warehouseIdx).toBeGreaterThan(storeIdx);
    expect(statusIdx).toBeGreaterThan(warehouseIdx);
    expect(source).toContain('<option value="ALL">All Stores</option>');
    expect(source).toContain('props={`${selectedStore}|${selectedWarehouse}|${selectedStatus}|${searchTerm.trim()}`}');
  });

  it("excludes Variants column and includes Store filter summary in Manage Stock PDF export", () => {
    const exportSource = fs.readFileSync(
      path.resolve(__dirname, "../../core/utils/productExport.js"),
      "utf-8"
    );
    const pdfStart = exportSource.indexOf("export function exportManageStockToPdf");
    const pdfEnd = exportSource.indexOf("export function exportManageStockToExcel");
    const excelEnd = exportSource.indexOf("export function exportStockAdjustmentsToPdf");
    const pdfBlock = exportSource.slice(pdfStart, pdfEnd);
    const excelBlock = exportSource.slice(pdfEnd, excelEnd);
    expect(pdfBlock).not.toContain("Variants");
    expect(pdfBlock).toContain("Store: ${filters.store}");
    expect(excelBlock).not.toContain('"Variants"');
  });
});

describe("Manage Stock Store-Wise Filter Helpers", () => {
  const stores = [
    { id: "store-azam", name: "Azam Market", isActive: true },
    { id: "store-canal", name: "Canal Point", isActive: true },
    { id: "store-old", name: "Old Branch", isActive: false },
  ];

  const warehouses = [
    { id: "wh-central", name: "Main Warehouse", storeId: null },
    { id: "wh-azam-1", name: "Azam WH 1", storeId: "store-azam" },
    { id: "wh-azam-2", name: "Azam WH 2", storeId: "store-azam" },
    { id: "wh-canal-1", name: "Canal WH 1", storeId: "store-canal" },
  ];

  const rows = [
    {
      id: "p1",
      productName: "Lawn Suit",
      sku: "LWN-01",
      articleCode: "ART-01",
      barcode: "BC-01",
      stockStatus: "In Stock",
      warehouseDisplay: "Main Warehouse",
      storeDisplay: "Central / Unassigned",
      warehouses: [{ warehouseId: "wh-central", warehouseName: "Main Warehouse", storeId: null, storeName: null }],
    },
    {
      id: "p2",
      productName: "Silk Kurta",
      sku: "SLK-02",
      articleCode: "ART-02",
      barcode: "BC-02",
      stockStatus: "Low Stock",
      warehouseDisplay: "Azam WH 1, Azam WH 2",
      storeDisplay: "Azam Market",
      warehouses: [
        { warehouseId: "wh-azam-1", warehouseName: "Azam WH 1", storeId: "store-azam", storeName: "Azam Market" },
        { warehouseId: "wh-azam-2", warehouseName: "Azam WH 2", storeId: "store-azam", storeName: "Azam Market" },
      ],
    },
    {
      id: "p3",
      productName: "Cotton Kameez",
      sku: "CTN-03",
      articleCode: "ART-03",
      barcode: "BC-03",
      stockStatus: "Out of Stock",
      warehouseDisplay: "Canal WH 1",
      storeDisplay: "Canal Point",
      warehouses: [{ warehouseId: "wh-canal-1", warehouseName: "Canal WH 1", storeId: "store-canal", storeName: "Canal Point" }],
    },
  ];

  it("labels inactive stores clearly while keeping active store names clean", () => {
    expect(formatStoreOptionLabel(stores[0])).toBe("Azam Market");
    expect(formatStoreOptionLabel(stores[2])).toBe("Old Branch (Inactive)");
  });

  it("scopes stores and warehouses by role and selected store", () => {
    const admin = { role: "SUPER_ADMIN", storeId: null };
    const manager = { role: "STORE_MANAGER", storeId: "store-canal" };

    expect(getAuthorizedStores(stores, admin)).toHaveLength(3);
    expect(getAuthorizedStores(stores, manager).map((s) => s.id)).toEqual(["store-canal"]);

    expect(getWarehousesForStore(warehouses, "ALL", admin)).toHaveLength(4);
    expect(getWarehousesForStore(warehouses, "store-azam", admin).map((w) => w.id)).toEqual([
      "wh-azam-1",
      "wh-azam-2",
    ]);
    expect(getWarehousesForStore(warehouses, "ALL", manager).map((w) => w.id)).toEqual([
      "wh-canal-1",
    ]);
  });

  it("resets warehouse selection when switching to a store that does not own the selected warehouse, and preserves when valid", () => {
    expect(resolveWarehouseAfterStoreChange(warehouses, "store-canal", "wh-azam-1")).toBe("ALL");
    expect(resolveWarehouseAfterStoreChange(warehouses, "store-azam", "wh-azam-1")).toBe("wh-azam-1");
    expect(resolveWarehouseAfterStoreChange(warehouses, "ALL", "wh-azam-1")).toBe("wh-azam-1");
  });

  it("derives real store display names and marks unassigned central warehouses accurately", () => {
    expect(deriveRowStoreDisplay(rows[0].warehouses)).toBe("Central / Unassigned");
    expect(deriveRowStoreDisplay(rows[1].warehouses)).toBe("Azam Market");
    expect(deriveRowStoreDisplay([])).toBe("—");
  });

  it("filters rows accurately by store, warehouse, status, and search without leaking unassigned central stock", () => {
    expect(filterManageStockRows(rows, { selectedStore: "ALL" }).map((r) => r.id)).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
    expect(filterManageStockRows(rows, { selectedStore: "store-azam" }).map((r) => r.id)).toEqual([
      "p2",
    ]);
    expect(
      filterManageStockRows(rows, {
        selectedStore: "store-azam",
        selectedWarehouse: "wh-azam-2",
        selectedStatus: "Low Stock",
        searchTerm: "ART-02",
      }).map((r) => r.id)
    ).toEqual(["p2"]);
    expect(
      filterManageStockRows(rows, { selectedStore: "store-old" })
    ).toEqual([]);
  });

  it("grants multi-branch store/warehouse access to Central Inventory users while keeping unassigned Inventory and Cashier users restricted", () => {
    const centralInv = { role: "INVENTORY", branchScope: "CENTRAL", storeId: null };
    const unassignedInv = { role: "INVENTORY", branchScope: "SINGLE_STORE", storeId: null };
    const singleStoreCashier = { role: "CASHIER", branchScope: "SINGLE_STORE", storeId: "store-azam" };
    const spoofedCashier = { role: "CASHIER", branchScope: "CENTRAL", storeId: null };

    expect(isCentralInventoryUser(centralInv)).toBe(true);
    expect(isMultiBranchUser(centralInv)).toBe(true);
    expect(getAuthorizedStores(stores, centralInv).map((s) => s.id)).toEqual([
      "store-azam",
      "store-canal",
      "store-old",
    ]);

    expect(isCentralInventoryUser(unassignedInv)).toBe(false);
    expect(isMultiBranchUser(unassignedInv)).toBe(false);
    expect(getAuthorizedStores(stores, unassignedInv)).toEqual([]);

    expect(isMultiBranchUser(singleStoreCashier)).toBe(false);
    expect(getAuthorizedStores(stores, singleStoreCashier).map((s) => s.id)).toEqual(["store-azam"]);

    // Non-INVENTORY role with spoofed CENTRAL flag is still rejected
    expect(isCentralInventoryUser(spoofedCashier)).toBe(false);
    expect(isMultiBranchUser(spoofedCashier)).toBe(false);
  });
});
