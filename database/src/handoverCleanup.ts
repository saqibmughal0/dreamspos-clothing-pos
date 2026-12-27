/**
 * Dream POS — Client Handover Selective Business Data Cleanup Engine (Phase 2 Hardened)
 *
 * SAFETY DESIGN:
 *  - Defaults to READ-ONLY dry-run mode (zero deletions, zero updates, zero DDL).
 *  - Compiles via @dreamspos/database (`tsc`) to plain Node.js CommonJS so production runs
 *    directly via `node database/scripts/handover-cleanup.js` with ZERO `npx`/`tsx` downloads
 *    and ZERO Bash `source .env` parsing issues (built-in safe `--env-file` loader).
 *  - Verifies InnoDB transactional storage engine, schema/FK fingerprint, record-identity
 *    fingerprints (not just counts), and full User/RBAC/Config fingerprints pre- & post-cleanup.
 *  - Never uses TRUNCATE, DROP DATABASE, SET FOREIGN_KEY_CHECKS = 0, or prisma migrate reset.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";

export interface CleanupCliOptions {
  mode: "dry-run" | "execute";
  envFilePath?: string;
  targetHost?: string;
  targetDb?: string;
  confirmToken?: string;
  manifestPath?: string;
  manifestOutPath?: string;
  backupFilePath?: string;
  backupSha256?: string;
  backupRestoreVerified?: boolean;
  maintenanceWindowConfirmed?: boolean;
  /** Explicitly opt into applying approved Category E selective master cleanup. */
  applyCategoryE?: boolean;
  /** Explicitly opt into pruning testing business audit logs (never touches security/auth logs). */
  pruneBusinessAuditLogs?: boolean;
  /** Optional explicit allowlists for Category E retention. */
  keepCategoryIds?: string[];
  keepExpenseCategoryIds?: string[];
  keepIncomeCategoryIds?: string[];
  /** Explicit opt-in to permanently remove an approved allowlist of inactive users (default: preserve ALL users). */
  removeInactiveUsers?: boolean;
  /** Exact primary keys of verified inactive users approved for removal. */
  approvedInactiveUserIds?: string[];
  /** Exact primary keys of protected active users that must remain intact. */
  protectedUserIds?: string[];
  /** Explicit opt-in complete Fresh-Setup mode (clears stores, warehouses, registers, brands, units, obsolete settings, and unassigns users.storeId). OFF by default. */
  freshSetupMode?: boolean;
  /** Required secondary confirmation flag paired with --fresh-setup. */
  confirmFreshSetup?: boolean;
  /** Dedicated explicitly authorized production handover mode (restricted strictly to mrbilal_pos or isolated *_test/*_scratch simulation). OFF by default. */
  productionHandoverMode?: boolean;
  /** Dedicated local client handover mode (restricted strictly to local dreamspos or isolated *_test/*_scratch). Preserves 1 Super Admin, built-in system roles, permissions, and security audit logs while wiping all testing business data & testing users. OFF by default. */
  localHandoverMode?: boolean;
  /** Must explicitly match "mrbilal_pos" (or isolated *_test/*_scratch simulation DB) when --production-handover is enabled. */
  authorizeProductionDb?: string;
  /** Email of the single existing Super Admin account to preserve in --production-handover or --local-handover mode. */
  superAdminEmail?: string;
  /** Test-only hook for failure-injection rollback verification. */
  injectFailureAfterTable?: string;
}

export const BUILT_IN_SYSTEM_ROLE_NAMES = [
  "SUPER_ADMIN",
  "ADMIN",
  "CASHIER",
  "ACCOUNTANT",
  "INVENTORY",
  "SUPERVISOR",
] as const;

const BUILT_IN_SYSTEM_ROLE_SET = new Set<string>(BUILT_IN_SYSTEM_ROLE_NAMES);

export interface ProductionHandoverPlan {
  enabled: boolean;
  mode?: "production" | "local";
  authorizedDatabase: string;
  superAdminUserId: string;
  superAdminEmail: string;
  superAdminName: string;
  superAdminRoleId: string;
  usersToDeleteIds: string[];
  rolesToDeleteIds: string[];
  rolesToDeleteNames: string[];
  preservedSystemRoleIds?: string[];
  preservedSystemRoleNames?: string[];
  preservedSystemRolesFingerprintSha256?: string;
  rolePermissionsToDeleteCount?: number;
  storeInvoiceSettingsToDeleteCount: number;
  branchPricingAccessRulesToDeleteCount?: number;
  superAdminCredentialFingerprintSha256: string;
}

export interface FreshSetupCleanupPlan {
  enabled: boolean;
  storesToDeleteIds: string[];
  warehousesToDeleteIds: string[];
  cashRegistersToDeleteIds: string[];
  usersToUnassignStoreIds: string[];
  obsoleteSettingIdsToDelete: string[];
  preservedSettingDetails: PreservedRecordDetail[];
  freshSetupUserIdentityFingerprintSha256: string;
  preservedCompaniesAndSettingsFingerprintSha256: string;
}

export interface InactiveUserDependencyDetail {
  userId: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  refreshTokensCount: number;
  userSpecificSettingIds: string[];
  cashRegisterSessionsCount: number;
  salesCount: number;
  customerPaymentsCount: number;
  stockActorRefsCount: number;
  salesOrderActorRefsCount: number;
  appNotificationsCount: number;
  preservedSecurityAuditLogsAsActorCount: number;
  preservedSecurityAuditLogsAsEntityCount: number;
}

export interface InactiveUserCleanupPlan {
  enabled: boolean;
  approvedInactiveUserIds: string[];
  protectedUserIds: string[];
  inactiveRefreshTokensToDelete: number;
  inactiveUserSettingIdsToDelete: string[];
  perUserDependencies: InactiveUserDependencyDetail[];
  protectedUsersFingerprintSha256: string;
  protectedRemainingConfigFingerprintSha256: string;
  securityAuditHistoryConflictCount: number;
}

export interface PreservedRecordDetail {
  id: string;
  label: string;
  reason: string;
}

export interface TablePlanEntry {
  model: string;
  table: string;
  category: "A_PRESERVE" | "B_TRANSACTION" | "C_TESTING_MASTER" | "D_RESET_BALANCES" | "E_SELECTIVE_REVIEW";
  action:
    | "PRESERVE"
    | "DELETE_ALL"
    | "DELETE_NON_DEFAULT_AND_RESET"
    | "RESET_BALANCE_ZERO"
    | "SELECTIVE_CLEANUP"
    | "PRESERVE_PENDING_REVIEW";
  currentCount: number;
  proposedDeleteCount: number;
  proposedPreserveCount: number;
  proposedResetCount: number;
  expectedPostCleanupCount: number;
  preservedRecords?: PreservedRecordDetail[];
  proposedDeleteIds?: string[];
  notes?: string;
}

export interface UserRbacFingerprint {
  userCount: number;
  roleCount: number;
  permissionCount: number;
  rolePermissionCount: number;
  refreshTokenCount: number;
  fingerprintSha256: string;
  roleNames: string[];
}

export interface ProtectedConfigFingerprint {
  companyCount: number;
  storeCount: number;
  warehouseCount: number;
  cashRegisterCount: number;
  settingCount: number;
  fingerprintSha256: string;
}

export interface SchemaVerificationReport {
  checkedViaInformationSchema: boolean;
  tableCount: number;
  migrationCount: number;
  nonTransactionalTables: string[];
  unclassifiedTables?: string[];
  schemaFingerprintSha256: string;
}

export interface CategoryEResolutionPlan {
  applyCategoryE: boolean;
  pruneBusinessAuditLogs: boolean;
  brandsToPreserve: PreservedRecordDetail[];
  brandsToDeleteIds: string[];
  unitsToPreserve: PreservedRecordDetail[];
  unitsToDeleteIds: string[];
  categoriesToPreserve: PreservedRecordDetail[];
  categoriesToDeleteIds: string[];
  subCategoriesToDeleteIds: string[];
  expenseCategoriesToPreserve: PreservedRecordDetail[];
  expenseCategoriesToDeleteIds: string[];
  incomeCategoriesToPreserve: PreservedRecordDetail[];
  incomeCategoriesToDeleteIds: string[];
  departmentsToPreserve: PreservedRecordDetail[];
  departmentsToDeleteIds: string[];
  designationsToPreserve: PreservedRecordDetail[];
  designationsToDeleteIds: string[];
  shiftsToPreserve: PreservedRecordDetail[];
  shiftsToDeleteIds: string[];
  leaveTypesToPreserve: PreservedRecordDetail[];
  leaveTypesToDeleteIds: string[];
  protectedAuditLogCount: number;
  testingBusinessAuditLogIds: string[];
  warnings: string[];
}

export interface CleanupManifest {
  version: string;
  generatedAt: string;
  targetHost: string;
  targetDatabase: string;
  userRbacFingerprint: UserRbacFingerprint;
  protectedConfigFingerprint: ProtectedConfigFingerprint;
  schemaVerification: SchemaVerificationReport;
  datasetIdentitySha256: string;
  deletionOrder: string[];
  tableClassification: TablePlanEntry[];
  categoryEPlan: CategoryEResolutionPlan;
  inactiveUserPlan?: InactiveUserCleanupPlan;
  freshSetupPlan?: FreshSetupCleanupPlan;
  productionHandoverPlan?: ProductionHandoverPlan;
  unresolvedDependencies: string[];
  summary: {
    totalTablesClassified: number;
    preservedTablesCount: number;
    transactionRecordsToDelete: number;
    testingMasterRecordsToDelete: number;
    categoryERecordsToDelete: number;
    inactiveUsersToDelete: number;
    inactiveRefreshTokensToDelete: number;
    inactiveSettingsToDelete: number;
    accountsToResetBalance: number;
    walkInCustomersToReset: number;
    testingCustomersToDelete: number;
    protectedAuditLogs: number;
    testingBusinessAuditLogs: number;
    potentialOrphanedProductImages: number;
    userLinkedEmployeesPreserved: number;
  };
  blockers: string[];
  manifestHash: string;
}

export interface CleanupResult {
  mode: "dry-run" | "execute";
  manifest: CleanupManifest;
  executed: boolean;
  deletedCounts: Record<string, number>;
  accountsReset: number;
  walkInCustomersReset: number;
  usersUnassignedStoreCount?: number;
  postCleanupUserRbacFingerprint?: UserRbacFingerprint;
  postCleanupConfigFingerprint?: ProtectedConfigFingerprint;
  postCleanupProtectedUsersFingerprintSha256?: string;
  postCleanupFreshSetupUserIdentityFingerprintSha256?: string;
  postCleanupSuperAdminFingerprintSha256?: string;
  auditLogRecorded?: boolean;
}

/**
 * Safe zero-dependency .env parser (never uses Bash `source .env`).
 * Handles quoted values and special characters (#, $, @, !) cleanly.
 */
