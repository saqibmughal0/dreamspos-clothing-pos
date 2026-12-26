// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => React.createElement("div", { "data-testid": "footer" }),
}));

vi.mock("../../core/common/tooltip-content/tooltipIcons", () => ({
  default: ({ onPdf, onExcel }) =>
    React.createElement(
      "div",
      null,
      React.createElement("button", { type: "button", onClick: onPdf, "data-testid": "pdf-btn" }, "PDF"),
      React.createElement("button", { type: "button", onClick: onExcel, "data-testid": "excel-btn" }, "Excel")
    ),
}));

vi.mock("../../core/common/tooltip-content/refresh", () => ({
  default: ({ onClick }) => React.createElement("button", { type: "button", onClick }, "Refresh"),
}));

vi.mock("../../core/common/tooltip-content/collapes", () => ({
  default: () => React.createElement("span"),
}));

vi.mock("../../core/pagination/datatable", () => ({
  default: ({ dataSource }) =>
    React.createElement(
      "div",
      { "data-testid": "statement-rows" },
      (dataSource || []).map((r) => r.Reference_Number).join(",")
    ),
}));

const { mockExportPdf, mockExportExcel } = vi.hoisted(() => ({
  mockExportPdf: vi.fn(),
  mockExportExcel: vi.fn(),
}));

vi.mock("../../core/utils/productExport", () => ({
  exportAccountStatementToPdf: mockExportPdf,
  exportAccountStatementToExcel: mockExportExcel,
}));

import { apiClient } from "../../core/apiClient";
import Accountstatement from "./account-statement/accountstatement";

describe("Account Statement — Search, Category, Payment Status, Type, Date Filters & Exports", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    apiClient.get.mockImplementation(async (url, cfg) => {
      const { fromDate, toDate } = cfg?.params || {};
      const filterOptions = {
        categories: {
          transactions: ["Sales", "Transfer"],
          expenseCategories: ["Cotton", "Electricity", "Rent"],
          incomeCategories: [],
        },
      };
      if (fromDate === "2026-11-01" && toDate === "2026-11-02") {
        return { data: { success: true, data: { items: [], filterOptions } } };
      }
      return {
        data: {
          success: true,
          data: {
            filterOptions,
            items: [
              {
                id: "e-1",
                reference: "EXP-20261224-001",
                date: "2026-12-24T08:00:00.000Z",
                category: "Cotton",
                description: "Cotton rolls",
                amount: 1500,
                type: "DEBIT",
                paymentStatus: "PAID",
              },
            ],
          },
        },
      };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("Renders toolbar with Search, dynamic Categories, Payment Status, Type, From/To Date & Reset (NO Filter button), combines all filters, exports, and resets cleanly", async () => {
    const setVal = async (el, val) => {
      const proto =
        el instanceof window.HTMLSelectElement
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      await act(async () => {
        setter?.call(el, val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await act(async () => {
      root.render(React.createElement(Accountstatement));
    });

    const searchInput = container.querySelector("#stmt-search-input");
    const catSelect = container.querySelector("#stmt-category-filter");
    const paySelect = container.querySelector("#stmt-payment-status-filter");
    const typeSelect = container.querySelector("#stmt-type-filter");
    const fromInput = container.querySelector("#stmt-from-date");
    const toInput = container.querySelector("#stmt-to-date");
    const resetBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").trim() === "Reset"
    );
    const filterBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      (b.textContent || "").trim() === "Filter"
    );

    expect(searchInput).toBeTruthy();
    expect(searchInput.getAttribute("placeholder")).toBe("Search Reference / Category...");
    expect(catSelect.textContent).toContain("Cotton");
    expect(catSelect.textContent).toContain("Electricity");
    expect(paySelect.textContent).toContain("Paid");
    expect(paySelect.textContent).toContain("Unpaid / Due");
    expect(paySelect.textContent).toContain("Partially Paid");
    expect(typeSelect.textContent).toContain("Credit");
    expect(typeSelect.textContent).toContain("Debit");
    expect(filterBtn).toBeUndefined();
    expect(resetBtn).toBeTruthy();

    // Combine Category + Payment Status + Type + Date Range + Search
    await setVal(catSelect, "Cotton");
    await setVal(paySelect, "PAID");
    await setVal(typeSelect, "DEBIT");
    await setVal(fromInput, "2026-12-01");
    await setVal(toInput, "2026-12-31");
    await setVal(searchInput, "Cotton");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    expect(apiClient.get).toHaveBeenCalledWith("/finance/account-statement", {
      params: {
        search: "Cotton",
        category: "Cotton",
        paymentStatus: "PAID",
        type: "DEBIT",
        fromDate: "2026-12-01",
        toDate: "2026-12-31",
      },
    });

    // PDF & Excel export receive all active filters
    await act(async () => {
      container.querySelector('[data-testid="pdf-btn"]').click();
    });
    expect(mockExportPdf).toHaveBeenCalledWith(expect.any(Array), {
      fromDate: "2026-12-01",
      toDate: "2026-12-31",
      category: "Cotton",
      paymentStatus: "PAID",
      type: "DEBIT",
      search: "Cotton",
    });

    await act(async () => {
      container.querySelector('[data-testid="excel-btn"]').click();
    });
    expect(mockExportExcel).toHaveBeenCalledWith(expect.any(Array), {
      fromDate: "2026-12-01",
      toDate: "2026-12-31",
      category: "Cotton",
      paymentStatus: "PAID",
      type: "DEBIT",
      search: "Cotton",
    });

    // Invalid date range warning
    await setVal(fromInput, "2027-01-05");
    expect(container.textContent).toContain("From Date cannot be later than To Date");

    // Reset clears ALL filters
    await act(async () => {
      resetBtn.click();
    });
    expect(searchInput.value).toBe("");
    expect(catSelect.value).toBe("ALL");
    expect(paySelect.value).toBe("ALL");
    expect(typeSelect.value).toBe("ALL");
    expect(fromInput.value).toBe("");
    expect(toInput.value).toBe("");
  });
});
