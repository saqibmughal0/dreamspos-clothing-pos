// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import SalesOrdersView from "./SalesOrdersView";

const mockGet = vi.fn();

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: (...args) => mockGet(...args),
    post: vi.fn(),
  },
}));

vi.mock("../../core/pagination/datatable", () => ({
  default: ({ columns, dataSource }) => {
    const actionCol = (columns || []).find((c) => c.key === "action" || c.dataIndex === "action");
    return (
      <div data-testid="sales-table">
        {(dataSource || []).map((r) => (
          <div key={r.id || r.key} data-row={r.reference}>
            <span>{r.reference}</span>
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
vi.mock("../../core/modals/pos-modal/ThermalReceiptModal", () => ({
  ThermalReceiptModal: () => null,
}));
vi.mock("../../core/utils/productExport", () => ({
  exportSalesToExcel: vi.fn(),
  exportSalesToPdf: vi.fn(),
}));

describe("SalesOrdersView — Accountant Access, Store Filter & Add Sales Button RBAC", () => {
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

  it("1. Company-wide Accountant (no storeId) sees empty state + All Stores filter and does NOT see Add Sales button", async () => {
    localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-acc", role: "ACCOUNTANT", email: "acct@pos.local", storeId: null })
    );

    mockGet.mockImplementation(async (url) => {
      if (url === "/sales") return { data: { success: true, data: [] } };
      if (url === "/catalog/stores") {
        return {
          data: {
            success: true,
            data: {
              items: [
                { id: "st-1", name: "Canal Point" },
                { id: "st-2", name: "Azam Market" },
              ],
            },
          },
        };
      }
      return { data: { success: true, data: [] } };
    });

    await act(async () => {
      root.render(
        <MemoryRouter>
          <SalesOrdersView channel="ALL" title="Sales List" subtitle="Manage All Branch Sales" />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = container.textContent || "";
    expect(text).toContain("No sales found");
    expect(text).toContain("Store: All Stores");
    expect(text).toContain("Canal Point");
    expect(text).toContain("Azam Market");
    expect(text).not.toContain("Add Sales");
    expect(text).not.toContain("New POS Sale");
    expect(text).not.toContain("assigned a store or cash register");
  });

  it("2. Branch-restricted Accountant (storeId set) does NOT see Add Sales button or All Stores selector", async () => {
    localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-acc-2", role: "ACCOUNTANT", email: "acct2@pos.local", storeId: "st-1" })
    );

    mockGet.mockResolvedValue({ data: { success: true, data: [] } });

    await act(async () => {
      root.render(
        <MemoryRouter>
          <SalesOrdersView channel="ALL" title="Sales List" subtitle="Manage All Branch Sales" />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = container.textContent || "";
    expect(text).toContain("No sales found");
    expect(text).not.toContain("Add Sales");
    expect(text).not.toContain("Store: All Stores");
  });

  it("3. Super Admin retains Add Sales button and All Stores selector", async () => {
    localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN", email: "hmsaqibmughal@gmail.com", storeId: null })
    );

    mockGet.mockImplementation(async (url) => {
      if (url === "/catalog/stores") {
        return { data: { success: true, data: { items: [{ id: "st-1", name: "Canal Point" }] } } };
      }
      return { data: { success: true, data: [] } };
    });

    await act(async () => {
      root.render(
        <MemoryRouter>
          <SalesOrdersView channel="ALL" title="Sales List" subtitle="Manage All Branch Sales" />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = container.textContent || "";
    expect(text).toContain("Add Sales");
    expect(text).toContain("Store: All Stores");
  });

  it("4. Accountant viewing a sale row sees View & Print actions ONLY — Edit and Delete/Void buttons are completely hidden; Super Admin retains Void action", async () => {
    const sampleSale = {
      id: "sale-100",
      invoiceNumber: "INV-2026-0100",
      status: "COMPLETED",
      paymentStatus: "PAID",
      totalAmount: 5000,
      paidAmount: 5000,
      dueAmount: 0,
      createdAt: new Date().toISOString(),
      store: { id: "st-1", name: "Canal Point" },
      customer: { id: "c-1", name: "Ali Fabrics" },
      cashier: { name: "Cashier 1" },
      returns: [],
      registerSession: { status: "OPEN", register: { terminalId: "REG-01" } },
    };

    // Accountant view
    localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-acc", role: "ACCOUNTANT", email: "acct@pos.local", storeId: null })
    );
    mockGet.mockImplementation(async (url) => {
      if (url === "/sales") return { data: { success: true, data: [sampleSale] } };
      return { data: { success: true, data: [] } };
    });

    await act(async () => {
      root.render(
        <MemoryRouter>
          <SalesOrdersView channel="ALL" title="Sales List" subtitle="Manage All Branch Sales" />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('button[title="Sale Details"]')).not.toBeNull();
    expect(container.querySelector('button[title="Print Thermal Receipt"]')).not.toBeNull();
    expect(container.querySelector('button[title="Void / Cancel Sale"]')).toBeNull();
    expect(container.querySelector('button[title="Edit Sale"]')).toBeNull();
    expect(container.querySelector('button[title="Delete Sale"]')).toBeNull();

    // Super Admin view retains Void / Cancel Sale button
    localStorage.setItem(
      "user",
      JSON.stringify({ id: "u-sa", role: "SUPER_ADMIN", email: "hmsaqibmughal@gmail.com", storeId: null })
    );

    await act(async () => {
      root.render(
        <MemoryRouter>
          <SalesOrdersView channel="ALL" title="Sales List" subtitle="Manage All Branch Sales" />
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('button[title="Sale Details"]')).not.toBeNull();
    expect(container.querySelector('button[title="Print Thermal Receipt"]')).not.toBeNull();
    expect(container.querySelector('button[title="Void / Cancel Sale"]')).not.toBeNull();
  });
});
