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
  /** Test-only hook for failure-injection rollback verification. */
  injectFailureAfterTable?: string;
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
  unresolvedDependencies: string[];
  summary: {
    totalTablesClassified: number;
    preservedTablesCount: number;
    transactionRecordsToDelete: number;
    testingMasterRecordsToDelete: number;
    categoryERecordsToDelete: number;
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
  postCleanupUserRbacFingerprint?: UserRbacFingerprint;
  postCleanupConfigFingerprint?: ProtectedConfigFingerprint;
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
 * Exact FK-safe child-to-parent deletion order for Category B (30 tables) + Category C (12 tables).
 * Verified against database/prisma/schema.prisma and all 9 MySQL migrations.
 */
export const FK_SAFE_DELETION_PLAN: Array<{
  model: string;
  table: string;
  category: "B_TRANSACTION" | "C_TESTING_MASTER";
}> = [
  // --- Category B: Business Transaction Data (30 tables) ---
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
  { model: "stockAdjustmentItem", table: "stock_adjustment_items", category: "B_TRANSACTION" },
  { model: "stockAdjustment", table: "stock_adjustments", category: "B_TRANSACTION" },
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
  { model: "setting", table: "settings", notes: "Company settings, M. Bilal Collection branding, receipt templates" },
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
  /^(AUTH_|LOGIN|LOGOUT|REGISTER|PASSWORD|EMAIL_|USER_|ROLE_|PERMISSION_|SECURITY_|HANDOVER_CLEANUP)/i;

const PROTECTED_AUDIT_ENTITIES = new Set(["USER", "ROLE", "PERMISSION", "AUTH", "SECURITY", "SYSTEM"]);

const OFFICIAL_MBILAL_BRAND_REGEX = /^m\.?\s*bilal(\s+collections?)?$/i;
const LEGITIMATE_PIECES_UNIT_NAME_REGEX = /^(piece|pieces|pc|pcs)$/i;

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

export async function computeProtectedConfigFingerprint(db: any): Promise<ProtectedConfigFingerprint> {
  const [companies, stores, warehouses, cashRegisters, settings] = await Promise.all([
    db.company.findMany({ select: { id: true, name: true, code: true, email: true, currency: true }, orderBy: { id: "asc" } }),
    db.store.findMany({ select: { id: true, companyId: true, name: true, code: true, isActive: true }, orderBy: { id: "asc" } }),
    db.warehouse.findMany({ select: { id: true, companyId: true, name: true, code: true }, orderBy: { id: "asc" } }),
    db.cashRegister.findMany({ select: { id: true, storeId: true, name: true, terminalId: true, isActive: true }, orderBy: { id: "asc" } }),
    db.setting.findMany({ select: { id: true, companyId: true, group: true, key: true, value: true }, orderBy: { id: "asc" } }),
  ]);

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

export async function inspectSchemaAndEngines(db: any, databaseName: string): Promise<SchemaVerificationReport> {
  if (typeof db.$queryRaw !== "function") {
    return {
      checkedViaInformationSchema: false,
      tableCount: PRESERVED_SYSTEM_TABLES.length + FK_SAFE_DELETION_PLAN.length + 2 + AMBIGUOUS_REVIEW_TABLES.length + 1,
      migrationCount: 9,
      nonTransactionalTables: [],
      schemaFingerprintSha256: sha256(`simulated-schema:${databaseName}:66`),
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

  const modifiedTableSet = new Set([
    ...FK_SAFE_DELETION_PLAN.map((t) => t.table),
    "accounts",
    "customers",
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
    "applyCategoryE" | "pruneBusinessAuditLogs" | "keepCategoryIds" | "keepExpenseCategoryIds" | "keepIncomeCategoryIds"
  > = {}
): Promise<CleanupManifest> {
  const { host, database } = parseSanitizedDatabaseUrl(databaseUrl);
  const blockers: string[] = [];
  const unresolvedDependencies: string[] = [];

  const [userRbacFingerprint, protectedConfigFingerprint, schemaVerification, datasetIdentitySha256] =
    await Promise.all([
      computeUserRbacFingerprint(db),
      computeProtectedConfigFingerprint(db),
      inspectSchemaAndEngines(db, database),
      computeDatasetIdentityFingerprint(db),
    ]);

  if (userRbacFingerprint.userCount === 0) {
    blockers.push("No existing users found in target database — aborting to prevent operating on an uninitialized target.");
  }
  if (schemaVerification.nonTransactionalTables.length > 0) {
    blockers.push(
      `Non-transactional storage engine detected on modified tables: ${schemaVerification.nonTransactionalTables.join(", ")}`
    );
  }

  // Resolve preserved user emails to protect any user-linked employee records & their HRM dependencies
  const preservedUsers: Array<{ email: string }> = await db.user.findMany({ select: { email: true } });
  const userEmailSet = new Set(preservedUsers.map((u) => (u.email || "").toLowerCase()));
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

  // Category A: Preserved System Tables (10 Prisma models + _prisma_migrations)
  for (const item of PRESERVED_SYSTEM_TABLES) {
    const count = await db[item.model].count();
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
    auditLogs,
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
    db.auditLog.findMany({ select: { id: true, action: true, entityType: true }, orderBy: { id: "asc" } }),
  ]);

  const brandsToPreserve: PreservedRecordDetail[] = [];
  const brandsToDeleteIds: string[] = [];
  for (const b of brands) {
    if (isOfficialMBilalBrand(b.name)) {
      brandsToPreserve.push({ id: b.id, label: b.name, reason: "Official M. Bilal brand" });
    } else {
      brandsToDeleteIds.push(b.id);
    }
  }

  const unitsToPreserve: PreservedRecordDetail[] = [];
  const unitsToDeleteIds: string[] = [];
  for (const u of units) {
    if (isLegitimatePiecesUnit(u)) {
      unitsToPreserve.push({ id: u.id, label: `${u.name} (${u.shortName})`, reason: "Legitimate Pieces/Pcs system unit" });
    } else {
      unitsToDeleteIds.push(u.id);
    }
  }
  if (unitsToPreserve.length === 0) {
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
  });

  const deletionOrder = [
    ...FK_SAFE_DELETION_PLAN.map((t) => t.table),
    "customers (non-walkin only; reset walk-in balances)",
    "accounts (reset balance to 0.0000)",
    ...(applyCategoryE
      ? [
          "subcategories (selective)",
          "categories (selective)",
          "brands (selective — preserve M. Bilal)",
          "units (selective — preserve Pieces/Pcs)",
          "expense_categories (selective)",
          "income_categories (selective)",
          "departments (selective)",
          "designations (selective)",
          "shifts (selective)",
          "leave_types (selective)",
        ]
      : []),
    ...(pruneBusinessAuditLogs ? ["audit_logs (testing business logs only; auth/RBAC preserved)"] : []),
  ];

  return {
    version: "2.0.0",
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
    unresolvedDependencies,
    summary: {
      totalTablesClassified: tableClassification.length + 1, // + _prisma_migrations
      preservedTablesCount: PRESERVED_SYSTEM_TABLES.length + 1,
      transactionRecordsToDelete,
      testingMasterRecordsToDelete,
      categoryERecordsToDelete,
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
  const expectedToken = `CLEANUP-HANDOVER-${liveManifest.targetDatabase}`;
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
  let postUserFingerprint: UserRbacFingerprint | undefined;
  let postConfigFingerprint: ProtectedConfigFingerprint | undefined;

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

      // 1. Delete Category B + C in strict FK-safe order
      for (const item of FK_SAFE_DELETION_PLAN) {
        if (item.model === "employee") {
          const preservedUsers: Array<{ email: string }> = await tx.user.findMany({ select: { email: true } });
          const protectedEmails = preservedUsers.map((u) => u.email).filter(Boolean);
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

      if (catE.pruneBusinessAuditLogs && catE.testingBusinessAuditLogIds.length > 0) {
        deletedCounts["audit_logs"] = (
          await tx.auditLog.deleteMany({ where: { id: { in: catE.testingBusinessAuditLogIds } } })
        ).count;
      }

      // 5. PRE-COMMIT USER, RBAC & PROTECTED CONFIG INTEGRITY GATES
      postUserFingerprint = await computeUserRbacFingerprint(tx);
      if (postUserFingerprint.fingerprintSha256 !== preTxUserFp.fingerprintSha256) {
        throw new Error("CRITICAL INTEGRITY FAILURE: User/RBAC fingerprint changed during cleanup! Rolling back.");
      }

      postConfigFingerprint = await computeProtectedConfigFingerprint(tx);
      if (postConfigFingerprint.fingerprintSha256 !== preTxConfigFp.fingerprintSha256) {
        throw new Error("CRITICAL INTEGRITY FAILURE: Protected config fingerprint changed during cleanup! Rolling back.");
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
              accountsReset,
              walkInCustomersReset,
              applyCategoryE: catE.applyCategoryE,
              pruneBusinessAuditLogs: catE.pruneBusinessAuditLogs,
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
    postCleanupUserRbacFingerprint: postUserFingerprint,
    postCleanupConfigFingerprint: postConfigFingerprint,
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
  }
  return opts;
}
