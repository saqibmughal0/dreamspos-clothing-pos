export const PRIMARY_SUPER_ADMIN_EMAIL = "hmsaqibmughal@gmail.com";

export function getCurrentUser() {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getEffectiveRole(user) {
  const u = user !== undefined ? user : getCurrentUser();
  if (!u) return "";
  if ((u.email || "").trim().toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) {
    return "SUPER_ADMIN";
  }
  return String(u.role || "").trim().toUpperCase();
}

export function isSuperAdminUser(user) {
  return getEffectiveRole(user) === "SUPER_ADMIN";
}

export function isCashierUser(user) {
  return getEffectiveRole(user) === "CASHIER";
}

export function isAccountantUser(user) {
  return getEffectiveRole(user) === "ACCOUNTANT";
}

export function isInventoryUser(user) {
  return getEffectiveRole(user) === "INVENTORY";
}

export function isSupervisorUser(user) {
  return getEffectiveRole(user) === "SUPERVISOR";
}

export function canEditOperationalRecords(user) {
  const role = getEffectiveRole(user);
  return (
    role === "SUPER_ADMIN" ||
    role === "ADMIN" ||
    role === "STORE_MANAGER" ||
    role === "ACCOUNTANT" ||
    role === "INVENTORY"
  );
}

export function canDeleteOperationalRecords(user) {
  const role = getEffectiveRole(user);
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "STORE_MANAGER";
}

export function canEditSales(user) {
  const role = getEffectiveRole(user);
  return (
    role === "SUPER_ADMIN" ||
    role === "ADMIN" ||
    role === "STORE_MANAGER" ||
    role === "CASHIER"
  );
}

export function canDeleteOrVoidSales(user) {
  const role = getEffectiveRole(user);
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function canBackdateSales(user) {
  const u = user !== undefined ? user : getCurrentUser();
  const role = getEffectiveRole(u);
  if (role === "SUPER_ADMIN" || role === "ADMIN" || role === "STORE_MANAGER") {
    return true;
  }
  if (u?.canBackdateSales === true) {
    return true;
  }
  if (Array.isArray(u?.permissions) && u.permissions.includes("sales.backdate")) {
    return true;
  }
  return false;
}

/**
 * Default-deny route allowlist for CASHIER role.
 * Any route NOT explicitly listed here is blocked for CASHIER.
 */
export const CASHIER_ALLOWED_PATHS = new Set([
  // Main
  "/",
  "/index",
  // Stock
  "/manage-stocks",
  "/stock-transfer",
  "/stock-receiving",
  "/stock-count",
  "/in-transit-stock",
  "/damaged-stock",
  "/missing-stock",
  "/stock-movement-history",
  // Sales
  "/sales-list",
  "/create-sale",
  "/sales-orders",
  "/customer-credit",
  "/invoice",
  "/invoice-details",
  "/sales-returns",
  "/quotation-list",
  "/pos",
  "/cash-register-shifts",
  "/online-orders",
  "/pos-orders",
  // Finance & Accounts (Expenses & Expense Category ONLY)
  "/expense-list",
  "/expense-category",
  // People (Customers & Customer Credit ONLY)
  "/customers",
  // HRM (Operational View & Create ONLY — NO Payroll, NO Admin Leave Approval)
  "/employees-grid",
  "/employees-list",
  "/add-employee",
  "/department-grid",
  "/department-list",
  "/designation",
  "/shift",
  "/attendance-employee",
  "/leaves-employee",
  "/holidays",
  // Reports (Approved Read-Only Reports ONLY)
  "/sales-report",
  "/best-seller",
  "/purchase-report",
  "/inventory-report",
  "/stock-history",
  "/sold-stock",
  "/invoice-report",
  "/supplier-report",
  "/supplier-due-report",
  "/customer-report",
  "/customer-due-report",
  "/product-report",
  "/product-expiry-report",
  "/product-quantity-report",
  "/expense-report",
  // Settings (Store-Wise Invoice Settings ONLY — NO other Settings modules)
  "/invoice-settings",
]);

/**
 * Default-deny route allowlist for ACCOUNTANT role.
 * Excludes Inventory, Stock, User Management, and Settings.
 */
export const ACCOUNTANT_ALLOWED_PATHS = new Set([
  // Main (existing Dashboard)
  "/",
  "/index",
  // Sales
  "/sales-list",
  "/customer-credit",
  "/invoice",
  "/invoice-details",
  "/sales-returns",
  "/online-orders",
  "/pos-orders",
  // Purchases
  "/purchase-list",
  "/purchase-order-report",
  "/purchase-returns",
  // Finance & Accounts
  "/expense-list",
  "/expense-category",
  "/income",
  "/income-category",
  "/account-list",
  "/money-transfer",
  "/balance-sheet",
  "/trial-balance",
  "/cash-flow",
  "/account-statement",
  // People
  "/customers",
  "/billers",
  "/suppliers",
  "/store-list",
  "/warehouse",
  // HRM & Payroll
  "/employees-grid",
  "/employees-list",
  "/add-employee",
  "/edit-employee",
  "/employee-details",
  "/department-grid",
  "/department-list",
  "/designation",
  "/shift",
  "/attendance-employee",
  "/attendance-admin",
  "/leaves-employee",
  "/leaves-admin",
  "/leave-types",
  "/holidays",
  "/payroll-list",
  "/payslip",
  // Reports (All 12 approved reports — read-only)
  "/sales-report",
  "/best-seller",
  "/purchase-report",
  "/inventory-report",
  "/stock-history",
  "/sold-stock",
  "/invoice-report",
  "/supplier-report",
  "/supplier-due-report",
  "/customer-report",
  "/customer-due-report",
  "/product-report",
  "/product-expiry-report",
  "/product-quantity-report",
  "/expense-report",
  "/income-report",
  "/tax-report",
  "/profit-loss-report",
  "/annual-report",
  "/payment-report",
  "/discount-report",
  "/stock-audit-report",
]);

/**
 * Default-deny route allowlist for INVENTORY role.
 * Allows ONLY Main Dashboard (redacted), Inventory, Stock, and Inventory Reports.
 * Strictly blocks POS, Sales, Purchases, Finance, People, HRM, Users, and Settings.
 */
export const INVENTORY_ALLOWED_PATHS = new Set([
  // Main (Dashboard with financial redaction)
  "/",
  "/index",
  // Inventory
  "/product-list",
  "/add-product",
  "/edit-product",
  "/product-details",
  "/low-stocks",
  "/category-list",
  "/sub-categories",
  "/brand-list",
  "/units",
  "/barcode",
  "/qrcode",
  // Stock
  "/manage-stocks",
  "/stock-transfer",
  "/stock-receiving",
  "/stock-count",
  "/in-transit-stock",
  "/damaged-stock",
  "/missing-stock",
  "/stock-movement-history",
  // Reports (Inventory Report & Stock Audit Report ONLY)
  "/inventory-report",
  "/stock-history",
  "/sold-stock",
  "/stock-audit-report",
]);

export const SUPERVISOR_ALLOWED_PATHS = new Set([
  // Main
  "/",
  "/index",
  // Reports (All 12 Approved Report Sections — Strictly Read-Only)
  "/sales-report",
  "/best-seller",
  "/purchase-report",
  "/inventory-report",
  "/stock-history",
  "/sold-stock",
  "/invoice-report",
  "/supplier-report",
  "/supplier-due-report",
  "/customer-report",
  "/customer-due-report",
  "/product-report",
  "/product-expiry-report",
  "/product-quantity-report",
  "/expense-report",
  "/income-report",
  "/tax-report",
  "/profit-loss-report",
  "/annual-report",
  "/payment-report",
  "/discount-report",
  "/stock-audit-report",
  // Own Profile
  "/profile",
]);

export const SUPER_ADMIN_ONLY_PATHS = [
  "/users",
  "/roles-permissions",
  "/permissions",
  "/delete-account",
  "/version-control",
  "/version-control/releases",
  "/version-control/whats-new",
  "/version-control/manage",
  "/version-control/backups",
  "/version-control/settings-reset",
  "/version-control/factory-reset",
];

function normalizePathname(rawLink) {
  if (!rawLink || typeof rawLink !== "string") return "";
  const cleaned = rawLink.split("?")[0].split("#")[0].trim();
  if (!cleaned || cleaned === "#") return "";
  return cleaned.length > 1 && cleaned.endsWith("/") ? cleaned.slice(0, -1) : cleaned;
}

export function isRouteAllowedForRole(rawPath, role) {
  const normalized = normalizePathname(rawPath);
  const cleanRole = String(role || "").trim().toUpperCase();

  if (!normalized) return false;

  if (cleanRole !== "SUPER_ADMIN") {
    if (
      SUPER_ADMIN_ONLY_PATHS.some(
        (p) => normalized === p || normalized.startsWith(`${p}/`)
      )
    ) {
      return false;
    }
  }

  if (cleanRole === "CASHIER") {
    if (CASHIER_ALLOWED_PATHS.has(normalized)) return true;
    // Allow detail subroutes of approved pages like /invoice-details/:id and /customers/:id
    if (normalized.startsWith("/invoice-details/") || normalized.startsWith("/customers/")) {
      return true;
    }
    return false;
  }

  if (cleanRole === "ACCOUNTANT") {
    if (ACCOUNTANT_ALLOWED_PATHS.has(normalized)) return true;
    if (
      normalized.startsWith("/invoice-details/") ||
      normalized.startsWith("/customers/") ||
      normalized.startsWith("/edit-employee/") ||
      normalized.startsWith("/employee-details/")
    ) {
      return true;
    }
    return false;
  }

  if (cleanRole === "INVENTORY") {
    if (INVENTORY_ALLOWED_PATHS.has(normalized)) return true;
    if (
      normalized.startsWith("/edit-product/") ||
      normalized.startsWith("/product-details/")
    ) {
      return true;
    }
    return false;
  }

  if (cleanRole === "SUPERVISOR") {
    return SUPERVISOR_ALLOWED_PATHS.has(normalized);
  }

  return true;
}

function filterMenuItemsForRole(items, role) {
  if (!Array.isArray(items)) return [];
  const result = [];
  for (const item of items) {
    if (!item) continue;
    if (item.submenu && Array.isArray(item.submenuItems)) {
      const filteredChildren = filterMenuItemsForRole(item.submenuItems, role);
      if (filteredChildren.length > 0) {
        result.push({ ...item, submenuItems: filteredChildren });
      }
    } else if (item.link && isRouteAllowedForRole(item.link, role)) {
      result.push(item);
    }
  }
  return result;
}

export function canManageCustomerCreditSettings(user = getCurrentUser()) {
  const role = String(user?.role || "").trim().toUpperCase();
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function filterSidebarDataForRole(sidebarData, role) {
  const list = Array.isArray(sidebarData) ? sidebarData : [];
  const cleanRole = String(role || "").trim().toUpperCase();

  if (
    cleanRole === "CASHIER" ||
    cleanRole === "ACCOUNTANT" ||
    cleanRole === "INVENTORY" ||
    cleanRole === "SUPERVISOR"
  ) {
    const sections = [];
    for (const section of list) {
      const lbl = String(section?.label || "").trim().toLowerCase();
      if (lbl === "version control" || lbl === "user management") continue;
      if (lbl === "settings" && cleanRole !== "CASHIER") continue;
      const filteredItems = filterMenuItemsForRole(section?.submenuItems, cleanRole);
      if (filteredItems.length > 0) {
        sections.push({ ...section, submenuItems: filteredItems });
      }
    }
    return sections;
  }

  if (cleanRole !== "SUPER_ADMIN") {
    const sections = [];
    for (const mainLabel of list) {
      const lbl = String(mainLabel?.label || "").trim().toLowerCase();
      if (lbl === "user management" || lbl === "version control") continue;
      const filteredItems = filterMenuItemsForRole(mainLabel?.submenuItems, cleanRole);
      if (filteredItems.length > 0) {
        sections.push({ ...mainLabel, submenuItems: filteredItems });
      }
    }
    return sections;
  }

  return list;
}