export function loadEnvFileSafe(envFilePath: string): Record<string, string> {
  if (!fs.existsSync(envFilePath)) {
    throw new Error(`Environment file not found: ${envFilePath}`);
  }
  const content = fs.readFileSync(envFilePath, "utf8");
  const parsed: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

/**
 * Exact FK-safe child-to-parent deletion order for Category B (40 tables) + Category C (12 tables).
 * Verified against database/prisma/schema.prisma and all 18 MySQL migrations (77 tables total).
 */
export const FK_SAFE_DELETION_PLAN: Array<{
  model: string;
  table: string;
  category: "B_TRANSACTION" | "C_TESTING_MASTER";
}> = [
  // --- Category B: Business Transaction Data (40 tables) ---
  { model: "appNotification", table: "app_notifications", category: "B_TRANSACTION" },
  { model: "salesOrderFulfillment", table: "sales_order_fulfillments", category: "B_TRANSACTION" },
  { model: "salesOrderItem", table: "sales_order_items", category: "B_TRANSACTION" },
  { model: "salesOrder", table: "sales_orders", category: "B_TRANSACTION" },
  { model: "customerPaymentAllocation", table: "customer_payment_allocations", category: "B_TRANSACTION" },
  { model: "customerLedgerEntry", table: "customer_ledger_entries", category: "B_TRANSACTION" },
  { model: "customerPayment", table: "customer_payments", category: "B_TRANSACTION" },
  { model: "salesReturnItem", table: "sales_return_items", category: "B_TRANSACTION" },
  { model: "salesReturn", table: "sales_returns", category: "B_TRANSACTION" },
  { model: "payment", table: "payments", category: "B_TRANSACTION" },
  { model: "saleItem", table: "sale_items", category: "B_TRANSACTION" },
  { model: "sale", table: "sales", category: "B_TRANSACTION" },
  { model: "cashRegisterSession", table: "cash_register_sessions", category: "B_TRANSACTION" },
  { model: "quotationItem", table: "quotation_items", category: "B_TRANSACTION" },
  { model: "quotation", table: "quotations", category: "B_TRANSACTION" },
  { model: "purchaseReturnItem", table: "purchase_return_items", category: "B_TRANSACTION" },
  { model: "purchaseReturn", table: "purchase_returns", category: "B_TRANSACTION" },
  { model: "supplierPayment", table: "supplier_payments", category: "B_TRANSACTION" },
  { model: "purchaseItem", table: "purchase_items", category: "B_TRANSACTION" },
  { model: "purchase", table: "purchases", category: "B_TRANSACTION" },
  { model: "damagedStock", table: "damaged_stocks", category: "B_TRANSACTION" },
  { model: "stockCountItem", table: "stock_count_items", category: "B_TRANSACTION" },
  { model: "stockCount", table: "stock_counts", category: "B_TRANSACTION" },
  { model: "stockAdjustmentItem", table: "stock_adjustment_items", category: "B_TRANSACTION" },
  { model: "stockAdjustment", table: "stock_adjustments", category: "B_TRANSACTION" },
  { model: "missingStockCase", table: "missing_stock_cases", category: "B_TRANSACTION" },
  { model: "stockTransferReceiptItem", table: "stock_transfer_receipt_items", category: "B_TRANSACTION" },
  { model: "stockTransferReceipt", table: "stock_transfer_receipts", category: "B_TRANSACTION" },
  { model: "stockTransferItem", table: "stock_transfer_items", category: "B_TRANSACTION" },
  { model: "stockTransfer", table: "stock_transfers", category: "B_TRANSACTION" },
  { model: "stockMovement", table: "stock_movements", category: "B_TRANSACTION" },
  { model: "stockBalance", table: "stock_balances", category: "B_TRANSACTION" },
  { model: "journalLine", table: "journal_lines", category: "B_TRANSACTION" },
  { model: "journalEntry", table: "journal_entries", category: "B_TRANSACTION" },
  { model: "moneyTransfer", table: "money_transfers", category: "B_TRANSACTION" },
  { model: "expense", table: "expenses", category: "B_TRANSACTION" },
  { model: "income", table: "incomes", category: "B_TRANSACTION" },
  { model: "attendance", table: "attendances", category: "B_TRANSACTION" },
  { model: "leaveRequest", table: "leave_requests", category: "B_TRANSACTION" },
  { model: "payroll", table: "payrolls", category: "B_TRANSACTION" },

  // --- Category C: Testing Master Data (12 tables) ---
  { model: "productVariant", table: "product_variants", category: "C_TESTING_MASTER" },
  { model: "product", table: "products", category: "C_TESTING_MASTER" },
  { model: "supplier", table: "suppliers", category: "C_TESTING_MASTER" },
  { model: "biller", table: "billers", category: "C_TESTING_MASTER" },
  { model: "employee", table: "employees", category: "C_TESTING_MASTER" },
  { model: "holiday", table: "holidays", category: "C_TESTING_MASTER" },
  { model: "coupon", table: "coupons", category: "C_TESTING_MASTER" },
  { model: "giftCard", table: "gift_cards", category: "C_TESTING_MASTER" },
  { model: "discount", table: "discounts", category: "C_TESTING_MASTER" },
  { model: "discountPlan", table: "discount_plans", category: "C_TESTING_MASTER" },
  { model: "variantAttribute", table: "variant_attributes", category: "C_TESTING_MASTER" },
  { model: "warranty", table: "warranties", category: "C_TESTING_MASTER" },
];

export const PRESERVED_SYSTEM_TABLES: Array<{ model: string; table: string; notes: string }> = [
  { model: "company", table: "companies", notes: "Company profile & branding root" },
  { model: "store", table: "stores", notes: "Required store configuration linked to users & registers" },
  { model: "warehouse", table: "warehouses", notes: "Required warehouse configuration for fresh inventory" },
  { model: "user", table: "users", notes: "ALL existing user accounts, passwords, and verification state" },
  { model: "role", table: "roles", notes: "System & custom RBAC roles" },
  { model: "permission", table: "permissions", notes: "RBAC permission definitions" },
  { model: "rolePermission", table: "role_permissions", notes: "Role-to-permission assignments" },
  { model: "refreshToken", table: "refresh_tokens", notes: "Active auth refresh tokens" },
  { model: "cashRegister", table: "cash_registers", notes: "Cash register master records for fresh shifts" },
  { model: "storeInvoiceSetting", table: "store_invoice_settings", notes: "Store-specific invoice settings (cleared when stores are removed in fresh-setup/production handover)" },
  { model: "branchPricingAccessRule", table: "branch_pricing_access_rules", notes: "Store-specific pricing category access rules (cleared when stores are removed in fresh-setup/production handover)" },
  { model: "setting", table: "settings", notes: "Company settings, M. Bilal Collection branding, receipt templates" },
  { model: "softwareRelease", table: "software_releases", notes: "Software version release history & release notes (preserved across Factory Resets)" },
  { model: "systemBackup", table: "system_backups", notes: "Verified backup history & metadata (preserved across Factory Resets)" },
  { model: "systemMaintenanceOperation", table: "system_maintenance_operations", notes: "Factory Reset, Settings Reset & Restore audit history (preserved across Factory Resets)" },
];

export const AMBIGUOUS_REVIEW_TABLES: Array<{ model: string; table: string; notes: string }> = [
  { model: "subCategory", table: "subcategories", notes: "Child of categories; selective removal of testing subcategories" },
  { model: "category", table: "categories", notes: "Selective removal of testing categories; client can create fresh categories" },
  { model: "brand", table: "brands", notes: "Preserve official M. Bilal brand; remove testing/demo brands" },
  { model: "unit", table: "units", notes: "Preserve legitimate Pieces/Pcs unit; remove testing units (never confuse M. Bilal unit with brand)" },
  { model: "expenseCategory", table: "expense_categories", notes: "Selective removal of testing expense categories" },
  { model: "incomeCategory", table: "income_categories", notes: "Selective removal of testing income categories" },
  { model: "department", table: "departments", notes: "Preserve departments referenced by protected user-linked employees; remove testing ones" },
  { model: "designation", table: "designations", notes: "Preserve designations referenced by protected user-linked employees; remove testing ones" },
  { model: "shift", table: "shifts", notes: "Preserve shifts referenced by protected user-linked employees; remove testing ones" },
  { model: "leaveType", table: "leave_types", notes: "Selective removal of testing leave types" },
  { model: "auditLog", table: "audit_logs", notes: "Strictly preserve auth/RBAC/security logs; business logs require explicit opt-in" },
];

const PROTECTED_AUDIT_ACTIONS_REGEX =
  /^(AUTH_|LOGIN|LOGOUT|REGISTER|PASSWORD|EMAIL_|USER_|ROLE_|PERMISSION_|SECURITY_|HANDOVER_CLEANUP|VERSION_|RELEASE_|BACKUP_|EXTERNAL_BACKUP_|DATABASE_RESTORE_|FACTORY_RESET|SETTINGS_RESET|CUSTOMER_PRICING_|BRANCH_PRICING_ACCESS_)/i;

const PROTECTED_AUDIT_ENTITIES = new Set([
  "USER",
  "ROLE",
  "PERMISSION",
  "AUTH",
  "SECURITY",
  "SYSTEM",
  "SOFTWARE_RELEASE",
  "SYSTEM_BACKUP",
  "SYSTEM_MAINTENANCE_OPERATION",
]);

const OFFICIAL_MBILAL_BRAND_REGEX = /^m\.?\s*bilal(\s+collections?)?$/i;
const LEGITIMATE_PIECES_UNIT_NAME_REGEX = /^(piece|pieces|pc|pcs)$/i;
const TEMPLATE_PLACEHOLDER_SETTING_REGEX =
  /dreams\s*apparel|dreamsapparel\.com|100\s+fashion\s+avenue|new\s+york,\s*ny\s*10001|us-tax-8829104|\+1\s*800\s*555\s*0199/i;

export function isObsoleteFreshSetupSetting(setting: {
  group?: string | null;
  key?: string | null;
  value?: string | null;
}): boolean {
  const grp = String(setting.group || "").toUpperCase();
  if (grp === "USER_REGISTER_ASSIGNMENT") return true;
  if (grp === "BUSINESS") {
    return TEMPLATE_PLACEHOLDER_SETTING_REGEX.test(String(setting.value || ""));
  }
  return false;
}

export const AUTHORIZED_PRODUCTION_HANDOVER_DATABASE = "mrbilal_pos";

export const FORBIDDEN_CLEANUP_DATABASES = new Set([
  "mrbilal_pos",
  "mysql",
  "sys",
  "information_schema",
  "performance_schema",
]);

export const ALWAYS_FORBIDDEN_SYSTEM_DATABASES = new Set([
  "mysql",
  "sys",
  "information_schema",
  "performance_schema",
]);

export function isLocalCleanupHost(hostWithPort: string): boolean {
  const bareHost = String(hostWithPort || "").split(":")[0].trim().toLowerCase();
  return bareHost === "localhost" || bareHost === "127.0.0.1";
}

export function isApprovedLocalCleanupDatabase(databaseName: string): boolean {
  const lower = String(databaseName || "").trim().toLowerCase();
  if (!lower || FORBIDDEN_CLEANUP_DATABASES.has(lower)) return false;
  return lower === "dreamspos" || lower.endsWith("_test") || lower.endsWith("_scratch");
}

/**
 * Strictly authorizes production handover mode ONLY for exact database `mrbilal_pos`
 * (or isolated `*_test` / `*_scratch` local test databases for automated verification).
 * Never permits system databases or arbitrary production database names.
 */
export function isAuthorizedProductionHandoverTarget(
  databaseName: string,
  authorizeProductionDb?: string
): boolean {
  const lower = String(databaseName || "").trim().toLowerCase();
  const auth = String(authorizeProductionDb || "").trim().toLowerCase();
  if (!lower || !auth || lower !== auth || ALWAYS_FORBIDDEN_SYSTEM_DATABASES.has(lower)) {
    return false;
  }
  return (
    lower === AUTHORIZED_PRODUCTION_HANDOVER_DATABASE ||
    lower.endsWith("_test") ||
    lower.endsWith("_scratch")
  );
}

export async function computeSuperAdminCredentialFingerprint(
  db: any,
  superAdminUserId: string
): Promise<string> {
  const user = await db.user.findUnique({
    where: { id: superAdminUserId },
    select: {
      id: true,
      companyId: true,
      name: true,
      email: true,
      passwordHash: true,
      avatar: true,
      phone: true,
      emailVerified: true,
      googleId: true,
      pendingEmail: true,
      isActive: true,
    },
  });
  if (!user) return "";
  return sha256(
    JSON.stringify({
      id: user.id,
      companyId: user.companyId,
      name: user.name,
      email: user.email,
      passwordDigest: sha256(String(user.passwordHash || "")),
      avatar: user.avatar || null,
      phone: user.phone || null,
      emailVerified: Boolean(user.emailVerified),
      googleIdDigest: user.googleId ? sha256(String(user.googleId)) : null,
      pendingEmail: user.pendingEmail || null,
      isActive: Boolean(user.isActive),
    })
  );
}

export function parseSanitizedDatabaseUrl(databaseUrl: string): { host: string; database: string } {
  if (!databaseUrl || !databaseUrl.trim()) {
    throw new Error("DATABASE_URL is missing or empty.");
  }
  const cleaned = databaseUrl.trim().replace(/^["']|["']$/g, "");
  const withoutProtocol = cleaned.replace(/^[a-zA-Z0-9+.-]+:\/\//, "");
  const afterAt = withoutProtocol.includes("@")
    ? withoutProtocol.slice(withoutProtocol.lastIndexOf("@") + 1)
    : withoutProtocol;
  const slashIdx = afterAt.indexOf("/");
  if (slashIdx === -1) {
    throw new Error("Could not parse database name from DATABASE_URL.");
  }
  const host = afterAt.slice(0, slashIdx);
  const dbPart = afterAt.slice(slashIdx + 1).split("?")[0].trim();
  if (!dbPart) {
    throw new Error("Database name in DATABASE_URL is empty.");
  }
  return { host, database: dbPart };
}

export function isWalkInCustomer(customer: { id: string; name: string }): boolean {
  if (customer.id === "cust-walkin") return true;
  return /^walk[- ]?in customer$/i.test((customer.name || "").trim());
}

export function isOfficialMBilalBrand(name: string): boolean {
  return OFFICIAL_MBILAL_BRAND_REGEX.test((name || "").trim());
}

export function isLegitimatePiecesUnit(unit: { name: string; shortName?: string | null }): boolean {
  const n = (unit.name || "").trim();
  const s = (unit.shortName || "").trim();
  // Explicitly prevent a testing unit named "M. Bilal" from ever matching
  if (OFFICIAL_MBILAL_BRAND_REGEX.test(n) || OFFICIAL_MBILAL_BRAND_REGEX.test(s)) {
    return false;
  }
  return LEGITIMATE_PIECES_UNIT_NAME_REGEX.test(n) || LEGITIMATE_PIECES_UNIT_NAME_REGEX.test(s);
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export async function computeUserRbacFingerprint(db: any): Promise<UserRbacFingerprint> {
  const [users, roles, permissions, rolePermissions, refreshTokens] = await Promise.all([
    db.user.findMany({
      select: {
        id: true,
        companyId: true,
        storeId: true,
        roleId: true,
        name: true,
        email: true,
        passwordHash: true,
        avatar: true,
        phone: true,
        emailVerified: true,
        googleId: true,
        pendingEmail: true,
        isActive: true,
      },
      orderBy: { id: "asc" },
    }),
    db.role.findMany({
      select: { id: true, name: true, description: true, isSystem: true },
      orderBy: { id: "asc" },
    }),
    db.permission.findMany({
      select: { id: true, slug: true, module: true, description: true },
      orderBy: { id: "asc" },
    }),
    db.rolePermission.findMany({
      select: { roleId: true, permissionId: true },
      orderBy: [{ roleId: "asc" }, { permissionId: "asc" }],
    }),
    db.refreshToken.findMany({
      select: { id: true, userId: true, tokenHash: true },
      orderBy: { id: "asc" },
    }),
  ]);

  const sanitizedUsers = users.map((u: any) => ({
    id: u.id,
    companyId: u.companyId,
    storeId: u.storeId,
    roleId: u.roleId,
    name: u.name,
    email: u.email,
    passwordDigest: sha256(String(u.passwordHash || "")),
    avatar: u.avatar || null,
    phone: u.phone || null,
    emailVerified: Boolean(u.emailVerified),
    googleIdDigest: u.googleId ? sha256(String(u.googleId)) : null,
    pendingEmail: u.pendingEmail || null,
    isActive: Boolean(u.isActive),
  }));

  const sanitizedTokens = refreshTokens.map((t: any) => ({
    id: t.id,
    userId: t.userId,
    tokenDigest: sha256(String(t.tokenHash || "")),
  }));

  const fingerprintSha256 = sha256(
    JSON.stringify({
      users: sanitizedUsers,
      roles,
      permissions,
      rolePermissions,
      refreshTokens: sanitizedTokens,
    })
  );

  return {
    userCount: users.length,
    roleCount: roles.length,
    permissionCount: permissions.length,
    rolePermissionCount: rolePermissions.length,
    refreshTokenCount: refreshTokens.length,
    fingerprintSha256,
    roleNames: roles.map((r: any) => r.name),
  };
}

export async function computeProtectedConfigFingerprint(
  db: any,
  excludedSettingIds: string[] = []
): Promise<ProtectedConfigFingerprint> {
  const excludedSet = new Set(excludedSettingIds);
  const [companies, stores, warehouses, cashRegisters, rawSettings] = await Promise.all([
    db.company.findMany({ select: { id: true, name: true, code: true, email: true, currency: true }, orderBy: { id: "asc" } }),
    db.store.findMany({ select: { id: true, companyId: true, name: true, code: true, isActive: true }, orderBy: { id: "asc" } }),
    db.warehouse.findMany({ select: { id: true, companyId: true, name: true, code: true }, orderBy: { id: "asc" } }),
    db.cashRegister.findMany({ select: { id: true, storeId: true, name: true, terminalId: true, isActive: true }, orderBy: { id: "asc" } }),
    db.setting.findMany({ select: { id: true, companyId: true, group: true, key: true, value: true }, orderBy: { id: "asc" } }),
  ]);

  const settings = excludedSet.size > 0 ? rawSettings.filter((s: any) => !excludedSet.has(s.id)) : rawSettings;

  const fingerprintSha256 = sha256(
    JSON.stringify({ companies, stores, warehouses, cashRegisters, settings })
  );

  return {
    companyCount: companies.length,
    storeCount: stores.length,
    warehouseCount: warehouses.length,
    cashRegisterCount: cashRegisters.length,
    settingCount: settings.length,
    fingerprintSha256,
  };
}

export async function computeProtectedUsersFingerprint(db: any, protectedUserIds: string[]): Promise<string> {
  const sortedIds = [...new Set(protectedUserIds)].sort();
  const [users, roles, permissions, rolePermissions, refreshTokens] = await Promise.all([
    sortedIds.length > 0
      ? db.user.findMany({
          where: { id: { in: sortedIds } },
          select: {
            id: true,
            companyId: true,
            storeId: true,
            roleId: true,
            name: true,
            email: true,
            passwordHash: true,
            avatar: true,
            phone: true,
            emailVerified: true,
            googleId: true,
            pendingEmail: true,
            isActive: true,
          },
          orderBy: { id: "asc" },
        })
      : Promise.resolve([]),
    db.role.findMany({
      select: { id: true, name: true, description: true, isSystem: true },
      orderBy: { id: "asc" },
    }),
    db.permission.findMany({
      select: { id: true, slug: true, module: true, description: true },
      orderBy: { id: "asc" },
    }),
    db.rolePermission.findMany({
      select: { roleId: true, permissionId: true },
      orderBy: [{ roleId: "asc" }, { permissionId: "asc" }],
    }),
    sortedIds.length > 0
      ? db.refreshToken.findMany({
          where: { userId: { in: sortedIds } },
          select: { id: true, userId: true, tokenHash: true },
          orderBy: { id: "asc" },
        })
      : Promise.resolve([]),
  ]);

  const sanitizedUsers = users.map((u: any) => ({
    id: u.id,
    companyId: u.companyId,
    storeId: u.storeId,
    roleId: u.roleId,
    name: u.name,
    email: u.email,
    passwordDigest: sha256(String(u.passwordHash || "")),
    avatar: u.avatar || null,
    phone: u.phone || null,
    emailVerified: Boolean(u.emailVerified),
    googleIdDigest: u.googleId ? sha256(String(u.googleId)) : null,
    pendingEmail: u.pendingEmail || null,
    isActive: Boolean(u.isActive),
  }));

  const sanitizedTokens = refreshTokens.map((t: any) => ({
    id: t.id,
    userId: t.userId,
    tokenDigest: sha256(String(t.tokenHash || "")),
  }));

  return sha256(
    JSON.stringify({
      users: sanitizedUsers,
      roles,
      permissions,
      rolePermissions,
      refreshTokens: sanitizedTokens,
    })
  );
}

/**
 * Computes a deterministic identity & credential fingerprint for Fresh-Setup mode.
 * Covers every surviving user's identity, role, active/verification flags, and password hash
 * (excluding ONLY `storeId`, which Fresh-Setup intentionally sets to null before removing stores),
 * plus all roles, permissions, rolePermissions, and surviving users' refreshTokens.
 */
export async function computeFreshSetupUserIdentityFingerprint(
  db: any,
  excludedUserIds: string[] = []
): Promise<string> {
  const excludedSet = new Set(excludedUserIds);
  const [rawUsers, roles, permissions, rolePermissions, rawTokens] = await Promise.all([
    db.user.findMany({
      select: {
        id: true,
        companyId: true,
        roleId: true,
        name: true,
        email: true,
        passwordHash: true,
        avatar: true,
        phone: true,
        emailVerified: true,
        googleId: true,
        pendingEmail: true,
        isActive: true,
      },
      orderBy: { id: "asc" },
    }),
    db.role.findMany({
      select: { id: true, name: true, description: true, isSystem: true },
      orderBy: { id: "asc" },
    }),
    db.permission.findMany({
      select: { id: true, slug: true, module: true, description: true },
      orderBy: { id: "asc" },
    }),
    db.rolePermission.findMany({
      select: { roleId: true, permissionId: true },
      orderBy: [{ roleId: "asc" }, { permissionId: "asc" }],
    }),
    db.refreshToken.findMany({
      select: { id: true, userId: true, tokenHash: true },
      orderBy: { id: "asc" },
    }),
  ]);

  const users = rawUsers
    .filter((u: any) => !excludedSet.has(u.id))
    .map((u: any) => ({
      id: u.id,
      companyId: u.companyId,
      roleId: u.roleId,
      name: u.name,
      email: u.email,
      passwordDigest: sha256(String(u.passwordHash || "")),
      avatar: u.avatar || null,
      phone: u.phone || null,
      emailVerified: Boolean(u.emailVerified),
      googleIdDigest: u.googleId ? sha256(String(u.googleId)) : null,
      pendingEmail: u.pendingEmail || null,
      isActive: Boolean(u.isActive),
    }));

  const tokens = rawTokens
    .filter((t: any) => !excludedSet.has(t.userId))
    .map((t: any) => ({
      id: t.id,
      userId: t.userId,
      tokenDigest: sha256(String(t.tokenHash || "")),
    }));

  return sha256(JSON.stringify({ users, roles, permissions, rolePermissions, refreshTokens: tokens }));
}

export async function computePreservedSystemRolesFingerprint(
  db: any,
  preservedRoleIds: string[]
): Promise<string> {
  const idSet = new Set(preservedRoleIds);
  const [roles, permissions, rolePermissions] = await Promise.all([
    db.role.findMany({
      select: { id: true, name: true, description: true, isSystem: true },
      orderBy: { id: "asc" },
    }),
    db.permission.findMany({
      select: { id: true, slug: true, module: true, description: true },
      orderBy: { id: "asc" },
    }),
    db.rolePermission.findMany({
      select: { roleId: true, permissionId: true },
      orderBy: [{ roleId: "asc" }, { permissionId: "asc" }],
    }),
  ]);
  const keptRoles = roles.filter((r: any) => idSet.has(r.id));
  const keptRolePerms = rolePermissions.filter((rp: any) => idSet.has(rp.roleId));
  return sha256(
    JSON.stringify({
      roles: keptRoles,
      permissions,
      rolePermissions: keptRolePerms,
    })
  );
}

export async function computePreservedCompaniesAndSettingsFingerprint(
  db: any,
  excludedSettingIds: string[] = []
): Promise<string> {
  const excludedSet = new Set(excludedSettingIds);
  const [companies, rawSettings] = await Promise.all([
    db.company.findMany({
      select: { id: true, name: true, code: true, email: true, currency: true },
      orderBy: { id: "asc" },
    }),
    db.setting.findMany({
      select: { id: true, companyId: true, group: true, key: true, value: true },
      orderBy: { id: "asc" },
    }),
  ]);
  const settings = excludedSet.size > 0 ? rawSettings.filter((s: any) => !excludedSet.has(s.id)) : rawSettings;
  return sha256(JSON.stringify({ companies, settings }));
}

export async function inspectSchemaAndEngines(db: any, databaseName: string): Promise<SchemaVerificationReport> {
  if (typeof db.$queryRaw !== "function") {
    return {
      checkedViaInformationSchema: false,
      tableCount: PRESERVED_SYSTEM_TABLES.length + FK_SAFE_DELETION_PLAN.length + 2 + AMBIGUOUS_REVIEW_TABLES.length + 1,
      migrationCount: 11,
      nonTransactionalTables: [],
      schemaFingerprintSha256: sha256(`simulated-schema:${databaseName}:75`),
    };
  }

  const tables: Array<{ TABLE_NAME: string; ENGINE: string }> = await db.$queryRaw`
    SELECT TABLE_NAME, ENGINE
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = ${databaseName}
    ORDER BY TABLE_NAME ASC
  `;

  const fks: Array<{
    TABLE_NAME: string;
    COLUMN_NAME: string;
    REFERENCED_TABLE_NAME: string;
    REFERENCED_COLUMN_NAME: string;
  }> = await db.$queryRaw`
    SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = ${databaseName} AND REFERENCED_TABLE_NAME IS NOT NULL
    ORDER BY TABLE_NAME ASC, COLUMN_NAME ASC
  `;

  const migrations: Array<{ migration_name: string; finished_at: any }> = await db.$queryRaw`
    SELECT migration_name, finished_at
    FROM _prisma_migrations
    ORDER BY migration_name ASC
  `;

  const allClassifiedTables = new Set([
    ...PRESERVED_SYSTEM_TABLES.map((t) => t.table),
    ...FK_SAFE_DELETION_PLAN.map((t) => t.table),
    "accounts",
    "customers",
    ...AMBIGUOUS_REVIEW_TABLES.map((t) => t.table),
    "_prisma_migrations",
  ]);

  const unclassifiedTables = tables
    .map((t) => t.TABLE_NAME)
    .filter((name) => !allClassifiedTables.has(name));

  const modifiedTableSet = new Set([
    ...FK_SAFE_DELETION_PLAN.map((t) => t.table),
    "accounts",
    "customers",
    "store_invoice_settings",
    "branch_pricing_access_rules",
    ...AMBIGUOUS_REVIEW_TABLES.map((t) => t.table),
  ]);

  const nonTransactionalTables = tables
    .filter((t) => modifiedTableSet.has(t.TABLE_NAME) && String(t.ENGINE || "").toUpperCase() !== "INNODB")
    .map((t) => `${t.TABLE_NAME} (${t.ENGINE})`);

  const schemaFingerprintSha256 = sha256(
    JSON.stringify({
      tables,
      fks,
      migrations: migrations.map((m) => m.migration_name),
    })
  );

  return {
    checkedViaInformationSchema: true,
    tableCount: tables.length,
    migrationCount: migrations.length,
    nonTransactionalTables,
    unclassifiedTables,
    schemaFingerprintSha256,
  };
}

/**
 * Computes a deterministic record-identity fingerprint across all business/master tables
 * so replacing a record without changing the total count still invalidates a stale manifest.
 */
async function computeDatasetIdentityFingerprint(db: any): Promise<string> {
  const sections: Record<string, string[]> = {};
  const allModels = [
    ...FK_SAFE_DELETION_PLAN.map((t) => t.model),
    "account",
    "customer",
    ...AMBIGUOUS_REVIEW_TABLES.map((t) => t.model),
  ];

  for (const model of allModels) {
    const rows: any[] = await db[model].findMany({ orderBy: { id: "asc" } });
    sections[model] = rows.map((r) => {
      if (model === "account") return `${r.id}:${r.accountNumber}:${Number(r.balance ?? 0)}`;
      if (model === "customer") {
        return `${r.id}:${r.name}:${Number(r.currentBalance ?? 0)}:${Number(r.advanceBalance ?? 0)}`;
      }
      return String(r.id);
    });
  }
  return sha256(JSON.stringify(sections));
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

export function computeManifestHash(payload: {
  targetHost: string;
  targetDatabase: string;
  userRbacFingerprint: UserRbacFingerprint;
  protectedConfigFingerprint: ProtectedConfigFingerprint;
  schemaVerification: SchemaVerificationReport;
  datasetIdentitySha256: string;
  tableClassification: TablePlanEntry[];
  categoryEPlan: CategoryEResolutionPlan;
  inactiveUserPlan?: InactiveUserCleanupPlan;
  freshSetupPlan?: FreshSetupCleanupPlan;
  productionHandoverPlan?: ProductionHandoverPlan;
}): string {
  return sha256(
    JSON.stringify({
      targetHost: payload.targetHost,
      targetDatabase: payload.targetDatabase,
      userRbacFingerprint: payload.userRbacFingerprint.fingerprintSha256,
      protectedConfigFingerprint: payload.protectedConfigFingerprint.fingerprintSha256,
      schemaFingerprint: payload.schemaVerification.schemaFingerprintSha256,
      datasetIdentitySha256: payload.datasetIdentitySha256,
      applyCategoryE: payload.categoryEPlan.applyCategoryE,
      pruneBusinessAuditLogs: payload.categoryEPlan.pruneBusinessAuditLogs,
      removeInactiveUsers: Boolean(payload.inactiveUserPlan?.enabled),
      approvedInactiveUserIds: payload.inactiveUserPlan?.approvedInactiveUserIds || [],
      protectedUserIds: payload.inactiveUserPlan?.protectedUserIds || [],
      freshSetupMode: Boolean(payload.freshSetupPlan?.enabled),
      freshSetupStoreIds: payload.freshSetupPlan?.storesToDeleteIds || [],
      freshSetupWarehouseIds: payload.freshSetupPlan?.warehousesToDeleteIds || [],
      freshSetupRegisterIds: payload.freshSetupPlan?.cashRegistersToDeleteIds || [],
      freshSetupObsoleteSettingIds: payload.freshSetupPlan?.obsoleteSettingIdsToDelete || [],
      productionHandoverMode: Boolean(payload.productionHandoverPlan?.enabled),
      productionAuthorizedDb: payload.productionHandoverPlan?.authorizedDatabase || "",
      productionSuperAdminUserId: payload.productionHandoverPlan?.superAdminUserId || "",
      productionSuperAdminRoleId: payload.productionHandoverPlan?.superAdminRoleId || "",
      productionUsersToDeleteIds: payload.productionHandoverPlan?.usersToDeleteIds || [],
      productionRolesToDeleteIds: payload.productionHandoverPlan?.rolesToDeleteIds || [],
      counts: payload.tableClassification.map((t) => ({
        table: t.table,
        action: t.action,
        currentCount: t.currentCount,
        proposedDeleteCount: t.proposedDeleteCount,
        proposedPreserveCount: t.proposedPreserveCount,
        proposedResetCount: t.proposedResetCount,
      })),
    })
  );
}

export async function buildCleanupManifest(
  db: any,
  databaseUrl: string,
  options: Pick<
    CleanupCliOptions,
    | "applyCategoryE"
    | "pruneBusinessAuditLogs"
    | "keepCategoryIds"
    | "keepExpenseCategoryIds"
    | "keepIncomeCategoryIds"
    | "removeInactiveUsers"
    | "approvedInactiveUserIds"
    | "protectedUserIds"
    | "freshSetupMode"
    | "confirmFreshSetup"
    | "productionHandoverMode"
    | "localHandoverMode"
    | "authorizeProductionDb"
    | "superAdminEmail"
  > = {}
): Promise<CleanupManifest> {
  const { host, database } = parseSanitizedDatabaseUrl(databaseUrl);
  const blockers: string[] = [];
  const unresolvedDependencies: string[] = [];
  const productionHandoverMode = Boolean(options.productionHandoverMode);
  const localHandoverMode = Boolean(options.localHandoverMode);
  const singleSuperAdminHandoverMode = productionHandoverMode || localHandoverMode;

  if (productionHandoverMode && localHandoverMode) {
    blockers.push("--production-handover and --local-handover are mutually exclusive.");
  }

  if (productionHandoverMode) {
    if (!isAuthorizedProductionHandoverTarget(database, options.authorizeProductionDb)) {
      blockers.push(
        `Production handover mode is strictly restricted to authorized database "${AUTHORIZED_PRODUCTION_HANDOVER_DATABASE}" (or isolated *_test/*_scratch simulation). Received target="${database}", --authorize-production-db="${options.authorizeProductionDb || ""}".`
      );
    }
    if (!options.freshSetupMode || !options.confirmFreshSetup) {
      blockers.push("--production-handover requires both --fresh-setup and --confirm-fresh-setup.");
    }
    if (!options.applyCategoryE) {
      blockers.push("--production-handover requires --apply-category-e.");
    }
    if (!options.superAdminEmail || !options.superAdminEmail.trim()) {
      blockers.push("--production-handover requires --super-admin-email <email> to explicitly identify the single preserved Super Admin.");
    }
  } else {
    if (options.authorizeProductionDb) {
      blockers.push("--authorize-production-db cannot be used without --production-handover.");
    }
    if (!isLocalCleanupHost(host)) {
      blockers.push(`Remote database host "${host}" is strictly refused. Only localhost or 127.0.0.1 is permitted.`);
    }
    if (!isApprovedLocalCleanupDatabase(database)) {
      blockers.push(
        `Database target "${database}" is strictly refused. Only authorized local "dreamspos" or isolated *_test/*_scratch targets are permitted.`
      );
    }
    if (localHandoverMode) {
      if (!options.freshSetupMode || !options.confirmFreshSetup) {
        blockers.push("--local-handover requires both --fresh-setup and --confirm-fresh-setup.");
      }
      if (!options.applyCategoryE) {
        blockers.push("--local-handover requires --apply-category-e.");
      }
      if (!options.superAdminEmail || !options.superAdminEmail.trim()) {
        blockers.push("--local-handover requires --super-admin-email <email> to explicitly identify the single preserved Super Admin.");
      }
    }
  }

  const [userRbacFingerprint, protectedConfigFingerprint, schemaVerification, datasetIdentitySha256] =
    await Promise.all([
      computeUserRbacFingerprint(db),
      computeProtectedConfigFingerprint(db),
      inspectSchemaAndEngines(db, database),
      computeDatasetIdentityFingerprint(db),
    ]);

  if (schemaVerification.unclassifiedTables && schemaVerification.unclassifiedTables.length > 0) {
    blockers.push(
      `Unclassified table(s) detected in database schema: ${schemaVerification.unclassifiedTables.join(", ")}. Audit and classify every table in handoverCleanup.ts before executing cleanup.`
    );
  }

  if (userRbacFingerprint.userCount === 0) {
    blockers.push("No existing users found in target database — aborting to prevent operating on an uninitialized target.");
  }
  if (schemaVerification.nonTransactionalTables.length > 0) {
    blockers.push(
      `Non-transactional storage engine detected on modified tables: ${schemaVerification.nonTransactionalTables.join(", ")}`
    );
  }

  // Resolve optional explicit inactive user cleanup (default: false = preserve ALL users)
  const removeInactiveUsers = Boolean(options.removeInactiveUsers);
  const freshSetupMode = Boolean(options.freshSetupMode);
  const confirmFreshSetup = Boolean(options.confirmFreshSetup);

  if (confirmFreshSetup && !freshSetupMode) {
    blockers.push("--confirm-fresh-setup cannot be used without --fresh-setup.");
  }
  if (freshSetupMode && !confirmFreshSetup) {
    blockers.push("--fresh-setup requires explicit --confirm-fresh-setup authorization.");
  }
  if (freshSetupMode && !options.applyCategoryE) {
    blockers.push("--fresh-setup requires --apply-category-e so testing categories, brands, and units are cleanly removed.");
  }

  const approvedInactiveUserIds = [...new Set((options.approvedInactiveUserIds || []).map((id) => String(id).trim()).filter(Boolean))].sort();
  const protectedUserIds = [...new Set((options.protectedUserIds || []).map((id) => String(id).trim()).filter(Boolean))].sort();
  const approvedInactiveSet = new Set(approvedInactiveUserIds);
  const protectedUserSet = new Set(protectedUserIds);

  const allUsers: Array<{
    id: string;
    name: string;
    email: string;
    storeId?: string | null;
    isActive: boolean;
    role?: { name: string } | null;
  }> = await db.user.findMany({
    select: { id: true, name: true, email: true, storeId: true, isActive: true, role: { select: { name: true } } },
    orderBy: { id: "asc" },
  });

  // Fetch audit logs and settings early so inactive user dependency & security log checks are exact
  const allAuditLogsRaw: Array<{ id: string; userId?: string | null; action: string; entityType: string; entityId?: string | null }> =
    await db.auditLog.findMany({
      select: { id: true, userId: true, action: true, entityType: true, entityId: true },
      orderBy: { id: "asc" },
    });

  const allSettingsRaw: Array<{ id: string; companyId: string; group: string; key: string; value: string }> =
    await db.setting.findMany({
      select: { id: true, companyId: true, group: true, key: true, value: true },
      orderBy: { id: "asc" },
    });

  let inactiveRefreshTokenRowsToDelete: Array<{ id: string; userId: string }> = [];
  let inactiveUserSettingIdsToDelete: string[] = [];
  const perUserDependencies: InactiveUserDependencyDetail[] = [];
  let securityAuditHistoryConflictCount = 0;
  let protectedUsersFingerprintSha256 = userRbacFingerprint.fingerprintSha256;
  let protectedRemainingConfigFingerprintSha256 = protectedConfigFingerprint.fingerprintSha256;

  if (removeInactiveUsers) {
    if (approvedInactiveUserIds.length === 0) {
      blockers.push("--remove-inactive-users requires a non-empty --remove-inactive-user-ids allowlist.");
    }
    if (protectedUserIds.length === 0) {
      blockers.push("--remove-inactive-users requires a non-empty --protected-user-ids allowlist.");
    }
    for (const id of approvedInactiveUserIds) {
      if (protectedUserSet.has(id)) {
        blockers.push(`User ID "${id}" appears in both --remove-inactive-user-ids and --protected-user-ids.`);
      }
    }

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    for (const id of protectedUserIds) {
      const u = userById.get(id);
      if (!u) {
        blockers.push(`Protected user ID "${id}" was not found in target database.`);
      } else if (!u.isActive) {
        blockers.push(`Protected user "${u.name}" (${u.email}) is unexpectedly inactive.`);
      }
    }
    for (const id of approvedInactiveUserIds) {
      const u = userById.get(id);
      if (!u) {
        blockers.push(`Approved inactive user ID "${id}" was not found in target database.`);
      } else if (u.isActive) {
        blockers.push(`Refusing to remove active user "${u.name}" (${u.email}, ID ${id}). Only verified inactive users may be removed.`);
      }
    }
    for (const u of allUsers) {
      if (u.isActive && !protectedUserSet.has(u.id)) {
        blockers.push(`Active user "${u.name}" (${u.email}, ID ${u.id}) is not included in --protected-user-ids. Aborting.`);
      } else if (!u.isActive && !approvedInactiveSet.has(u.id) && !protectedUserSet.has(u.id)) {
        blockers.push(`Unexpected user "${u.name}" (${u.email}, ID ${u.id}) outside approved inactive/protected allowlists. Aborting.`);
      }
    }

    if (approvedInactiveUserIds.length > 0) {
      inactiveRefreshTokenRowsToDelete = await db.refreshToken.findMany({
        where: { userId: { in: approvedInactiveUserIds } },
        select: { id: true, userId: true },
        orderBy: { id: "asc" },
      });

      for (const s of allSettingsRaw) {
        const keyTrimmed = String(s.key || "").trim();
        const valStr = String(s.value || "");
        if (approvedInactiveSet.has(keyTrimmed) && !protectedUserSet.has(keyTrimmed)) {
          inactiveUserSettingIdsToDelete.push(s.id);
        } else {
          for (const inactiveId of approvedInactiveUserIds) {
            if (valStr.includes(inactiveId)) {
              blockers.push(
                `Setting ${s.group}.${s.key} (${s.id}) contains value reference to inactive user ${inactiveId}; manual review required.`
              );
            }
          }
        }
      }

      const [
        allSessions,
        allSales,
        allCustomerPayments,
        allStockMovements,
        allStockTransfers,
        allStockTransferReceipts,
        allStockCounts,
        allDamagedStocks,
        allSalesOrders,
        allSalesOrderFulfillments,
        allAppNotifications,
      ] = await Promise.all([
        db.cashRegisterSession.findMany({ select: { userId: true } }),
        db.sale.findMany({ select: { cashierId: true } }),
        db.customerPayment.findMany({ select: { receivedById: true, reversedById: true } }),
        db.stockMovement.findMany({ select: { performedById: true } }),
        db.stockTransfer.findMany({ select: { dispatchedById: true } }),
        db.stockTransferReceipt.findMany({ select: { receivedById: true, resolvedById: true } }),
        db.stockCount.findMany({ select: { countedById: true, approvedById: true } }),
        db.damagedStock.findMany({ select: { reportedById: true, resolvedById: true } }),
        db.salesOrder.findMany({ select: { salespersonId: true } }),
        db.salesOrderFulfillment.findMany({ select: { fulfilledById: true } }),
        db.appNotification.findMany({ select: { userId: true } }),
      ]);

      for (const id of approvedInactiveUserIds) {
        const u = userById.get(id);
        const rtCount = inactiveRefreshTokenRowsToDelete.filter((t) => t.userId === id).length;
        const userSettingIds = allSettingsRaw
          .filter((s) => approvedInactiveSet.has(String(s.key || "").trim()) && String(s.key || "").trim() === id)
          .map((s) => s.id);
        const sessionsCount = allSessions.filter((r: any) => r.userId === id).length;
        const salesCount = allSales.filter((r: any) => r.cashierId === id).length;
        const cpCount = allCustomerPayments.filter((r: any) => r.receivedById === id || r.reversedById === id).length;
        const stockActorRefsCount =
          allStockMovements.filter((r: any) => r.performedById === id).length +
          allStockTransfers.filter((r: any) => r.dispatchedById === id).length +
          allStockTransferReceipts.filter((r: any) => r.receivedById === id || r.resolvedById === id).length +
          allStockCounts.filter((r: any) => r.countedById === id || r.approvedById === id).length +
          allDamagedStocks.filter((r: any) => r.reportedById === id || r.resolvedById === id).length;
        const soActorRefsCount =
          allSalesOrders.filter((r: any) => r.salespersonId === id).length +
          allSalesOrderFulfillments.filter((r: any) => r.fulfilledById === id).length;
        const notifCount = allAppNotifications.filter((r: any) => r.userId === id).length;

        const preservedLogsAsActor = allAuditLogsRaw.filter(
          (l) =>
            l.userId === id &&
            (PROTECTED_AUDIT_ACTIONS_REGEX.test(l.action || "") ||
              PROTECTED_AUDIT_ENTITIES.has((l.entityType || "").toUpperCase()) ||
              !options.pruneBusinessAuditLogs)
        );
        const preservedLogsAsEntity = allAuditLogsRaw.filter(
          (l) =>
            l.entityId === id &&
            (PROTECTED_AUDIT_ACTIONS_REGEX.test(l.action || "") ||
              PROTECTED_AUDIT_ENTITIES.has((l.entityType || "").toUpperCase()) ||
              !options.pruneBusinessAuditLogs)
        );

        if (preservedLogsAsActor.length > 0) {
          securityAuditHistoryConflictCount += preservedLogsAsActor.length;
          blockers.push(
            `Audit log FK conflict: ${preservedLogsAsActor.length} preserved audit log(s) reference inactive user "${u?.email || id}" via user_id (ON DELETE SET NULL would erase actor link).`
          );
        }

        perUserDependencies.push({
          userId: id,
          name: u?.name || "(missing)",
          email: u?.email || "(missing)",
          role: u?.role?.name || "(unknown)",
          isActive: Boolean(u?.isActive),
          refreshTokensCount: rtCount,
          userSpecificSettingIds: userSettingIds,
          cashRegisterSessionsCount: sessionsCount,
          salesCount,
          customerPaymentsCount: cpCount,
          stockActorRefsCount,
          salesOrderActorRefsCount: soActorRefsCount,
          appNotificationsCount: notifCount,
          preservedSecurityAuditLogsAsActorCount: preservedLogsAsActor.length,
          preservedSecurityAuditLogsAsEntityCount: preservedLogsAsEntity.length,
        });
      }
    }

    const [protUsersFp, remConfigFp] = await Promise.all([
      computeProtectedUsersFingerprint(db, protectedUserIds),
      computeProtectedConfigFingerprint(db, inactiveUserSettingIdsToDelete),
    ]);
    protectedUsersFingerprintSha256 = protUsersFp;
    protectedRemainingConfigFingerprintSha256 = remConfigFp.fingerprintSha256;
  }

  // Resolve optional explicit Fresh-Setup plan (default: false = preserve stores, warehouses, registers, M. Bilal brand, Piece unit)
  const [allStoresRaw, allWarehousesRaw, allRegistersRaw] = freshSetupMode
    ? await Promise.all([
        db.store.findMany({ select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
        db.warehouse.findMany({ select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
        db.cashRegister.findMany({ select: { id: true, name: true, terminalId: true, storeId: true }, orderBy: { id: "asc" } }),
      ])
    : [[], [], []];

  const freshSetupObsoleteSettingIds = freshSetupMode
    ? allSettingsRaw.filter((s) => isObsoleteFreshSetupSetting(s)).map((s) => s.id)
    : [];
  const combinedSettingDeleteIds = Array.from(
    new Set([...inactiveUserSettingIdsToDelete, ...freshSetupObsoleteSettingIds])
  ).sort();
  const combinedSettingDeleteSet = new Set(combinedSettingDeleteIds);
  const preservedFreshSettings = freshSetupMode
    ? allSettingsRaw
        .filter((s) => !combinedSettingDeleteSet.has(s.id))
        .map((s) => ({
          id: s.id,
          label: `${s.group}.${s.key}`,
          reason: "Preserved application/system setting",
        }))
    : [];

  const usersToUnassignStoreIds = freshSetupMode
    ? allUsers
        .filter((u) => !(removeInactiveUsers && approvedInactiveSet.has(u.id)) && Boolean(u.storeId))
        .map((u) => u.id)
    : [];

  const [freshSetupUserIdentityFingerprintSha256, preservedCompaniesAndSettingsFingerprintSha256] =
    freshSetupMode
      ? await Promise.all([
          computeFreshSetupUserIdentityFingerprint(db, removeInactiveUsers ? approvedInactiveUserIds : []),
          computePreservedCompaniesAndSettingsFingerprint(db, combinedSettingDeleteIds),
        ])
      : ["", ""];

  const freshSetupPlan: FreshSetupCleanupPlan = {
    enabled: freshSetupMode,
    storesToDeleteIds: allStoresRaw.map((s: any) => s.id),
    warehousesToDeleteIds: allWarehousesRaw.map((w: any) => w.id),
    cashRegistersToDeleteIds: allRegistersRaw.map((r: any) => r.id),
    usersToUnassignStoreIds,
    obsoleteSettingIdsToDelete: combinedSettingDeleteIds,
    preservedSettingDetails: preservedFreshSettings,
    freshSetupUserIdentityFingerprintSha256,
    preservedCompaniesAndSettingsFingerprintSha256,
  };

  // Resolve optional dedicated Production / Local Handover plan (preserves ONLY 1 explicit Super Admin + built-in system roles)
  let productionHandoverPlan: ProductionHandoverPlan | undefined;
  if (singleSuperAdminHandoverMode) {
    const targetEmail = String(options.superAdminEmail || "").trim().toLowerCase();
    const matchedSuperAdmin = allUsers.find((u) => (u.email || "").trim().toLowerCase() === targetEmail);
    const allRoles: Array<{ id: string; name: string; isSystem: boolean }> = await db.role.findMany({
      select: { id: true, name: true, isSystem: true },
      orderBy: { id: "asc" },
    });
    const superAdminRole = allRoles.find((r) => String(r.name || "").toUpperCase() === "SUPER_ADMIN");
    const storeInvoiceSettingCount = await db.storeInvoiceSetting.count();
    const branchPricingAccessRuleCount = db.branchPricingAccessRule?.count
      ? await db.branchPricingAccessRule.count()
      : 0;

    if (!matchedSuperAdmin) {
      blockers.push(`Super Admin user with email "${options.superAdminEmail || ""}" was not found in target database.`);
    } else {
      if (!matchedSuperAdmin.isActive) {
        blockers.push(`Super Admin user "${matchedSuperAdmin.email}" is inactive — refusing to execute handover cleanup.`);
      }
      const matchedRoleName = String(matchedSuperAdmin.role?.name || "").toUpperCase();
      if (matchedRoleName !== "SUPER_ADMIN") {
        blockers.push(
          `Selected user "${matchedSuperAdmin.email}" has role "${matchedSuperAdmin.role?.name || "UNKNOWN"}" instead of required "SUPER_ADMIN" role.`
        );
      }
    }
    if (!superAdminRole) {
      blockers.push('Required "SUPER_ADMIN" role was not found in target database.');
    }

    // In BOTH --production-handover and --local-handover, preserve all 6 built-in system roles
    // (SUPER_ADMIN, ADMIN, CASHIER, ACCOUNTANT, INVENTORY, SUPERVISOR) and their role_permissions.
    // Remove ONLY custom/testing roles.
    if (productionHandoverMode) {
      const existingUpperNames = new Set(allRoles.map((r) => String(r.name || "").toUpperCase()));
      const missingBuiltIn = BUILT_IN_SYSTEM_ROLE_NAMES.filter((name) => !existingUpperNames.has(name));
      if (missingBuiltIn.length > 0) {
        blockers.push(
          `Required built-in system role(s) missing in target database: ${missingBuiltIn.join(", ")}.`
        );
      }
    }

    const saId = matchedSuperAdmin?.id || "";
    const saRoleId = superAdminRole?.id || "";
    const usersToDeleteIds = allUsers.filter((u) => u.id !== saId).map((u) => u.id);
    const isPreservedBuiltInRole = (r: { id: string; name: string; isSystem: boolean }) =>
      r.id === saRoleId ||
      BUILT_IN_SYSTEM_ROLE_SET.has(String(r.name || "").toUpperCase()) ||
      (localHandoverMode && Boolean(r.isSystem));

    const preservedSystemRoles = allRoles.filter(isPreservedBuiltInRole);
    const rolesToDelete = allRoles.filter((r) => !isPreservedBuiltInRole(r));
    const preservedRoleIds = preservedSystemRoles.map((r) => r.id);
    const rolesToDeleteIds = rolesToDelete.map((r) => r.id);

    const rolePermissionsToDeleteCount =
      rolesToDeleteIds.length > 0
        ? await db.rolePermission.count({ where: { roleId: { in: rolesToDeleteIds } } })
        : 0;

    const [superAdminCredentialFingerprintSha256, preservedSystemRolesFingerprintSha256] = await Promise.all([
      saId ? computeSuperAdminCredentialFingerprint(db, saId) : Promise.resolve(""),
      computePreservedSystemRolesFingerprint(db, preservedRoleIds),
    ]);

    productionHandoverPlan = {
      enabled: true,
      mode: localHandoverMode ? "local" : "production",
      authorizedDatabase: database,
      superAdminUserId: saId,
      superAdminEmail: matchedSuperAdmin?.email || targetEmail,
      superAdminName: matchedSuperAdmin?.name || "",
      superAdminRoleId: saRoleId,
      usersToDeleteIds,
      rolesToDeleteIds,
      rolesToDeleteNames: rolesToDelete.map((r) => r.name),
      preservedSystemRoleIds: preservedRoleIds,
      preservedSystemRoleNames: preservedSystemRoles.map((r) => r.name),
      preservedSystemRolesFingerprintSha256,
      rolePermissionsToDeleteCount,
      storeInvoiceSettingsToDeleteCount: storeInvoiceSettingCount,
      branchPricingAccessRulesToDeleteCount: branchPricingAccessRuleCount,
      superAdminCredentialFingerprintSha256,
    };
  }

  // Resolve surviving user emails to protect any user-linked employee records & their HRM dependencies
  const survivingUsers = singleSuperAdminHandoverMode
    ? [] // In handover mode, remove all testing HRM employee records cleanly
    : removeInactiveUsers
      ? allUsers.filter((u) => !approvedInactiveSet.has(u.id))
      : allUsers;
  const userEmailSet = new Set(survivingUsers.map((u) => (u.email || "").toLowerCase()));
  const allEmployees: Array<{
    id: string;
    empCode?: string;
    email: string | null;
    departmentId?: string | null;
    designationId?: string | null;
    shiftId?: string | null;
  }> = await db.employee.findMany({});

  const protectedEmployees = allEmployees.filter((e) => e.email && userEmailSet.has(e.email.toLowerCase()));
  const protectedDeptIds = new Set(protectedEmployees.map((e) => e.departmentId).filter(Boolean) as string[]);
  const protectedDesigIds = new Set(protectedEmployees.map((e) => e.designationId).filter(Boolean) as string[]);
  const protectedShiftIds = new Set(protectedEmployees.map((e) => e.shiftId).filter(Boolean) as string[]);

  const tableClassification: TablePlanEntry[] = [];

  // Category A: Preserved System Tables (11 Prisma models + _prisma_migrations)
  for (const item of PRESERVED_SYSTEM_TABLES) {
    const count = await db[item.model].count();
    if (singleSuperAdminHandoverMode && productionHandoverPlan && item.model === "user") {
      const delCount = productionHandoverPlan.usersToDeleteIds.length;
      const keepCount = Math.max(0, count - delCount);
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 1,
        expectedPostCleanupCount: keepCount,
        preservedRecords: productionHandoverPlan.superAdminUserId
          ? [{
              id: productionHandoverPlan.superAdminUserId,
              label: `${productionHandoverPlan.superAdminName} (${productionHandoverPlan.superAdminEmail})`,
              reason: "Explicitly preserved Super Admin account (linked to SUPER_ADMIN, storeId cleared to null)",
            }]
          : [],
        proposedDeleteIds: productionHandoverPlan.usersToDeleteIds,
        notes: localHandoverMode
          ? "Local Handover: preserve ONLY the explicitly identified Super Admin; remove all other testing users"
          : "Production Handover: preserve ONLY the explicitly identified Super Admin; remove all other active & inactive testing users",
      });
    } else if (singleSuperAdminHandoverMode && productionHandoverPlan && item.model === "role") {
      const delCount = productionHandoverPlan.rolesToDeleteIds.length;
      const keepCount = Math.max(0, count - delCount);
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        preservedRecords: (productionHandoverPlan.preservedSystemRoleNames || ["SUPER_ADMIN"]).map((rName, idx) => ({
          id: productionHandoverPlan.preservedSystemRoleIds?.[idx] || rName,
          label: rName,
          reason: "Preserved built-in system role required for RBAC & future user creation",
        })),
        proposedDeleteIds: productionHandoverPlan.rolesToDeleteIds,
        notes: "Handover: preserve all 6 built-in system roles (SUPER_ADMIN, ADMIN, CASHIER, ACCOUNTANT, INVENTORY, SUPERVISOR); remove custom/testing roles only",
      });
    } else if (singleSuperAdminHandoverMode && productionHandoverPlan && item.model === "rolePermission") {
      const delCount = Number(productionHandoverPlan.rolePermissionsToDeleteCount || 0);
      const keepCount = Math.max(0, count - delCount);
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        notes: "Handover: preserve all role_permissions for built-in system roles; remove mappings for custom/testing roles only",
      });
    } else if (singleSuperAdminHandoverMode && item.model === "refreshToken") {
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "DELETE_ALL",
        currentCount: count,
        proposedDeleteCount: count,
        proposedPreserveCount: 0,
        proposedResetCount: 0,
        expectedPostCleanupCount: 0,
        notes: "Handover: clear all existing refresh tokens so client starts with clean sessions",
      });
    } else if ((freshSetupMode || singleSuperAdminHandoverMode) && (item.model === "storeInvoiceSetting" || item.model === "branchPricingAccessRule")) {
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "DELETE_ALL",
        currentCount: count,
        proposedDeleteCount: count,
        proposedPreserveCount: 0,
        proposedResetCount: 0,
        expectedPostCleanupCount: 0,
        notes: "Fresh-Setup / Production Handover: remove store-specific configuration before removing stores",
      });
    } else if (removeInactiveUsers && item.model === "user") {
      const delCount = approvedInactiveUserIds.filter((id) => allUsers.some((u) => u.id === id)).length;
      const keepCount = count - delCount;
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "SELECTIVE_CLEANUP",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        preservedRecords: allUsers
          .filter((u) => protectedUserSet.has(u.id))
          .map((u) => ({ id: u.id, label: `${u.name} (${u.email})`, reason: "Explicitly protected active user" })),
        proposedDeleteIds: approvedInactiveUserIds,
        notes: "Remove strictly allowlisted inactive users; preserve protected active users",
      });
    } else if (removeInactiveUsers && item.model === "refreshToken") {
      const delCount = inactiveRefreshTokenRowsToDelete.length;
      const keepCount = count - delCount;
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        proposedDeleteIds: inactiveRefreshTokenRowsToDelete.map((t) => t.id),
        notes: "Preserve protected active users' refresh tokens; remove inactive users' tokens",
      });
    } else if (removeInactiveUsers && item.model === "setting") {
      const delCount = inactiveUserSettingIdsToDelete.length;
      const keepCount = count - delCount;
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        proposedDeleteIds: inactiveUserSettingIdsToDelete,
        notes: "Preserve global POS settings and active user register assignments; remove inactive user-scoped settings",
      });
    } else if (freshSetupMode && (item.model === "store" || item.model === "warehouse" || item.model === "cashRegister")) {
      const ids =
        item.model === "store"
          ? freshSetupPlan.storesToDeleteIds
          : item.model === "warehouse"
          ? freshSetupPlan.warehousesToDeleteIds
          : freshSetupPlan.cashRegistersToDeleteIds;
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "DELETE_ALL",
        currentCount: count,
        proposedDeleteCount: count,
        proposedPreserveCount: 0,
        proposedResetCount: 0,
        expectedPostCleanupCount: 0,
        proposedDeleteIds: ids,
        notes: "Fresh-Setup mode: remove existing testing/local configuration so client configures fresh",
      });
    } else if (freshSetupMode && item.model === "setting") {
      const delCount = freshSetupPlan.obsoleteSettingIdsToDelete.length;
      const keepCount = count - delCount;
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: delCount > 0 ? "SELECTIVE_CLEANUP" : "PRESERVE",
        currentCount: count,
        proposedDeleteCount: delCount,
        proposedPreserveCount: keepCount,
        proposedResetCount: 0,
        expectedPostCleanupCount: keepCount,
        preservedRecords: freshSetupPlan.preservedSettingDetails,
        proposedDeleteIds: freshSetupPlan.obsoleteSettingIdsToDelete,
        notes: "Fresh-Setup mode: remove obsolete USER_REGISTER_ASSIGNMENT and NY template placeholder BUSINESS settings; preserve required application settings",
      });
    } else if (freshSetupMode && item.model === "user") {
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "PRESERVE",
        currentCount: count,
        proposedDeleteCount: 0,
        proposedPreserveCount: count,
        proposedResetCount: freshSetupPlan.usersToUnassignStoreIds.length,
        expectedPostCleanupCount: count,
        preservedRecords: allUsers.map((u) => ({
          id: u.id,
          label: `${u.name} (${u.email})`,
          reason: "Preserved active user (obsolete storeId cleared to null; credentials/role intact)",
        })),
        notes: "Preserve ALL active users, passwords, and roles; set obsolete storeId = null before deleting stores",
      });
    } else {
      tableClassification.push({
        model: item.model,
        table: item.table,
        category: "A_PRESERVE",
        action: "PRESERVE",
        currentCount: count,
        proposedDeleteCount: 0,
        proposedPreserveCount: count,
        proposedResetCount: 0,
        expectedPostCleanupCount: count,
        notes: item.notes,
      });
    }
  }

  // Category B & C: Transaction & Testing Master Tables
  let transactionRecordsToDelete = 0;
  let testingMasterRecordsToDelete = 0;
  for (const item of FK_SAFE_DELETION_PLAN) {
    const count = await db[item.model].count();
    const deleteCount = item.model === "employee" ? count - protectedEmployees.length : count;
    const preserveCount = item.model === "employee" ? protectedEmployees.length : 0;

    if (item.category === "B_TRANSACTION") {
      transactionRecordsToDelete += deleteCount;
    } else {
      testingMasterRecordsToDelete += deleteCount;
    }

    tableClassification.push({
      model: item.model,
      table: item.table,
      category: item.category,
      action: "DELETE_ALL",
      currentCount: count,
      proposedDeleteCount: deleteCount,
      proposedPreserveCount: preserveCount,
      proposedResetCount: 0,
      expectedPostCleanupCount: preserveCount,
      preservedRecords:
        item.model === "employee"
          ? protectedEmployees.map((e) => ({
              id: e.id,
              label: e.empCode || e.email || e.id,
              reason: "Email matches preserved User account",
            }))
          : undefined,
    });
  }

  // Category D: Accounts & Customers
  const accountCount = await db.account.count();
  tableClassification.push({
    model: "account",
    table: "accounts",
    category: "D_RESET_BALANCES",
    action: "RESET_BALANCE_ZERO",
    currentCount: accountCount,
    proposedDeleteCount: 0,
    proposedPreserveCount: accountCount,
    proposedResetCount: accountCount,
    expectedPostCleanupCount: accountCount,
    notes: "Preserve Chart of Accounts; reset balance to 0.0000",
  });

  const allCustomers: Array<{ id: string; name: string }> = await db.customer.findMany({
    select: { id: true, name: true },
  });
  const walkInCustomers = allCustomers.filter(isWalkInCustomer);
  const testingCustomers = allCustomers.filter((c) => !isWalkInCustomer(c));

  tableClassification.push({
    model: "customer",
    table: "customers",
    category: "D_RESET_BALANCES",
    action: "DELETE_NON_DEFAULT_AND_RESET",
    currentCount: allCustomers.length,
    proposedDeleteCount: testingCustomers.length,
    proposedPreserveCount: walkInCustomers.length,
    proposedResetCount: walkInCustomers.length,
    expectedPostCleanupCount: walkInCustomers.length,
    preservedRecords: walkInCustomers.map((c) => ({
      id: c.id,
      label: c.name,
      reason: "Default Walk-in Customer preserved with zeroed balances/points/discount",
    })),
    proposedDeleteIds: testingCustomers.map((c) => c.id),
  });

  // --- Category E: Granular Selective Resolution ---
  const applyCategoryE = Boolean(options.applyCategoryE);
  const pruneBusinessAuditLogs = Boolean(options.pruneBusinessAuditLogs);
  const keepCatSet = new Set(options.keepCategoryIds || []);
  const keepExpCatSet = new Set(options.keepExpenseCategoryIds || []);
  const keepIncCatSet = new Set(options.keepIncomeCategoryIds || []);
  const categoryEWarnings: string[] = [];

  const [
    brands,
    units,
    categories,
    subCategories,
    expenseCategories,
    incomeCategories,
    departments,
    designations,
    shifts,
    leaveTypes,
  ] = await Promise.all([
    db.brand.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
    db.unit.findMany({ select: { id: true, name: true, shortName: true }, orderBy: { id: "asc" } }),
    db.category.findMany({ select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
    db.subCategory.findMany({ select: { id: true, categoryId: true, name: true }, orderBy: { id: "asc" } }),
    db.expenseCategory.findMany({ select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
    db.incomeCategory.findMany({ select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
    db.department.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
    db.designation.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
    db.shift.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
    db.leaveType.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
  ]);
  const auditLogs = allAuditLogsRaw;

  const inactiveUserPlan: InactiveUserCleanupPlan = {
    enabled: removeInactiveUsers,
    approvedInactiveUserIds,
    protectedUserIds,
    inactiveRefreshTokensToDelete: inactiveRefreshTokenRowsToDelete.length,
    inactiveUserSettingIdsToDelete,
    perUserDependencies,
    protectedUsersFingerprintSha256,
    protectedRemainingConfigFingerprintSha256,
    securityAuditHistoryConflictCount,
  };

  const brandsToPreserve: PreservedRecordDetail[] = [];
  const brandsToDeleteIds: string[] = [];
  for (const b of brands) {
    if (!freshSetupMode && isOfficialMBilalBrand(b.name)) {
      brandsToPreserve.push({ id: b.id, label: b.name, reason: "Official M. Bilal brand" });
    } else {
      brandsToDeleteIds.push(b.id);
    }
  }

  const unitsToPreserve: PreservedRecordDetail[] = [];
  const unitsToDeleteIds: string[] = [];
  for (const u of units) {
    if (!freshSetupMode && isLegitimatePiecesUnit(u)) {
      unitsToPreserve.push({ id: u.id, label: `${u.name} (${u.shortName})`, reason: "Legitimate Pieces/Pcs system unit" });
    } else {
      unitsToDeleteIds.push(u.id);
    }
  }
  if (!freshSetupMode && unitsToPreserve.length === 0) {
    categoryEWarnings.push("No legitimate Pieces/Pcs unit found; none will be auto-created during cleanup.");
  }

  const categoriesToPreserve: PreservedRecordDetail[] = [];
  const categoriesToDeleteIds: string[] = [];
  for (const c of categories) {
    if (keepCatSet.has(c.id)) {
      categoriesToPreserve.push({ id: c.id, label: `${c.name} (${c.code})`, reason: "Explicitly approved via --keep-category-ids" });
    } else {
      categoriesToDeleteIds.push(c.id);
    }
  }
  const subCategoriesToDeleteIds = subCategories
    .filter((sc: any) => !keepCatSet.has(sc.categoryId))
    .map((sc: any) => sc.id);

  const expenseCategoriesToPreserve: PreservedRecordDetail[] = [];
  const expenseCategoriesToDeleteIds: string[] = [];
  for (const ec of expenseCategories) {
    if (keepExpCatSet.has(ec.id)) {
      expenseCategoriesToPreserve.push({ id: ec.id, label: `${ec.name} (${ec.code})`, reason: "Explicitly approved via --keep-expense-category-ids" });
    } else {
      expenseCategoriesToDeleteIds.push(ec.id);
    }
  }

  const incomeCategoriesToPreserve: PreservedRecordDetail[] = [];
  const incomeCategoriesToDeleteIds: string[] = [];
  for (const ic of incomeCategories) {
    if (keepIncCatSet.has(ic.id)) {
      incomeCategoriesToPreserve.push({ id: ic.id, label: `${ic.name} (${ic.code})`, reason: "Explicitly approved via --keep-income-category-ids" });
    } else {
      incomeCategoriesToDeleteIds.push(ic.id);
    }
  }

  const departmentsToPreserve: PreservedRecordDetail[] = [];
  const departmentsToDeleteIds: string[] = [];
  for (const d of departments) {
    if (protectedDeptIds.has(d.id)) {
      departmentsToPreserve.push({ id: d.id, label: d.name, reason: "Referenced by preserved user-linked employee" });
    } else {
      departmentsToDeleteIds.push(d.id);
    }
  }

  const designationsToPreserve: PreservedRecordDetail[] = [];
  const designationsToDeleteIds: string[] = [];
  for (const d of designations) {
    if (protectedDesigIds.has(d.id)) {
      designationsToPreserve.push({ id: d.id, label: d.name, reason: "Referenced by preserved user-linked employee" });
    } else {
      designationsToDeleteIds.push(d.id);
    }
  }

  const shiftsToPreserve: PreservedRecordDetail[] = [];
  const shiftsToDeleteIds: string[] = [];
  for (const s of shifts) {
    if (protectedShiftIds.has(s.id)) {
      shiftsToPreserve.push({ id: s.id, label: s.name, reason: "Referenced by preserved user-linked employee" });
    } else {
      shiftsToDeleteIds.push(s.id);
    }
  }

  const leaveTypesToPreserve: PreservedRecordDetail[] = [];
  const leaveTypesToDeleteIds: string[] = leaveTypes.map((lt: any) => lt.id);

  let protectedAuditLogCount = 0;
  const testingBusinessAuditLogIds: string[] = [];
  for (const log of auditLogs) {
    if (
      PROTECTED_AUDIT_ACTIONS_REGEX.test(log.action || "") ||
      PROTECTED_AUDIT_ENTITIES.has((log.entityType || "").toUpperCase())
    ) {
      protectedAuditLogCount++;
    } else {
      testingBusinessAuditLogIds.push(log.id);
    }
  }

  const categoryEPlan: CategoryEResolutionPlan = {
    applyCategoryE,
    pruneBusinessAuditLogs,
    brandsToPreserve,
    brandsToDeleteIds,
    unitsToPreserve,
    unitsToDeleteIds,
    categoriesToPreserve,
    categoriesToDeleteIds,
    subCategoriesToDeleteIds,
    expenseCategoriesToPreserve,
    expenseCategoriesToDeleteIds,
    incomeCategoriesToPreserve,
    incomeCategoriesToDeleteIds,
    departmentsToPreserve,
    departmentsToDeleteIds,
    designationsToPreserve,
    designationsToDeleteIds,
    shiftsToPreserve,
    shiftsToDeleteIds,
    leaveTypesToPreserve,
    leaveTypesToDeleteIds,
    protectedAuditLogCount,
    testingBusinessAuditLogIds,
    warnings: categoryEWarnings,
  };

  const categoryEEntries: Array<{
    model: string;
    table: string;
    total: number;
    deleteIds: string[];
    preserved: PreservedRecordDetail[];
    active: boolean;
    notes: string;
  }> = [
    { model: "subCategory", table: "subcategories", total: subCategories.length, deleteIds: subCategoriesToDeleteIds, preserved: [], active: applyCategoryE, notes: "Delete testing subcategories" },
    { model: "category", table: "categories", total: categories.length, deleteIds: categoriesToDeleteIds, preserved: categoriesToPreserve, active: applyCategoryE, notes: "Delete testing categories; keep explicitly approved" },
    { model: "brand", table: "brands", total: brands.length, deleteIds: brandsToDeleteIds, preserved: brandsToPreserve, active: applyCategoryE, notes: "Preserve official M. Bilal brand; remove testing brands" },
    { model: "unit", table: "units", total: units.length, deleteIds: unitsToDeleteIds, preserved: unitsToPreserve, active: applyCategoryE, notes: "Preserve Pieces/Pcs; remove testing units" },
    { model: "expenseCategory", table: "expense_categories", total: expenseCategories.length, deleteIds: expenseCategoriesToDeleteIds, preserved: expenseCategoriesToPreserve, active: applyCategoryE, notes: "Delete testing expense categories" },
    { model: "incomeCategory", table: "income_categories", total: incomeCategories.length, deleteIds: incomeCategoriesToDeleteIds, preserved: incomeCategoriesToPreserve, active: applyCategoryE, notes: "Delete testing income categories" },
    { model: "department", table: "departments", total: departments.length, deleteIds: departmentsToDeleteIds, preserved: departmentsToPreserve, active: applyCategoryE, notes: "Preserve user-linked employee departments; remove testing ones" },
    { model: "designation", table: "designations", total: designations.length, deleteIds: designationsToDeleteIds, preserved: designationsToPreserve, active: applyCategoryE, notes: "Preserve user-linked employee designations; remove testing ones" },
    { model: "shift", table: "shifts", total: shifts.length, deleteIds: shiftsToDeleteIds, preserved: shiftsToPreserve, active: applyCategoryE, notes: "Preserve user-linked employee shifts; remove testing ones" },
    { model: "leaveType", table: "leave_types", total: leaveTypes.length, deleteIds: leaveTypesToDeleteIds, preserved: leaveTypesToPreserve, active: applyCategoryE, notes: "Remove testing leave types" },
    {
      model: "auditLog",
      table: "audit_logs",
      total: auditLogs.length,
      deleteIds: testingBusinessAuditLogIds,
      preserved: [{ id: "protected-security-logs", label: `${protectedAuditLogCount} auth/RBAC/security logs`, reason: "Strictly protected security & auth history" }],
      active: pruneBusinessAuditLogs,
      notes: "Auth/RBAC/security logs always preserved; business logs pruned only with --prune-business-audit-logs",
    },
  ];

  let categoryERecordsToDelete = 0;
  for (const e of categoryEEntries) {
    const delCount = e.active ? e.deleteIds.length : 0;
    categoryERecordsToDelete += delCount;
    tableClassification.push({
      model: e.model,
      table: e.table,
      category: "E_SELECTIVE_REVIEW",
      action: e.active ? "SELECTIVE_CLEANUP" : "PRESERVE_PENDING_REVIEW",
      currentCount: e.total,
      proposedDeleteCount: delCount,
      proposedPreserveCount: e.total - delCount,
      proposedResetCount: 0,
      expectedPostCleanupCount: e.total - delCount,
      preservedRecords: e.preserved,
      proposedDeleteIds: e.active ? e.deleteIds : [],
      notes: e.notes,
    });
  }

  // Detect potential orphaned product images (reported only — NEVER deleted from Cloudinary)
  const productsWithImages: Array<{ image: string | null; images: string | null }> = await db.product.findMany({
    select: { image: true, images: true },
  });
  const imageUrls = new Set<string>();
  for (const p of productsWithImages) {
    if (p.image && p.image.trim()) imageUrls.add(p.image.trim());
    if (p.images) {
      try {
        const parsed = JSON.parse(p.images);
        if (Array.isArray(parsed)) {
          for (const url of parsed) {
            if (typeof url === "string" && url.trim()) imageUrls.add(url.trim());
          }
        }
      } catch {
        if (p.images.trim()) imageUrls.add(p.images.trim());
      }
    }
  }

  const manifestHash = computeManifestHash({
    targetHost: host,
    targetDatabase: database,
    userRbacFingerprint,
    protectedConfigFingerprint,
    schemaVerification,
    datasetIdentitySha256,
    tableClassification,
    categoryEPlan,
    inactiveUserPlan,
    freshSetupPlan,
    productionHandoverPlan,
  });

  const deletionOrder = [
    ...FK_SAFE_DELETION_PLAN.map((t) => t.table),
    productionHandoverMode ? "customers (all — production handover)" : "customers (non-walkin only; reset walk-in balances)",
    "accounts (reset balance to 0.0000)",
    ...(applyCategoryE
      ? [
          "subcategories (selective)",
          "categories (selective)",
          freshSetupMode ? "brands (all — fresh-setup mode)" : "brands (selective — preserve M. Bilal)",
          freshSetupMode ? "units (all — fresh-setup mode)" : "units (selective — preserve Pieces/Pcs)",
          "expense_categories (selective)",
          "income_categories (selective)",
          "departments (selective)",
          "designations (selective)",
          "shifts (selective)",
          "leave_types (selective)",
        ]
      : []),
    ...(productionHandoverMode
      ? ["audit_logs (all testing logs — production handover)", "refresh_tokens (all — production handover)"]
      : pruneBusinessAuditLogs
        ? ["audit_logs (testing business logs only; auth/RBAC preserved)"]
        : []),
    ...(removeInactiveUsers && !productionHandoverMode
      ? [
          "refresh_tokens (allowlisted inactive users only)",
          "settings (allowlisted inactive user-scoped settings only)",
          "users (explicitly allowlisted inactive users only)",
        ]
      : []),
    ...(freshSetupMode || productionHandoverMode
      ? [
          "settings (obsolete USER_REGISTER_ASSIGNMENT & template placeholders only)",
          "store_invoice_settings (all — fresh-setup/production handover)",
          "branch_pricing_access_rules (all — fresh-setup/production handover)",
          productionHandoverMode
            ? "users (re-link Super Admin to SUPER_ADMIN, store_id = NULL; delete all other active & inactive users)"
            : "users (set store_id = NULL on preserved active users)",
          ...(productionHandoverMode
            ? [
                "role_permissions (custom/testing roles only; preserve all 6 built-in system roles)",
                "roles (custom/testing roles only; preserve SUPER_ADMIN, ADMIN, CASHIER, ACCOUNTANT, INVENTORY, SUPERVISOR)",
              ]
            : []),
          "cash_registers (all — fresh-setup mode)",
          "stores (all — fresh-setup mode)",
          "warehouses (all — fresh-setup mode)",
        ]
      : []),
  ];

  return {
    version: "3.0.0",
    generatedAt: new Date().toISOString(),
    targetHost: host,
    targetDatabase: database,
    userRbacFingerprint,
    protectedConfigFingerprint,
    schemaVerification,
    datasetIdentitySha256,
    deletionOrder,
    tableClassification,
    categoryEPlan,
    inactiveUserPlan,
    freshSetupPlan,
    productionHandoverPlan,
    unresolvedDependencies,
    summary: {
      totalTablesClassified: tableClassification.length + 1, // + _prisma_migrations
      preservedTablesCount: PRESERVED_SYSTEM_TABLES.length + 1,
      transactionRecordsToDelete,
      testingMasterRecordsToDelete,
      categoryERecordsToDelete,
      inactiveUsersToDelete: removeInactiveUsers ? approvedInactiveUserIds.length : 0,
      inactiveRefreshTokensToDelete: removeInactiveUsers ? inactiveRefreshTokenRowsToDelete.length : 0,
      inactiveSettingsToDelete: removeInactiveUsers ? inactiveUserSettingIdsToDelete.length : 0,
      accountsToResetBalance: accountCount,
      walkInCustomersToReset: walkInCustomers.length,
      testingCustomersToDelete: testingCustomers.length,
      protectedAuditLogs: protectedAuditLogCount,
      testingBusinessAuditLogs: testingBusinessAuditLogIds.length,
      potentialOrphanedProductImages: imageUrls.size,
      userLinkedEmployeesPreserved: protectedEmployees.length,
    },
    blockers,
    manifestHash,
  };
}

export async function runHandoverCleanup(
  prismaClient: any,
  databaseUrl: string,
  options: CleanupCliOptions
): Promise<CleanupResult> {
  const liveManifest = await buildCleanupManifest(prismaClient, databaseUrl, options);

  if (options.mode === "dry-run") {
    if (options.manifestOutPath) {
      fs.mkdirSync(path.dirname(path.resolve(options.manifestOutPath)), { recursive: true });
      fs.writeFileSync(options.manifestOutPath, JSON.stringify(liveManifest, null, 2), "utf8");
    }
    return {
      mode: "dry-run",
      manifest: liveManifest,
      executed: false,
      deletedCounts: {},
      accountsReset: 0,
      walkInCustomersReset: 0,
    };
  }

  // --- PHASE 2 HARDENED EXECUTION GATES ---
  if (liveManifest.blockers.length > 0) {
    throw new Error(`Cleanup aborted due to blockers: ${liveManifest.blockers.join("; ")}`);
  }
  if (!options.targetHost || options.targetHost !== liveManifest.targetHost) {
    throw new Error(
      `Target host confirmation mismatch. Expected --target-host "${liveManifest.targetHost}", received "${options.targetHost || ""}".`
    );
  }
  if (!options.targetDb || options.targetDb !== liveManifest.targetDatabase) {
    throw new Error(
      `Target database confirmation mismatch. Expected --target-db "${liveManifest.targetDatabase}", received "${options.targetDb || ""}".`
    );
  }
  const expectedToken = liveManifest.productionHandoverPlan?.enabled
    ? liveManifest.productionHandoverPlan.mode === "local"
      ? `CLEANUP-LOCAL-HANDOVER-${liveManifest.targetDatabase}`
      : `CLEANUP-PRODUCTION-HANDOVER-${liveManifest.targetDatabase}`
    : `CLEANUP-HANDOVER-${liveManifest.targetDatabase}`;
  if (!options.confirmToken || options.confirmToken !== expectedToken) {
    throw new Error(`Invalid or missing --confirm-token. Expected "${expectedToken}".`);
  }
  if (!options.backupRestoreVerified) {
    throw new Error("Missing --backup-restore-verified attestation confirming backup restoration test succeeded.");
  }
  if (!options.maintenanceWindowConfirmed) {
    throw new Error("Missing --maintenance-window-confirmed attestation confirming API/writers are stopped.");
  }
  if (!options.manifestPath || !fs.existsSync(options.manifestPath)) {
    throw new Error("Approved --manifest JSON file is required and must exist on disk.");
  }

  const approvedManifest: CleanupManifest = JSON.parse(fs.readFileSync(options.manifestPath, "utf8"));
  if (
    approvedManifest.targetHost !== liveManifest.targetHost ||
    approvedManifest.targetDatabase !== liveManifest.targetDatabase
  ) {
    throw new Error("Approved manifest target host/database does not match live database target.");
  }
  if (approvedManifest.schemaVerification.schemaFingerprintSha256 !== liveManifest.schemaVerification.schemaFingerprintSha256) {
    throw new Error("Live database schema/FK fingerprint differs from approved manifest. Aborting.");
  }
  if (approvedManifest.datasetIdentitySha256 !== liveManifest.datasetIdentitySha256) {
    throw new Error(
      "Live database record identities or balances changed since approved manifest was generated (stale manifest). Re-run dry-run and re-approve."
    );
  }
  if (approvedManifest.manifestHash !== liveManifest.manifestHash) {
    throw new Error(
      `Approved manifest hash mismatch (expected ${approvedManifest.manifestHash}, live ${liveManifest.manifestHash}). Aborting.`
    );
  }

  if (!options.backupFilePath || !fs.existsSync(options.backupFilePath)) {
    throw new Error("Fresh verified --backup-file is required and must exist before execution.");
  }
  if (!options.backupSha256) {
    throw new Error("--backup-sha256 checksum is required to verify backup integrity before execution.");
  }
  const actualBackupHash = computeFileSha256(options.backupFilePath);
  if (actualBackupHash.toLowerCase() !== options.backupSha256.trim().toLowerCase()) {
    throw new Error(`Backup file SHA-256 mismatch (expected ${options.backupSha256}, actual ${actualBackupHash}). Aborting.`);
  }
  const backupStat = fs.statSync(options.backupFilePath);
  if (backupStat.size === 0) {
    throw new Error("Backup file is empty (0 bytes). Aborting.");
  }
  const backupHeader = fs.readFileSync(options.backupFilePath, "utf8").slice(0, 8192);
  // Compatible with mysqldump with OR without --databases (checks standard `-- Host: ... Database: <db>` and `USE <db>`)
  const dbCommentMatch = backupHeader.match(/--\s*Host:\s*\S+\s+Database:\s*(\S+)/i);
  if (dbCommentMatch && dbCommentMatch[1] !== liveManifest.targetDatabase) {
    throw new Error(
      `Backup file header indicates database "${dbCommentMatch[1]}", which does not match target database "${liveManifest.targetDatabase}".`
    );
  }
  const useStmtMatch = backupHeader.match(/USE\s+`?([a-zA-Z0-9_]+)`?\s*;/i);
  if (useStmtMatch && useStmtMatch[1] !== liveManifest.targetDatabase) {
    throw new Error(
      `Backup file USE statement targets database "${useStmtMatch[1]}", which does not match target database "${liveManifest.targetDatabase}".`
    );
  }
  if (!/(CREATE\s+TABLE|INSERT\s+INTO|MySQL\s+dump|MariaDB\s+dump)/i.test(backupHeader)) {
    throw new Error("Backup file does not appear to be a valid MySQL SQL dump. Aborting.");
  }

  const deletedCounts: Record<string, number> = {};
  let accountsReset = 0;
  let walkInCustomersReset = 0;
  let usersUnassignedStoreCount = 0;
  let postUserFingerprint: UserRbacFingerprint | undefined;
  let postConfigFingerprint: ProtectedConfigFingerprint | undefined;
  let postProtectedUsersFingerprintSha256: string | undefined;
  let postFreshSetupUserIdentityFingerprintSha256: string | undefined;
  let postSuperAdminFingerprintSha256: string | undefined;
  const inactivePlan = liveManifest.inactiveUserPlan;
  const inactiveRemovalEnabled = Boolean(inactivePlan?.enabled);
  const freshPlan = liveManifest.freshSetupPlan;
  const freshSetupEnabled = Boolean(freshPlan?.enabled);
  const prodPlan = liveManifest.productionHandoverPlan;
  const productionHandoverEnabled = Boolean(prodPlan?.enabled);
  const isLocalHandover = Boolean(prodPlan?.enabled && prodPlan?.mode === "local");

  // --- SINGLE ATOMIC TRANSACTIONAL CLEANUP ---
  await prismaClient.$transaction(
    async (tx: any) => {
      const preTxUserFp = await computeUserRbacFingerprint(tx);
      const preTxConfigFp = await computeProtectedConfigFingerprint(tx);
      if (preTxUserFp.fingerprintSha256 !== liveManifest.userRbacFingerprint.fingerprintSha256) {
        throw new Error("User/RBAC state changed immediately before transaction start. Aborting.");
      }
      if (preTxConfigFp.fingerprintSha256 !== liveManifest.protectedConfigFingerprint.fingerprintSha256) {
        throw new Error("Protected system config changed immediately before transaction start. Aborting.");
      }

      const preTxSuperAdminFp = productionHandoverEnabled
        ? await computeSuperAdminCredentialFingerprint(tx, prodPlan!.superAdminUserId)
        : undefined;
      if (productionHandoverEnabled && preTxSuperAdminFp !== prodPlan!.superAdminCredentialFingerprintSha256) {
        throw new Error("Protected Super Admin credentials changed immediately before transaction start. Aborting.");
      }

      const preTxSystemRolesFp =
        productionHandoverEnabled && prodPlan?.preservedSystemRoleIds?.length
          ? await computePreservedSystemRolesFingerprint(tx, prodPlan.preservedSystemRoleIds)
          : undefined;
      if (
        productionHandoverEnabled &&
        prodPlan?.preservedSystemRolesFingerprintSha256 &&
        preTxSystemRolesFp !== prodPlan.preservedSystemRolesFingerprintSha256
      ) {
        throw new Error("Protected built-in system roles or permissions changed immediately before transaction start. Aborting.");
      }

      const preTxProtectedUsersFp = inactiveRemovalEnabled
        ? await computeProtectedUsersFingerprint(tx, inactivePlan!.protectedUserIds)
        : undefined;
      const preTxRemainingConfigFp = inactiveRemovalEnabled
        ? await computeProtectedConfigFingerprint(tx, inactivePlan!.inactiveUserSettingIdsToDelete)
        : undefined;
      const preTxFreshUserIdFp = freshSetupEnabled
        ? await computeFreshSetupUserIdentityFingerprint(
            tx,
            inactiveRemovalEnabled ? inactivePlan!.approvedInactiveUserIds : []
          )
        : undefined;
      const preTxFreshCompaniesAndSettingsFp = freshSetupEnabled
        ? await computePreservedCompaniesAndSettingsFingerprint(tx, freshPlan!.obsoleteSettingIdsToDelete)
        : undefined;

      // 1. Delete Category B + C in strict FK-safe order
      for (const item of FK_SAFE_DELETION_PLAN) {
        if (item.model === "employee" && !productionHandoverEnabled) {
          const allTxUsers: Array<{ id: string; email: string }> = await tx.user.findMany({
            select: { id: true, email: true },
          });
          const inactiveSet = new Set(inactiveRemovalEnabled ? inactivePlan!.approvedInactiveUserIds : []);
          const survivingUsers = allTxUsers.filter((u) => !inactiveSet.has(u.id));
          const protectedEmails = survivingUsers.map((u) => u.email).filter(Boolean);
          const res = await tx.employee.deleteMany({
            where:
              protectedEmails.length > 0
                ? { OR: [{ email: null }, { email: { notIn: protectedEmails } }] }
                : {},
          });
          deletedCounts[item.table] = res.count;
        } else {
          const res = await tx[item.model].deleteMany({});
          deletedCounts[item.table] = res.count;
        }

        if (options.injectFailureAfterTable && options.injectFailureAfterTable === item.table) {
          throw new Error(`Injected failure after cleaning table "${item.table}" to verify atomic rollback.`);
        }
      }

      // 2. Category D — Customers
      if (productionHandoverEnabled) {
        deletedCounts["customers"] = (await tx.customer.deleteMany({})).count;
      } else {
        const allCustomers: Array<{ id: string; name: string }> = await tx.customer.findMany({
          select: { id: true, name: true },
        });
        const walkInIds = allCustomers.filter(isWalkInCustomer).map((c) => c.id);
        const testingCustomerIds = allCustomers.filter((c) => !isWalkInCustomer(c)).map((c) => c.id);

        deletedCounts["customers"] =
          testingCustomerIds.length > 0
            ? (await tx.customer.deleteMany({ where: { id: { in: testingCustomerIds } } })).count
            : 0;

        if (walkInIds.length > 0) {
          walkInCustomersReset = (
            await tx.customer.updateMany({
              where: { id: { in: walkInIds } },
              data: { openingBalance: 0, currentBalance: 0, advanceBalance: 0, loyaltyPoints: 0, discountPercent: 0 },
            })
          ).count;
        }
      }

      // 3. Category D — Chart of Accounts balance reset
      accountsReset = (await tx.account.updateMany({ data: { balance: 0 } })).count;

      // 4. Category E — Selective Cleanup (ONLY when explicitly approved in manifest + CLI)
      const catE = liveManifest.categoryEPlan;
      if (catE.applyCategoryE) {
        const selectiveSteps: Array<{ model: string; table: string; ids: string[] }> = [
          { model: "subCategory", table: "subcategories", ids: catE.subCategoriesToDeleteIds },
          { model: "category", table: "categories", ids: catE.categoriesToDeleteIds },
          { model: "brand", table: "brands", ids: catE.brandsToDeleteIds },
          { model: "unit", table: "units", ids: catE.unitsToDeleteIds },
          { model: "expenseCategory", table: "expense_categories", ids: catE.expenseCategoriesToDeleteIds },
          { model: "incomeCategory", table: "income_categories", ids: catE.incomeCategoriesToDeleteIds },
          { model: "department", table: "departments", ids: catE.departmentsToDeleteIds },
          { model: "designation", table: "designations", ids: catE.designationsToDeleteIds },
          { model: "shift", table: "shifts", ids: catE.shiftsToDeleteIds },
          { model: "leaveType", table: "leave_types", ids: catE.leaveTypesToDeleteIds },
        ];
        for (const step of selectiveSteps) {
          deletedCounts[step.table] =
            step.ids.length > 0 ? (await tx[step.model].deleteMany({ where: { id: { in: step.ids } } })).count : 0;
        }
      }

      if (productionHandoverEnabled) {
        if (catE.pruneBusinessAuditLogs && catE.testingBusinessAuditLogIds.length > 0) {
          deletedCounts["audit_logs"] = (
            await tx.auditLog.deleteMany({ where: { id: { in: catE.testingBusinessAuditLogIds } } })
          ).count;
        }
        deletedCounts["refresh_tokens"] = (await tx.refreshToken.deleteMany({})).count;
      } else if (catE.pruneBusinessAuditLogs && catE.testingBusinessAuditLogIds.length > 0) {
        deletedCounts["audit_logs"] = (
          await tx.auditLog.deleteMany({ where: { id: { in: catE.testingBusinessAuditLogIds } } })
        ).count;
      }

      // 4b. Explicit Approved Inactive User Cleanup (STRICT allowlist only — skipped when productionHandover handles full user cleanup)
      if (!productionHandoverEnabled && inactiveRemovalEnabled && inactivePlan) {
        const targetInactiveIds = inactivePlan.approvedInactiveUserIds;
        const activeConflictCount = await tx.user.count({
          where: { id: { in: targetInactiveIds }, isActive: true },
        });
        if (activeConflictCount > 0) {
          throw new Error("CRITICAL SAFETY ABORT: One or more target user IDs became active before deletion.");
        }

        const remainingActorAuditRefs = await tx.auditLog.count({
          where: { userId: { in: targetInactiveIds } },
        });
        if (remainingActorAuditRefs > 0) {
          throw new Error(
            `CRITICAL SAFETY ABORT: ${remainingActorAuditRefs} preserved audit log(s) reference removed user(s) via user_id.`
          );
        }

        deletedCounts["refresh_tokens"] = (
          await tx.refreshToken.deleteMany({ where: { userId: { in: targetInactiveIds } } })
        ).count;

        deletedCounts["settings"] =
          inactivePlan.inactiveUserSettingIdsToDelete.length > 0
            ? (await tx.setting.deleteMany({ where: { id: { in: inactivePlan.inactiveUserSettingIdsToDelete } } })).count
            : 0;

        const userDelRes = await tx.user.deleteMany({
          where: { id: { in: targetInactiveIds }, isActive: false },
        });
        deletedCounts["users"] = userDelRes.count;
        if (userDelRes.count !== targetInactiveIds.length) {
          throw new Error(
            `CRITICAL SAFETY ABORT: Expected to delete ${targetInactiveIds.length} inactive user(s), actually deleted ${userDelRes.count}.`
          );
        }

        if (options.injectFailureAfterTable && options.injectFailureAfterTable === "users") {
          throw new Error('Injected failure after cleaning table "users" to verify atomic rollback.');
        }
      }

      // 4c. Explicit Complete Fresh-Setup / Production Handover Cleanup
      if (freshSetupEnabled && freshPlan) {
        if (freshPlan.obsoleteSettingIdsToDelete.length > 0) {
          const prevDel = deletedCounts["settings"] || 0;
          const setDel = await tx.setting.deleteMany({
            where: { id: { in: freshPlan.obsoleteSettingIdsToDelete } },
          });
          deletedCounts["settings"] = prevDel + setDel.count;
        }

        // Remove store-specific invoice settings & branch pricing access rules before deleting stores & users
        deletedCounts["store_invoice_settings"] = (await tx.storeInvoiceSetting.deleteMany({})).count;
        if (tx.branchPricingAccessRule?.deleteMany) {
          deletedCounts["branch_pricing_access_rules"] = (await tx.branchPricingAccessRule.deleteMany({})).count;
        }

        if (productionHandoverEnabled && prodPlan) {
          // Re-link explicitly protected Super Admin to SUPER_ADMIN role & clear storeId / branchScope
          await tx.user.update({
            where: { id: prodPlan.superAdminUserId },
            data: { roleId: prodPlan.superAdminRoleId, storeId: null, branchScope: "SINGLE_STORE" },
          });
          usersUnassignedStoreCount = 1;

          // Remove all other users (active & inactive)
          deletedCounts["users"] = (
            await tx.user.deleteMany({ where: { id: { not: prodPlan.superAdminUserId } } })
          ).count;

          // Remove targeted role-permission links and roles
          if (prodPlan.rolesToDeleteIds.length > 0) {
            deletedCounts["role_permissions"] = (
              await tx.rolePermission.deleteMany({ where: { roleId: { in: prodPlan.rolesToDeleteIds } } })
            ).count;
            deletedCounts["roles"] = (
              await tx.role.deleteMany({ where: { id: { in: prodPlan.rolesToDeleteIds } } })
            ).count;
          } else {
            deletedCounts["roles"] = 0;
          }

          // Neutralize any testing branch address in global receipt headerMessage
          const receiptSetting = await tx.setting.findFirst({ where: { key: "receipt" } });
          if (receiptSetting) {
            try {
              const parsed = JSON.parse(receiptSetting.value);
              if (parsed && typeof parsed === "object" && parsed.headerMessage) {
                parsed.headerMessage = "";
                await tx.setting.update({
                  where: { id: receiptSetting.id },
                  data: { value: JSON.stringify(parsed) },
                });
              }
            } catch {
              // preserve as-is if non-JSON
            }
          }
        } else {
          // Unassign obsolete storeId on surviving active users BEFORE deleting stores (never deletes users!)
          const unassignRes = await tx.user.updateMany({
            where: { storeId: { not: null } },
            data: { storeId: null },
          });
          usersUnassignedStoreCount = unassignRes.count;
        }

        deletedCounts["cash_registers"] = (await tx.cashRegister.deleteMany({})).count;
        if (options.injectFailureAfterTable === "cash_registers") {
          throw new Error('Injected failure after cleaning table "cash_registers" to verify atomic rollback.');
        }

        deletedCounts["stores"] = (await tx.store.deleteMany({})).count;
        if (options.injectFailureAfterTable === "stores") {
          throw new Error('Injected failure after cleaning table "stores" to verify atomic rollback.');
        }

        deletedCounts["warehouses"] = (await tx.warehouse.deleteMany({})).count;
        if (options.injectFailureAfterTable === "warehouses") {
          throw new Error('Injected failure after cleaning table "warehouses" to verify atomic rollback.');
        }
      }

      // 5. PRE-COMMIT USER, RBAC & PROTECTED CONFIG INTEGRITY GATES
      postUserFingerprint = await computeUserRbacFingerprint(tx);
      postConfigFingerprint = await computeProtectedConfigFingerprint(tx);

      if (productionHandoverEnabled && prodPlan) {
        postSuperAdminFingerprintSha256 = await computeSuperAdminCredentialFingerprint(tx, prodPlan.superAdminUserId);
        if (postSuperAdminFingerprintSha256 !== preTxSuperAdminFp) {
          throw new Error(
            "CRITICAL INTEGRITY FAILURE: Protected Super Admin credentials or profile changed during production handover! Rolling back."
          );
        }
        const survivingSuperAdmin = await tx.user.findUnique({
          where: { id: prodPlan.superAdminUserId },
          select: { id: true, storeId: true, isActive: true, role: { select: { name: true } } },
        });
        if (
          !survivingSuperAdmin ||
          !survivingSuperAdmin.isActive ||
          survivingSuperAdmin.storeId !== null ||
          survivingSuperAdmin.role?.name !== "SUPER_ADMIN"
        ) {
          throw new Error("CRITICAL INTEGRITY FAILURE: Surviving Super Admin role/status verification failed! Rolling back.");
        }
        const expectedRolesCount = prodPlan.preservedSystemRoleNames?.length || BUILT_IN_SYSTEM_ROLE_NAMES.length;
        if (postUserFingerprint.userCount !== 1 || postUserFingerprint.roleCount !== expectedRolesCount) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: Handover requires 1 user and ${expectedRolesCount} preserved system role(s), found users=${postUserFingerprint.userCount}, roles=${postUserFingerprint.roleCount}.`
          );
        }
        if (prodPlan.preservedSystemRoleIds?.length && preTxSystemRolesFp) {
          const postSystemRolesFp = await computePreservedSystemRolesFingerprint(tx, prodPlan.preservedSystemRoleIds);
          if (postSystemRolesFp !== preTxSystemRolesFp) {
            throw new Error(
              "CRITICAL INTEGRITY FAILURE: Preserved built-in system roles or their role_permissions changed during handover! Rolling back."
            );
          }
        }
        const remainingInvoiceSettings = await tx.storeInvoiceSetting.count();
        const remainingBranchPricingRules = tx.branchPricingAccessRule?.count
          ? await tx.branchPricingAccessRule.count()
          : 0;
        const remainingCustomers = await tx.customer.count();
        const remainingEmployees = await tx.employee.count();
        const nonZeroAccountCount = await tx.account.count({ where: { balance: { not: 0 } } });
        if (
          postConfigFingerprint.storeCount !== 0 ||
          postConfigFingerprint.warehouseCount !== 0 ||
          postConfigFingerprint.cashRegisterCount !== 0 ||
          remainingInvoiceSettings !== 0 ||
          remainingBranchPricingRules !== 0 ||
          remainingCustomers !== 0 ||
          remainingEmployees !== 0 ||
          nonZeroAccountCount !== 0
        ) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: Post-handover residual records detected (stores=${postConfigFingerprint.storeCount}, warehouses=${postConfigFingerprint.warehouseCount}, registers=${postConfigFingerprint.cashRegisterCount}, invoiceSettings=${remainingInvoiceSettings}, branchPricingRules=${remainingBranchPricingRules}, customers=${remainingCustomers}, employees=${remainingEmployees}, nonZeroAccounts=${nonZeroAccountCount}).`
          );
        }
      } else if (freshSetupEnabled && freshPlan) {
        postFreshSetupUserIdentityFingerprintSha256 = await computeFreshSetupUserIdentityFingerprint(tx);
        if (postFreshSetupUserIdentityFingerprintSha256 !== preTxFreshUserIdFp) {
          throw new Error(
            "CRITICAL INTEGRITY FAILURE: Surviving user identities, password hashes, or RBAC roles changed during fresh-setup cleanup! Rolling back."
          );
        }
        const expectedSurvivingUsers = inactiveRemovalEnabled
          ? inactivePlan!.protectedUserIds.length
          : preTxUserFp.userCount;
        if (postUserFingerprint.userCount !== expectedSurvivingUsers) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: Expected ${expectedSurvivingUsers} surviving active users, found ${postUserFingerprint.userCount}.`
          );
        }
        const remainingStoreAssigned = await tx.user.count({ where: { storeId: { not: null } } });
        if (remainingStoreAssigned !== 0) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: ${remainingStoreAssigned} user(s) still reference a deleted storeId.`
          );
        }
        if (
          postConfigFingerprint.storeCount !== 0 ||
          postConfigFingerprint.warehouseCount !== 0 ||
          postConfigFingerprint.cashRegisterCount !== 0
        ) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: Fresh-Setup expected 0 stores/warehouses/registers, found stores=${postConfigFingerprint.storeCount}, warehouses=${postConfigFingerprint.warehouseCount}, registers=${postConfigFingerprint.cashRegisterCount}.`
          );
        }
        const postCompaniesAndSettingsFp = await computePreservedCompaniesAndSettingsFingerprint(tx);
        if (postCompaniesAndSettingsFp !== preTxFreshCompaniesAndSettingsFp) {
          throw new Error(
            "CRITICAL INTEGRITY FAILURE: Preserved company record or non-template system settings changed during fresh-setup cleanup! Rolling back."
          );
        }
      } else if (inactiveRemovalEnabled && inactivePlan) {
        postProtectedUsersFingerprintSha256 = await computeProtectedUsersFingerprint(tx, inactivePlan.protectedUserIds);
        if (postProtectedUsersFingerprintSha256 !== preTxProtectedUsersFp) {
          throw new Error(
            "CRITICAL INTEGRITY FAILURE: Protected active users or RBAC state changed during cleanup! Rolling back."
          );
        }
        if (postUserFingerprint.userCount !== inactivePlan.protectedUserIds.length) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: Expected ${inactivePlan.protectedUserIds.length} surviving users, found ${postUserFingerprint.userCount}.`
          );
        }
        const survivingInactiveCount = await tx.user.count({ where: { isActive: false } });
        if (survivingInactiveCount !== 0) {
          throw new Error(
            `CRITICAL INTEGRITY FAILURE: ${survivingInactiveCount} inactive user(s) still remain after approved cleanup.`
          );
        }
        if (postConfigFingerprint.fingerprintSha256 !== preTxRemainingConfigFp!.fingerprintSha256) {
          throw new Error(
            "CRITICAL INTEGRITY FAILURE: Global POS configuration or active user register settings changed during cleanup! Rolling back."
          );
        }
      } else {
        if (postUserFingerprint.fingerprintSha256 !== preTxUserFp.fingerprintSha256) {
          throw new Error("CRITICAL INTEGRITY FAILURE: User/RBAC fingerprint changed during cleanup! Rolling back.");
        }
        if (postConfigFingerprint.fingerprintSha256 !== preTxConfigFp.fingerprintSha256) {
          throw new Error("CRITICAL INTEGRITY FAILURE: Protected config fingerprint changed during cleanup! Rolling back.");
        }
      }

      // 6. PRE-COMMIT ZERO-TRANSACTION ASSERTION
      for (const item of FK_SAFE_DELETION_PLAN) {
        if (item.model === "employee") continue;
        const remaining = await tx[item.model].count();
        if (remaining !== 0) {
          throw new Error(`Post-cleanup assertion failed: table "${item.table}" still has ${remaining} row(s).`);
        }
      }

      // 7. SANITIZED AUDIT LOG OF CLEANUP EXECUTION
      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            action: "HANDOVER_CLEANUP_EXECUTED",
            entityType: "SYSTEM",
            entityId: liveManifest.targetDatabase,
            newValues: JSON.stringify({
              manifestHash: liveManifest.manifestHash,
              executedAt: new Date().toISOString(),
              preservedUsers: postUserFingerprint.userCount,
              preservedRoles: postUserFingerprint.roleCount,
              removedInactiveUsers: inactiveRemovalEnabled ? deletedCounts["users"] || 0 : 0,
              accountsReset,
              walkInCustomersReset,
              applyCategoryE: catE.applyCategoryE,
              pruneBusinessAuditLogs: catE.pruneBusinessAuditLogs,
              freshSetupMode: freshSetupEnabled,
              usersUnassignedStoreCount,
              deletedCounts,
            }),
          },
        });
      }
    },
    { timeout: 120000 }
  );

  return {
    mode: "execute",
    manifest: liveManifest,
    executed: true,
    deletedCounts,
    accountsReset,
    walkInCustomersReset,
    usersUnassignedStoreCount,
    postCleanupUserRbacFingerprint: postUserFingerprint,
    postCleanupConfigFingerprint: postConfigFingerprint,
    postCleanupProtectedUsersFingerprintSha256: postProtectedUsersFingerprintSha256,
    postCleanupFreshSetupUserIdentityFingerprintSha256: postFreshSetupUserIdentityFingerprintSha256,
    postCleanupSuperAdminFingerprintSha256: postSuperAdminFingerprintSha256,
    auditLogRecorded: true,
  };
}

