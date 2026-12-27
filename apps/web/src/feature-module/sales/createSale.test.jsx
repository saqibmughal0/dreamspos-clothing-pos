// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getKarachiTodayIsoDate,
  formatIsoToDDMMYYYY,
  validateSaleDateSelection,
} from "./saleDateHelpers";
import { canBackdateSales } from "../../core/utils/rbac";
import CreateSale, { resolveCreateSaleProductRate } from "./createSale";
import { apiClient } from "../../core/apiClient";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: { success: true, data: { items: [] } } }),
    post: vi.fn(),
  },
}));

vi.mock("../../core/common/footer/commonFooter", () => ({
  default: () => <div data-testid="footer" />,
}));

vi.mock("../../core/modals/pos-modal/ThermalReceiptModal", () => ({
  ThermalReceiptModal: () => null,
}));

describe("Create Sale — Sale Date helpers, RBAC & UI", () => {
  const FIXED_NOW = new Date("2026-12-27T17:00:00.000Z"); // 2026-12-27 22:00 PKT

  it("defaults to Asia/Karachi today and formats as DD/MM/YYYY", () => {
    const today = getKarachiTodayIsoDate(FIXED_NOW);
    expect(today).toBe("2026-12-27");
    expect(formatIsoToDDMMYYYY(today)).toBe("27/12/2026");
  });

  it("enforces role-based backdating permissions in rbac helper", () => {
    expect(canBackdateSales({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canBackdateSales({ role: "ADMIN" })).toBe(true);
    expect(canBackdateSales({ role: "STORE_MANAGER" })).toBe(true);
    expect(canBackdateSales({ role: "CASHIER" })).toBe(false);
    expect(canBackdateSales({ role: "CASHIER", canBackdateSales: true })).toBe(true);
    expect(canBackdateSales({ role: "CASHIER", permissions: ["sales.backdate"] })).toBe(true);
  });

  it("validates today, previous dates, and rejects future dates", () => {
    expect(validateSaleDateSelection("2026-12-27", { allowBackdate: false, now: FIXED_NOW }).valid).toBe(true);
    expect(validateSaleDateSelection("2026-12-28", { allowBackdate: true, now: FIXED_NOW }).valid).toBe(false);
    expect(validateSaleDateSelection("2026-12-20", { allowBackdate: false, now: FIXED_NOW }).valid).toBe(false);
    expect(validateSaleDateSelection("2026-12-20", { allowBackdate: true, now: FIXED_NOW }).valid).toBe(true);
  });

  it("renders Sale Date field directly after Sales Channel in Create Sale top section", () => {
    const html = renderToStaticMarkup(<CreateSale />);
    const channelIdx = html.indexOf("Sales Channel");
    const saleDateIdx = html.indexOf("Sale Date *");
    expect(channelIdx).toBeGreaterThan(-1);
    expect(saleDateIdx).toBeGreaterThan(channelIdx);
    expect(html).toContain('id="create-sale-date"');
    expect(html).toContain('id="create-sale-pricing-category"');
  });

  it("resolves product tier rates accurately for Super Wholesale, Wholesale, and Retail / Walk-in", () => {
    const prod = {
      id: "p-1",
      superWholesalePrice: 4200,
      wholesalePrice: 4500,
      sellingPrice: 7500,
    };
    expect(resolveCreateSaleProductRate(prod, "SUPER_WHOLESALE")).toBe(4200);
    expect(resolveCreateSaleProductRate(prod, "WHOLESALE")).toBe(4500);
    expect(resolveCreateSaleProductRate(prod, "WALK_IN")).toBe(7500);
  });

  it("dynamically renders authorized Branches, Warehouses (locked for single-branch users) and Pricing Categories (Canal Point vs Azam Market vs Super Admin)", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const mockBranchConfig = (config) => {
      apiClient.get.mockImplementation(async (url) => {
        if (url === "/sales/create-context") {
          return {
            data: {
              success: true,
              data: {
                isUnrestricted: Boolean(config.isUnrestricted),
                stores: config.stores,
                warehouses: config.warehouses,
                configError: null,
              },
            },
          };
        }
        if (url === "/customers") return { data: { success: true, data: [] } };
        if (url === "/products") return { data: { success: true, data: { items: [] } } };
        if (url === "/users/me") return { data: { success: true, data: { id: "u-1", role: config.role } } };
        if (url === "/settings/branch-pricing-access/effective") {
          return { data: { success: true, data: config.access } };
        }
        return { data: { success: true, data: {} } };
      });
    };

    try {
      // 1. Canal Point Cashier: ONLY Canal Point (locked) & Canal Point Store Inventory (locked), Super Wholesale (default) & Wholesale
      mockBranchConfig({
        isUnrestricted: false,
        stores: [{ id: "st-01", name: "Canal Point" }],
        warehouses: [{ id: "wh-01", name: "Canal Point Store Inventory", storeId: "st-01" }],
        role: "CASHIER",
        access: {
          featureEnabled: true,
          restricted: true,
          allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
          defaultCategory: "SUPER_WHOLESALE",
          availableCategories: [
            { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
            { code: "WHOLESALE", label: "Wholesale" },
          ],
        },
      });
      await act(async () => {
        root.render(<CreateSale />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const branchEl1 = container.querySelector("#create-sale-branch");
      const whEl1 = container.querySelector("#create-sale-warehouse");
      const selectEl1 = container.querySelector("#create-sale-pricing-category");
      expect(branchEl1.disabled).toBe(true);
      expect(Array.from(branchEl1.options).map((o) => o.textContent)).toEqual(["Canal Point"]);
      expect(whEl1.disabled).toBe(true);
      expect(Array.from(whEl1.options).map((o) => o.textContent)).toEqual(["Canal Point Store Inventory"]);
      expect(selectEl1.value).toBe("SUPER_WHOLESALE");
      expect(Array.from(selectEl1.options).map((o) => o.value)).toEqual(["SUPER_WHOLESALE", "WHOLESALE"]);

      // 2. Azam Market Cashier: ONLY Azam Market (locked) & Azam Market Store Inventory (locked), Wholesale & Retail / Walk-in (default)
      await act(async () => { root.unmount(); });
      const root2 = createRoot(container);
      mockBranchConfig({
        isUnrestricted: false,
        stores: [{ id: "st-02", name: "Azam Market" }],
        warehouses: [{ id: "wh-02", name: "Azam Market Store Inventory", storeId: "st-02" }],
        role: "CASHIER",
        access: {
          featureEnabled: true,
          restricted: true,
          allowedCategories: ["WHOLESALE", "WALK_IN"],
          defaultCategory: "WALK_IN",
          availableCategories: [
            { code: "WHOLESALE", label: "Wholesale" },
            { code: "WALK_IN", label: "Retail / Walk-in" },
          ],
        },
      });
      await act(async () => {
        root2.render(<CreateSale />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const branchEl2 = container.querySelector("#create-sale-branch");
      const whEl2 = container.querySelector("#create-sale-warehouse");
      const selectEl2 = container.querySelector("#create-sale-pricing-category");
      expect(branchEl2.disabled).toBe(true);
      expect(Array.from(branchEl2.options).map((o) => o.textContent)).toEqual(["Azam Market"]);
      expect(whEl2.disabled).toBe(true);
      expect(Array.from(whEl2.options).map((o) => o.textContent)).toEqual(["Azam Market Store Inventory"]);
      expect(selectEl2.value).toBe("WALK_IN");
      expect(Array.from(selectEl2.options).map((o) => o.value)).toEqual(["WHOLESALE", "WALK_IN"]);

      // 3. Genuine Super Admin: ALL branches unlocked, eligible warehouses (linked store + Main Warehouse), and all 3 pricing categories
      await act(async () => { root2.unmount(); });
      const root3 = createRoot(container);
      mockBranchConfig({
        isUnrestricted: true,
        stores: [
          { id: "st-01", name: "Canal Point" },
          { id: "st-02", name: "Azam Market" },
        ],
        warehouses: [
          { id: "wh-main", name: "Main Warehouse", storeId: null },
          { id: "wh-01", name: "Canal Point Store Inventory", storeId: "st-01" },
          { id: "wh-02", name: "Azam Market Store Inventory", storeId: "st-02" },
        ],
        role: "SUPER_ADMIN",
        access: {
          featureEnabled: true,
          restricted: false,
          allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"],
          defaultCategory: "WALK_IN",
          availableCategories: [
            { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
            { code: "WHOLESALE", label: "Wholesale" },
            { code: "WALK_IN", label: "Retail / Walk-in" },
          ],
        },
      });
      await act(async () => {
        root3.render(<CreateSale />);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const branchEl3 = container.querySelector("#create-sale-branch");
      const whEl3 = container.querySelector("#create-sale-warehouse");
      const selectEl3 = container.querySelector("#create-sale-pricing-category");
      expect(branchEl3.disabled).toBe(false);
      expect(Array.from(branchEl3.options).map((o) => o.textContent)).toEqual(["Canal Point", "Azam Market"]);
      expect(whEl3.disabled).toBe(false);
      // For Canal Point selected, Super Admin sees Main Warehouse + Canal Point Store Inventory (NOT Azam Market Store Inventory!)
      expect(Array.from(whEl3.options).map((o) => o.textContent)).toEqual([
        "Main Warehouse",
        "Canal Point Store Inventory",
      ]);
      expect(Array.from(selectEl3.options).map((o) => o.value)).toEqual([
        "SUPER_WHOLESALE",
        "WHOLESALE",
        "WALK_IN",
      ]);

      await act(async () => { root3.unmount(); });
    } finally {
      container.remove();
    }
  });
});
