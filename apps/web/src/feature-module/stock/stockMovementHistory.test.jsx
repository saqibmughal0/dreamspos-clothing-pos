// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
  },
  fetchBusinessSettings: vi.fn().mockResolvedValue({
    name: "M. BILAL COLLECTIONS",
    address: "Azam Market, Lahore",
    phone: "+92 300 0000000",
    email: "info@bilalofficial.com",
  }),
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => React.createElement("div", { "data-testid": "footer" }),
}));

import { apiClient } from "../../core/apiClient";
import StockMovementHistory, {
  buildStockMovementSlipHtml,
  formatSummaryMetricByUnit,
  getMovementTypeBadgeMeta,
} from "./stockMovementHistory";

describe("StockMovementHistory — Professional Ledger UI, Summary Cards, Details Modal & Read-Only Safety", () => {
  let container;
  let root;

  beforeEach(() => {
    window.localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN", email: "hmsaqibmughal@gmail.com" })
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    apiClient.get.mockImplementation(async (url) => {
      if (url === "/catalog/warehouses") {
        return {
          data: {
            data: {
              items: [
                { id: "wh-1", name: "Main Warehouse", code: "WH-01", storeId: null, isActive: true },
                { id: "wh-2", name: "Azam Market Store Inventory", code: "STR-INV-01", storeId: "st-1", isActive: true, isInternalStoreLocation: true },
              ],
            },
          },
        };
      }
      if (url === "/catalog/stores") {
        return {
          data: {
            data: {
              items: [{ id: "st-1", name: "Azam Market", code: "ST-01", isActive: true }],
            },
          },
        };
      }
      if (url === "/inventory/movements/history") {
        return {
          data: {
            data: {
              items: [
                {
                  id: "mv-100",
                  productId: "p-1",
                  articleCode: "ART-01",
                  productName: "Ladies Kurta",
                  productSku: "SKU-01",
                  unitName: "Pcs",
                  warehouseId: "wh-2",
                  warehouseName: "Azam Market Store Inventory",
                  locationType: "STORE",
                  locationName: "Azam Market",
                  locationLabel: "Azam Market (Store)",
                  type: "TRANSFER_RECEIVE",
                  quantity: 50,
                  stockIn: 50,
                  stockOut: 0,
                  previousQuantity: null,
                  resultingQuantity: null,
                  stockBucket: "SELLABLE",
                  referenceType: "STOCK_TRANSFER",
                  referenceId: "ST-20261224-0001",
                  performedBy: null,
                  notes: "",
                  createdAt: "2026-12-24T08:00:00.000Z",
                },
              ],
              summary: {
                totalMovements: 1,
                byUnit: [{ unitName: "Pcs", totalIn: 50, totalOut: 0, netMovement: 50 }],
                hasInternalTransfers: true,
              },
              meta: { total: 1, page: 1, limit: 25, totalPages: 1 },
            },
          },
        };
      }
      return { data: { data: { items: [] } } };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("1. Maps movement types to subtle badge styles and formats unit-grouped metrics cleanly", () => {
    expect(getMovementTypeBadgeMeta("ADJUSTMENT_ADD").label).toBe("Adjustment Add");
    expect(getMovementTypeBadgeMeta("TRANSFER_DISPATCH").label).toBe("Transfer Dispatch");
    expect(getMovementTypeBadgeMeta("TRANSFER_RECEIVE").label).toBe("Transfer Receive");
    expect(getMovementTypeBadgeMeta("STOCK_AUDIT").label).toBe("Stock Audit");

    const grouped = [
      { unitName: "Pcs", totalIn: 100, totalOut: 25, netMovement: 75 },
      { unitName: "Meters", totalIn: 10, totalOut: 15, netMovement: -5 },
    ];
    expect(formatSummaryMetricByUnit(grouped, "totalIn")).toBe("100 Pcs • 10 Meters");
    expect(formatSummaryMetricByUnit(grouped, "netMovement", { signed: true })).toBe("+75 Pcs • -5 Meters");
  });

  it("2. Renders 4 summary cards, separate CSV/Excel/PDF icon buttons (no dropdown), responsive filter bar, circular pagination icons, side-by-side View/Print buttons, and Details modal with Not Recorded fallbacks", async () => {
    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(StockMovementHistory))
      );
    });

    const text = container.textContent || "";
    expect(text).toContain("Stock Movement History");
    expect(text).toContain("Total Movements");
    expect(text).toContain("Total Stock In");
    expect(text).toContain("Total Stock Out");
    expect(text).toContain("Net Movement");
    expect(text).toContain("50 Pcs");
    expect(text).toContain("+50 Pcs");

    // 1. Export button + 3 separate icon buttons (NO dropdown menu)
    expect(container.querySelector(".dropdown-menu")).toBeNull();
    expect(container.querySelector('button[aria-label="Export CSV"][title="Export CSV"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Export Excel"][title="Export Excel"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Export PDF"][title="Export PDF"]')).toBeTruthy();
    const orangeExportBtn = Array.from(container.querySelectorAll("button.btn-primary")).find(
      (btn) => btn.textContent?.includes("Export")
    );
    expect(orangeExportBtn).toBeTruthy();
    expect(orangeExportBtn.getAttribute("title")).toBe("Export CSV");

    // 2. Responsive Flexbox filter bar with grouped Location, dates, Refresh and Reset
    expect(container.querySelector(".smh-filter-bar")).toBeTruthy();
    const locSelect = container.querySelector('select[aria-label="Filter by Location"]');
    expect(locSelect).toBeTruthy();
    expect(locSelect.textContent).toContain("All Locations");
    expect(locSelect.textContent).toContain("Main Warehouse (Warehouse)");
    expect(locSelect.textContent).toContain("Azam Market (Store)");
    expect(container.querySelector('input[aria-label="From Date"]')).toBeTruthy();
    expect(container.querySelector('input[aria-label="To Date"]')).toBeTruthy();
    expect(container.querySelector('button[title="Refresh"]')).toBeTruthy();
    expect(container.querySelector('button[title="Reset Filters"]')).toBeTruthy();

    // 3. Circular icon-only pagination buttons (no "Previous" / "Next" text labels)
    const prevBtn = container.querySelector('button[aria-label="Previous Page"][title="Previous Page"]');
    const nextBtn = container.querySelector('button[aria-label="Next Page"][title="Next Page"]');
    expect(prevBtn).toBeTruthy();
    expect(nextBtn).toBeTruthy();
    expect(prevBtn.className).toContain("smh-page-circle-btn");
    expect(nextBtn.className).toContain("smh-page-circle-btn");
    expect(prevBtn.textContent.trim()).toBe("");
    expect(nextBtn.textContent.trim()).toBe("");

    // 4. Genuine Super Admin sees all 4 action icons: View, Print, Edit, Delete
    const viewBtn = container.querySelector('button[aria-label="View Details"][title="View Details"]');
    const printBtn = container.querySelector('button[aria-label="Print Details"][title="Print Details"]');
    const editBtn = container.querySelector('button[aria-label="Edit Movement"]');
    const deleteBtn = container.querySelector('button[aria-label="Delete Movement"]');
    expect(viewBtn).toBeTruthy();
    expect(printBtn).toBeTruthy();
    expect(editBtn).toBeTruthy();
    expect(deleteBtn).toBeTruthy();

    // Open View Details modal -> verify "Not Recorded" for missing historical fields
    await act(async () => {
      viewBtn.click();
    });
    const modalText = container.textContent || "";
    expect(modalText).toContain("Stock Movement Details");
    expect(modalText).toContain("Not Recorded");
    expect(modalText).toContain("View Stock Transfers");
  });

  it("2b. Hides Edit and Delete actions completely for non-Super-Admin roles (ADMIN, CASHIER, INVENTORY)", async () => {
    for (const role of ["ADMIN", "CASHIER", "INVENTORY"]) {
      window.localStorage.setItem(
        "user",
        JSON.stringify({ id: `u-${role}`, role, email: `${role.toLowerCase()}@bilalofficial.com` })
      );
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(StockMovementHistory)
          )
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(container.querySelector('button[aria-label="View Details"]')).toBeTruthy();
      expect(container.querySelector('button[aria-label="Print Details"]')).toBeTruthy();
      expect(container.querySelector('button[aria-label="Edit Movement"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Delete Movement"]')).toBeNull();
    }
  });

  it("3. Builds a branded A4 Stock Movement Slip HTML with all required fields, Not Recorded fallbacks, and NO developer attribution footer", () => {
    const html = buildStockMovementSlipHtml(
      {
        id: "mv-100",
        articleCode: "ART-01",
        productName: "Ladies Kurta",
        productSku: "SKU-01",
        unitName: "Pcs",
        locationType: "STORE",
        locationName: "Azam Market",
        type: "TRANSFER_RECEIVE",
        stockIn: 50,
        stockOut: 0,
        previousQuantity: null,
        resultingQuantity: null,
        stockBucket: "SELLABLE",
        referenceType: "STOCK_TRANSFER",
        referenceId: "ST-20261224-0001",
        performedBy: null,
        notes: "",
        createdAt: "2026-12-24T08:00:00.000Z",
      },
      {
        companyName: "M. BILAL COLLECTIONS",
        address: "Azam Market, Lahore",
      }
    );

    expect(html).toContain("Stock Movement Slip");
    expect(html).toContain("M. Bilal Collection");
    expect(html).toContain("mv-100");
    expect(html).toContain("ART-01");
    expect(html).toContain("Ladies Kurta");
    expect(html).toContain("SKU-01");
    expect(html).toContain("Azam Market");
    expect(html).toContain("Store");
    expect(html).toContain("Transfer Receive");
    expect(html).toContain("SELLABLE");
    expect(html).toContain("ST-20261224-0001");
    expect(html).toContain("+50 Pcs");
    expect(html).toContain("Not Recorded");
    expect(html).not.toContain("Blank Slate Technology");
    expect(html).not.toContain("slip-footer");
  });
});
