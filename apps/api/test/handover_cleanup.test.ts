import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import {
  FK_SAFE_DELETION_PLAN,
  PRESERVED_SYSTEM_TABLES,
  AMBIGUOUS_REVIEW_TABLES,
  parseSanitizedDatabaseUrl,
  loadEnvFileSafe,
  isOfficialMBilalBrand,
  isLegitimatePiecesUnit,
  runHandoverCleanup,
} from "../../../database/src/handoverCleanup";

/**
 * Stateful in-memory transactional database simulator covering all 65 Prisma models.
 * Supports genuine snapshot-and-rollback semantics on any error thrown inside $transaction.
 */
function createIsolatedStatefulDb() {
  const state: Record<string, any[]> = {
    company: [{ id: "comp-1", name: "M. Bilal Collections", code: "MBILAL-01", email: "info@bilalofficial.com", currency: "PKR" }],
    store: [{ id: "store-1", companyId: "comp-1", name: "Main Boutique", code: "ST-01", isActive: true }],
    storeInvoiceSetting: [{ id: "sis-1", companyId: "comp-1", storeId: "store-1", storeAddress: "Main Boutique" }],
    missingStockCase: [],
    warehouse: [{ id: "wh-1", companyId: "comp-1", name: "Main Warehouse", code: "WH-01" }],
    role: [
      { id: "role-sa", name: "SUPER_ADMIN", description: "Super Admin", isSystem: true },
      { id: "role-adm", name: "ADMIN", description: "Admin", isSystem: true },
      { id: "role-csh", name: "CASHIER", description: "Cashier", isSystem: true },
    ],
    permission: [
      { id: "perm-1", slug: "pos.sell", module: "POS", description: "Sell" },
      { id: "perm-2", slug: "products.manage", module: "INVENTORY", description: "Manage" },
    ],
    rolePermission: [
      { roleId: "role-sa", permissionId: "perm-1" },
      { roleId: "role-sa", permissionId: "perm-2" },
      { roleId: "role-adm", permissionId: "perm-1" },
      { roleId: "role-csh", permissionId: "perm-1" },
    ],
    user: [
      {
        id: "u-sa",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-sa",
        name: "Super Admin",
        email: "superadmin@bilalofficial.com",
        passwordHash: "$2b$10$syntheticSuperAdminHashValueOnlyForTest",
        avatar: null,
        phone: "03001111111",
        emailVerified: true,
        googleId: null,
        pendingEmail: null,
        isActive: true,
      },
      {
        id: "u-adm",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-adm",
        name: "Store Admin",
        email: "admin@bilalofficial.com",
        passwordHash: "$2b$10$syntheticAdminHashValueOnlyForTest",
        avatar: null,
        phone: "03002222222",
        emailVerified: true,
        googleId: null,
        pendingEmail: null,
        isActive: true,
      },
      {
        id: "u-csh",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-csh",
        name: "POS Cashier",
        email: "cashier@bilalofficial.com",
        passwordHash: "$2b$10$syntheticCashierHashValueOnlyForTest",
        avatar: null,
        phone: "03003333333",
        emailVerified: true,
        googleId: null,
        pendingEmail: null,
        isActive: true,
      },
    ],
    refreshToken: [{ id: "rt-1", userId: "u-sa", tokenHash: "syntheticRefreshTokenHash" }],
    cashRegister: [{ id: "reg-01", storeId: "store-1", name: "Register 01", terminalId: "TERM-01", isActive: true }],
    setting: [
      { id: "set-1", companyId: "comp-1", group: "BUSINESS", key: "shopName", value: "M. Bilal Collections" },
      { id: "set-2", companyId: "comp-1", group: "BRANDING", key: "poweredBy", value: "Blank Slate Technology" },
      { id: "set-3", companyId: "comp-1", group: "USER_REGISTER_ASSIGNMENT", key: "u-csh", value: "reg-01" },
    ],
    softwareRelease: [],
    systemBackup: [],
    systemMaintenanceOperation: [],
    branchPricingAccessRule: [],

    // Category B: Business Transaction Data (39 tables)
    appNotification: [{ id: "an-1", eventType: "LOW_STOCK", title: "Low Stock" }],
    salesOrderFulfillment: [{ id: "sof-1", salesOrderId: "so-1", saleId: "sale-1" }],
    salesOrderItem: [{ id: "soi-1", salesOrderId: "so-1", productId: "prod-1", orderedQty: 2 }],
    salesOrder: [{ id: "so-1", orderNumber: "SO-001", totalAmount: 5000 }],
    customerPaymentAllocation: [{ id: "cpa-1", saleId: "sale-1", amount: 500 }],
    customerLedgerEntry: [{ id: "cle-1", customerId: "cust-ahmed", debit: 5000, credit: 0 }],
    customerPayment: [{ id: "cp-1", customerId: "cust-ahmed", amount: 500 }],
    salesReturnItem: [{ id: "sri-1", salesReturnId: "sr-1", productId: "prod-1" }],
    salesReturn: [{ id: "sr-1", saleId: "sale-1", refundAmount: 1000 }],
    payment: [{ id: "pay-1", saleId: "sale-1", method: "CASH", amount: 2000 }],
    saleItem: [{ id: "si-1", saleId: "sale-1", productId: "prod-1", quantity: 2 }],
    sale: [{ id: "sale-1", invoiceNumber: "INV-001", totalAmount: 5000, dueAmount: 3000 }],
    cashRegisterSession: [{ id: "crs-1", registerId: "reg-01", userId: "u-csh", status: "OPEN" }],
    quotationItem: [{ id: "qi-1", quotationId: "qt-1", productId: "prod-1" }],
    quotation: [{ id: "qt-1", quotationNumber: "QT-001", totalAmount: 4500 }],
    purchaseReturnItem: [{ id: "pri-1", purchaseReturnId: "pr-1", productId: "prod-1" }],
    purchaseReturn: [{ id: "pr-1", supplierId: "sup-1", refundAmount: 500 }],
    supplierPayment: [{ id: "sp-1", supplierId: "sup-1", amount: 10000 }],
    purchaseItem: [{ id: "pi-1", purchaseId: "pur-1", productId: "prod-1" }],
    purchase: [{ id: "pur-1", purchaseNumber: "PO-001", totalAmount: 15000 }],
    stockAdjustmentItem: [{ id: "sai-1", adjustmentId: "sa-1", productId: "prod-1" }],
    stockAdjustment: [{ id: "sa-1", adjustmentNumber: "ADJ-001" }],
    stockTransferReceiptItem: [{ id: "stri-1", receiptId: "str-1", productId: "prod-1", actualReceivedQty: 2 }],
    stockTransferReceipt: [{ id: "str-1", transferId: "st-1", receiptNumber: "REC-001" }],
    damagedStock: [{ id: "ds-1", productId: "prod-1", quantity: 1, remainingQty: 1 }],
    stockCountItem: [{ id: "sci-1", stockCountId: "sc-1", productId: "prod-1", systemQty: 10, physicalQty: 10 }],
    stockCount: [{ id: "sc-1", auditNumber: "CNT-001" }],
    stockTransferItem: [{ id: "sti-1", transferId: "st-1", productId: "prod-1" }],
    stockTransfer: [{ id: "st-1", transferNumber: "TRF-001" }],
    stockMovement: [{ id: "sm-1", productId: "prod-1", quantity: 100, referenceType: "OPENING_STOCK" }],
    stockBalance: [{ id: "sb-1", productId: "prod-1", warehouseId: "wh-1", quantity: 98 }],
    journalLine: [{ id: "jl-1", journalEntryId: "je-1", accountId: "acc-cash", amount: 2000 }],
    journalEntry: [{ id: "je-1", entryNumber: "JE-001" }],
    moneyTransfer: [{ id: "mt-1", referenceNumber: "MT-001", amount: 1000 }],
    expense: [{ id: "exp-1", expenseNumber: "EXP-001", amount: 2500 }],
    income: [{ id: "inc-1", incomeNumber: "INC-001", amount: 500 }],
    attendance: [{ id: "att-1", employeeId: "emp-test" }],
    leaveRequest: [{ id: "lr-1", employeeId: "emp-test" }],
    payroll: [{ id: "prl-1", employeeId: "emp-test", netSalary: 35000 }],

    // Category C: Testing Master Data (12 tables)
    productVariant: [{ id: "pv-1", productId: "prod-1", sku: "ART-01-M" }],
    product: [
      { id: "prod-1", sku: "ART-01", name: "Test Lawn Suit", image: "https://res.cloudinary.com/demo/test-suit.jpg", images: null },
      { id: "prod-2", sku: "ART-02", name: "Test Chiffon Suit", image: null, images: JSON.stringify(["https://res.cloudinary.com/demo/test-2.jpg"]) },
    ],
    supplier: [{ id: "sup-1", name: "Test Fabric Supplier", currentBalance: 5000 }],
    biller: [{ id: "bil-1", name: "Test Biller" }],
    employee: [
      { id: "emp-test", empCode: "EMP-01", email: "test.emp@example.com", departmentId: "dep-test", designationId: "des-test", shiftId: "shf-test" },
      { id: "emp-linked", empCode: "EMP-02", email: "cashier@bilalofficial.com", departmentId: "dep-sales", designationId: "des-cashier", shiftId: "shf-morning" },
    ],
    holiday: [{ id: "hol-1", name: "Test Holiday" }],
    coupon: [{ id: "cpn-1", code: "TEST10" }],
    giftCard: [{ id: "gc-1", cardNumber: "GC-001" }],
    discount: [{ id: "dsc-1", name: "Test Summer Discount" }],
    discountPlan: [{ id: "dp-1", name: "Test Plan" }],
    variantAttribute: [{ id: "va-1", name: "Size", values: "S,M,L" }],
    warranty: [{ id: "war-1", name: "Test Warranty" }],

    // Category D: Accounts & Customers
    account: [
      { id: "acc-cash", companyId: "comp-1", accountNumber: "1001", name: "Cash in Hand", type: "ASSET", balance: 45000 },
      { id: "acc-bank", companyId: "comp-1", accountNumber: "1002", name: "Bank Account", type: "ASSET", balance: 120000 },
      { id: "acc-sales", companyId: "comp-1", accountNumber: "4001", name: "Sales Revenue", type: "INCOME", balance: 165000 },
    ],
    customer: [
      { id: "cust-walkin", companyId: "comp-1", name: "Walk-in Customer", openingBalance: 100, currentBalance: 500, advanceBalance: 50, loyaltyPoints: 25, discountPercent: 5 },
      { id: "cust-ahmed", companyId: "comp-1", name: "Ahmed Traders", openingBalance: 0, currentBalance: 3000, advanceBalance: 0, loyaltyPoints: 10, discountPercent: 10 },
    ],

    // Category E: Selective Master Tables
    category: [
      { id: "cat-demo", name: "T-Shirts & Tops", code: "CAT-TEES", slug: "t-shirts" },
      { id: "cat-keep", name: "Ladies Suits", code: "CAT-SUITS", slug: "ladies-suits" },
    ],
    subCategory: [{ id: "sub-demo", categoryId: "cat-demo", name: "Demo Sub", code: "SUB-01" }],
    brand: [
      { id: "br-mbilal", name: "M. Bilal Collection" },
      { id: "br-demo", name: "Dreams Apparel" },
    ],
    unit: [
      { id: "unit-pcs", name: "Pieces", shortName: "pcs", allowDecimal: false },
      { id: "unit-wrong", name: "M. Bilal", shortName: "MB", allowDecimal: false },
      { id: "unit-test", name: "TestBox", shortName: "tbx", allowDecimal: false },
    ],
    expenseCategory: [{ id: "ec-test", name: "Test Expense Cat", code: "TEXP" }],
    incomeCategory: [{ id: "ic-test", name: "Test Income Cat", code: "TINC" }],
    department: [
      { id: "dep-sales", name: "Sales" },
      { id: "dep-test", name: "Test Dept" },
    ],
    designation: [
      { id: "des-cashier", name: "Cashier" },
      { id: "des-test", name: "Test Role" },
    ],
    shift: [
      { id: "shf-morning", name: "Morning Shift" },
      { id: "shf-test", name: "Test Night Shift" },
    ],
    leaveType: [{ id: "lt-test", name: "Test Leave" }],
    auditLog: [
      { id: "al-1", action: "AUTH_LOGIN", entityType: "USER" },
      { id: "al-2", action: "ROLE_ASSIGN", entityType: "ROLE" },
      { id: "al-3", action: "PRODUCT_CREATE", entityType: "PRODUCT" },
    ],
  };

  const deletionOrderLog: string[] = [];

  function matchesWhere(row: any, where?: any): boolean {
    if (!where || Object.keys(where).length === 0) return true;
    if (typeof where.id === "string" && row.id !== where.id) return false;
    if (where.id?.in && !where.id.in.includes(row.id)) return false;
    if (where.id?.not && row.id === where.id.not) return false;
    if (where.roleId?.in && !where.roleId.in.includes(row.roleId)) return false;
    if (where.userId?.in && !where.userId.in.includes(row.userId)) return false;
    if (where.key && row.key !== where.key) return false;
    if (where.balance && typeof where.balance.not === "number" && Number(row.balance || 0) === where.balance.not) return false;
    if (where.storeId && where.storeId.not === null && (row.storeId === null || row.storeId === undefined)) return false;
    if (typeof where.isActive === "boolean" && Boolean(row.isActive) !== where.isActive) return false;
    if (where.OR) {
      const anyOr = where.OR.some((cond: any) => {
        if (cond.email === null) return row.email === null;
        if (cond.email?.notIn) return row.email !== null && !cond.email.notIn.includes(row.email);
        return false;
      });
      if (!anyOr) return false;
    }
    return true;
  }

  function hydrateRow(backing: Record<string, any[]>, modelName: string, row: any) {
    if (!row) return null;
    const copy = { ...row };
    if (modelName === "user" && copy.roleId) {
      copy.role = (backing.role || []).find((r) => r.id === copy.roleId) || null;
    }
    return copy;
  }

  function buildDelegate(backing: Record<string, any[]>, modelName: string) {
    return {
      count: async (args?: any) => (backing[modelName] || []).filter((r) => matchesWhere(r, args?.where)).length,
      findMany: async (args?: any) =>
        (backing[modelName] || [])
          .filter((r) => matchesWhere(r, args?.where))
          .map((row) => hydrateRow(backing, modelName, row)),
      findUnique: async (args?: any) => {
        const found = (backing[modelName] || []).find((r) => matchesWhere(r, args?.where));
        return hydrateRow(backing, modelName, found);
      },
      findFirst: async (args?: any) => {
        const found = (backing[modelName] || []).find((r) => matchesWhere(r, args?.where));
        return hydrateRow(backing, modelName, found);
      },
      update: async ({ where, data }: any) => {
        const rows = backing[modelName] || [];
        const idx = rows.findIndex((r) => matchesWhere(r, where));
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...data };
          return hydrateRow(backing, modelName, rows[idx]);
        }
        return null;
      },
      create: async ({ data }: any) => {
        const rec = { id: `gen-${Date.now()}-${Math.random()}`, ...data };
        backing[modelName].push(rec);
        return rec;
      },
      deleteMany: async (args?: any) => {
        deletionOrderLog.push(modelName);
        const rows = backing[modelName] || [];
        if (!args?.where || Object.keys(args.where).length === 0) {
          const count = rows.length;
          backing[modelName] = [];
          return { count };
        }
        let removed = 0;
        backing[modelName] = rows.filter((row) => {
          const match = matchesWhere(row, args.where);
          if (match) {
            removed++;
            return false;
          }
          return true;
        });
        return { count: removed };
      },
      updateMany: async ({ where, data }: any) => {
        const rows = backing[modelName] || [];
        let updated = 0;
        for (const row of rows) {
          const match = matchesWhere(row, where);
          if (match) {
            Object.assign(row, data);
            updated++;
          }
        }
        return { count: updated };
      },
    };
  }

  function makeClient(backing: Record<string, any[]>) {
    const client: any = {};
    for (const key of Object.keys(backing)) {
      client[key] = buildDelegate(backing, key);
    }
    client.$transaction = async (fn: any) => {
      const snapshot = JSON.parse(JSON.stringify(backing));
      const txClient = makeClient(snapshot);
      const result = await fn(txClient);
      for (const key of Object.keys(snapshot)) {
        backing[key] = snapshot[key];
      }
      return result;
    };
    return client;
  }

  return { state, deletionOrderLog, prisma: makeClient(state) };
}

