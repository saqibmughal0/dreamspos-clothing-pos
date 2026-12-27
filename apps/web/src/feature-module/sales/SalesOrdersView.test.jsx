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
    put: vi.fn(),
    delete: vi.fn(),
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
    expect(container.querySelector('button[aria-label="Edit Sale"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Delete Sale"]')).not.toBeNull();
  });

  it("5. Normal Admin and Cashier CANNOT see Edit or Delete icons or Archived filter; Super Admin can open Edit and Archive modals for an already Voided sale", async () => {
    const voidedSale = {
      id: "sale-void-84",
      invoiceNumber: "ONL-20261228-3709-84",
      status: "VOIDED",
      paymentStatus: "PAID",
      totalAmount: 5700000,
      paidAmount: 5700000,
      dueAmount: 0,
      saleDate: "2026-12-28T05:00:00.000Z",
      createdAt: "2026-12-28T05:00:00.000Z",
      store: { id: "st-1", name: "Main Store" },
      customer: null,
      cashier: { name: "Saqib Mughal" },
      items: [],
      payments: [],
      returns: [],
      registerSession: null,
    };

    mockGet.mockImplementation(async (url) => {
      if (url === "/sales") return { data: { success: true, data: [voidedSale] } };
      return { data: { success: true, data: [] } };
    });

    // Normal Admin and Cashier must NOT see Edit or Delete icons or Archived option
    for (const role of ["ADMIN", "CASHIER", "STORE_MANAGER", "ACCOUNTANT"]) {
      localStorage.setItem(
        "user",
        JSON.stringify({ id: `u-${role}`, role, email: `${role.toLowerCase()}@pos.local`, storeId: "st-1" })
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
      expect(container.querySelector('button[aria-label="Edit Sale"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Delete Sale"]')).toBeNull();
      expect(container.textContent).not.toContain("Archived (Super Admin)");
    }

    // Genuine Super Admin sees Edit & Delete icons + Archived filter + modals for Voided sale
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

    expect(container.textContent).toContain("Archived (Super Admin)");
    const editBtn = container.querySelector('button[aria-label="Edit Sale"]');
    const deleteBtn = container.querySelector('button[aria-label="Delete Sale"]');
    expect(editBtn).not.toBeNull();
    expect(deleteBtn).not.toBeNull();

    // Open Edit modal on Voided sale
    await act(async () => {
      editBtn.click();
    });
    expect(container.textContent).toContain("Edit Sale — ONL-20261228-3709-84");
    expect(container.textContent).toContain("Create Replacement Sale");

    // Open Delete/Archive modal on Voided sale
    await act(async () => {
      deleteBtn.click();
    });
    expect(container.textContent).toContain("Archive Voided Sale");
    expect(container.textContent).toContain("Zero duplicate stock restoration or payment reversals");
  });

  it("6. Create Online Sale modal isolates Warehouse & Pricing Category for Canal Point Cashier, Azam Market Cashier, and Super Admin via /sales/create-context", async () => {
    const openModalWithContext = async (role, storeId, ctxData, pricingAccess) => {
      localStorage.setItem(
        "user",
        JSON.stringify({ id: `u-${role}`, role, email: `${role}@pos.local`, storeId })
      );
      mockGet.mockImplementation(async (url) => {
        if (url === "/sales") return { data: { success: true, data: [] } };
        if (url === "/sales/create-context") return { data: { success: true, data: ctxData } };
        if (url === "/settings/branch-pricing-access/effective") return { data: { success: true, data: pricingAccess } };
        if (url === "/products") return { data: { success: true, data: { items: [] } } };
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
      const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent.includes("Add Sales")
      );
      expect(addBtn).toBeTruthy();
      await act(async () => {
        addBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    // 1. Canal Point Cashier: ONLY Canal Point Store Inventory (locked), Super Wholesale (default) & Wholesale
    await openModalWithContext(
      "CASHIER",
      "st-canal",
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
    let whSelect = container.querySelector("#online-sale-warehouse");
    let pcSelect = container.querySelector("#online-sale-pricing-category");
    expect(whSelect.disabled).toBe(true);
    expect(Array.from(whSelect.options).map((o) => o.textContent)).toEqual(["Canal Point Store Inventory"]);
    expect(pcSelect.value).toBe("SUPER_WHOLESALE");
    expect(Array.from(pcSelect.options).map((o) => o.value)).toEqual(["SUPER_WHOLESALE", "WHOLESALE"]);

    // 2. Azam Market Cashier: ONLY Azam Market Store Inventory (locked), Wholesale & Retail / Walk-in (default)
    await openModalWithContext(
      "CASHIER",
      "st-azam",
      {
        isUnrestricted: false,
        stores: [{ id: "st-azam", name: "Azam Market" }],
        warehouses: [{ id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam" }],
        configError: null,
      },
      {
        featureEnabled: true,
        restricted: true,
        allowedCategories: ["WHOLESALE", "WALK_IN"],
        defaultCategory: "WALK_IN",
        availableCategories: [
          { code: "WHOLESALE", label: "Wholesale" },
          { code: "WALK_IN", label: "Retail / Walk-in" },
        ],
      }
    );
    whSelect = container.querySelector("#online-sale-warehouse");
    pcSelect = container.querySelector("#online-sale-pricing-category");
    expect(whSelect.disabled).toBe(true);
    expect(Array.from(whSelect.options).map((o) => o.textContent)).toEqual(["Azam Market Store Inventory"]);
    expect(pcSelect.value).toBe("WALK_IN");
    expect(Array.from(pcSelect.options).map((o) => o.value)).toEqual(["WHOLESALE", "WALK_IN"]);

    // 3. Genuine Super Admin: ALL active warehouses unlocked & all 3 pricing categories
    await openModalWithContext(
      "SUPER_ADMIN",
      null,
      {
        isUnrestricted: true,
        stores: [
          { id: "st-canal", name: "Canal Point" },
          { id: "st-azam", name: "Azam Market" },
        ],
        warehouses: [
          { id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam" },
          { id: "wh-canal", name: "Canal Point Store Inventory", storeId: "st-canal" },
          { id: "wh-main", name: "Main Warehouse", storeId: null },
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
    whSelect = container.querySelector("#online-sale-warehouse");
    pcSelect = container.querySelector("#online-sale-pricing-category");
    expect(whSelect.disabled).toBe(false);
    expect(Array.from(whSelect.options).map((o) => o.textContent)).toEqual([
      "Azam Market Store Inventory",
      "Canal Point Store Inventory",
      "Main Warehouse",
    ]);
    expect(Array.from(pcSelect.options).map((o) => o.value)).toEqual([
      "SUPER_WHOLESALE",
      "WHOLESALE",
      "WALK_IN",
    ]);
  });
});
