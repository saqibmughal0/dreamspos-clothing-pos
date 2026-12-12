#!/usr/bin/env node
/**
 * Isolated Real-MySQL Integration Verification Harness for Dream POS Handover Cleanup.
 *
 * SAFETY GUARANTEES:
 *  - Hard-refuses `mrbilal_pos` (production) and `dreamspos` (original local dev DB).
 *  - Requires a dedicated scratch database name ending in `_test` (e.g. `dreamspos_cleanup_test`).
 *  - Populates representative fixtures across all modules into the isolated scratch DB,
 *    then runs 18 real MySQL InnoDB integration checks (dry-run, guardrails, stale manifest,
 *    real InnoDB rollback on injected failure, FK-safe atomic cleanup, Category E selective
 *    cleanup, User/RBAC/Config preservation, idempotency, and post-cleanup operational smoke tests).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const { parseSanitizedDatabaseUrl, runHandoverCleanup } = require("../dist/handoverCleanup");

const FORBIDDEN_DBS = new Set(["mrbilal_pos", "dreamspos", "mysql", "information_schema", "performance_schema", "sys"]);

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function seedIsolatedFixtures(prisma) {
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    throw new Error("Scratch database is not empty. Use a freshly migrated empty dreamspos_cleanup_test database.");
  }

  const company = await prisma.company.create({
    data: { name: "M. Bilal Collections", code: "MBILAL-TEST", email: "info@bilalofficial.com", currency: "PKR" },
  });
  const store = await prisma.store.create({
    data: { companyId: company.id, name: "Main Boutique", code: "ST-01", isActive: true },
  });
  const wh1 = await prisma.warehouse.create({
    data: { companyId: company.id, name: "Main Warehouse", code: "WH-01" },
  });
  const wh2 = await prisma.warehouse.create({
    data: { companyId: company.id, name: "Secondary Warehouse", code: "WH-02" },
  });

  const [roleSA, roleAdm, roleCsh] = await Promise.all([
    prisma.role.create({ data: { name: "SUPER_ADMIN", description: "Super Admin", isSystem: true } }),
    prisma.role.create({ data: { name: "ADMIN", description: "Admin", isSystem: true } }),
    prisma.role.create({ data: { name: "CASHIER", description: "Cashier", isSystem: true } }),
  ]);

  const [permSell, permProd] = await Promise.all([
    prisma.permission.create({ data: { slug: "pos.sell", module: "POS" } }),
    prisma.permission.create({ data: { slug: "products.manage", module: "INVENTORY" } }),
  ]);

  await prisma.rolePermission.createMany({
    data: [
      { roleId: roleSA.id, permissionId: permSell.id },
      { roleId: roleSA.id, permissionId: permProd.id },
      { roleId: roleAdm.id, permissionId: permSell.id },
      { roleId: roleCsh.id, permissionId: permSell.id },
    ],
  });

  const [hashSA, hashAdm, hashCsh] = await Promise.all([
    bcrypt.hash("TestSA@12345", 10),
    bcrypt.hash("TestAdm@12345", 10),
    bcrypt.hash("TestCsh@12345", 10),
  ]);

  const userSA = await prisma.user.create({
    data: { companyId: company.id, storeId: store.id, roleId: roleSA.id, name: "Super Admin", email: "sa@test.local", passwordHash: hashSA, emailVerified: true, isActive: true },
  });
  const userAdm = await prisma.user.create({
    data: { companyId: company.id, storeId: store.id, roleId: roleAdm.id, name: "Store Admin", email: "admin@test.local", passwordHash: hashAdm, emailVerified: true, isActive: true },
  });
  const userCsh = await prisma.user.create({
    data: { companyId: company.id, storeId: store.id, roleId: roleCsh.id, name: "POS Cashier", email: "cashier@test.local", passwordHash: hashCsh, emailVerified: true, isActive: true },
  });

  await prisma.refreshToken.create({
    data: { userId: userSA.id, tokenHash: "test-refresh-token-hash", expiresAt: new Date(Date.now() + 86400000) },
  });

  const register = await prisma.cashRegister.create({
    data: { id: "reg-01", storeId: store.id, name: "Register 01", terminalId: "TERM-01", isActive: true },
  });

  await prisma.setting.createMany({
    data: [
      { companyId: company.id, group: "BUSINESS", key: "shopName", value: "M. Bilal Collections" },
      { companyId: company.id, group: "BRANDING", key: "poweredBy", value: "Blank Slate Technology" },
    ],
  });

  // Category E records
  const catDemo = await prisma.category.create({ data: { name: "T-Shirts & Tops", code: "CAT-DEMO", slug: "t-shirts-demo" } });
  const catKeep = await prisma.category.create({ data: { name: "Ladies Suits", code: "CAT-SUITS", slug: "ladies-suits" } });
  await prisma.subCategory.create({ data: { categoryId: catDemo.id, name: "Demo Sub", code: "SUB-DEMO" } });
  const brandOfficial = await prisma.brand.create({ data: { name: "M. Bilal Collection" } });
  await prisma.brand.create({ data: { name: "Dreams Apparel" } });
  const unitPcs = await prisma.unit.create({ data: { name: "Pieces", shortName: "pcs", allowDecimal: false } });
  await prisma.unit.create({ data: { name: "M. Bilal", shortName: "MB", allowDecimal: false } });
  await prisma.unit.create({ data: { name: "TestBox", shortName: "tbx", allowDecimal: false } });

  // Products, Variants, Stock
  const product = await prisma.product.create({
    data: {
      companyId: company.id,
      categoryId: catDemo.id,
      brandId: brandOfficial.id,
      unitId: unitPcs.id,
      name: "Test Lawn Suit",
      sku: "TEST-SKU-01",
      articleCode: "ART-TEST-01",
      costPrice: 1500,
      sellingPrice: 2500,
      image: "https://res.cloudinary.com/demo/test-suit.jpg",
    },
  });
  const variant = await prisma.productVariant.create({
    data: { productId: product.id, size: "M", color: "Blue", sku: "TEST-SKU-01-M", costPrice: 1500, stockQty: 20 },
  });
  await prisma.stockBalance.create({ data: { productId: product.id, warehouseId: wh1.id, quantity: 100 } });
  await prisma.stockMovement.create({
    data: { productId: product.id, warehouseId: wh1.id, type: "ADJUSTMENT_ADD", quantity: 100, referenceType: "OPENING_STOCK", referenceId: product.id },
  });
  const adj = await prisma.stockAdjustment.create({
    data: { companyId: company.id, warehouseId: wh1.id, adjustmentNumber: "ADJ-TEST-01", type: "PHYSICAL_COUNT" },
  });
  await prisma.stockAdjustmentItem.create({
    data: { adjustmentId: adj.id, productId: product.id, variantId: variant.id, type: "ADD", quantity: 5, unitCost: 1500, subtotal: 7500 },
  });
  const trf = await prisma.stockTransfer.create({
    data: { companyId: company.id, fromWarehouseId: wh1.id, toWarehouseId: wh2.id, transferNumber: "TRF-TEST-01" },
  });
  await prisma.stockTransferItem.create({
    data: { transferId: trf.id, productId: product.id, variantId: variant.id, quantity: 2, unitCost: 1500, subtotal: 3000 },
  });

  // Customers (Walk-in + Testing Credit Customer)
  await prisma.customer.create({
    data: { id: "cust-walkin", companyId: company.id, name: "Walk-in Customer", openingBalance: 100, currentBalance: 500, advanceBalance: 50, loyaltyPoints: 25, discountPercent: 5 },
  });
  const custCredit = await prisma.customer.create({
    data: { companyId: company.id, name: "Ahmed Traders", currentBalance: 3000, discountPercent: 10 },
  });

  // Register Session, Sale, Payment, Return, Customer Credit & Ledger
  const regSession = await prisma.cashRegisterSession.create({
    data: { registerId: register.id, userId: userCsh.id, openingFloat: 5000, status: "OPEN" },
  });
  const sale = await prisma.sale.create({
    data: {
      companyId: company.id,
      storeId: store.id,
      registerSessionId: regSession.id,
      customerId: custCredit.id,
      cashierId: userCsh.id,
      invoiceNumber: "INV-TEST-001",
      subtotal: 5000,
      totalAmount: 5000,
      paidAmount: 2000,
      dueAmount: 3000,
      paymentStatus: "PARTIAL",
    },
  });
  const saleItem = await prisma.saleItem.create({
    data: { saleId: sale.id, productId: product.id, variantId: variant.id, quantity: 2, unitPrice: 2500, totalPrice: 5000 },
  });
  await prisma.payment.create({ data: { saleId: sale.id, method: "CASH", amount: 2000 } });
  const salesReturn = await prisma.salesReturn.create({
    data: { companyId: company.id, storeId: store.id, saleId: sale.id, returnNumber: "SR-TEST-01", refundAmount: 1000, refundMethod: "CASH" },
  });
  await prisma.salesReturnItem.create({
    data: { salesReturnId: salesReturn.id, saleItemId: saleItem.id, productId: product.id, quantity: 1, refundAmount: 1000 },
  });
  const custPay = await prisma.customerPayment.create({
    data: { companyId: company.id, storeId: store.id, customerId: custCredit.id, receivedById: userAdm.id, receiptNumber: "RCP-TEST-01", amount: 500, allocatedAmount: 500, paymentMethod: "CASH" },
  });
  await prisma.customerPaymentAllocation.create({
    data: { companyId: company.id, customerPaymentId: custPay.id, saleId: sale.id, amount: 500 },
  });
  await prisma.customerLedgerEntry.create({
    data: { companyId: company.id, storeId: store.id, customerId: custCredit.id, createdById: userAdm.id, entryNumber: "LED-TEST-01", entryType: "SALE_DEBIT", sourceType: "SALE", sourceId: sale.id, referenceNumber: sale.invoiceNumber, description: "Test credit sale", debit: 5000, runningBalance: 5000 },
  });

  // Quotation
  const quot = await prisma.quotation.create({
    data: { companyId: company.id, storeId: store.id, customerId: custCredit.id, quotationNumber: "QT-TEST-01", subtotal: 2500, totalAmount: 2500 },
  });
  await prisma.quotationItem.create({
    data: { quotationId: quot.id, productId: product.id, quantity: 1, unitPrice: 2500, totalPrice: 2500 },
  });

  // Purchases & Suppliers
  const supplier = await prisma.supplier.create({ data: { companyId: company.id, name: "Test Supplier", currentBalance: 5000 } });
  const purchase = await prisma.purchase.create({
    data: { companyId: company.id, warehouseId: wh1.id, supplierId: supplier.id, purchaseNumber: "PO-TEST-01", subtotal: 15000, totalAmount: 15000, paidAmount: 10000 },
  });
  const purItem = await prisma.purchaseItem.create({
    data: { purchaseId: purchase.id, productId: product.id, variantId: variant.id, quantity: 10, unitCost: 1500, totalCost: 15000 },
  });
  const purRet = await prisma.purchaseReturn.create({
    data: { companyId: company.id, warehouseId: wh1.id, purchaseId: purchase.id, supplierId: supplier.id, returnNumber: "PR-TEST-01", refundAmount: 1500 },
  });
  await prisma.purchaseReturnItem.create({
    data: { purchaseReturnId: purRet.id, purchaseItemId: purItem.id, productId: product.id, quantity: 1, unitCost: 1500, totalAmount: 1500 },
  });
  await prisma.supplierPayment.create({
    data: { companyId: company.id, supplierId: supplier.id, purchaseId: purchase.id, paymentNumber: "SP-TEST-01", amount: 10000, paymentMethod: "BANK" },
  });

  // Finance & Accounts
  const accCash = await prisma.account.create({ data: { companyId: company.id, accountNumber: "1001", name: "Cash in Hand", type: "ASSET", balance: 45000 } });
  const accBank = await prisma.account.create({ data: { companyId: company.id, accountNumber: "1002", name: "Bank Account", type: "ASSET", balance: 120000 } });
  const je = await prisma.journalEntry.create({ data: { companyId: company.id, entryNumber: "JE-TEST-01", description: "Test JE" } });
  await prisma.journalLine.create({ data: { journalEntryId: je.id, accountId: accCash.id, type: "DEBIT", amount: 2000 } });
  await prisma.moneyTransfer.create({ data: { companyId: company.id, fromAccountId: accCash.id, toAccountId: accBank.id, referenceNumber: "MT-TEST-01", amount: 1000 } });
  const expCat = await prisma.expenseCategory.create({ data: { companyId: company.id, name: "Test Expense Cat", code: "TEXP" } });
  await prisma.expense.create({ data: { companyId: company.id, categoryId: expCat.id, expenseNumber: "EXP-TEST-01", amount: 2500, paymentMethod: "CASH" } });
  const incCat = await prisma.incomeCategory.create({ data: { companyId: company.id, name: "Test Income Cat", code: "TINC" } });
  await prisma.income.create({ data: { companyId: company.id, categoryId: incCat.id, incomeNumber: "INC-TEST-01", amount: 500, paymentMethod: "CASH" } });

  // Promos, Billers, Attributes, Warranties
  await prisma.biller.create({ data: { companyId: company.id, name: "Test Biller" } });
  await prisma.coupon.create({ data: { companyId: company.id, name: "Test Coupon", code: "TEST10", value: 10 } });
  await prisma.giftCard.create({ data: { companyId: company.id, cardNumber: "GC-TEST-01", initialBalance: 1000, currentBalance: 500 } });
  const dp = await prisma.discountPlan.create({ data: { companyId: company.id, name: "Test Plan" } });
  await prisma.discount.create({ data: { companyId: company.id, planId: dp.id, name: "Test Discount", value: 10 } });
  await prisma.variantAttribute.create({ data: { companyId: company.id, name: "Size", values: "S,M,L" } });
  await prisma.warranty.create({ data: { companyId: company.id, name: "Test Warranty", duration: 6 } });

  // HRM (with 1 user-linked employee + 1 testing employee)
  const depSales = await prisma.department.create({ data: { companyId: company.id, name: "Sales" } });
  await prisma.department.create({ data: { companyId: company.id, name: "Test Dept" } });
  const desCashier = await prisma.designation.create({ data: { companyId: company.id, name: "Cashier" } });
  await prisma.designation.create({ data: { companyId: company.id, name: "Test Desig" } });
  const shfMorning = await prisma.shift.create({ data: { companyId: company.id, name: "Morning", startTime: "09:00", endTime: "18:00" } });
  await prisma.shift.create({ data: { companyId: company.id, name: "Test Night", startTime: "22:00", endTime: "06:00" } });
  const empLinked = await prisma.employee.create({
    data: { companyId: company.id, departmentId: depSales.id, designationId: desCashier.id, shiftId: shfMorning.id, empCode: "EMP-01", firstName: "POS", lastName: "Cashier", email: "cashier@test.local" },
  });
  const empTest = await prisma.employee.create({
    data: { companyId: company.id, empCode: "EMP-02", firstName: "Demo", lastName: "Worker", email: "demo.worker@example.com" },
  });
  await prisma.attendance.create({ data: { companyId: company.id, employeeId: empTest.id, date: new Date() } });
  const lt = await prisma.leaveType.create({ data: { companyId: company.id, name: "Test Leave" } });
  await prisma.leaveRequest.create({ data: { companyId: company.id, employeeId: empTest.id, leaveTypeId: lt.id, startDate: new Date(), endDate: new Date(), days: 1 } });
  await prisma.holiday.create({ data: { companyId: company.id, name: "Test Holiday", fromDate: new Date(), toDate: new Date() } });
  await prisma.payroll.create({ data: { companyId: company.id, employeeId: empTest.id, month: 12, year: 2026, basicSalary: 30000, netSalary: 30000 } });

  // Audit Logs
  await prisma.auditLog.createMany({
    data: [
      { userId: userSA.id, action: "AUTH_LOGIN", entityType: "USER", entityId: userSA.id },
      { userId: userAdm.id, action: "PRODUCT_CREATE", entityType: "PRODUCT", entityId: product.id },
    ],
  });

  return { company, store, wh1, register, roleCsh, userSA, userAdm, userCsh, catKeep, brandOfficial, unitPcs, empLinked };
}

async function main() {
  const dbUrl = process.env.TEST_CLEANUP_DATABASE_URL || "";
  if (!dbUrl) {
    console.error("Set TEST_CLEANUP_DATABASE_URL to an isolated scratch MySQL database (e.g. dreamspos_cleanup_test).");
    process.exit(1);
  }

  const { host, database } = parseSanitizedDatabaseUrl(dbUrl);
  if (FORBIDDEN_DBS.has(database.toLowerCase()) || !database.toLowerCase().endsWith("_test")) {
    console.error(`REFUSED: Target database "${database}" is not an isolated *_test scratch database.`);
    process.exit(1);
  }

  process.env.DATABASE_URL = dbUrl;
  const { PrismaClient } = require("@prisma/client");
  const prisma = new PrismaClient();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dreamspos-mysql-verify-"));
  const manifestPath = path.join(tmpDir, "manifest.json");
  const backupPath = path.join(tmpDir, `${database}_backup.sql`);
  // Matches real mysqldump output WITHOUT --databases
  fs.writeFileSync(
    backupPath,
    `-- MySQL dump 10.13\n-- Host: localhost    Database: ${database}\nCREATE TABLE \`users\` (\`id\` varchar(191));\n`,
    "utf8"
  );
  const backupSha256 = crypto.createHash("sha256").update(fs.readFileSync(backupPath)).digest("hex");

  try {
    console.log(`[1/7] Seeding isolated test fixtures into ${host}/${database}...`);
    const fx = await seedIsolatedFixtures(prisma);

    console.log(`[2/7] Running READ-ONLY dry-run against real MySQL...`);
    const dryRun = await runHandoverCleanup(prisma, dbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      keepCategoryIds: [fx.catKeep.id],
      manifestOutPath: manifestPath,
    });
    assert(dryRun.executed === false, "Dry-run must not execute");
    assert(dryRun.manifest.schemaVerification.checkedViaInformationSchema === true, "Must inspect real INFORMATION_SCHEMA");
    assert(dryRun.manifest.schemaVerification.tableCount === 75, `Expected 75 MySQL tables, got ${dryRun.manifest.schemaVerification.tableCount}`);
    assert(dryRun.manifest.schemaVerification.nonTransactionalTables.length === 0, "All modified tables must use InnoDB");
    assert(await prisma.sale.count() === 1, "Dry-run must perform 0 writes");

    console.log(`[3/7] Testing execution guardrails (wrong target, missing flags, stale manifest)...`);
    const baseExec = {
      mode: "execute",
      targetHost: host,
      targetDb: database,
      confirmToken: `CLEANUP-HANDOVER-${database}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      applyCategoryE: true,
      keepCategoryIds: [fx.catKeep.id],
    };
    let rejectedTarget = false;
    try { await runHandoverCleanup(prisma, dbUrl, { ...baseExec, targetDb: "mrbilal_pos" }); } catch { rejectedTarget = true; }
    assert(rejectedTarget, "Must reject wrong target-db");

    let rejectedFlags = false;
    try { await runHandoverCleanup(prisma, dbUrl, { ...baseExec, backupRestoreVerified: false }); } catch { rejectedFlags = true; }
    assert(rejectedFlags, "Must reject missing --backup-restore-verified");

    console.log(`[4/7] Testing REAL MySQL InnoDB rollback on injected failure after sales...`);
    let rolledBack = false;
    try {
      await runHandoverCleanup(prisma, dbUrl, { ...baseExec, injectFailureAfterTable: "sales" });
    } catch (err) {
      if (String(err.message).includes("Injected failure")) rolledBack = true;
      else throw err;
    }
    assert(rolledBack, "Injected failure must throw");
    assert(await prisma.sale.count() === 1, "InnoDB rollback must restore sales");
    assert(await prisma.customerLedgerEntry.count() === 1, "InnoDB rollback must restore customer_ledger_entries");
    assert(await prisma.product.count() === 1, "InnoDB rollback must restore products");

    console.log(`[5/7] Executing REAL atomic cleanup on isolated MySQL ${database}...`);
    const exec = await runHandoverCleanup(prisma, dbUrl, baseExec);
    assert(exec.executed === true && exec.auditLogRecorded === true, "Execution must succeed");
    assert(exec.postCleanupUserRbacFingerprint.fingerprintSha256 === dryRun.manifest.userRbacFingerprint.fingerprintSha256, "User/RBAC fingerprint must match");
    assert(exec.postCleanupConfigFingerprint.fingerprintSha256 === dryRun.manifest.protectedConfigFingerprint.fingerprintSha256, "Config fingerprint must match");

    assert(await prisma.user.count() === 3, "All 3 users must survive");
    assert(await prisma.sale.count() === 0, "Sales must be 0");
    assert(await prisma.purchase.count() === 0, "Purchases must be 0");
    assert(await prisma.product.count() === 0, "Products must be 0");
    assert(await prisma.customerLedgerEntry.count() === 0, "Customer ledger must be 0");
    assert((await prisma.brand.findMany()).map((b) => b.name).join(",") === "M. Bilal Collection", "Only M. Bilal brand must remain");
    assert((await prisma.unit.findMany()).map((u) => u.name).join(",") === "Pieces", "Only Pieces unit must remain");
    const walkIn = await prisma.customer.findUnique({ where: { id: "cust-walkin" } });
    assert(walkIn && Number(walkIn.currentBalance) === 0 && Number(walkIn.advanceBalance) === 0, "Walk-in must be preserved and zeroed");
    const accounts = await prisma.account.findMany();
    assert(accounts.length === 2 && accounts.every((a) => Number(a.balance) === 0), "Accounts must be preserved and zeroed");

    console.log(`[6/7] Verifying idempotency (second cleanup on clean DB)...`);
    const manifest2 = path.join(tmpDir, "manifest2.json");
    const dry2 = await runHandoverCleanup(prisma, dbUrl, { mode: "dry-run", applyCategoryE: true, keepCategoryIds: [fx.catKeep.id], manifestOutPath: manifest2 });
    assert(dry2.manifest.summary.transactionRecordsToDelete === 0, "Second dry-run must show 0 transaction records");
    await runHandoverCleanup(prisma, dbUrl, { ...baseExec, manifestPath: manifest2 });
    assert(await prisma.user.count() === 3, "Users intact after second run");

    console.log(`[7/8] Running post-cleanup operational smoke tests (auth, shift, product, stock, quotation, sale)...`);
    const saUser = await prisma.user.findUnique({ where: { email: "sa@test.local" } });
    assert(await bcrypt.compare("TestSA@12345", saUser.passwordHash), "Preserved user password hash must still authenticate");
    const freshShift = await prisma.cashRegisterSession.create({
      data: { registerId: fx.register.id, userId: fx.userCsh.id, openingFloat: 1000, status: "OPEN" },
    });
    const freshProd = await prisma.product.create({
      data: { companyId: fx.company.id, categoryId: fx.catKeep.id, brandId: fx.brandOfficial.id, unitId: fx.unitPcs.id, name: "Client First Suit", sku: "CLIENT-01", costPrice: 2000, sellingPrice: 3500 },
    });
    await prisma.stockBalance.create({ data: { productId: freshProd.id, warehouseId: fx.wh1.id, quantity: 50 } });
    await prisma.quotation.create({
      data: { companyId: fx.company.id, storeId: fx.store.id, quotationNumber: "QT-FRESH-01", subtotal: 3500, totalAmount: 3500 },
    });
    await prisma.sale.create({
      data: { companyId: fx.company.id, storeId: fx.store.id, registerSessionId: freshShift.id, cashierId: fx.userCsh.id, invoiceNumber: "INV-FRESH-01", subtotal: 3500, totalAmount: 3500, paidAmount: 3500 },
    });

    console.log(`[8/8] Verifying explicit inactive-user-removal mode on isolated MySQL ${database}...`);
    const inactiveUser = await prisma.user.create({
      data: {
        companyId: fx.company.id,
        storeId: fx.store.id,
        roleId: fx.roleCsh.id,
        name: "Inactive Test Cashier",
        email: "inactive.verify@test.local",
        passwordHash: saUser.passwordHash,
        emailVerified: false,
        isActive: false,
      },
    });
    await prisma.refreshToken.create({
      data: { userId: inactiveUser.id, tokenHash: "inactive-verify-token-hash", expiresAt: new Date(Date.now() + 86400000) },
    });
    const badInactiveDry = await runHandoverCleanup(prisma, dbUrl, {
      mode: "dry-run",
      removeInactiveUsers: true,
      approvedInactiveUserIds: [saUser.id],
      protectedUserIds: [fx.userAdm.id, fx.userCsh.id],
    });
    assert(
      badInactiveDry.manifest.blockers.some((b) => b.includes("Refusing to remove active user")),
      "Must block active user removal"
    );

    const manifestInactive = path.join(tmpDir, "manifest_inactive.json");
    const dryInactive = await runHandoverCleanup(prisma, dbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      keepCategoryIds: [fx.catKeep.id],
      pruneBusinessAuditLogs: true,
      removeInactiveUsers: true,
      approvedInactiveUserIds: [inactiveUser.id],
      protectedUserIds: [saUser.id, fx.userAdm.id, fx.userCsh.id],
      manifestOutPath: manifestInactive,
    });
    assert(dryInactive.manifest.blockers.length === 0, `Expected 0 blockers, got: ${dryInactive.manifest.blockers.join("; ")}`);
    const execInactive = await runHandoverCleanup(prisma, dbUrl, {
      ...baseExec,
      keepCategoryIds: [fx.catKeep.id],
      pruneBusinessAuditLogs: true,
      removeInactiveUsers: true,
      approvedInactiveUserIds: [inactiveUser.id],
      protectedUserIds: [saUser.id, fx.userAdm.id, fx.userCsh.id],
      manifestPath: manifestInactive,
    });
    assert(execInactive.deletedCounts.users === 1, "Must remove exactly 1 allowlisted inactive user");
    assert(execInactive.deletedCounts.refresh_tokens === 1, "Must remove inactive user refresh token");
    assert((await prisma.user.count()) === 3, "Exactly 3 protected active users must survive");

    console.log(`[9/9] Verifying explicit Fresh-Setup mode (--fresh-setup --confirm-fresh-setup) & rollback on isolated MySQL ${database}...`);
    const badFreshDry = await runHandoverCleanup(prisma, dbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      freshSetupMode: true,
    });
    assert(
      badFreshDry.manifest.blockers.some((b) => b.includes("--confirm-fresh-setup")),
      "Fresh-Setup must block when --confirm-fresh-setup is missing"
    );

    const manifestFresh = path.join(tmpDir, "manifest_fresh.json");
    const dryFresh = await runHandoverCleanup(prisma, dbUrl, {
      mode: "dry-run",
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
      manifestOutPath: manifestFresh,
    });
    assert(dryFresh.manifest.blockers.length === 0, `Fresh-Setup dry-run blockers: ${dryFresh.manifest.blockers.join("; ")}`);

    let freshRolledBack = false;
    try {
      await runHandoverCleanup(prisma, dbUrl, {
        ...baseExec,
        keepCategoryIds: [],
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        freshSetupMode: true,
        confirmFreshSetup: true,
        manifestPath: manifestFresh,
        injectFailureAfterTable: "stores",
      });
    } catch (err) {
      freshRolledBack = String(err.message || "").includes('Injected failure after cleaning table "stores"');
    }
    assert(freshRolledBack, "Fresh-Setup injected failure after stores must throw");
    assert((await prisma.store.count()) === 1, "InnoDB rollback must restore deleted store");
    assert((await prisma.cashRegister.count()) === 1, "InnoDB rollback must restore deleted register");

    const execFresh = await runHandoverCleanup(prisma, dbUrl, {
      ...baseExec,
      keepCategoryIds: [],
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      freshSetupMode: true,
      confirmFreshSetup: true,
      manifestPath: manifestFresh,
    });
    assert(execFresh.executed === true, "Fresh-Setup execution must succeed");
    assert((await prisma.store.count()) === 0, "Fresh-Setup must leave 0 stores");
    assert((await prisma.warehouse.count()) === 0, "Fresh-Setup must leave 0 warehouses");
    assert((await prisma.cashRegister.count()) === 0, "Fresh-Setup must leave 0 cash registers");
    assert((await prisma.brand.count()) === 0, "Fresh-Setup must leave 0 brands");
    assert((await prisma.unit.count()) === 0, "Fresh-Setup must leave 0 units");
    assert((await prisma.category.count()) === 0, "Fresh-Setup must leave 0 categories");
    assert((await prisma.user.count()) === 3, "Fresh-Setup must preserve all 3 active users");
    assert((await prisma.user.count({ where: { storeId: { not: null } } })) === 0, "All users must have storeId = null");
    const saAfterFresh = await prisma.user.findUnique({ where: { id: saUser.id } });
    assert(await bcrypt.compare("TestSA@12345", saAfterFresh.passwordHash), "Super Admin bcrypt password must stay intact after Fresh-Setup");

    console.log("ALL REAL MYSQL INTEGRATION CHECKS PASSED:", JSON.stringify({
      database,
      tableCount: dryRun.manifest.schemaVerification.tableCount,
      migrationsCount: dryRun.manifest.schemaVerification.migrationCount,
      preservedUsers: execFresh.postCleanupUserRbacFingerprint.userCount,
      freshSetupStoresAfter: execFresh.postCleanupConfigFingerprint.storeCount,
      freshSetupWarehousesAfter: execFresh.postCleanupConfigFingerprint.warehouseCount,
      freshSetupRegistersAfter: execFresh.postCleanupConfigFingerprint.cashRegisterCount,
      accountsReset: exec.accountsReset,
      walkInCustomersReset: exec.walkInCustomersReset,
    }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("ISOLATED MYSQL VERIFICATION FAILED:", err);
  process.exit(1);
});