describe("Dream POS — Phase 2 Hardened Handover Cleanup Verification", () => {
  const testHost = "127.0.0.1:3306";
  const testDbName = "dreamspos_cleanup_test";
  const testDbUrl = `mysql://testuser:secretpass@${testHost}/${testDbName}`;
  let tmpDir: string;
  let manifestPath: string;
  let backupPath: string;
  let backupSha256: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dreamspos-cleanup-p2-"));
    manifestPath = path.join(tmpDir, "manifest.json");
    backupPath = path.join(tmpDir, `${testDbName}_backup.sql`);
    fs.writeFileSync(
      backupPath,
      `-- MySQL dump 10.13\n-- Host: localhost    Database: ${testDbName}\nCREATE TABLE \`users\` (\`id\` varchar(191));\n`,
      "utf8"
    );
    backupSha256 = crypto.createHash("sha256").update(fs.readFileSync(backupPath)).digest("hex");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. Covers all 80 Prisma models (+ _prisma_migrations = 81 tables) with zero duplicates", () => {
    const allModels = [
      ...PRESERVED_SYSTEM_TABLES.map((t) => t.model),
      ...FK_SAFE_DELETION_PLAN.map((t) => t.model),
      "account",
      "customer",
      ...AMBIGUOUS_REVIEW_TABLES.map((t) => t.model),
    ];
    expect(allModels.length).toBe(80);
    expect(new Set(allModels).size).toBe(80);
  });

  it("2. Safe .env loader handles special characters without Bash source .env errors", () => {
    const envPath = path.join(tmpDir, ".env.test");
    fs.writeFileSync(envPath, 'DATABASE_URL="mysql://user:P@ss#Word$123!@127.0.0.1:3306/mrbilal_pos"\nNODE_ENV=production\n', "utf8");
    const loaded = loadEnvFileSafe(envPath);
    expect(loaded.NODE_ENV).toBe("production");
    expect(parseSanitizedDatabaseUrl(loaded.DATABASE_URL)).toEqual({
      host: "127.0.0.1:3306",
      database: "mrbilal_pos",
    });
  });

  it("3. Brand vs Unit classification preserves M. Bilal brand & Pieces unit, and never confuses M. Bilal unit with brand", () => {
    expect(isOfficialMBilalBrand("M. Bilal")).toBe(true);
    expect(isOfficialMBilalBrand("M. Bilal Collection")).toBe(true);
    expect(isOfficialMBilalBrand("M. Bilal Collections")).toBe(true);
    expect(isOfficialMBilalBrand("Dreams Apparel")).toBe(false);

    expect(isLegitimatePiecesUnit({ name: "Pieces", shortName: "pcs" })).toBe(true);
    expect(isLegitimatePiecesUnit({ name: "M. Bilal", shortName: "MB" })).toBe(false);
    expect(isLegitimatePiecesUnit({ name: "TestBox", shortName: "tbx" })).toBe(false);
  });

  it("4. Dry-run generates full Phase 2 manifest with record identities, Category E plan, and zero exposed secrets", async () => {
    const db = createIsolatedStatefulDb();
    const res = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      keepCategoryIds: ["cat-keep"],
      manifestOutPath: manifestPath,
    });

    expect(res.executed).toBe(false);
    expect(db.deletionOrderLog.length).toBe(0);
    expect(res.manifest.summary.totalTablesClassified).toBe(81);
    expect(res.manifest.categoryEPlan.brandsToPreserve.map((b) => b.id)).toEqual(["br-mbilal"]);
    expect(res.manifest.categoryEPlan.brandsToDeleteIds).toEqual(["br-demo"]);
    expect(res.manifest.categoryEPlan.unitsToPreserve.map((u) => u.id)).toEqual(["unit-pcs"]);
    expect([...res.manifest.categoryEPlan.unitsToDeleteIds].sort()).toEqual(["unit-test", "unit-wrong"]);
    expect(res.manifest.categoryEPlan.categoriesToPreserve.map((c) => c.id)).toEqual(["cat-keep"]);
    expect(res.manifest.categoryEPlan.categoriesToDeleteIds).toEqual(["cat-demo"]);
    expect(res.manifest.categoryEPlan.departmentsToPreserve.map((d) => d.id)).toEqual(["dep-sales"]);
    expect(res.manifest.categoryEPlan.departmentsToDeleteIds).toEqual(["dep-test"]);
    expect(res.manifest.categoryEPlan.protectedAuditLogCount).toBe(2);
    expect(res.manifest.categoryEPlan.testingBusinessAuditLogIds).toEqual(["al-3"]);

    const serialized = fs.readFileSync(manifestPath, "utf8");
    expect(serialized).not.toContain("syntheticSuperAdminHashValueOnlyForTest");
    expect(serialized).not.toContain("syntheticRefreshTokenHash");
    expect(serialized).not.toContain("secretpass");
  });

  it("5. Replacing a record without changing total count still invalidates stale manifest via datasetIdentitySha256", async () => {
    const db = createIsolatedStatefulDb();
    await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      manifestOutPath: manifestPath,
    });

    // Replace sale-1 with sale-2 (total sale count stays 1, but identity changed!)
    db.state.sale = [{ id: "sale-2", invoiceNumber: "INV-002", totalAmount: 5000, dueAmount: 3000 }];

    await expect(
      runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "execute",
        targetHost: testHost,
        targetDb: testDbName,
        confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        applyCategoryE: true,
      })
    ).rejects.toThrow("stale manifest");
  });

  it("6. Execution gates abort on missing host, missing restore verification, missing maintenance window, wrong backup DB header, or non-InnoDB table", async () => {
    const db = createIsolatedStatefulDb();
    await runHandoverCleanup(db.prisma, testDbUrl, { mode: "dry-run", manifestOutPath: manifestPath });

    const baseOpts = {
      mode: "execute" as const,
      targetHost: testHost,
      targetDb: testDbName,
      confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
    };

    await expect(runHandoverCleanup(db.prisma, testDbUrl, { ...baseOpts, targetHost: "prod-host:3306" }))
      .rejects.toThrow("Target host confirmation mismatch");

    await expect(runHandoverCleanup(db.prisma, testDbUrl, { ...baseOpts, backupRestoreVerified: false }))
      .rejects.toThrow("Missing --backup-restore-verified");

    await expect(runHandoverCleanup(db.prisma, testDbUrl, { ...baseOpts, maintenanceWindowConfirmed: false }))
      .rejects.toThrow("Missing --maintenance-window-confirmed");

    const wrongBackup = path.join(tmpDir, "wrong_db.sql");
    fs.writeFileSync(wrongBackup, "-- MySQL dump 10.13\n-- Host: localhost    Database: some_other_db\nCREATE TABLE `users` (`id` varchar(191));\n", "utf8");
    const wrongHash = crypto.createHash("sha256").update(fs.readFileSync(wrongBackup)).digest("hex");
    await expect(
      runHandoverCleanup(db.prisma, testDbUrl, { ...baseOpts, backupFilePath: wrongBackup, backupSha256: wrongHash })
    ).rejects.toThrow("does not match target database");

    // Non-InnoDB table detection via INFORMATION_SCHEMA
    db.prisma.$queryRaw = async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [{ TABLE_NAME: "sales", ENGINE: "MyISAM" }];
      }
      return [];
    };
    const dryWithBlocker = await runHandoverCleanup(db.prisma, testDbUrl, { mode: "dry-run" });
    expect(dryWithBlocker.manifest.blockers[0]).toContain("Non-transactional storage engine");
  });

  it("7. Atomic execution with Category E selective cleanup preserves M. Bilal brand, Pieces unit, user-linked HRM, users, RBAC, and settings", async () => {
    const db = createIsolatedStatefulDb();
    const dryRun = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      keepCategoryIds: ["cat-keep"],
      manifestOutPath: manifestPath,
    });

    const exec = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "execute",
      targetHost: testHost,
      targetDb: testDbName,
      confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      applyCategoryE: true,
      keepCategoryIds: ["cat-keep"],
    });

    expect(exec.executed).toBe(true);
    expect(exec.postCleanupUserRbacFingerprint?.fingerprintSha256).toBe(dryRun.manifest.userRbacFingerprint.fingerprintSha256);
    expect(exec.postCleanupConfigFingerprint?.fingerprintSha256).toBe(dryRun.manifest.protectedConfigFingerprint.fingerprintSha256);

    // Category E selective assertions
    expect(db.state.brand.map((b) => b.name)).toEqual(["M. Bilal Collection"]);
    expect(db.state.unit.map((u) => u.name)).toEqual(["Pieces"]);
    expect(db.state.category.map((c) => c.id)).toEqual(["cat-keep"]);
    expect(db.state.subCategory.length).toBe(0);
    expect(db.state.department.map((d) => d.id)).toEqual(["dep-sales"]);
    expect(db.state.designation.map((d) => d.id)).toEqual(["des-cashier"]);
    expect(db.state.shift.map((s) => s.id)).toEqual(["shf-morning"]);
    // Audit logs NOT pruned without --prune-business-audit-logs, plus 1 new cleanup audit log
    expect(db.state.auditLog.length).toBe(4);
    expect(db.state.auditLog.some((l) => l.action === "HANDOVER_CLEANUP_EXECUTED")).toBe(true);
    // All 9 new Stock Lifecycle & Sales Orders tables cleared
    expect(db.state.salesOrder.length).toBe(0);
    expect(db.state.salesOrderItem.length).toBe(0);
    expect(db.state.salesOrderFulfillment.length).toBe(0);
    expect(db.state.stockTransferReceipt.length).toBe(0);
    expect(db.state.stockTransferReceiptItem.length).toBe(0);
    expect(db.state.stockCount.length).toBe(0);
    expect(db.state.stockCountItem.length).toBe(0);
    expect(db.state.damagedStock.length).toBe(0);
    expect(db.state.appNotification.length).toBe(0);
  });

  it("8. Failure-injection triggers full atomic rollback with zero partial changes", async () => {
    const db = createIsolatedStatefulDb();
    await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      manifestOutPath: manifestPath,
    });

    await expect(
      runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "execute",
        targetHost: testHost,
        targetDb: testDbName,
        confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        applyCategoryE: true,
        injectFailureAfterTable: "sales",
      })
    ).rejects.toThrow('Injected failure after cleaning table "sales"');

    expect(db.state.sale.length).toBe(1);
    expect(db.state.brand.length).toBe(2);
    expect(db.state.unit.length).toBe(3);
    expect(db.state.account[0].balance).toBe(45000);
    expect(db.state.user.length).toBe(3);
  });

  it("9. Hard-refuses mrbilal_pos, MySQL system DBs, unapproved DBs, and remote hosts", async () => {
    const db = createIsolatedStatefulDb();
    for (const unsafeUrl of [
      "mysql://user:pass@127.0.0.1:3306/mrbilal_pos",
      "mysql://user:pass@127.0.0.1:3306/mysql",
      "mysql://user:pass@127.0.0.1:3306/unknown_db",
      "mysql://user:pass@aws-rds.example.com:3306/dreamspos",
    ]) {
      const dry = await runHandoverCleanup(db.prisma, unsafeUrl, { mode: "dry-run" });
      expect(dry.manifest.blockers.length).toBeGreaterThan(0);
    }
  });

  it("10. Explicitly allowlisted inactive-user cleanup removes ONLY approved inactive users, their tokens & settings while preserving active users, roles & security logs", async () => {
    const db = createIsolatedStatefulDb();
    db.state.user.push(
      {
        id: "u-inactive-1",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-csh",
        name: "Inactive Cashier",
        email: "old.cashier@dreamspos.com",
        passwordHash: "$2b$10$inactive1",
        avatar: null,
        phone: null,
        emailVerified: false,
        googleId: null,
        pendingEmail: null,
        isActive: false,
      },
      {
        id: "u-inactive-2",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-adm",
        name: "Azam Market Archived",
        email: "deleted+arch+123@deleted.invalid",
        passwordHash: "$2b$10$inactive2",
        avatar: null,
        phone: null,
        emailVerified: true,
        googleId: null,
        pendingEmail: null,
        isActive: false,
      }
    );
    db.state.refreshToken.push({ id: "rt-inactive", userId: "u-inactive-1", tokenHash: "inactiveRtHash" });
    db.state.setting.push({
      id: "set-inactive-reg",
      companyId: "comp-1",
      group: "USER_REGISTER_ASSIGNMENT",
      key: "u-inactive-1",
      value: "reg-01",
    });
    // Security audit log referencing u-inactive-1 as entityId ONLY (must survive untouched)
    db.state.auditLog.push({ id: "al-sec-entity", userId: "u-sa", action: "USER_DEACTIVATED", entityType: "USER", entityId: "u-inactive-1" });

    const dry = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-inactive-1", "u-inactive-2"],
      protectedUserIds: ["u-sa", "u-adm", "u-csh"],
      manifestOutPath: manifestPath,
    });
    expect(dry.manifest.blockers).toEqual([]);
    expect(dry.manifest.summary.inactiveUsersToDelete).toBe(2);
    expect(dry.manifest.summary.inactiveRefreshTokensToDelete).toBe(1);
    expect(dry.manifest.summary.inactiveSettingsToDelete).toBe(1);

    const exec = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "execute",
      targetHost: testHost,
      targetDb: testDbName,
      confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-inactive-1", "u-inactive-2"],
      protectedUserIds: ["u-sa", "u-adm", "u-csh"],
    });

    expect(exec.executed).toBe(true);
    expect(exec.deletedCounts.users).toBe(2);
    expect(exec.deletedCounts.refresh_tokens).toBe(1);
    expect(exec.deletedCounts.settings).toBe(1);
    expect(db.state.user.map((u) => u.id)).toEqual(["u-sa", "u-adm", "u-csh"]);
    expect(db.state.refreshToken.map((t) => t.id)).toEqual(["rt-1"]);
    expect(db.state.setting.map((s) => s.key)).toEqual(["shopName", "poweredBy", "u-csh"]);
    expect(db.state.role.length).toBe(3);
    expect(db.state.auditLog.some((l) => l.id === "al-sec-entity")).toBe(true);
    expect(db.state.auditLog.some((l) => l.id === "al-3")).toBe(false);
    expect(exec.postCleanupProtectedUsersFingerprintSha256).toBe(dry.manifest.inactiveUserPlan?.protectedUsersFingerprintSha256);
  });

  it("11. Rejects active user removal, protected Super Admin removal, unexpected users, and security audit actor FK conflicts", async () => {
    const db = createIsolatedStatefulDb();
    // Active user (Super Admin) in removal list -> blocker
    const activeTargetDry = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-sa"],
      protectedUserIds: ["u-adm", "u-csh"],
    });
    expect(activeTargetDry.manifest.blockers.some((b) => b.includes("Refusing to remove active user"))).toBe(true);

    // Unexpected unlisted user in DB -> blocker
    db.state.user.push({
      id: "u-extra-inactive",
      companyId: "comp-1",
      storeId: "store-1",
      roleId: "role-csh",
      name: "Unlisted User",
      email: "unlisted@dreamspos.com",
      passwordHash: "$2b$10$x",
      isActive: false,
    });
    const unexpectedDry = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-extra-inactive"],
      protectedUserIds: ["u-sa", "u-adm"], // omits active u-csh
    });
    expect(unexpectedDry.manifest.blockers.some((b) => b.includes("not included in --protected-user-ids"))).toBe(true);

    // Security audit log with userId = inactive user -> blocker (protects actor FK from ON DELETE SET NULL)
    db.state.auditLog.push({
      id: "al-inactive-actor",
      userId: "u-extra-inactive",
      action: "AUTH_LOGIN",
      entityType: "USER",
      entityId: "u-extra-inactive",
    });
    const conflictDry = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-extra-inactive"],
      protectedUserIds: ["u-sa", "u-adm", "u-csh"],
    });
    expect(conflictDry.manifest.blockers.some((b) => b.includes("Audit log FK conflict"))).toBe(true);
  });

  it("12. Rolls back all changes including inactive-user deletions if failure is injected at users stage", async () => {
    const db = createIsolatedStatefulDb();
    db.state.user.push({
      id: "u-inactive-rb",
      companyId: "comp-1",
      storeId: "store-1",
      roleId: "role-csh",
      name: "Rollback Cashier",
      email: "rb@dreamspos.com",
      passwordHash: "$2b$10$rb",
      isActive: false,
    });
    await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      removeInactiveUsers: true,
      approvedInactiveUserIds: ["u-inactive-rb"],
      protectedUserIds: ["u-sa", "u-adm", "u-csh"],
      manifestOutPath: manifestPath,
    });

    await expect(
      runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "execute",
        targetHost: testHost,
        targetDb: testDbName,
        confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        removeInactiveUsers: true,
        approvedInactiveUserIds: ["u-inactive-rb"],
        protectedUserIds: ["u-sa", "u-adm", "u-csh"],
        injectFailureAfterTable: "users",
      })
    ).rejects.toThrow('Injected failure after cleaning table "users"');

    expect(db.state.user.length).toBe(4);
    expect(db.state.sale.length).toBe(1);
    expect(db.state.account[0].balance).toBe(45000);
  });

  it("13. Fresh-Setup mode blocks without --confirm-fresh-setup and clears stores, warehouses, registers, brands, units, template settings while preserving all 3 active users", async () => {
    const db = createIsolatedStatefulDb();
    db.state.setting.push(
      { id: "set-tpl-1", companyId: "comp-1", group: "BUSINESS", key: "shopName", value: "Dreams Apparel Flagship Store" },
      { id: "set-tpl-2", companyId: "comp-1", group: "BUSINESS", key: "address", value: "100 Fashion Avenue, Suite 10, New York, NY 10001" },
      { id: "set-keep-printer", companyId: "comp-1", group: "BUSINESS", key: "printer", value: "{\"paperSize\":\"80mm\"}" }
    );

    const missingConfirm = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      freshSetupMode: true,
    });
    expect(missingConfirm.manifest.blockers.some((b) => b.includes("--confirm-fresh-setup"))).toBe(true);

    const dryFresh = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
      manifestOutPath: manifestPath,
    });
    expect(dryFresh.manifest.blockers).toEqual([]);

    const execFresh = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "execute",
      targetHost: testHost,
      targetDb: testDbName,
      confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
    });

    expect(execFresh.executed).toBe(true);
    expect(db.state.store.length).toBe(0);
    expect(db.state.warehouse.length).toBe(0);
    expect(db.state.cashRegister.length).toBe(0);
    expect(db.state.brand.length).toBe(0);
    expect(db.state.unit.length).toBe(0);
    expect(db.state.category.length).toBe(0);
    expect(db.state.product.length).toBe(0);
    // All 3 active users preserved with storeId cleared to null & password hashes untouched
    expect(db.state.user.length).toBe(3);
    expect(db.state.user.every((u) => u.storeId === null)).toBe(true);
    expect(db.state.user.find((u) => u.id === "u-sa")?.passwordHash).toBe("$2b$10$syntheticSuperAdminHashValueOnlyForTest");
    // Obsolete USER_REGISTER_ASSIGNMENT & NY template BUSINESS settings deleted; printer & branding preserved
    expect(db.state.setting.some((s) => s.group === "USER_REGISTER_ASSIGNMENT")).toBe(false);
    expect(db.state.setting.some((s) => s.id === "set-tpl-1")).toBe(false);
    expect(db.state.setting.some((s) => s.id === "set-keep-printer")).toBe(true);
    expect(db.state.setting.some((s) => s.id === "set-2")).toBe(true);
    expect(db.state.company.length).toBe(1);
    expect(db.state.role.length).toBe(3);
  });

  it("14. Fresh-Setup mode rolls back cleanly if failure is injected at stores stage", async () => {
    const db = createIsolatedStatefulDb();
    await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
      manifestOutPath: manifestPath,
    });

    await expect(
      runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "execute",
        targetHost: testHost,
        targetDb: testDbName,
        confirmToken: `CLEANUP-HANDOVER-${testDbName}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        freshSetupMode: true,
        confirmFreshSetup: true,
        injectFailureAfterTable: "stores",
      })
    ).rejects.toThrow('Injected failure after cleaning table "stores"');

    expect(db.state.store.length).toBe(1);
    expect(db.state.warehouse.length).toBe(1);
    expect(db.state.cashRegister.length).toBe(1);
    expect(db.state.user.every((u) => u.storeId === "store-1")).toBe(true);
  });

  it("15. Strictly refuses production database mrbilal_pos even in Fresh-Setup mode", async () => {
    const db = createIsolatedStatefulDb();
    const prodDry = await runHandoverCleanup(db.prisma, "mysql://root:pass@127.0.0.1:3306/mrbilal_pos", {
      mode: "dry-run",
      applyCategoryE: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
    });
    expect(prodDry.manifest.blockers.some((b) => b.includes("strictly refused"))).toBe(true);
  });

  it("16. Production Handover preserves all 6 built-in system roles + permissions, removes custom roles, preserves Super Admin & maintenance logs", async () => {
    const db = createIsolatedStatefulDb();
    // Seed all 6 built-in system roles + 1 custom testing role + role_permissions
    db.state.role = [
      { id: "role-sa", name: "SUPER_ADMIN", description: "Super Admin", isSystem: true },
      { id: "role-adm", name: "ADMIN", description: "Admin", isSystem: true },
      { id: "role-csh", name: "CASHIER", description: "Cashier", isSystem: true },
      { id: "role-acc", name: "ACCOUNTANT", description: "Accountant", isSystem: true },
      { id: "role-inv", name: "INVENTORY", description: "Inventory", isSystem: true },
      { id: "role-sup", name: "SUPERVISOR", description: "Supervisor", isSystem: true },
      { id: "role-custom", name: "CUSTOM_TEST_ROLE", description: "Custom Test", isSystem: false },
    ];
    db.state.rolePermission = [
      { roleId: "role-sa", permissionId: "perm-1" },
      { roleId: "role-adm", permissionId: "perm-1" },
      { roleId: "role-csh", permissionId: "perm-1" },
      { roleId: "role-acc", permissionId: "perm-1" },
      { roleId: "role-inv", permissionId: "perm-1" },
      { roleId: "role-sup", permissionId: "perm-1" },
      { roleId: "role-custom", permissionId: "perm-1" },
    ];
    db.state.softwareRelease = [{ id: "rel-1", versionNumber: "1.0.0", status: "DRAFT" }];
    db.state.systemBackup = [{ id: "bkp-1", backupReference: "BKP-1" }];
    db.state.systemMaintenanceOperation = [{ id: "op-1", operationReference: "RST-1" }];

    // Rejects non-SUPER_ADMIN user email
    const badSaDry = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      productionHandoverMode: true,
      authorizeProductionDb: testDbName,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      superAdminEmail: "cashier@bilalofficial.com",
    });
    expect(badSaDry.manifest.blockers.some((b) => /instead of required "SUPER_ADMIN" role/i.test(b))).toBe(true);

    // Valid dry-run with actual active SUPER_ADMIN
    const dryRes = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "dry-run",
      productionHandoverMode: true,
      authorizeProductionDb: testDbName,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      superAdminEmail: "superadmin@bilalofficial.com",
      manifestOutPath: manifestPath,
    });
    expect(dryRes.manifest.blockers).toEqual([]);
    expect(dryRes.manifest.productionHandoverPlan?.preservedSystemRoleNames?.sort()).toEqual([
      "ACCOUNTANT",
      "ADMIN",
      "CASHIER",
      "INVENTORY",
      "SUPERVISOR",
      "SUPER_ADMIN",
    ]);
    expect(dryRes.manifest.productionHandoverPlan?.rolesToDeleteNames).toEqual(["CUSTOM_TEST_ROLE"]);

    // Execute production handover against isolated test DB
    const execRes = await runHandoverCleanup(db.prisma, testDbUrl, {
      mode: "execute",
      targetHost: testHost,
      targetDb: testDbName,
      confirmToken: `CLEANUP-PRODUCTION-HANDOVER-${testDbName}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      productionHandoverMode: true,
      authorizeProductionDb: testDbName,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      superAdminEmail: "superadmin@bilalofficial.com",
    });

    expect(execRes.executed).toBe(true);
    expect(db.state.user.length).toBe(1);
    expect(db.state.user[0].email).toBe("superadmin@bilalofficial.com");
    expect(db.state.user[0].storeId).toBeNull();
    expect(db.state.role.map((r) => r.name).sort()).toEqual([
      "ACCOUNTANT",
      "ADMIN",
      "CASHIER",
      "INVENTORY",
      "SUPERVISOR",
      "SUPER_ADMIN",
    ]);
    expect(db.state.rolePermission.length).toBe(6);
    expect(db.state.rolePermission.some((rp) => rp.roleId === "role-custom")).toBe(false);
    expect(db.state.product.length).toBe(0);
    expect(db.state.sale.length).toBe(0);
    expect(db.state.store.length).toBe(0);
    expect(db.state.warehouse.length).toBe(0);
    expect(db.state.cashRegister.length).toBe(0);
    expect(db.state.account.every((a) => Number(a.balance) === 0)).toBe(true);
    expect(db.state.softwareRelease.length).toBe(1);
    expect(db.state.systemBackup.length).toBe(1);
    expect(db.state.systemMaintenanceOperation.length).toBe(1);
    // Protected security audit logs preserved + new HANDOVER_CLEANUP_EXECUTED recorded
    expect(db.state.auditLog.some((l) => l.action === "AUTH_LOGIN")).toBe(true);
    expect(db.state.auditLog.some((l) => l.action === "HANDOVER_CLEANUP_EXECUTED")).toBe(true);
    expect(db.state.auditLog.some((l) => l.id === "al-3")).toBe(false);
  });

  it("17. Classifies branch_pricing_access_rules (0 unclassified tables), preserves on dry-run, clears before stores on Factory Reset, and still blocks unknown future tables", async () => {
    const db = createIsolatedStatefulDb();
    db.state.role.push(
      { id: "role-acc", name: "ACCOUNTANT", description: "Accountant", isSystem: true },
      { id: "role-inv", name: "INVENTORY", description: "Inventory", isSystem: true },
      { id: "role-sup", name: "SUPERVISOR", description: "Supervisor", isSystem: true }
    );
    db.state.branchPricingAccessRule = [
      {
        id: "bpar-1",
        companyId: "comp-1",
        storeId: "store-1",
        roleId: "role-csh",
        allowedCategories: JSON.stringify(["SUPER_WHOLESALE", "WHOLESALE"]),
        defaultCategory: "SUPER_WHOLESALE",
        isActive: true,
      },
    ];
    const testDbName = "dreamspos_test";
    const testHost = "localhost:3306";
    const testDbUrl = `mysql://root:pass@${testHost}/${testDbName}`;
    const localTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bpar-reset-"));
    try {
      const manifestPath = path.join(localTmpDir, "bpar-manifest.json");
      const backupPath = path.join(localTmpDir, "bpar-backup.sql");
      const backupContent = `-- MySQL dump\n-- Host: localhost    Database: ${testDbName}\nCREATE TABLE test_ok (id INT);\n`;
      fs.writeFileSync(backupPath, backupContent, "utf8");
      const backupSha256 = crypto.createHash("sha256").update(backupContent).digest("hex");

      // Attach $queryRaw so verifyDatabaseSchema runs against simulated information_schema.TABLES
      let simulatedTables: Array<{ TABLE_NAME: string; ENGINE: string }> = [
        { TABLE_NAME: "branch_pricing_access_rules", ENGINE: "InnoDB" },
        { TABLE_NAME: "stores", ENGINE: "InnoDB" },
        { TABLE_NAME: "users", ENGINE: "InnoDB" },
        { TABLE_NAME: "roles", ENGINE: "InnoDB" },
        { TABLE_NAME: "_prisma_migrations", ENGINE: "InnoDB" },
      ];
      db.prisma.$queryRaw = async (strings: TemplateStringsArray) => {
        const sql = (Array.isArray(strings) ? strings.join(" ") : String(strings)).toUpperCase();
        if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
          return simulatedTables;
        }
        if (sql.includes("INFORMATION_SCHEMA.KEY_COLUMN_USAGE")) {
          return [
            {
              TABLE_NAME: "branch_pricing_access_rules",
              COLUMN_NAME: "storeId",
              REFERENCED_TABLE_NAME: "stores",
              REFERENCED_COLUMN_NAME: "id",
            },
          ];
        }
        if (sql.includes("_PRISMA_MIGRATIONS")) {
          return [{ migration_name: "20261227190000_add_branch_pricing_access_rules", finished_at: new Date() }];
        }
        return [];
      };

      // 1. Dry-run reports 0 unclassified tables, includes branch_pricing_access_rules in manifest, and does NOT delete it
      const dryRes = await runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "dry-run",
        freshSetupMode: true,
        confirmFreshSetup: true,
        productionHandoverMode: true,
        authorizeProductionDb: testDbName,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        superAdminEmail: "superadmin@bilalofficial.com",
        manifestOutPath: manifestPath,
      });

      expect(dryRes.executed).toBe(false);
      expect(dryRes.manifest.blockers).toEqual([]);
      expect(dryRes.manifest.schemaVerification.checkedViaInformationSchema).toBe(true);
      expect(dryRes.manifest.schemaVerification.unclassifiedTables).toEqual([]);
      const bparEntry = dryRes.manifest.tableClassification.find((t) => t.table === "branch_pricing_access_rules");
      expect(bparEntry).toBeTruthy();
      expect(bparEntry?.proposedDeleteCount).toBe(1);
      expect(dryRes.manifest.productionHandoverPlan?.branchPricingAccessRulesToDeleteCount).toBe(1);
      const delOrder = dryRes.manifest.deletionOrder;
      expect(delOrder.indexOf("branch_pricing_access_rules (all — fresh-setup/production handover)")).toBeGreaterThan(-1);
      expect(delOrder.indexOf("branch_pricing_access_rules (all — fresh-setup/production handover)")).toBeLessThan(
        delOrder.indexOf("stores (all — fresh-setup mode)")
      );
      // Dry-run must NOT mutate live records
      expect(db.state.branchPricingAccessRule.length).toBe(1);

      // 2. Execute Factory Reset -> deletes branch_pricing_access_rules cleanly before stores
      const execRes = await runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "execute",
        targetHost: testHost,
        targetDb: testDbName,
        confirmToken: `CLEANUP-PRODUCTION-HANDOVER-${testDbName}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        productionHandoverMode: true,
        authorizeProductionDb: testDbName,
        freshSetupMode: true,
        confirmFreshSetup: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        superAdminEmail: "superadmin@bilalofficial.com",
      });

      expect(execRes.executed).toBe(true);
      expect(execRes.deletedCounts.branch_pricing_access_rules).toBe(1);
      expect(db.state.branchPricingAccessRule.length).toBe(0);
      expect(db.state.store.length).toBe(0);

      // 3. Unknown future table MUST STILL block Factory Reset
      simulatedTables = [
        ...simulatedTables,
        { TABLE_NAME: "future_unclassified_table", ENGINE: "InnoDB" },
      ];
      const unknownRes = await runHandoverCleanup(db.prisma, testDbUrl, {
        mode: "dry-run",
        freshSetupMode: true,
        confirmFreshSetup: true,
      });
      expect(unknownRes.manifest.schemaVerification.unclassifiedTables).toContain("future_unclassified_table");
      expect(unknownRes.manifest.blockers.some((b) => b.includes("future_unclassified_table"))).toBe(true);
    } finally {
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    }
  });
});
