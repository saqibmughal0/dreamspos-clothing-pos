// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => React.createElement("div"),
}));

import { apiClient } from "../../core/apiClient";
import StockCount, { resolveStockCountLocationSelection } from "./stockCount";

describe("StockCount — Grouped Warehouse & Store Location Selection", () => {
  let container;
  let root;

  const warehouses = [
    { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null, isActive: true },
    { id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-INV-01", storeId: "st-azam", isActive: true, isInternalStoreLocation: true },
  ];
  const stores = [
    { id: "st-azam", name: "Azam Market", code: "ST-01", isActive: true },
    { id: "st-canal", name: "Canal Point", code: "ST-02", isActive: true },
  ];

  beforeEach(() => {
    window.localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN", email: "hmsaqibmughal@gmail.com" })
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    apiClient.get.mockImplementation(async (url) => {
      if (url === "/inventory/counts") {
        return {
          data: {
            data: {
              items: [
                {
                  id: "c-1",
                  auditNumber: "AUD-20261224-0001",
                  warehouseId: "wh-azam",
                  warehouseName: "Azam Market Store Inventory",
                  locationType: "STORE",
                  locationLabel: "Azam Market (Store)",
                  countType: "SELECTED",
                  status: "DRAFT",
                  createdAt: "2026-12-24T08:00:00.000Z",
                  items: [
                    {
                      id: "ci-1",
                      productId: "p-1",
                      articleCode: "ART-01",
                      productName: "Ladies Kurta",
                      unitName: "Pcs",
                      systemQty: 25,
                      physicalQty: 20,
                      shortageQty: 5,
                      excessQty: 0,
                      variance: -5,
                      remarks: "Initial draft",
                    },
                  ],
                },
                {
                  id: "c-2",
                  auditNumber: "AUD-20261224-0002",
                  warehouseId: "wh-main",
                  warehouseName: "Main Warehouse",
                  locationType: "WAREHOUSE",
                  locationLabel: "Main Warehouse (Warehouse)",
                  countType: "FULL",
                  status: "ADJUSTMENT_POSTED",
                  createdAt: "2026-12-24T09:00:00.000Z",
                  items: [
                    {
                      id: "ci-2",
                      productId: "p-1",
                      articleCode: "ART-01",
                      productName: "Ladies Kurta",
                      unitName: "Pcs",
                      systemQty: 1000,
                      physicalQty: 900,
                      shortageQty: 100,
                      excessQty: 0,
                      variance: -100,
                      remarks: "Posted audit",
                    },
                  ],
                },
              ],
            },
          },
        };
      }
      if (url === "/catalog/warehouses") return { data: { data: { items: warehouses } } };
      if (url === "/catalog/stores") return { data: { data: { items: stores } } };
      if (url === "/inventory/valuation") {
        return {
          data: {
            data: {
              items: [
                {
                  id: "p-1",
                  name: "Ladies Kurta",
                  articleCode: "ART-01",
                  sku: "SKU-01",
                  warehouses: [
                    { warehouseId: "wh-main", quantity: 100 },
                    { warehouseId: "wh-azam", quantity: 25 },
                  ],
                },
              ],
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

  it("1. resolveStockCountLocationSelection resolves Warehouse, linked Store, and flags unlinked Store", () => {
    const whRes = resolveStockCountLocationSelection("WH:wh-main", warehouses, stores);
    expect(whRes.status).toBe("RESOLVED");
    expect(whRes.locationType).toBe("WAREHOUSE");
    expect(whRes.warehouseId).toBe("wh-main");
    expect(whRes.label).toBe("Main Warehouse (Warehouse)");

    const stRes = resolveStockCountLocationSelection("ST:st-azam", warehouses, stores);
    expect(stRes.status).toBe("RESOLVED");
    expect(stRes.locationType).toBe("STORE");
    expect(stRes.storeId).toBe("st-azam");
    expect(stRes.warehouseId).toBe("wh-azam");
    expect(stRes.label).toBe("Azam Market (Store)");

    const unlinkedRes = resolveStockCountLocationSelection("ST:st-canal", warehouses, stores);
    expect(unlinkedRes.status).toBe("NO_LINKED_WAREHOUSE");
    expect(unlinkedRes.error).toMatch(/no active linked inventory warehouse/i);
  });

  it("2. Renders Location column in list and grouped Warehouses/Stores Location dropdown inside New Physical Stock Count modal", async () => {
    await act(async () => {
      root.render(React.createElement(StockCount));
    });

    expect(container.textContent).toContain("Location");
    expect(container.textContent).toContain("Azam Market (Store)");

    const newBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("New Stock Count")
    );
    expect(newBtn).toBeTruthy();

    await act(async () => {
      newBtn.click();
    });

    const locSelect = container.querySelector('select[aria-label="Location"]');
    expect(locSelect).toBeTruthy();
    const optgroups = Array.from(locSelect.querySelectorAll("optgroup")).map((g) => g.label);
    expect(optgroups).toEqual(["Warehouses", "Stores"]);
    expect(locSelect.textContent).toContain("Select Location");
    expect(locSelect.textContent).toContain("Main Warehouse (Warehouse)");
    expect(locSelect.textContent).toContain("Azam Market (Store)");
    expect(locSelect.textContent).toContain("Canal Point (Store)");
  });

  it("3. Renders Search bar on left, From Date | To Date | Reset on right (NO Filter button), auto-filters on typing & date change, and resets both", async () => {
    const setInputVal = async (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(el, val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await act(async () => {
      root.render(React.createElement(StockCount));
    });

    const searchInput = container.querySelector("#sc-search-input");
    const fromInput = container.querySelector("#sc-from-date");
    const toInput = container.querySelector("#sc-to-date");
    const filterBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").trim() === "Filter"
    );
    const resetBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").trim() === "Reset"
    );

    expect(searchInput).toBeTruthy();
    expect(searchInput.getAttribute("placeholder")).toBe("Search Audit Ref / Location...");
    expect(fromInput).toBeTruthy();
    expect(toInput).toBeTruthy();
    expect(filterBtn).toBeUndefined(); // NO Filter button!
    expect(resetBtn).toBeTruthy();

    // Auto-filter immediately on selecting dates (no Filter click needed!)
    await setInputVal(fromInput, "2026-12-25");
    await setInputVal(toInput, "2026-12-25");
    expect(apiClient.get).toHaveBeenCalledWith("/inventory/counts", {
      params: { limit: 200, fromDate: "2026-12-25", toDate: "2026-12-25" },
    });

    // Debounced auto-search combined with active date range
    await setInputVal(searchInput, "Azam");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(apiClient.get).toHaveBeenCalledWith("/inventory/counts", {
      params: { limit: 200, search: "Azam", fromDate: "2026-12-25", toDate: "2026-12-25" },
    });

    // Invalid range warning
    await setInputVal(fromInput, "2026-12-26");
    expect(container.textContent).toContain("From Date cannot be later than To Date");

    // Reset clears both search and dates
    await act(async () => {
      resetBtn.click();
    });
    expect(searchInput.value).toBe("");
    expect(fromInput.value).toBe("");
    expect(toInput.value).toBe("");
  });

  it("4. Shows Super Admin Edit icon for BOTH Draft and Completed/Posted stock counts, populates saved values, and hides Edit completely for non-Super-Admin roles", async () => {
    await act(async () => {
      root.render(React.createElement(StockCount));
    });

    // Genuine Super Admin sees 2 Edit buttons (one for DRAFT, one for ADJUSTMENT_POSTED)
    const editBtns = container.querySelectorAll('button[aria-label="Edit Stock Count"]');
    expect(editBtns.length).toBe(2);

    // Clicking Edit on Completed/Posted record opens correction modal with saved data & confirmation checkbox
    await act(async () => {
      editBtns[1].click();
    });
    expect(container.textContent).toContain("Correct Completed Stock Count — AUD-20261224-0002");
    expect(container.textContent).toContain("1000");
    expect(container.textContent).toContain("900");
    expect(container.querySelector("#sc-confirm-reconcile")).toBeTruthy();

    // Non-Super-Admin roles (ADMIN, CASHIER, INVENTORY, STORE_MANAGER, ACCOUNTANT) NEVER see Edit button
    for (const role of ["ADMIN", "CASHIER", "INVENTORY", "STORE_MANAGER", "ACCOUNTANT"]) {
      window.localStorage.setItem(
        "user",
        JSON.stringify({ id: `u-${role}`, role, email: `${role.toLowerCase()}@bilalofficial.com` })
      );
      await act(async () => {
        root.render(React.createElement(StockCount));
      });
      expect(container.querySelectorAll('button[aria-label="Edit Stock Count"]').length).toBe(0);
    }
  });
});
