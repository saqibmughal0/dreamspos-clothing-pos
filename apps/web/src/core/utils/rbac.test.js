import { describe, it, expect } from "vitest";
import { SidebarData } from "../json/siderbar_data";
import {
  canDeleteOperationalRecords,
  canDeleteOrVoidSales,
  canEditOperationalRecords,
  canEditSales,
  filterSidebarDataForRole,
  isRouteAllowedForRole,
} from "./rbac";

function collectLinks(sections) {
  const links = [];
  const walk = (items) => {
    for (const item of items || []) {
      if (item.link && item.link !== "#") links.push(item.link);
      if (item.submenuItems) walk(item.submenuItems);
    }
  };
  for (const s of sections) walk(s.submenuItems);
  return links;
}

describe("Frontend Cashier Role RBAC — Sidebar, Route Guards & Action Visibility", () => {
  it("1. Shows ONLY approved modules and items in Sidebar for CASHIER", () => {
    const filtered = filterSidebarDataForRole(SidebarData, "CASHIER");
    const sectionLabels = filtered.map((s) => s.label);
    const links = collectLinks(filtered);

    expect(sectionLabels).toEqual([
      "Main",
      "Stock",
      "Sales",
      "Finance & Accounts",
      "People",
      "HRM",
      "Reports",
      "Settings",
    ]);
    expect(sectionLabels).not.toContain("Version Control");
    expect(links).not.toContain("/version-control");
    expect(links).not.toContain("/version-control/releases");
    expect(links).not.toContain("/version-control/whats-new");
    expect(links).not.toContain("/version-control/backups");
    expect(links).not.toContain("/version-control/factory-reset");

    // Restricted sections completely hidden
    expect(sectionLabels).not.toContain("Inventory");
    expect(sectionLabels).not.toContain("Purchases");
    expect(sectionLabels).not.toContain("User Management");

    // Settings section for CASHIER contains ONLY Invoice Settings (no other Settings items)
    const settingsSection = filtered.find((s) => s.label === "Settings");
    const settingsLinks = collectLinks([settingsSection]);
    expect(settingsLinks).toEqual(["/invoice-settings"]);

    // Approved items present
    expect(links).toContain("/index");
    expect(links).toContain("/manage-stocks");
    expect(links).toContain("/stock-transfer");
    expect(links).toContain("/stock-receiving");
    expect(links).toContain("/pos");
    expect(links).toContain("/sales-list");
    expect(links).toContain("/create-sale");
    expect(links).toContain("/quotation-list");
    expect(links).toContain("/cash-register-shifts");
    expect(links).toContain("/expense-list");
    expect(links).toContain("/expense-category");
    expect(links).toContain("/customers");
    expect(links).toContain("/customer-credit?tab=receivables");
    expect(links).not.toContain("/customer-credit");
    expect(links).toContain("/employees-grid");
    expect(links).toContain("/department-grid");
    expect(links).toContain("/designation");
    expect(links).toContain("/shift");
    expect(links).toContain("/attendance-employee");
    expect(links).toContain("/leaves-employee");
    expect(links).toContain("/holidays");
    expect(links).toContain("/sales-report");
    expect(links).toContain("/expense-report");

    // Restricted items hidden
    expect(links).not.toContain("/product-list");
    expect(links).not.toContain("/purchase-list");
    expect(links).not.toContain("/income");
    expect(links).not.toContain("/balance-sheet");
    expect(links).not.toContain("/trial-balance");
    expect(links).not.toContain("/cash-flow");
    expect(links).not.toContain("/billers");
    expect(links).not.toContain("/suppliers");
    expect(links).not.toContain("/store-list");
    expect(links).not.toContain("/warehouse");
    expect(links).not.toContain("/payslip");
    expect(links).not.toContain("/leaves-admin");
    expect(links).not.toContain("/attendance-admin");
    expect(links).not.toContain("/income-report");
    expect(links).not.toContain("/tax-report");
    expect(links).not.toContain("/profit-loss-report");
    expect(links).not.toContain("/annual-report");
  });

  it("2. Enforces default-deny direct URL protection for CASHIER", () => {
    expect(isRouteAllowedForRole("/pos", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/index", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/expense-list", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/customers/cust-123", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/invoice-settings", "CASHIER")).toBe(true);

    // Other Settings routes remain strictly blocked for CASHIER
    expect(isRouteAllowedForRole("/pos-settings", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/printer-settings", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/security-settings", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/localization-settings", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/profile", "CASHIER")).toBe(false);

    expect(isRouteAllowedForRole("/product-list", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/purchase-list", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/suppliers", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/billers", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/store-list", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/warehouse", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/users", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/roles-permissions", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/company-settings", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/balance-sheet", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/payroll-list", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/leaves-admin", "CASHIER")).toBe(false);
    expect(isRouteAllowedForRole("/profit-loss-report", "CASHIER")).toBe(false);
  });

  it("3. Hides Edit & Delete for CASHIER while preserving ADMIN & SUPER_ADMIN", () => {
    expect(canEditOperationalRecords({ role: "CASHIER" })).toBe(false);
    expect(canDeleteOperationalRecords({ role: "CASHIER" })).toBe(false);

    expect(canEditOperationalRecords({ role: "ADMIN" })).toBe(true);
    expect(canDeleteOperationalRecords({ role: "ADMIN" })).toBe(true);

    expect(canEditOperationalRecords({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canDeleteOperationalRecords({ role: "SUPER_ADMIN" })).toBe(true);

    // Admin & Super Admin sidebar unchanged
    const adminSidebar = filterSidebarDataForRole(SidebarData, "ADMIN").map((s) => s.label);
    const superSidebar = filterSidebarDataForRole(SidebarData, "SUPER_ADMIN").map((s) => s.label);
    expect(adminSidebar).toContain("Inventory");
    expect(adminSidebar).toContain("Purchases");
    expect(adminSidebar).not.toContain("User Management");
    expect(superSidebar).toContain("User Management");
  });

  it("4. Shows ONLY approved modules in Sidebar for ACCOUNTANT, enforces default-deny routes, allows Edit, and hides Delete", () => {
    const filtered = filterSidebarDataForRole(SidebarData, "ACCOUNTANT");
    const sectionLabels = filtered.map((s) => s.label);
    const links = collectLinks(filtered);

    expect(sectionLabels).toEqual([
      "Main",
      "Sales",
      "Purchases",
      "Finance & Accounts",
      "People",
      "HRM",
      "Reports",
    ]);
    expect(sectionLabels).not.toContain("Version Control");

    // Restricted sections completely hidden
    expect(sectionLabels).not.toContain("Inventory");
    expect(sectionLabels).not.toContain("Stock");
    expect(sectionLabels).not.toContain("User Management");
    expect(sectionLabels).not.toContain("Settings");

    // Approved Accountant links present
    expect(links).toContain("/index");
    expect(links).toContain("/purchase-list");
    expect(links).toContain("/expense-list");
    expect(links).toContain("/income");
    expect(links).toContain("/account-list");
    expect(links).toContain("/balance-sheet");
    expect(links).toContain("/trial-balance");
    expect(links).toContain("/cash-flow");
    expect(links).toContain("/suppliers");
    expect(links).toContain("/billers");
    expect(links).toContain("/store-list");
    expect(links).toContain("/warehouse");
    expect(links).toContain("/payslip");
    expect(links).toContain("/profit-loss-report");
    expect(links).toContain("/annual-report");

    // Restricted routes blocked (including /pos, /create-sale, /sales-orders, /quotation-list, /cash-register-shifts)
    expect(links).not.toContain("/pos");
    expect(links).not.toContain("/create-sale");
    expect(links).not.toContain("/sales-orders");
    expect(links).not.toContain("/quotation-list");
    expect(links).not.toContain("/cash-register-shifts");
    expect(isRouteAllowedForRole("/pos", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/create-sale", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/sales-orders", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/quotation-list", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/cash-register-shifts", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/sales-list", "ACCOUNTANT")).toBe(true);
    expect(isRouteAllowedForRole("/customer-credit", "ACCOUNTANT")).toBe(true);
    expect(isRouteAllowedForRole("/invoice", "ACCOUNTANT")).toBe(true);
    expect(isRouteAllowedForRole("/sales-returns", "ACCOUNTANT")).toBe(true);
    expect(isRouteAllowedForRole("/quotation-list", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/cash-register-shifts", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/quotation-list", "ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/cash-register-shifts", "ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/quotation-list", "SUPER_ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/cash-register-shifts", "SUPER_ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/create-sale", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/sales-orders", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/create-sale", "ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/sales-orders", "ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/create-sale", "SUPER_ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/sales-orders", "SUPER_ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/pos", "CASHIER")).toBe(true);
    expect(isRouteAllowedForRole("/pos", "ADMIN")).toBe(true);
    expect(isRouteAllowedForRole("/pos", "SUPER_ADMIN")).toBe(true);

    // Customer Payments and duplicate People -> Customer Credit sidebar items are globally removed for ALL roles
    for (const role of ["SUPER_ADMIN", "ADMIN", "STORE_MANAGER", "CASHIER", "ACCOUNTANT"]) {
      const roleLinks = collectLinks(filterSidebarDataForRole(SidebarData, role));
      expect(roleLinks).not.toContain("/customer-credit?tab=payments");
      expect(roleLinks).not.toContain("/customer-credit");
    }
    expect(links).toContain("/customer-credit?tab=receivables");
    expect(isRouteAllowedForRole("/product-list", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/manage-stocks", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/stock-transfer", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/users", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/roles-permissions", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/company-settings", "ACCOUNTANT")).toBe(false);

    // Edit allowed for general accounting ops, Delete denied; Sales Edit & Sales Delete/Void strictly denied
    expect(canEditOperationalRecords({ role: "ACCOUNTANT" })).toBe(true);
    expect(canDeleteOperationalRecords({ role: "ACCOUNTANT" })).toBe(false);
    expect(canEditSales({ role: "ACCOUNTANT" })).toBe(false);
    expect(canDeleteOrVoidSales({ role: "ACCOUNTANT" })).toBe(false);
    expect(isRouteAllowedForRole("/edit-sale", "ACCOUNTANT")).toBe(false);
    expect(isRouteAllowedForRole("/edit-sale/sale-1", "ACCOUNTANT")).toBe(false);
    expect(canEditSales({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canDeleteOrVoidSales({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canEditSales({ role: "ADMIN" })).toBe(true);
    expect(canDeleteOrVoidSales({ role: "ADMIN" })).toBe(true);
    expect(canEditSales({ role: "CASHIER" })).toBe(true);
  });

  it("5. Shows ONLY approved modules in Sidebar for INVENTORY, enforces default-deny routes, allows Edit, and hides Delete", () => {
    const filtered = filterSidebarDataForRole(SidebarData, "INVENTORY");
    const sectionLabels = filtered.map((s) => s.label);
    const links = collectLinks(filtered);

    expect(sectionLabels).toEqual([
      "Main",
      "Inventory",
      "Stock",
      "Reports",
    ]);
    expect(sectionLabels).not.toContain("Version Control");

    // Restricted sections completely hidden
    expect(sectionLabels).not.toContain("Sales");
    expect(sectionLabels).not.toContain("Purchases");
    expect(sectionLabels).not.toContain("Finance & Accounts");
    expect(sectionLabels).not.toContain("People");
    expect(sectionLabels).not.toContain("HRM");
    expect(sectionLabels).not.toContain("User Management");
    expect(sectionLabels).not.toContain("Settings");

    // Approved Inventory, Stock, and Inventory Report links present
    expect(links).toContain("/index");
    expect(links).toContain("/product-list");
    expect(links).toContain("/add-product");
    expect(links).toContain("/low-stocks");
    expect(links).toContain("/category-list");
    expect(links).toContain("/brand-list");
    expect(links).toContain("/units");
    expect(links).toContain("/barcode");
    expect(links).toContain("/qrcode");
    expect(links).toContain("/manage-stocks");
    expect(links).not.toContain("/stock-adjustment");
    expect(links).toContain("/stock-transfer");
    for (const role of ["SUPER_ADMIN", "ADMIN", "STORE_MANAGER", "CASHIER", "INVENTORY", "ACCOUNTANT", "SUPERVISOR"]) {
      const roleLinks = collectLinks(filterSidebarDataForRole(SidebarData, role));
      expect(roleLinks).not.toContain("/stock-adjustment");
    }
    expect(links).toContain("/stock-receiving");
    expect(links).toContain("/stock-count");
    expect(links).toContain("/in-transit-stock");
    expect(links).toContain("/damaged-stock");
    expect(links).toContain("/stock-movement-history");
    expect(links).toContain("/inventory-report");
    expect(links).toContain("/stock-history");
    expect(links).toContain("/sold-stock");

    // Restricted routes blocked (default-deny)
    expect(links).not.toContain("/pos");
    expect(links).not.toContain("/sales-report");
    expect(links).not.toContain("/purchase-report");
    expect(isRouteAllowedForRole("/pos", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/sales-list", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/purchase-list", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/expense-list", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/customers", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/customer-credit", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/store-list", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/warehouse", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/employees-grid", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/users", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/company-settings", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/sales-report", "INVENTORY")).toBe(false);
    expect(isRouteAllowedForRole("/profit-loss-report", "INVENTORY")).toBe(false);

    // Edit allowed, Delete denied
    expect(canEditOperationalRecords({ role: "INVENTORY" })).toBe(true);
    expect(canDeleteOperationalRecords({ role: "INVENTORY" })).toBe(false);
  });

  it("6. Shows ONLY Main & Reports in Sidebar for SUPERVISOR, enforces default-deny routes, and denies Edit & Delete", () => {
    const filtered = filterSidebarDataForRole(SidebarData, "SUPERVISOR");
    const sectionLabels = filtered.map((s) => s.label);
    const links = collectLinks(filtered);

    expect(sectionLabels).toEqual(["Main", "Reports"]);
    expect(sectionLabels).not.toContain("Version Control");

    // All 12 approved report sections & subpages present
    expect(links).toContain("/index");
    expect(links).toContain("/sales-report");
    expect(links).toContain("/best-seller");
    expect(links).toContain("/purchase-report");
    expect(links).toContain("/inventory-report");
    expect(links).toContain("/stock-history");
    expect(links).toContain("/sold-stock");
    expect(links).toContain("/invoice-report");
    expect(links).toContain("/supplier-report");
    expect(links).toContain("/customer-report");
    expect(links).toContain("/product-report");
    expect(links).toContain("/expense-report");
    expect(links).toContain("/income-report");
    expect(links).toContain("/tax-report");
    expect(links).toContain("/profit-loss-report");
    expect(links).toContain("/annual-report");

    // Version Control is strictly SUPER_ADMIN only across ALL roles (including ADMIN & custom roles)
    const vcRoutes = [
      "/version-control",
      "/version-control/releases",
      "/version-control/whats-new",
      "/version-control/manage",
      "/version-control/backups",
      "/version-control/settings-reset",
      "/version-control/factory-reset",
    ];
    for (const nonSuperRole of ["ADMIN", "STORE_MANAGER", "CASHIER", "ACCOUNTANT", "INVENTORY", "SUPERVISOR", "CUSTOM_ROLE"]) {
      const roleSections = filterSidebarDataForRole(SidebarData, nonSuperRole).map((s) => s.label);
      expect(roleSections).not.toContain("Version Control");
      for (const vcPath of vcRoutes) {
        expect(isRouteAllowedForRole(vcPath, nonSuperRole)).toBe(false);
      }
    }
    const superSections = filterSidebarDataForRole(SidebarData, "SUPER_ADMIN").map((s) => s.label);
    expect(superSections).toContain("Version Control");
    for (const vcPath of vcRoutes) {
      expect(isRouteAllowedForRole(vcPath, "SUPER_ADMIN")).toBe(true);
    }

    // All restricted operational routes blocked
    expect(isRouteAllowedForRole("/pos", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/product-list", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/add-product", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/manage-stocks", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/stock-transfer", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/sales-list", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/create-sale", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/purchase-list", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/expense-list", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/customers", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/store-list", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/warehouse", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/employees-grid", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/users", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/security-settings", "SUPERVISOR")).toBe(false);
    expect(isRouteAllowedForRole("/company-settings", "SUPERVISOR")).toBe(false);

    // Strictly read-only (no Edit, no Delete)
    expect(canEditOperationalRecords({ role: "SUPERVISOR" })).toBe(false);
    expect(canDeleteOperationalRecords({ role: "SUPERVISOR" })).toBe(false);
  });
});