export function parseCleanupArgs(argv: string[]): CleanupCliOptions {
  const opts: CleanupCliOptions = { mode: "dry-run" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opts.mode = "execute";
    else if (arg === "--dry-run") opts.mode = "dry-run";
    else if (arg === "--env-file") opts.envFilePath = argv[++i];
    else if (arg === "--target-host") opts.targetHost = argv[++i];
    else if (arg === "--target-db") opts.targetDb = argv[++i];
    else if (arg === "--confirm-token") opts.confirmToken = argv[++i];
    else if (arg === "--manifest") opts.manifestPath = argv[++i];
    else if (arg === "--manifest-out") opts.manifestOutPath = argv[++i];
    else if (arg === "--backup-file") opts.backupFilePath = argv[++i];
    else if (arg === "--backup-sha256") opts.backupSha256 = argv[++i];
    else if (arg === "--backup-restore-verified") opts.backupRestoreVerified = true;
    else if (arg === "--maintenance-window-confirmed") opts.maintenanceWindowConfirmed = true;
    else if (arg === "--apply-category-e") opts.applyCategoryE = true;
    else if (arg === "--prune-business-audit-logs") opts.pruneBusinessAuditLogs = true;
    else if (arg === "--keep-category-ids") opts.keepCategoryIds = (argv[++i] || "").split(",").filter(Boolean);
    else if (arg === "--keep-expense-category-ids") opts.keepExpenseCategoryIds = (argv[++i] || "").split(",").filter(Boolean);
    else if (arg === "--keep-income-category-ids") opts.keepIncomeCategoryIds = (argv[++i] || "").split(",").filter(Boolean);
    else if (arg === "--remove-inactive-users") opts.removeInactiveUsers = true;
    else if (arg === "--remove-inactive-user-ids") opts.approvedInactiveUserIds = (argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--protected-user-ids") opts.protectedUserIds = (argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--fresh-setup") opts.freshSetupMode = true;
    else if (arg === "--confirm-fresh-setup") opts.confirmFreshSetup = true;
    else if (arg === "--production-handover") opts.productionHandoverMode = true;
    else if (arg === "--local-handover") opts.localHandoverMode = true;
    else if (arg === "--authorize-production-db") opts.authorizeProductionDb = argv[++i];
    else if (arg === "--super-admin-email") opts.superAdminEmail = argv[++i];
    else if (arg.startsWith("--")) {
      throw new Error(`Unsupported CLI option: "${arg}"`);
    }
  }
  return opts;
}
