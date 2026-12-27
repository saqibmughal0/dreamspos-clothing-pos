// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => React.createElement("div"),
}));

vi.mock("../../core/modals/pos-modal/ThermalReceiptModal", () => ({
  ThermalReceiptModal: () => null,
}));

import { apiClient } from "../../core/apiClient";
import SalesOrders from "./salesOrders";

describe("SalesOrders — Date Range Filters, Reset Dates & Empty State", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    apiClient.get.mockImplementation(async (url, cfg) => {
      if (url === "/sales/orders") {
        const { fromDate, toDate } = cfg?.params || {};
        if (fromDate === "2026-11-01" && toDate === "2026-11-02") {
          return { data: { success: true, data: { items: [] } } };
        }
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: "so-1",
                  orderNumber: "SO-20261224-1001",
                  orderDate: "2026-12-24T08:00:00.000Z",
                  customerName: "Tariq Fabrics",
                  storeName: "Azam Market",
                  totalAmount: 4000,
                  advanceReceived: 1000,
                  invoicedAmount: 0,
                  status: "CONFIRMED",
                  items: [],
                },
              ],
            },
          },
        };
      }
      return { data: { success: true, data: { items: [] } } };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("Renders From/To Date & Reset Dates, queries /sales/orders with dates, keeps search/status on Reset Dates, and shows empty state", async () => {
    const setVal = async (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(el, val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await act(async () => {
      root.render(React.createElement(SalesOrders));
    });

    const searchInput = container.querySelector('input[placeholder="Search Order # / Customer"]');
    const fromInput = container.querySelector("#so-from-date");
    const toInput = container.querySelector("#so-to-date");
    expect(fromInput).toBeTruthy();
    expect(toInput).toBeTruthy();
    expect(container.textContent).toContain("SO-20261224-1001");

    await setVal(searchInput, "Tariq");
    await setVal(fromInput, "2026-12-24");
    await setVal(toInput, "2026-12-24");
    expect(apiClient.get).toHaveBeenCalledWith("/sales/orders", {
      params: { limit: 200, search: "Tariq", fromDate: "2026-12-24", toDate: "2026-12-24" },
    });

    // Invalid range warning
    await setVal(fromInput, "2026-12-26");
    expect(container.textContent).toContain("From Date cannot be later than To Date");

    // Empty date range
    await setVal(fromInput, "2026-11-01");
    await setVal(toInput, "2026-11-02");
    expect(container.textContent).toContain("No sales orders found for the selected filters");

    // Reset Dates clears ONLY fromDate & toDate, preserving search ("Tariq")
    const resetBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("Reset Dates")
    );
    await act(async () => {
      resetBtn.click();
    });
    expect(fromInput.value).toBe("");
    expect(toInput.value).toBe("");
    expect(searchInput.value).toBe("Tariq");
  });

  it("Isolates Branch, Fulfillment Warehouse (locked for single-branch users), and Pricing Category in Create Sales Order modal via /sales/create-context", async () => {
    const openCreateOrderModal = async (ctxData, pricingAccess) => {
      apiClient.get.mockImplementation(async (url) => {
        if (url === "/sales/orders") return { data: { success: true, data: { items: [] } } };
        if (url === "/sales/create-context") return { data: { success: true, data: ctxData } };
        if (url === "/settings/branch-pricing-access/effective") return { data: { success: true, data: pricingAccess } };
        if (url === "/customers") return { data: { success: true, data: [] } };
        if (url === "/products") return { data: { success: true, data: { items: [] } } };
        return { data: { success: true, data: { items: [] } } };
      });
      await act(async () => {
        root.render(React.createElement(SalesOrders));
        await Promise.resolve();
        await Promise.resolve();
      });
      const createBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        (b.textContent || "").includes("Create Sales Order")
      );
      expect(createBtn).toBeTruthy();
      await act(async () => {
        createBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    // 1. Canal Point Cashier: ONLY Canal Point (locked) & Canal Point Store Inventory (locked), Super Wholesale (default) & Wholesale
    await openCreateOrderModal(
      {
        isUnrestricted: false,
        stores: [{ id: "st-canal", name: "Canal Point" }],
        warehouses: [{ id: "wh-canal", name: "Canal Point Store Inventory", storeId: "st-canal" }],
        configError: null,
      },
      {
        featureEnabled: true,
        restricted: true,
        allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
        defaultCategory: "SUPER_WHOLESALE",
        availableCategories: [
          { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
          { code: "WHOLESALE", label: "Wholesale" },
        ],
      }
    );
    let br = container.querySelector("#so-create-branch");
    let wh = container.querySelector("#so-create-warehouse");
    let pc = container.querySelector("#so-create-pricing-category");
    expect(br.disabled).toBe(true);
    expect(Array.from(br.options).map((o) => o.textContent)).toEqual(["Canal Point"]);
    expect(wh.disabled).toBe(true);
    expect(Array.from(wh.options).map((o) => o.textContent)).toEqual(["Canal Point Store Inventory"]);
    expect(pc.value).toBe("SUPER_WHOLESALE");
    expect(Array.from(pc.options).map((o) => o.value)).toEqual(["SUPER_WHOLESALE", "WHOLESALE"]);

    // 2. Genuine Super Admin: ALL branches unlocked, eligible warehouses for selected branch (linked store + Main Warehouse), all 3 pricing categories
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await openCreateOrderModal(
      {
        isUnrestricted: true,
        stores: [
          { id: "st-canal", name: "Canal Point" },
          { id: "st-azam", name: "Azam Market" },
        ],
        warehouses: [
          { id: "wh-main", name: "Main Warehouse", storeId: null },
          { id: "wh-canal", name: "Canal Point Store Inventory", storeId: "st-canal" },
          { id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam" },
        ],
        configError: null,
      },
      {
        featureEnabled: true,
        restricted: false,
        allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"],
        defaultCategory: "WALK_IN",
        availableCategories: [
          { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
          { code: "WHOLESALE", label: "Wholesale" },
          { code: "WALK_IN", label: "Retail / Walk-in" },
        ],
      }
    );
    br = container.querySelector("#so-create-branch");
    wh = container.querySelector("#so-create-warehouse");
    pc = container.querySelector("#so-create-pricing-category");
    expect(br.disabled).toBe(false);
    expect(Array.from(br.options).map((o) => o.textContent)).toEqual(["Canal Point", "Azam Market"]);
    expect(wh.disabled).toBe(false);
    expect(Array.from(wh.options).map((o) => o.textContent)).toEqual([
      "Main Warehouse",
      "Canal Point Store Inventory",
    ]);
    expect(Array.from(pc.options).map((o) => o.value)).toEqual([
      "SUPER_WHOLESALE",
      "WHOLESALE",
      "WALK_IN",
    ]);
  });
});
