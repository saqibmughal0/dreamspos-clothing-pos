import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  formatDateFilterLabel,
  formatDateKeyDDMMYYYY,
  formatKarachiDateTime,
  formatTransferLocationLabel,
  getAvailableSellableStockAtWarehouse,
  getIndependentWarehouses,
  getKarachiDateKey,
  getTransferableProducts,
  isInternalStoreLocation,
  matchesLocationFilter,
  matchesTransferDateFilter,
  resolveEndpointWarehouse,
  resolveTransferTimestamp,
  validateTransferEndpoints,
} from "./stockTransferHelpers";

describe("Stock Transfer Component & Lifecycle Regression", () => {
  const filePath = path.resolve(__dirname, "stockTransfer.jsx");
  const source = fs.readFileSync(filePath, "utf-8");

  it("uses safe lifecycle endpoints (draft + dispatch-new) and never bypasses lifecycle via legacy POST /inventory/transfers", () => {
    expect(source).toContain('"/inventory/transfers/draft"');
    expect(source).toContain('"/inventory/transfers/dispatch-new"');
    expect(source).toContain("/inventory/transfers/${record.id}/dispatch");
    expect(source).not.toMatch(/apiClient\.post\(\s*["']\/inventory\/transfers["']/);
  });

  it("supports Warehouse and Store location selection, Bulk Add Products, modal X/Cancel close guard, and removes Variant column", () => {
    expect(source).toContain("From Location Type");
    expect(source).toContain("To Location Type");
    expect(source).toContain("Bulk Add Products");
    expect(source).toContain("handleCloseAddModal");
    expect(source).toContain("stock-transfer-modal-close-btn");
    expect(source).toContain("<th>Article Code</th>");
    expect(source).toContain("Price (Rs)");
    expect(source).toContain("Action");
    expect(source).not.toContain("<th>Variant</th>");
    expect(source).not.toContain("Variant (Color / Size)");
    expect(source).not.toContain("At least <strong>two warehouses</strong> are required");
    expect(source).not.toContain("Item Discount");
    expect(source).not.toContain("Overall Discount");
    expect(source).not.toContain("Grand Total");
    expect(source).toContain('title: "Products"');
    expect(source).not.toContain('title: "No Of Products"');
    expect(source).toContain('title: "Quantity"');
    expect(source).not.toContain('title: "Quantity Transferred"');
    expect(source).toContain('title: "Date & Time"');
    expect(source).toContain('title="Print Transfer Slip"');
    expect(source).toContain("ti-printer");
    expect(source).toContain("stock-transfer-print-btn");
    expect(source).toContain("#101E40");
    expect(source).toContain("#FFFFFF");
    expect(source).toContain("#E2E2E2");
    expect(source).toContain("border-radius: 8px");
    expect(source).toContain("StockTransferSlipModal");
    expect(source).not.toContain('title="Receive In-Transit Stock"');
    expect(source).not.toContain('title="View Transfer Details"');
  });

  it("exports From Location and To Location with location types in PDF and Excel", () => {
    const exportSource = fs.readFileSync(
      path.resolve(__dirname, "../../core/utils/productExport.js"),
      "utf-8"
    );
    const pdfStart = exportSource.indexOf("export function exportStockTransfersToPdf");
    const excelStart = exportSource.indexOf("export function exportStockTransfersToExcel");
    const excelEnd = exportSource.indexOf("export function exportSalesToPdf");
    const pdfBlock = exportSource.slice(pdfStart, excelStart);
    const excelBlock = exportSource.slice(excelStart, excelEnd);

    expect(pdfBlock).toContain("From Location");
    expect(pdfBlock).toContain("To Location");
    expect(pdfBlock).toContain("Date & Time");
    expect(pdfBlock).toContain('"Quantity"');
    expect(pdfBlock).not.toContain('"Total Qty"');
    expect(pdfBlock).toContain("r.fromLocationLabel");
    expect(excelBlock).toContain('"From Location"');
    expect(excelBlock).toContain('"To Location"');
    expect(excelBlock).toContain('"Date & Time"');
    expect(excelBlock).toContain('"Quantity"');
    expect(excelBlock).not.toContain('"Total Quantity Transferred"');
  });
});

describe("Stock Transfer Location Resolution & Available Stock Helpers", () => {
  const warehouses = [
    { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null, isActive: true },
    { id: "wh-azam", name: "Azam WH", code: "WH-02", storeId: "store-azam", isActive: true },
    { id: "wh-canal-1", name: "Canal WH 1", code: "WH-03", storeId: "store-canal", isActive: true },
    { id: "wh-canal-2", name: "Canal WH 2", code: "WH-04", storeId: "store-canal", isActive: true },
    { id: "wh-inactive", name: "Closed WH", code: "WH-99", storeId: "store-old", isActive: false },
  ];

  const stores = [
    { id: "store-azam", name: "Azam Market", code: "STR-01", isActive: true },
    { id: "store-canal", name: "Canal Point", code: "STR-02", isActive: true },
    { id: "store-unlinked", name: "Unlinked Store", code: "STR-03", isActive: true },
    { id: "store-old", name: "Closed Store", code: "STR-99", isActive: false },
  ];

  it("auto-resolves single-warehouse store, requires pick for multi-warehouse store, and flags unlinked store", () => {
    const azam = resolveEndpointWarehouse({
      locationType: "STORE",
      storeId: "store-azam",
      warehouseId: "",
      warehouses,
      stores,
    });
    expect(azam.status).toBe("RESOLVED");
    expect(azam.warehouseId).toBe("wh-azam");

    const canalNoPick = resolveEndpointWarehouse({
      locationType: "STORE",
      storeId: "store-canal",
      warehouseId: "",
      warehouses,
      stores,
    });
    expect(canalNoPick.status).toBe("NEEDS_WAREHOUSE_PICK");
    expect(canalNoPick.linkedWarehouses).toHaveLength(2);

    const canalPicked = resolveEndpointWarehouse({
      locationType: "STORE",
      storeId: "store-canal",
      warehouseId: "wh-canal-2",
      warehouses,
      stores,
    });
    expect(canalPicked.status).toBe("RESOLVED");
    expect(canalPicked.warehouseId).toBe("wh-canal-2");

    const unlinked = resolveEndpointWarehouse({
      locationType: "STORE",
      storeId: "store-unlinked",
      warehouseId: "",
      warehouses,
      stores,
    });
    expect(unlinked.status).toBe("NO_LINKED_WAREHOUSE");
    expect(unlinked.error).toMatch(/no active linked inventory warehouse/i);
  });

  it("blocks transfers where Warehouse and Store resolve to the same underlying warehouse", () => {
    const fromWh = resolveEndpointWarehouse({
      locationType: "WAREHOUSE",
      warehouseId: "wh-azam",
      storeId: "",
      warehouses,
      stores,
    });
    const toStore = resolveEndpointWarehouse({
      locationType: "STORE",
      warehouseId: "",
      storeId: "store-azam",
      warehouses,
      stores,
    });
    const validation = validateTransferEndpoints(fromWh, toStore, warehouses);
    expect(validation.valid).toBe(false);
    expect(validation.error).toMatch(/same underlying inventory warehouse/i);
  });

  it("excludes reserved stock from available sellable stock and filters transferable products by name/SKU/article/barcode", () => {
    const products = [
      {
        id: "p1",
        name: "Lawn 3Pc",
        sku: "LWN-01",
        articleCode: "ART-101",
        barcode: "998877",
        warehouses: [{ warehouseId: "wh-main", quantity: 10, reservedQuantity: 10, availableQuantity: 0 }],
      },
      {
        id: "p2",
        name: "Silk Kurta",
        sku: "SLK-02",
        articleCode: "ART-202",
        barcode: "112233",
        warehouses: [{ warehouseId: "wh-main", quantity: 12, reservedQuantity: 4, availableQuantity: 8 }],
      },
    ];

    expect(getAvailableSellableStockAtWarehouse(products[0], "wh-main")).toBe(0);
    expect(getAvailableSellableStockAtWarehouse(products[1], "wh-main")).toBe(8);

    // Fully reserved product p1 is excluded from transferable products
    expect(getTransferableProducts(products, "wh-main", "").map((p) => p.id)).toEqual(["p2"]);
    expect(getTransferableProducts(products, "wh-main", "112233").map((p) => p.id)).toEqual(["p2"]);
    expect(getTransferableProducts(products, "wh-main", "ART-202").map((p) => p.id)).toEqual(["p2"]);
  });

  it("formats location labels and matches both Warehouse and Store list filters", () => {
    expect(formatTransferLocationLabel("Main Warehouse", "WAREHOUSE")).toBe("Main Warehouse (Warehouse)");
    expect(formatTransferLocationLabel("Azam Market", "STORE")).toBe("Azam Market (Store)");

    const trf = { fromWarehouseId: "wh-main", fromStoreId: null, toWarehouseId: "wh-azam", toStoreId: "store-azam" };
    expect(matchesLocationFilter(trf, "WH:wh-main", "from")).toBe(true);
    expect(matchesLocationFilter(trf, "ST:store-azam", "to")).toBe(true);
    expect(matchesLocationFilter(trf, "ST:store-canal", "to")).toBe(false);
  });

  it("distinguishes independent warehouses from internal store inventory locations and permits Main Warehouse -> Store transfer", () => {
    const companyWarehouses = [
      { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null, isActive: true },
      { id: "wh-azam-int", name: "Azam Market Store Inventory", code: "STR-INV-ST-01", storeId: "store-azam", isActive: true },
    ];
    const companyStores = [{ id: "store-azam", name: "Azam Market", code: "ST-01", isActive: true }];

    expect(isInternalStoreLocation(companyWarehouses[0])).toBe(false);
    expect(isInternalStoreLocation(companyWarehouses[1])).toBe(true);
    expect(getIndependentWarehouses(companyWarehouses).map((w) => w.id)).toEqual(["wh-main"]);

    const fromRes = resolveEndpointWarehouse({
      locationType: "WAREHOUSE",
      warehouseId: "wh-main",
      storeId: "",
      warehouses: companyWarehouses,
      stores: companyStores,
    });
    const toRes = resolveEndpointWarehouse({
      locationType: "STORE",
      warehouseId: "",
      storeId: "store-azam",
      warehouses: companyWarehouses,
      stores: companyStores,
    });
    expect(toRes.status).toBe("RESOLVED");
    expect(toRes.warehouseId).toBe("wh-azam-int");
    expect(validateTransferEndpoints(fromRes, toRes, companyWarehouses).valid).toBe(true);
  });

  it("formats Asia/Karachi Date & Time accurately and resolves dispatched, draft, and legacy timestamps without using current time", () => {
    // 2026-12-13T11:35:20Z -> Asia/Karachi (UTC+5) = 13/12/2026 — 04:35:20 PM
    const fmt = formatKarachiDateTime("2026-12-13T11:35:20.000Z");
    expect(fmt.date).toBe("13/12/2026");
    expect(fmt.time).toBe("04:35:20 PM");
    expect(fmt.combined).toBe("13/12/2026 — 04:35:20 PM");

    // Empty / missing timestamp never returns current system time
    expect(formatKarachiDateTime(null).combined).toBe("—");

    // Dispatched transfer uses dispatchedAt, not draft createdAt
    const dispatched = resolveTransferTimestamp({
      status: "IN_TRANSIT",
      createdAt: "2026-12-12T06:00:00.000Z",
      dispatchedAt: "2026-12-13T11:35:20.000Z",
    });
    expect(dispatched.displayWithLabel).toBe("13/12/2026 — 04:35:20 PM");
    expect(dispatched.label).toBe("");

    // Draft transfer uses createdAt with Draft Created label
    const draft = resolveTransferTimestamp({
      status: "DRAFT",
      createdAt: "2026-12-13T05:10:05.000Z",
      dispatchedAt: null,
    });
    expect(draft.displayWithLabel).toBe("13/12/2026 — 10:10:05 AM (Draft Created)");
    expect(draft.label).toBe("Draft Created");

    // Historical record without dispatchedAt uses createdAt with Created label
    const legacy = resolveTransferTimestamp({
      status: "COMPLETED",
      createdAt: "2026-10-01T09:15:30.000Z",
      dispatchedAt: null,
    });
    expect(legacy.displayWithLabel).toBe("01/10/2026 — 02:15:30 PM (Created)");
    expect(legacy.label).toBe("Created");
  });

  it("filters stock transfers accurately in Asia/Karachi across all 7 date presets and formats DD/MM/YYYY labels", () => {
    // Reference "now": 2026-12-16 15:00:00 PKT (10:00:00Z)
    const refNow = new Date("2026-12-16T10:00:00.000Z");

    // 2026-12-15T20:00:00Z -> 2026-12-16 01:00:00 AM PKT (TODAY in Asia/Karachi!)
    const tTodayMidnightPkt = {
      status: "IN_TRANSIT",
      dispatchedAt: "2026-12-15T20:00:00.000Z",
      date: "16/12/2026",
    };
    const tYesterday = {
      status: "COMPLETED",
      dispatchedAt: "2026-12-15T08:00:00.000Z",
      date: "15/12/2026",
    };
    const tSixDaysAgo = {
      status: "COMPLETED",
      dispatchedAt: "2026-12-10T08:00:00.000Z",
      date: "10/12/2026",
    };
    const tEightDaysAgo = {
      status: "COMPLETED",
      dispatchedAt: "2026-12-08T08:00:00.000Z",
      date: "08/12/2026",
    };
    const tLastMonth = {
      status: "COMPLETED",
      dispatchedAt: "2026-11-28T08:00:00.000Z",
      date: "28/11/2026",
    };

    expect(getKarachiDateKey("2026-12-15T20:00:00.000Z")).toBe("2026-12-16");
    expect(formatDateKeyDDMMYYYY("2026-12-16")).toBe("16/12/2026");

    // ALL
    expect(matchesTransferDateFilter(tLastMonth, { preset: "ALL" }, refNow)).toBe(true);

    // TODAY (Asia/Karachi midnight boundary)
    expect(matchesTransferDateFilter(tTodayMidnightPkt, { preset: "TODAY" }, refNow)).toBe(true);
    expect(matchesTransferDateFilter(tYesterday, { preset: "TODAY" }, refNow)).toBe(false);

    // YESTERDAY
    expect(matchesTransferDateFilter(tYesterday, { preset: "YESTERDAY" }, refNow)).toBe(true);
    expect(matchesTransferDateFilter(tTodayMidnightPkt, { preset: "YESTERDAY" }, refNow)).toBe(false);

    // LAST_7_DAYS (Dec 10 through Dec 16 inclusive)
    expect(matchesTransferDateFilter(tTodayMidnightPkt, { preset: "LAST_7_DAYS" }, refNow)).toBe(true);
    expect(matchesTransferDateFilter(tSixDaysAgo, { preset: "LAST_7_DAYS" }, refNow)).toBe(true);
    expect(matchesTransferDateFilter(tEightDaysAgo, { preset: "LAST_7_DAYS" }, refNow)).toBe(false);

    // THIS_MONTH (December 2026)
    expect(matchesTransferDateFilter(tEightDaysAgo, { preset: "THIS_MONTH" }, refNow)).toBe(true);
    expect(matchesTransferDateFilter(tLastMonth, { preset: "THIS_MONTH" }, refNow)).toBe(false);

    // SPECIFIC_DATE
    expect(
      matchesTransferDateFilter(tSixDaysAgo, { preset: "SPECIFIC_DATE", specificDate: "2026-12-10" }, refNow)
    ).toBe(true);
    expect(
      matchesTransferDateFilter(tYesterday, { preset: "SPECIFIC_DATE", specificDate: "2026-12-10" }, refNow)
    ).toBe(false);

    // CUSTOM_RANGE (including inverted start/end normalization)
    expect(
      matchesTransferDateFilter(
        tSixDaysAgo,
        { preset: "CUSTOM_RANGE", startDate: "2026-12-15", endDate: "2026-12-09" },
        refNow
      )
    ).toBe(true);
    expect(
      matchesTransferDateFilter(
        tEightDaysAgo,
        { preset: "CUSTOM_RANGE", startDate: "2026-12-09", endDate: "2026-12-15" },
        refNow
      )
    ).toBe(false);

    // Label formatting in DD/MM/YYYY
    expect(formatDateFilterLabel({ preset: "ALL" })).toBe("Select Date");
    expect(formatDateFilterLabel({ preset: "TODAY" })).toBe("Today");
    expect(formatDateFilterLabel({ preset: "SPECIFIC_DATE", specificDate: "2026-12-16" })).toBe("16/12/2026");
    expect(
      formatDateFilterLabel({ preset: "CUSTOM_RANGE", startDate: "2026-12-10", endDate: "2026-12-16" })
    ).toBe("10/12/2026 - 16/12/2026");
  });

  it("renders search icon, Date Filter with all 7 presets, and exact single-row filter order in stockTransfer.jsx", () => {
    const filePath = path.resolve(__dirname, "stockTransfer.jsx");
    const source = fs.readFileSync(filePath, "utf-8");

    expect(source).toContain("ti ti-search stock-transfer-search-icon");
    expect(source).toContain("ti ti-calendar");
    expect(source).toContain('aria-label="Select Date"');
    expect(source).toContain("All Dates");
    expect(source).toContain("Today");
    expect(source).toContain("Yesterday");
    expect(source).toContain("Last 7 Days");
    expect(source).toContain("This Month");
    expect(source).toContain("Select Specific Date");
    expect(source).toContain("Custom Date Range");
    expect(source).toContain("Clear date filter");
    // Guard against stale dateFilter ReferenceError in Table props
    expect(source).not.toMatch(/\$\{dateFilter\}/);
    expect(source).toContain("${datePreset}|${specificDate}|${customStartDate}|${customEndDate}|${sortBy}");

    // Verify exact filter toolbar order: Search Bar | Date Filter | From Location | To Location | Sort By
    const searchIdx = source.indexOf("stock-transfer-search-wrap");
    const dateIdx = source.indexOf("stock-transfer-date-wrap");
    const fromIdx = source.indexOf('aria-label="Filter by From Location"');
    const toIdx = source.indexOf('aria-label="Filter by To Location"');
    const sortIdx = source.indexOf('aria-label="Sort stock transfers"');
    expect(searchIdx).toBeGreaterThan(0);
    expect(dateIdx).toBeGreaterThan(searchIdx);
    expect(fromIdx).toBeGreaterThan(dateIdx);
    expect(toIdx).toBeGreaterThan(fromIdx);
    expect(sortIdx).toBeGreaterThan(toIdx);
  });
});
