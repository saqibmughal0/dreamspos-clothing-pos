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
});
