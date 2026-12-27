// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockGet = vi.fn();

vi.mock("../../apiClient", () => ({
  apiClient: {
    get: (...args) => mockGet(...args),
    post: vi.fn(),
  },
}));

import AddSalesReturns from "./addsalesreturns";

describe("AddSalesReturns — Strict Restock Warehouse Isolation", () => {
  let container;
  let root;

  const sampleSale = {
    id: "sale-1",
    invoiceNumber: "SOI-20261227-2002",
    status: "COMPLETED",
    totalAmount: 5700,
    subtotal: 5700,
    taxAmount: 0,
    discountAmount: 0,
    createdAt: "2026-12-27T10:00:00.000Z",
    customer: null,
    items: [
      {
        id: "si-1",
        quantity: 1,
        unitPrice: 5700,
        totalPrice: 5700,
        product: { id: "p-1", name: "Cotton Kurta", sku: "SKU-01" },
      },
    ],
    returns: [],
  };

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockGet.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  const openAndSelectInvoice = async (ctxData) => {
    mockGet.mockImplementation(async (url) => {
      if (url === "/sales") return { data: { success: true, data: [sampleSale] } };
      if (url === "/sales/sale-1") return { data: { success: true, data: sampleSale } };
      if (url === "/sales/returns/context") return { data: { success: true, data: ctxData } };
      return { data: { success: true, data: [] } };
    });

    await act(async () => {
      root.render(<AddSalesReturns isOpen={true} onClose={() => {}} onSuccess={() => {}} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const saleSelect = container.querySelector("select.form-select");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
      setter?.call(saleSelect, "sale-1");
      saleSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it("1. Canal Point Cashier sees ONLY Canal Point Store Inventory (auto-selected & locked; zero Azam Market / Main Warehouse)", async () => {
    await openAndSelectInvoice({
      isUnrestricted: false,
      stores: [{ id: "st-canal", name: "Canal Point" }],
      warehouses: [{ id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" }],
      configError: null,
    });

    const whSelect = container.querySelector("#sr-restock-warehouse");
    expect(whSelect).not.toBeNull();
    expect(whSelect.disabled).toBe(true);
    expect(whSelect.value).toBe("wh-canal");
    expect(Array.from(whSelect.options).map((o) => o.textContent.trim())).toEqual([
      "Canal Point Store Inventory (STR-01)",
    ]);
  });

  it("2. Azam Market Cashier sees ONLY Azam Market Store Inventory (auto-selected & locked)", async () => {
    await openAndSelectInvoice({
      isUnrestricted: false,
      stores: [{ id: "st-azam", name: "Azam Market" }],
      warehouses: [{ id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-02", storeId: "st-azam" }],
      configError: null,
    });

    const whSelect = container.querySelector("#sr-restock-warehouse");
    expect(whSelect.disabled).toBe(true);
    expect(whSelect.value).toBe("wh-azam");
    expect(Array.from(whSelect.options).map((o) => o.textContent.trim())).toEqual([
      "Azam Market Store Inventory (STR-02)",
    ]);
  });

  it("3. Genuine Super Admin sees ALL active restock warehouses unlocked", async () => {
    await openAndSelectInvoice({
      isUnrestricted: true,
      stores: [
        { id: "st-canal", name: "Canal Point" },
        { id: "st-azam", name: "Azam Market" },
      ],
      warehouses: [
        { id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-02", storeId: "st-azam" },
        { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" },
        { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null },
      ],
      configError: null,
    });

    const whSelect = container.querySelector("#sr-restock-warehouse");
    expect(whSelect.disabled).toBe(false);
    expect(Array.from(whSelect.options).map((o) => o.value)).toEqual([
      "wh-azam",
      "wh-canal",
      "wh-main",
    ]);
  });
});
