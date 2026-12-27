// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockGet = vi.fn();

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: (...args) => mockGet(...args),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../../core/pagination/datatable", () => ({
  default: ({ columns, dataSource }) => {
    const actionCol = (columns || []).find((c) => c.key === "actions" || c.dataIndex === "actions");
    return (
      <div data-testid="module-table">
        {(dataSource || []).map((r) => (
          <div key={r.id || r.key}>
            <span>{r.reference || r.returnNumber}</span>
            {actionCol && actionCol.render ? actionCol.render(null, r) : null}
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock("../../core/common/tooltip-content/tooltipIcons", () => ({ default: () => null }));
vi.mock("../../core/common/tooltip-content/refresh", () => ({ default: () => null }));
vi.mock("../../core/common/tooltip-content/collapes", () => ({ default: () => null }));
vi.mock("../../core/common/footer/commonFooter", () => ({ default: () => null }));
vi.mock("../../core/modals/purchases/importpurchases", () => ({ default: () => null }));
vi.mock("../../core/modals/purchases/addpurchases", () => ({ default: () => null }));
vi.mock("../../core/modals/purchases/addpurchasereturn", () => ({ default: () => null }));
vi.mock("../../core/modals/sales/addsalesreturns", () => ({ default: () => null }));
vi.mock("../../core/utils/productExport", () => ({
  exportPurchasesToPdf: vi.fn(),
  exportPurchasesToExcel: vi.fn(),
  exportPurchaseReturnsToPdf: vi.fn(),
  exportPurchaseReturnsToExcel: vi.fn(),
  exportSalesReturnsToPdf: vi.fn(),
  exportSalesReturnsToExcel: vi.fn(),
}));

import SalesReturn from "../sales/salesreturn";
import PurchasesList from "./purchaseslist";
import PurchaseReturns from "./purchasereturns";

describe("Sales Return, Purchases & Purchase Return — Super Admin Exclusive Edit & Delete UI", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    mockGet.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
  });

  it("1. Sales Return: shows Edit & Delete icons ONLY for genuine Super Admin (hidden for ADMIN & CASHIER) and opens Edit & Delete modals", async () => {
    mockGet.mockImplementation(async (url) => {
      if (url === "/sales/returns") {
        return {
          data: {
            success: true,
            data: [
              {
                id: "sr-1",
                returnNumber: "RET-20261227-3428-79",
                status: "COMPLETED",
                refundAmount: 5700,
                refundMethod: "CASH",
                reason: "Size mismatch",
                createdAt: "2026-12-27T10:00:00.000Z",
                sale: { invoiceNumber: "SOI-20261227-2002", customer: null },
                items: [{ id: "sri-1", quantity: 1, product: { name: "Cotton Kurta" } }],
              },
            ],
          },
        };
      }
      return { data: { success: true, data: [] } };
    });

    for (const role of ["ADMIN", "CASHIER"]) {
      localStorage.setItem("user", JSON.stringify({ id: `u-${role}`, role }));
      await act(async () => {
        root.render(<MemoryRouter><SalesReturn /></MemoryRouter>);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Edit Sales Return"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Delete Sales Return"]')).toBeNull();
    }

    localStorage.setItem("user", JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN" }));
    await act(async () => {
      root.render(<MemoryRouter><SalesReturn /></MemoryRouter>);
      await Promise.resolve();
      await Promise.resolve();
    });
    const editBtn = container.querySelector('button[aria-label="Edit Sales Return"]');
    const delBtn = container.querySelector('button[aria-label="Delete Sales Return"]');
    expect(editBtn).not.toBeNull();
    expect(delBtn).not.toBeNull();

    await act(async () => { editBtn.click(); });
    expect(container.textContent).toContain("Edit Sales Return — RET-20261227-3428-79");

    await act(async () => { delBtn.click(); });
    expect(container.textContent).toContain("Reverse Completed Sales Return");
  });

  it("2. Purchases & Purchase Return: shows Edit & Delete icons ONLY for genuine Super Admin (hidden for ADMIN & CASHIER) and opens Edit modals", async () => {
    mockGet.mockImplementation(async (url) => {
      if (url === "/purchases") {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: "pur-1",
                  purchaseNumber: "PUR-1001",
                  reference: "PUR-1001",
                  status: "RECEIVED",
                  paymentStatus: "PAID",
                  totalAmount: 10000,
                  paidAmount: 10000,
                  supplierName: "Ali Suppliers",
                  supplier: { name: "Ali Suppliers" },
                  createdAt: "2026-12-27T10:00:00.000Z",
                },
              ],
            },
          },
        };
      }
      if (url === "/purchases/returns") {
        return {
          data: {
            success: true,
            data: {
              items: [
                {
                  id: "pr-1",
                  returnNumber: "PR-414951-27",
                  status: "COMPLETED",
                  refundAmount: 500,
                  supplierName: "Ali",
                  createdAt: "2026-12-27T10:00:00.000Z",
                },
              ],
            },
          },
        };
      }
      return { data: { success: true, data: { items: [] } } };
    });

    const flushDebounce = async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 250));
      });
    };

    // Non-Super-Admin hidden in PurchasesList & PurchaseReturns
    for (const role of ["ADMIN", "CASHIER"]) {
      localStorage.setItem("user", JSON.stringify({ id: `u-${role}`, role }));
      await act(async () => {
        root.render(<MemoryRouter><PurchasesList /></MemoryRouter>);
      });
      await flushDebounce();
      expect(container.querySelector('a[aria-label="Edit Purchase"]')).toBeNull();
      expect(container.querySelector('a[aria-label="Delete Purchase"]')).toBeNull();

      await act(async () => {
        root.render(<MemoryRouter><PurchaseReturns /></MemoryRouter>);
      });
      await flushDebounce();
      expect(container.querySelector('a[aria-label="Edit Purchase Return"]')).toBeNull();
      expect(container.querySelector('a[aria-label="Delete Purchase Return"]')).toBeNull();
    }

    // Super Admin sees Edit & Delete in PurchasesList
    localStorage.setItem("user", JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN" }));
    await act(async () => {
      root.render(<MemoryRouter><PurchasesList /></MemoryRouter>);
    });
    await flushDebounce();
    const editPur = container.querySelector('a[aria-label="Edit Purchase"]');
    const delPur = container.querySelector('a[aria-label="Delete Purchase"]');
    expect(editPur).not.toBeNull();
    expect(delPur).not.toBeNull();
    await act(async () => { editPur.click(); });
    expect(container.textContent).toContain("Edit Purchase — PUR-1001");

    // Super Admin sees Edit & Delete in PurchaseReturns
    await act(async () => {
      root.render(<MemoryRouter><PurchaseReturns /></MemoryRouter>);
    });
    await flushDebounce();
    const editPR = container.querySelector('a[aria-label="Edit Purchase Return"]');
    const delPR = container.querySelector('a[aria-label="Delete Purchase Return"]');
    expect(editPR).not.toBeNull();
    expect(delPR).not.toBeNull();
    await act(async () => { editPR.click(); });
    expect(container.textContent).toContain("Edit Purchase Return — PR-414951-27");
  });
});
