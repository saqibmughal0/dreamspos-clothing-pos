/**
 * Automated MySQL integration test for Authorized Production Handover Cleanup Mode.
 * Uses an isolated temporary local database (`mrbilal_pos_handover_test`) — NEVER touches `dreamspos` or `mrbilal_pos`.
 * Always drops the temporary database in `finally`.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const assert = require("assert");
const { spawnSync } = require("child_process");
const { PrismaClient } = require("../node_modules/@prisma/client");
const {
  loadEnvFileSafe,
  computeFileSha256,
  isApprovedLocalCleanupDatabase,
  isAuthorizedProductionHandoverTarget,
  buildCleanupManifest,
  runHandoverCleanup,
} = require("../dist/handoverCleanup");

function findMysqlBin(name) {
  const candidates = [
    name,
    `C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\${name}.exe`,
    `C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\${name}.exe`,
    `C:\\xampp\\mysql\\bin\\${name}.exe`,
  ];
  for (const c of candidates) {
    if (spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0) return c;
  }
  throw new Error(`${name} executable not found`);
}

async function main() {
  const envVars = loadEnvFileSafe(path.resolve(__dirname, "../.env"));
  const u = new URL(envVars.DATABASE_URL);
  const host = u.hostname;
  const port = u.port || "3306";
  const user = decodeURIComponent(u.username);
  const pass = decodeURIComponent(u.password);

  assert(host === "localhost" || host === "127.0.0.1", "Test must run on localhost only");

  // 1. Unit safety checks on database authorization guards
  assert.strictEqual(isApprovedLocalCleanupDatabase("mrbilal_pos"), false, "Default local mode must still refuse mrbilal_pos");
  assert.strictEqual(isAuthorizedProductionHandoverTarget("mrbilal_pos", "mrbilal_pos"), true, "Authorized production handover must allow exact mrbilal_pos");
  assert.strictEqual(isAuthorizedProductionHandoverTarget("mrbilal_pos", "wrong_db"), false, "Mismatched --authorize-production-db must be refused");
  assert.strictEqual(isAuthorizedProductionHandoverTarget("other_prod_db", "other_prod_db"), false, "Arbitrary non-mrbilal_pos production DB must be refused");
  assert.strictEqual(isAuthorizedProductionHandoverTarget("mysql", "mysql"), false, "System DB mysql must always be refused");
  console.log("[PASS] 1. Authorization guard unit assertions");

  const mysqlBin = findMysqlBin("mysql");
  const dumpBin = findMysqlBin("mysqldump");
  const tempDb = "mrbilal_pos_handover_test";
  const tempDbUrl = `mysql://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${tempDb}`;

  const runSql = (sql, targetDb) => {
    const args = ["-h", host, "-P", port, "-u", user, ...(targetDb ? [targetDb] : [])];
    const res = spawnSync(mysqlBin, args, {
      env: { ...process.env, MYSQL_PWD: pass },
      input: sql,
      encoding: "utf8",
      maxBuffer: 100 * 1024 * 1024,
    });
    if (res.status !== 0) throw new Error(`mysql failed: ${res.stderr || res.stdout}`);
    return res.stdout;
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dreamspos-handover-test-"));
  const backupPath = path.join(tmpDir, `${tempDb}.sql`);
  const manifestPath = path.join(tmpDir, "manifest.json");
  let prisma = null;

  try {
    // 2. Provision isolated temporary DB with full 18-migration schema cloned from local dreamspos
    const schemaDump = spawnSync(
      dumpBin,
      ["-h", host, "-P", port, "-u", user, "--single-transaction", "--no-data", "dreamspos"],
      { env: { ...process.env, MYSQL_PWD: pass }, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
    );
    if (schemaDump.status !== 0) throw new Error("mysqldump --no-data failed: " + schemaDump.stderr);
    const migDump = spawnSync(
      dumpBin,
      ["-h", host, "-P", port, "-u", user, "--no-create-info", "dreamspos", "_prisma_migrations"],
      { env: { ...process.env, MYSQL_PWD: pass }, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
    );
    if (migDump.status !== 0) throw new Error("mysqldump _prisma_migrations failed: " + migDump.stderr);

    runSql(`DROP DATABASE IF EXISTS \`${tempDb}\`; CREATE DATABASE \`${tempDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
    runSql(schemaDump.stdout, tempDb);
    runSql(migDump.stdout, tempDb);

    prisma = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });

    // Seed realistic testing dataset (including new tables: store_invoice_settings & missing_stock_cases)
    const comp = await prisma.company.create({
      data: { name: "M. Bilal Collections", code: "MB-01", email: "info@bilalofficial.com", currency: "PKR" },
    });
    const saRole = await prisma.role.create({ data: { name: "SUPER_ADMIN", description: "Super Admin", isSystem: true } });
    const adminRole = await prisma.role.create({ data: { name: "ADMIN", description: "Admin", isSystem: true } });
    const cashierRole = await prisma.role.create({ data: { name: "CASHIER", description: "Cashier", isSystem: true } });

    const store = await prisma.store.create({ data: { companyId: comp.id, name: "Canal Point", code: "ST-01" } });
    const wh1 = await prisma.warehouse.create({ data: { companyId: comp.id, name: "Main WH", code: "WH-01" } });
    const wh2 = await prisma.warehouse.create({ data: { companyId: comp.id, storeId: store.id, name: "Canal Point Inv", code: "WH-02" } });
    const reg = await prisma.cashRegister.create({ data: { storeId: store.id, name: "REG 01", terminalId: "REG-01" } });

    // Super Admin initially linked to ADMIN role + storeId to verify re-linking to SUPER_ADMIN + storeId=null!
    const saUser = await prisma.user.create({
      data: {
        companyId: comp.id,
        storeId: store.id,
        roleId: adminRole.id,
        name: "Saqib Mughal",
        email: "hmsaqibmughal@gmail.com",
        passwordHash: "$2b$10$preservedHashFingerprintValue1234567890",
        isActive: true,
        emailVerified: true,
      },
    });
    const activeCashier = await prisma.user.create({
      data: {
        companyId: comp.id,
        storeId: store.id,
        roleId: cashierRole.id,
        name: "Active Cashier",
        email: "cashier@test.com",
        passwordHash: "$2b$10$dummy",
        isActive: true,
      },
    });
    const inactiveUser = await prisma.user.create({
      data: {
        companyId: comp.id,
        roleId: cashierRole.id,
        name: "Inactive User",
        email: "inactive@test.com",
        passwordHash: "$2b$10$dummy",
        isActive: false,
      },
    });

    await prisma.refreshToken.create({ data: { userId: saUser.id, tokenHash: "tok-1", expiresAt: new Date(Date.now() + 86400000) } });
    await prisma.storeInvoiceSetting.create({ data: { companyId: comp.id, storeId: store.id, storeAddress: "Canal Point", phone: "0300-111", updatedById: saUser.id } });
    await prisma.setting.create({ data: { companyId: comp.id, group: "BUSINESS", key: "printer", value: JSON.stringify({ paperSize: "80mm" }) } });
    await prisma.setting.create({ data: { companyId: comp.id, group: "USER_REGISTER_ASSIGNMENT", key: activeCashier.id, value: reg.id } });
    await prisma.account.create({ data: { companyId: comp.id, accountNumber: "1010", name: "Cash on Hand", type: "ASSET", balance: 15000 } });

    const cat = await prisma.category.create({ data: { name: "Kurtas", slug: "kurtas", code: "CAT-1" } });
    const brand = await prisma.brand.create({ data: { name: "Test Brand" } });
    const unit = await prisma.unit.create({ data: { name: "Piece", shortName: "Pc" } });
    const prod = await prisma.product.create({
      data: { companyId: comp.id, categoryId: cat.id, brandId: brand.id, unitId: unit.id, name: "Silk Kurta", sku: "SK-1", articleCode: "ART-1", costPrice: 1000, sellingPrice: 2000 },
    });
    const cust = await prisma.customer.create({ data: { companyId: comp.id, name: "Walk-in Customer", currentBalance: 500 } });
    await prisma.customer.create({ data: { companyId: comp.id, name: "Ali Testing", currentBalance: 1200 } });

    const transfer = await prisma.stockTransfer.create({
      data: { companyId: comp.id, transferNumber: "ST-1", fromWarehouseId: wh1.id, toWarehouseId: wh2.id, status: "IN_TRANSIT" },
    });
    const transferItem = await prisma.stockTransferItem.create({
      data: { transferId: transfer.id, productId: prod.id, quantity: 10 },
    });
    await prisma.missingStockCase.create({
      data: {
        caseNumber: "MSC-1",
        companyId: comp.id,
        transferId: transfer.id,
        transferItemId: transferItem.id,
        productId: prod.id,
        fromWarehouseId: wh1.id,
        toWarehouseId: wh2.id,
        transferredQty: 10,
        receivedQty: 8,
        missingQty: 2,
      },
    });
    await prisma.sale.create({
      data: {
        companyId: comp.id,
        storeId: store.id,
        customerId: cust.id,
        cashierId: activeCashier.id,
        invoiceNumber: "INV-1",
        subtotal: 2000,
        totalAmount: 2000,
        paidAmount: 2000,
        dueAmount: 0,
        status: "COMPLETED",
        paymentStatus: "PAID",
      },
    });
    await prisma.auditLog.create({ data: { userId: inactiveUser.id, action: "TEST_ACTION", entityType: "SALE", entityId: "sale-1" } });

    // Create verified SQL backup of tempDb
    const fullBackup = spawnSync(
      dumpBin,
      ["-h", host, "-P", port, "-u", user, "--single-transaction", "--databases", tempDb],
      { env: { ...process.env, MYSQL_PWD: pass }, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
    );
    if (fullBackup.status !== 0) throw new Error("Backup dump failed: " + fullBackup.stderr);
    fs.writeFileSync(backupPath, fullBackup.stdout, "utf8");
    const backupSha256 = computeFileSha256(backupPath);

    // 3. Dry-run manifest generation (must classify all 77 tables with 0 blockers)
    const dryRes = await runHandoverCleanup(prisma, tempDbUrl, {
      mode: "dry-run",
      manifestOutPath: manifestPath,
      productionHandoverMode: true,
      authorizeProductionDb: tempDb,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      superAdminEmail: "hmsaqibmughal@gmail.com",
    });
    assert.strictEqual(dryRes.executed, false);
    assert.deepStrictEqual(dryRes.manifest.blockers, [], "Expected 0 blockers on authorized production handover dry-run");
    assert.strictEqual(dryRes.manifest.schemaVerification.tableCount, 77, "Expected all 77 schema tables verified");
    assert.deepStrictEqual(dryRes.manifest.schemaVerification.unclassifiedTables, [], "Expected 0 unclassified tables");
    console.log("[PASS] 2. Dry-run manifest verified all 77 tables with 0 blockers & 0 unclassified tables");

    // 4. Failure-injection rollback test (must roll back atomically leaving all records untouched)
    let rollbackCaught = false;
    try {
      await runHandoverCleanup(prisma, tempDbUrl, {
        mode: "execute",
        targetHost: `${host}:${port}`,
        targetDb: tempDb,
        confirmToken: `CLEANUP-PRODUCTION-HANDOVER-${tempDb}`,
        manifestPath,
        backupFilePath: backupPath,
        backupSha256,
        backupRestoreVerified: true,
        maintenanceWindowConfirmed: true,
        productionHandoverMode: true,
        authorizeProductionDb: tempDb,
        freshSetupMode: true,
        confirmFreshSetup: true,
        applyCategoryE: true,
        superAdminEmail: "hmsaqibmughal@gmail.com",
        injectFailureAfterTable: "stores",
      });
    } catch (err) {
      if (String(err.message).includes("Injected failure")) rollbackCaught = true;
      else throw err;
    }
    assert.strictEqual(rollbackCaught, true, "Failure injection must throw and trigger rollback");
    assert.strictEqual(await prisma.user.count(), 3, "Rollback must preserve all 3 pre-cleanup users");
    assert.strictEqual(await prisma.sale.count(), 1, "Rollback must preserve pre-cleanup sale");
    assert.strictEqual(await prisma.missingStockCase.count(), 1, "Rollback must preserve missing_stock_cases");
    console.log("[PASS] 3. Atomic failure-injection rollback verified (0 partial deletions)");

    // 5. Full authorized production handover execution
    const execRes = await runHandoverCleanup(prisma, tempDbUrl, {
      mode: "execute",
      targetHost: `${host}:${port}`,
      targetDb: tempDb,
      confirmToken: `CLEANUP-PRODUCTION-HANDOVER-${tempDb}`,
      manifestPath,
      backupFilePath: backupPath,
      backupSha256,
      backupRestoreVerified: true,
      maintenanceWindowConfirmed: true,
      productionHandoverMode: true,
      authorizeProductionDb: tempDb,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      superAdminEmail: "hmsaqibmughal@gmail.com",
    });
    assert.strictEqual(execRes.executed, true);

    // Verify final post-cleanup state
    const survivingUsers = await prisma.user.findMany({ include: { role: true } });
    assert.strictEqual(survivingUsers.length, 1, "Must leave exactly 1 Super Admin user");
    assert.strictEqual(survivingUsers[0].id, saUser.id);
    assert.strictEqual(survivingUsers[0].email, "hmsaqibmughal@gmail.com");
    assert.strictEqual(survivingUsers[0].passwordHash, "$2b$10$preservedHashFingerprintValue1234567890");
    assert.strictEqual(survivingUsers[0].role.name, "SUPER_ADMIN");
    assert.strictEqual(survivingUsers[0].storeId, null);
    assert.strictEqual(survivingUsers[0].isActive, true);

    const survivingRoles = await prisma.role.findMany();
    assert.strictEqual(survivingRoles.length, 1);
    assert.strictEqual(survivingRoles[0].name, "SUPER_ADMIN");

    assert.strictEqual(await prisma.store.count(), 0);
    assert.strictEqual(await prisma.warehouse.count(), 0);
    assert.strictEqual(await prisma.cashRegister.count(), 0);
    assert.strictEqual(await prisma.storeInvoiceSetting.count(), 0);
    assert.strictEqual(await prisma.missingStockCase.count(), 0);
    assert.strictEqual(await prisma.product.count(), 0);
    assert.strictEqual(await prisma.category.count(), 0);
    assert.strictEqual(await prisma.brand.count(), 0);
    assert.strictEqual(await prisma.unit.count(), 0);
    assert.strictEqual(await prisma.customer.count(), 0);
    assert.strictEqual(await prisma.sale.count(), 0);
    assert.strictEqual(await prisma.refreshToken.count(), 0);
    assert.strictEqual(await prisma.company.count(), 1);
    assert.strictEqual(await prisma.setting.count(), 1); // printer preserved, USER_REGISTER_ASSIGNMENT deleted
    const acct = await prisma.account.findFirst();
    assert.strictEqual(Number(acct.balance), 0, "Account balance must be reset to 0");
    console.log("[PASS] 4. Full authorized production handover execution & integrity assertions passed!");
  } finally {
    if (prisma) await prisma.$disconnect();
    runSql(`DROP DATABASE IF EXISTS \`${tempDb}\`;`);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("[CLEANUP] Dropped temporary database:", tempDb);
  }
}

main().catch((e) => {
  console.error("[FAIL]", e);
  process.exit(1);
});
