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
    ],

    // Category B: Business Transaction Data (30 tables)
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

  function buildDelegate(backing: Record<string, any[]>, modelName: string) {
    return {
      count: async () => (backing[modelName] || []).length,
      findMany: async () => (backing[modelName] || []).map((row) => ({ ...row })),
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
        const where = args.where;
        let removed = 0;
        backing[modelName] = rows.filter((row) => {
          let match = true;
          if (where.id?.in) {
            match = where.id.in.includes(row.id);
          } else if (where.OR) {
            match = where.OR.some((cond: any) => {
              if (cond.email === null) return row.email === null;
              if (cond.email?.notIn) return row.email !== null && !cond.email.notIn.includes(row.email);
              return false;
            });
          }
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
          const match = !where || (where.id?.in ? where.id.in.includes(row.id) : true);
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

  it("1. Covers all 65 Prisma models (+ _prisma_migrations = 66 tables) with zero duplicates", () => {
    const allModels = [
      ...PRESERVED_SYSTEM_TABLES.map((t) => t.model),
      ...FK_SAFE_DELETION_PLAN.map((t) => t.model),
      "account",
      "customer",
      ...AMBIGUOUS_REVIEW_TABLES.map((t) => t.model),
    ];
    expect(allModels.length).toBe(65);
    expect(new Set(allModels).size).toBe(65);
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
    expect(res.manifest.summary.totalTablesClassified).toBe(66);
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
});
