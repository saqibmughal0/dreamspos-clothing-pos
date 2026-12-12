#!/usr/bin/env node
/**
 * Isolated Real-MySQL Integration, Concurrency & Pre-Upgrade Migration Verification Suite
 *
 * USAGE:
 *   # Required: Pass explicit scratch MySQL URL via environment variable (no fallback to .env or DATABASE_URL):
 *   # Windows PowerShell:
 *   #   $env:VERIFY_MYSQL_URL="mysql://scratch_user:scratch_pass@127.0.0.1:3306/dreamspos_verify_scratch"
 *   #   node database/scripts/verify-sales-mysql.cjs
 *
 * SAFETY GUARANTEES:
 *   - Requires explicit VERIFY_MYSQL_URL environment variable pointing to localhost / 127.0.0.1.
 *   - NEVER reads database/.env, NEVER falls back to DATABASE_URL, NEVER uses mrbilal_pos or dreamspos.
 *   - Strictly accepts only approved scratch databases (`dreamspos_mig_scratch`, `dreamspos_verify_scratch`).
 *   - Drops only those two scratch databases on cleanup; never touches any pre-existing database.
 *   - Never wired into normal builds or application startup.
 */
/* eslint-disable no-console */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const MIG_DB = "dreamspos_mig_scratch";
const VERIFY_DB = "dreamspos_verify_scratch";
const APPROVED_SCRATCH_DBS = new Set([MIG_DB, VERIFY_DB]);
const FORBIDDEN_DBS = new Set([
  "dreamspos",
  "mrbilal_pos",
  "mysql",
  "sys",
  "information_schema",
  "performance_schema",
]);

function validateScratchDbName(name) {
  if (!name || FORBIDDEN_DBS.has(name) || !APPROVED_SCRATCH_DBS.has(name)) {
    throw new Error(
      `Refusing unauthorized database target "${name}". Only "${MIG_DB}" and "${VERIFY_DB}" are permitted.`
    );
  }
}

validateScratchDbName(MIG_DB);
validateScratchDbName(VERIFY_DB);

function loadMysqlConnectionConfig() {
  const repoRoot = path.resolve(__dirname, "../..");
  const urlStr = String(process.env.VERIFY_MYSQL_URL || "").trim();

  if (!urlStr) {
    throw new Error(
      `Explicit VERIFY_MYSQL_URL is required (e.g. mysql://scratch_user:pass@127.0.0.1:3306/${VERIFY_DB}). Automatic fallback to .env or DATABASE_URL is disabled for safety.`
    );
  }

  if (!urlStr.startsWith("mysql://")) {
    throw new Error("Only mysql:// connection URLs are supported.");
  }

  const afterProto = urlStr.replace(/^mysql:\/\//, "");
  const lastAt = afterProto.lastIndexOf("@");
  if (lastAt <= 0) {
    throw new Error("Invalid VERIFY_MYSQL_URL format (expected mysql://user:pass@host:port/scratch_db).");
  }
  const credsPart = afterProto.slice(0, lastAt);
  const hostDbPart = afterProto.slice(lastAt + 1);
  const colonIdx = credsPart.indexOf(":");
  const user = decodeURIComponent(colonIdx >= 0 ? credsPart.slice(0, colonIdx) : credsPart);
  const password = decodeURIComponent(colonIdx >= 0 ? credsPart.slice(colonIdx + 1) : "");
  const [hostPort, rawDb] = hostDbPart.split("/");
  const targetDb = (rawDb || "").split("?")[0];
  validateScratchDbName(targetDb);

  const [rawHost, portStr] = hostPort.split(":");
  const host = rawHost === "localhost" ? "127.0.0.1" : rawHost;
  const port = Number(portStr || 3306);

  if (rawHost !== "127.0.0.1" && rawHost !== "localhost") {
    throw new Error(`Refusing non-local host "${rawHost}". Scratch verification is restricted strictly to localhost / 127.0.0.1.`);
  }

  const encUser = encodeURIComponent(user);
  const encPass = encodeURIComponent(password);

  return {
    host,
    port,
    targetDb,
    repoRoot,
    buildServerUrl: () => `mysql://${encUser}:${encPass}@${host}:${port}/?connection_limit=5`,
    buildUrl: (db) => {
      validateScratchDbName(db);
      return `mysql://${encUser}:${encPass}@${host}:${port}/${db}?connection_limit=10`;
    },
  };
}

function splitSqlStatements(sql) {
  const cleaned = sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  const statements = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const prev = i > 0 ? cleaned[i - 1] : "";
    if (ch === "'" && !inDouble && !inBacktick && prev !== "\\") inSingle = !inSingle;
    else if (ch === '"' && !inSingle && !inBacktick && prev !== "\\") inDouble = !inDouble;
    else if (ch === "`" && !inSingle && !inDouble) inBacktick = !inBacktick;
    if (ch === ";" && !inSingle && !inDouble && !inBacktick) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

async function applySqlFile(prismaClient, filePath) {
  const sql = fs.readFileSync(filePath, "utf8");
  const statements = splitSqlStatements(sql);
  for (const stmt of statements) {
    await prismaClient.$executeRawUnsafe(stmt);
  }
}

async function run() {
  const cfg = loadMysqlConnectionConfig();
  console.log(`Target Host: ${cfg.host}:${cfg.port} | Approved Scratch DBs: ${MIG_DB}, ${VERIFY_DB}`);

  // Set DATABASE_URL BEFORE requiring workspace @dreamspos/database or api dist
  process.env.DATABASE_URL = cfg.buildUrl(VERIFY_DB);
  process.env.JWT_SECRET = process.env.JWT_SECRET || "scratch_verify_jwt_secret_123456";
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "scratch_verify_refresh_secret_123456";

  const { PrismaClient } = require(path.join(cfg.repoRoot, "database/node_modules/@prisma/client"));
  const adminClient = new PrismaClient({ datasources: { db: { url: cfg.buildServerUrl() } } });
  const migDir = path.join(cfg.repoRoot, "database/prisma/migrations");
  const allMigrations = fs
    .readdirSync(migDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const pendingNames = [
    "20261211160000_add_multibranch_stock_lifecycle",
    "20261211200000_add_sales_orders_and_payment_register",
  ];
  const preUpgradeMigrations = allMigrations.filter((m) => !pendingNames.includes(m));
  assert.equal(preUpgradeMigrations.length + 2, allMigrations.length, "Expected 2 pending migrations");

  console.log("=== PART 1: PRE-UPGRADE MIGRATION TEST ON", MIG_DB, "===");
  await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${MIG_DB}\``);
  await adminClient.$executeRawUnsafe(`CREATE DATABASE \`${MIG_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${VERIFY_DB}\``);
  await adminClient.$executeRawUnsafe(`CREATE DATABASE \`${VERIFY_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

  const migClient = new PrismaClient({ datasources: { db: { url: cfg.buildUrl(MIG_DB) } } });
  for (const m of preUpgradeMigrations) {
    await applySqlFile(migClient, path.join(migDir, m, "migration.sql"));
  }

  // Insert representative historical records BEFORE applying pending migrations
  await migClient.$executeRawUnsafe(
    `INSERT INTO companies (id, name, code, email, currency, updated_at) VALUES ('comp-hist', 'Historical Co', 'HIST-CO', 'hist@example.com', 'PKR', NOW(3))`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO stores (id, company_id, name, code, is_active) VALUES ('store-h1', 'comp-hist', 'Canal Road', 'CR-01', true), ('store-h2', 'comp-hist', 'Azam Market', 'AM-02', true)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO warehouses (id, company_id, name, code) VALUES ('wh-h1', 'comp-hist', 'Canal Road Warehouse', 'CR-01'), ('wh-h2', 'comp-hist', 'Main Warehouse', 'MW-01')`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO roles (id, name, is_system) VALUES ('role-h-admin', 'ADMIN', true)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO users (id, company_id, store_id, role_id, name, email, password_hash, is_active, updated_at) VALUES ('usr-h1', 'comp-hist', 'store-h1', 'role-h-admin', 'Hist Admin', 'ha@example.com', 'hash', true, NOW(3))`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO categories (id, name, code, slug) VALUES ('cat-h1', 'Suits', 'CAT-H1', 'suits-h1')`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO brands (id, name) VALUES ('br-h1', 'M. Bilal')`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO units (id, name, short_name, allow_decimal) VALUES ('u-h1', 'Pieces', 'Pcs', false)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO customers (id, company_id, name, customer_type, discount_percent, credit_limit, current_balance, advance_balance, allow_credit) VALUES ('cust-h1', 'comp-hist', 'Historical Buyer', 'WHOLESALE', 5.00, 100000, 1200.00, 500.00, true)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO products (id, company_id, category_id, brand_id, unit_id, name, article_code, sku, cost_price, selling_price, alert_quantity, is_active, updated_at) VALUES ('prod-h1', 'comp-hist', 'cat-h1', 'br-h1', 'u-h1', 'Hist Lawn Suit', 'ART-H1', 'SKU-H1', 1000, 1500, 5, true, NOW(3))`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO stock_balances (id, product_id, warehouse_id, quantity, updated_at) VALUES ('sb-h1', 'prod-h1', 'wh-h1', 100.0000, NOW(3))`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO stock_transfers (id, company_id, from_warehouse_id, to_warehouse_id, transfer_number, status) VALUES ('tr-h1', 'comp-hist', 'wh-h2', 'wh-h1', 'TRF-HIST-1', 'COMPLETED')`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO stock_transfer_items (id, transfer_id, product_id, quantity, unit_cost, subtotal) VALUES ('tri-h1', 'tr-h1', 'prod-h1', 10, 1000, 10000)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO cash_registers (id, store_id, name, terminal_id, is_active) VALUES ('reg-h1', 'store-h1', 'REG 01', 'REG-01', true)`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO cash_register_sessions (id, register_id, user_id, opening_float, closing_cash, expected_cash, status, closed_at) VALUES ('sess-h1', 'reg-h1', 'usr-h1', 1000, 6000, 6000, 'CLOSED', NOW(3))`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO sales (id, company_id, store_id, register_session_id, customer_id, cashier_id, invoice_number, channel, subtotal, discount_amount, tax_amount, total_amount, paid_amount, due_amount, status, payment_status) VALUES ('sale-h1', 'comp-hist', 'store-h1', 'sess-h1', 'cust-h1', 'usr-h1', 'INV-HIST-1', 'POS', 5000, 0, 0, 5000, 3800, 1200, 'COMPLETED', 'PARTIAL')`
  );
  await migClient.$executeRawUnsafe(
    `INSERT INTO customer_payments (id, company_id, store_id, customer_id, received_by_id, receipt_number, amount, allocated_amount, advance_amount, payment_method, status) VALUES ('cp-h1', 'comp-hist', 'store-h1', 'cust-h1', 'usr-h1', 'RCP-HIST-1', 500, 500, 0, 'CASH', 'POSTED')`
  );

  const [preCountRow] = await migClient.$queryRawUnsafe(
    `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema='${MIG_DB}'`
  );
  const preTableCount = Number(preCountRow.c);

  for (const m of pendingNames) {
    await applySqlFile(migClient, path.join(migDir, m, "migration.sql"));
  }

  const [postCountRow] = await migClient.$queryRawUnsafe(
    `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema='${MIG_DB}'`
  );
  const postTableCount = Number(postCountRow.c);
  assert.equal(
    postTableCount,
    preTableCount + 9,
    `Expected exactly 9 new tables (6 stock lifecycle + 3 sales orders). Pre=${preTableCount}, Post=${postTableCount}`
  );

  const [sbRow] = await migClient.$queryRawUnsafe(`SELECT quantity, reserved_quantity FROM stock_balances WHERE id='sb-h1'`);
  assert.equal(Number(sbRow.quantity), 100, "Historical stock_balance.quantity preserved");
  assert.equal(Number(sbRow.reserved_quantity), 0, "reserved_quantity defaults to 0");
  const [cpRow] = await migClient.$queryRawUnsafe(`SELECT amount, register_session_id, status FROM customer_payments WHERE id='cp-h1'`);
  assert.equal(Number(cpRow.amount), 500);
  assert.equal(cpRow.register_session_id, null);
  assert.equal(cpRow.status, "POSTED");
  const expectedNewTables = [
    "stock_transfer_receipts",
    "stock_transfer_receipt_items",
    "stock_counts",
    "stock_count_items",
    "damaged_stocks",
    "app_notifications",
    "sales_orders",
    "sales_order_items",
    "sales_order_fulfillments",
  ];
  const [newTabCount] = await migClient.$queryRawUnsafe(
    `SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema='${MIG_DB}' AND table_name IN (${expectedNewTables.map((t) => `'${t}'`).join(",")})`
  );
  assert.equal(Number(newTabCount.c), 9, "All 9 new migration tables (6 + 3) created safely");
  console.log(`PART 1 PASSED: Pre-upgrade tables=${preTableCount}, Post-upgrade tables=${postTableCount} (+9 new tables verified, historical rows preserved).`);
  await migClient.$disconnect();

  console.log("=== PART 2: REAL MYSQL CONCURRENCY & FINANCIAL TESTS ON", VERIFY_DB, "===");
  const verifyAdmin = new PrismaClient({ datasources: { db: { url: cfg.buildUrl(VERIFY_DB) } } });
  for (const m of allMigrations) {
    await applySqlFile(verifyAdmin, path.join(migDir, m, "migration.sql"));
  }

  const { prisma } = require(path.join(cfg.repoRoot, "database/dist"));
  const { posService } = require(path.join(cfg.repoRoot, "apps/api/dist/modules/pos/pos.service"));
  const { saleService } = require(path.join(cfg.repoRoot, "apps/api/dist/modules/sales/sale.service"));
  const { salesOrderService } = require(path.join(cfg.repoRoot, "apps/api/dist/modules/sales/salesOrder.service"));
  const { inventoryService } = require(path.join(cfg.repoRoot, "apps/api/dist/modules/inventory/inventory.service"));
  const { customerCreditService } = require(path.join(cfg.repoRoot, "apps/api/dist/modules/customer-credit/customerCredit.service"));

  const compId = "comp-v1";
  const store1 = "store-canal";
  const store2 = "store-azam";
  const wh1 = "wh-canal";
  const wh2 = "wh-canal-sec";
  const whAzam = "wh-azam";
  const reg1 = "reg-01";
  const adminId = "usr-admin";
  const cashier1Id = "usr-cashier1";
  const cashier2Id = "usr-cashier2";
  const custA = "cust-a";
  const prod1 = "prod-1";
  const prod2 = "prod-2";

  await prisma.company.create({ data: { id: compId, name: "M. Bilal Collections", code: "MBC-01", email: "mbilal@test.local", currency: "PKR" } });
  await prisma.store.createMany({
    data: [
      { id: store1, companyId: compId, name: "Canal Road", code: "CR-01", isActive: true },
      { id: store2, companyId: compId, name: "Azam Market", code: "AM-02", isActive: true },
    ],
  });
  await prisma.warehouse.createMany({
    data: [
      { id: wh1, companyId: compId, name: "Canal Road Warehouse", code: "CR-01" },
      { id: wh2, companyId: compId, name: "Canal Road Annex", code: "CR-AX" },
      { id: whAzam, companyId: compId, name: "Azam Market Warehouse", code: "AM-02" },
    ],
  });
  await prisma.role.createMany({
    data: [
      { id: "role-superadmin", name: "SUPER_ADMIN", isSystem: true },
      { id: "role-cashier", name: "CASHIER", isSystem: true },
    ],
  });
  await prisma.user.createMany({
    data: [
      { id: adminId, companyId: compId, storeId: store1, roleId: "role-superadmin", name: "Admin", email: "admin@v.local", passwordHash: "x", isActive: true },
      { id: cashier1Id, companyId: compId, storeId: store1, roleId: "role-cashier", name: "Cashier CR", email: "c1@v.local", passwordHash: "x", isActive: true },
      { id: cashier2Id, companyId: compId, storeId: store2, roleId: "role-cashier", name: "Cashier AM", email: "c2@v.local", passwordHash: "x", isActive: true },
    ],
  });
  await prisma.cashRegister.createMany({
    data: [
      { id: reg1, storeId: store1, name: "Register 01", terminalId: "REG-01", isActive: true },
      { id: "reg-02", storeId: store2, name: "Register 02", terminalId: "REG-02", isActive: true },
    ],
  });
  await prisma.category.create({ data: { id: "cat-v", name: "Unstitched", code: "CAT-V", slug: "unstitched-v" } });
  await prisma.brand.create({ data: { id: "br-v", name: "M. Bilal" } });
  await prisma.unit.create({ data: { id: "u-v", name: "Pieces", shortName: "Pcs", allowDecimal: false } });
  await prisma.customer.create({
    data: {
      id: custA,
      companyId: compId,
      name: "Walk-Test Buyer",
      customerType: "WHOLESALE",
      discountPercent: 0,
      creditLimit: 500000,
      currentBalance: 10000,
      advanceBalance: 0,
      allowCredit: true,
      creditAccountStatus: "ACTIVE",
    },
  });
  await prisma.product.createMany({
    data: [
      { id: prod1, companyId: compId, categoryId: "cat-v", brandId: "br-v", unitId: "u-v", name: "Silk Suit", articleCode: "ART-01", sku: "SKU-01", costPrice: 600, sellingPrice: 100, alertQuantity: 5, isActive: true },
      { id: prod2, companyId: compId, categoryId: "cat-v", brandId: "br-v", unitId: "u-v", name: "Lawn Suit", articleCode: "ART-02", sku: "SKU-02", costPrice: 500, sellingPrice: 100, alertQuantity: 5, isActive: true },
    ],
  });
  await prisma.stockBalance.createMany({
    data: [
      { id: "sb-1", productId: prod1, warehouseId: wh1, quantity: 100, reservedQuantity: 0 },
      { id: "sb-2", productId: prod2, warehouseId: wh1, quantity: 1000, reservedQuantity: 0 },
      { id: "sb-3", productId: prod2, warehouseId: wh2, quantity: 50, reservedQuantity: 0 },
    ],
  });

  // CHECK 1: Concurrent Sales Order Confirmation
  const ord1 = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING", items: [{ productId: prod1, orderedQty: 60, unitPrice: 100 }],
  });
  const ord2 = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING", items: [{ productId: prod1, orderedQty: 60, unitPrice: 100 }],
  });
  const confirmResults = await Promise.allSettled([
    salesOrderService.confirmOrder(compId, ord1.id, adminId, { role: "SUPER_ADMIN" }),
    salesOrderService.confirmOrder(compId, ord2.id, adminId, { role: "SUPER_ADMIN" }),
  ]);
  assert.equal(confirmResults.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(confirmResults.filter((r) => r.status === "rejected").length, 1);
  const sb1After = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod1, warehouseId: wh1 } } });
  assert.equal(Number(sb1After.quantity), 100);
  assert.equal(Number(sb1After.reservedQuantity), 60);
  console.log("CHECK 1 PASSED: Concurrent order confirmation lock serialized safely (reserved=60, no oversell).");

  // CHECK 2 & 3: Reserved stock protection + concurrent POS vs Transfer + partial fulfill & cancel remainder
  const ord300 = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING",
    orderDiscount: 10,
    items: [{ productId: prod2, orderedQty: 300, unitPrice: 100 }],
  });
  await salesOrderService.confirmOrder(compId, ord300.id, adminId, { role: "SUPER_ADMIN" });

  const session = await posService.openRegister(compId, store1, cashier1Id, 10000, {
    role: "CASHIER",
    requestedRegisterId: reg1,
  });

  await assert.rejects(
    () =>
      posService.checkout(compId, cashier1Id, {
        storeId: store1,
        channel: "POS",
        items: [{ productId: prod2, quantity: 701, unitPrice: 100, discountAmount: 0, taxAmount: 0 }],
        payments: [{ method: "CASH", amount: 70100 }],
      }),
    /Reserved for Orders/i
  );

  await assert.rejects(
    () =>
      inventoryService.createTransfer(compId, {
        fromWarehouseId: wh1,
        toWarehouseId: whAzam,
        items: [{ productId: prod2, quantity: 701 }],
      }),
    /Reserved/i
  );

  const racePosVsTransfer = await Promise.allSettled([
    posService.checkout(compId, cashier1Id, {
      storeId: store1,
      channel: "POS",
      items: [{ productId: prod2, quantity: 400, unitPrice: 100, discountAmount: 0, taxAmount: 0 }],
      payments: [{ method: "CASH", amount: 40000 }],
    }),
    inventoryService.createTransfer(compId, {
      fromWarehouseId: wh1,
      toWarehouseId: whAzam,
      items: [{ productId: prod2, quantity: 400 }],
    }),
  ]);
  assert.equal(racePosVsTransfer.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(racePosVsTransfer.filter((r) => r.status === "rejected").length, 1);
  console.log("CHECK 2 PASSED: Reserved stock protected across POS checkout and concurrent Stock Transfer race.");

  const sbBeforeFulfill = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod2, warehouseId: wh1 } } });
  const ord300Full = await salesOrderService.listOrders(compId, { role: "SUPER_ADMIN" });
  const ord300Item = ord300Full.items.find((o) => o.id === ord300.id).items[0];
  await salesOrderService.fulfillOrder(compId, ord300.id, cashier1Id, { role: "CASHIER", userStoreId: store1 }, {
    items: [{ orderItemId: ord300Item.id, quantity: 200 }],
    payments: [{ method: "CASH", amount: 20000 }],
    idempotencyKey: "fulfill-200-key",
  });
  await assert.rejects(
    () =>
      salesOrderService.fulfillOrder(compId, ord300.id, cashier1Id, { role: "CASHIER", userStoreId: store1 }, {
        items: [{ orderItemId: ord300Item.id, quantity: 50 }],
        idempotencyKey: "fulfill-200-key",
      }),
    /duplicate blocked/i
  );
  const sbAfterFulfill = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod2, warehouseId: wh1 } } });
  assert.equal(Number(sbAfterFulfill.quantity), Number(sbBeforeFulfill.quantity) - 200);
  assert.equal(Number(sbAfterFulfill.reservedQuantity), 100);

  await salesOrderService.cancelOrder(compId, ord300.id, adminId, { role: "SUPER_ADMIN" }, "Cancel remainder");
  const sbAfterCancel = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod2, warehouseId: wh1 } } });
  assert.equal(Number(sbAfterCancel.quantity), Number(sbBeforeFulfill.quantity) - 200);
  assert.equal(Number(sbAfterCancel.reservedQuantity), 0);
  console.log("CHECK 3 PASSED: Order fulfill->cancel releases only remaining reservation, idempotency blocked.");

  // CHECK 4: Concurrent order fulfillments + rounding reconciliation
  const ordRound = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING",
    orderDiscount: 10,
    items: [{ productId: prod1, orderedQty: 3, unitPrice: 100 }],
  });
  await salesOrderService.confirmOrder(compId, ordRound.id, adminId, { role: "SUPER_ADMIN" });
  const rItem = (await salesOrderService.listOrders(compId, { role: "SUPER_ADMIN" })).items.find((o) => o.id === ordRound.id).items[0];
  const concFulfill = await Promise.allSettled([
    salesOrderService.fulfillOrder(compId, ordRound.id, adminId, { role: "SUPER_ADMIN" }, {
      items: [{ orderItemId: rItem.id, quantity: 2 }],
      payments: [],
    }),
    salesOrderService.fulfillOrder(compId, ordRound.id, adminId, { role: "SUPER_ADMIN" }, {
      items: [{ orderItemId: rItem.id, quantity: 2 }],
      payments: [],
    }),
  ]);
  assert.equal(concFulfill.filter((r) => r.status === "fulfilled").length, 1);
  const finalFul = await salesOrderService.fulfillOrder(compId, ordRound.id, adminId, { role: "SUPER_ADMIN" }, {
    items: [{ orderItemId: rItem.id, quantity: 1 }],
    payments: [],
  });
  assert.equal(Number(finalFul.order.invoicedAmount), 290);
  console.log("CHECK 4 PASSED: Concurrent fulfillment lock & final rounding reconciliation exact (Rs 290).");

  // CHECK 5: Advance Isolation
  const ordAdvA = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING",
    items: [{ productId: prod1, orderedQty: 5, unitPrice: 100 }],
  });
  await salesOrderService.receiveAdvance(compId, ordAdvA.id, cashier1Id, { role: "CASHIER", userStoreId: store1 }, {
    amount: 400, paymentMethod: "BANK_TRANSFER",
  });
  await assert.rejects(
    () =>
      posService.checkout(compId, cashier1Id, {
        storeId: store1,
        channel: "POS",
        customerId: custA,
        useAdvanceAmount: 100,
        items: [{ productId: prod1, quantity: 1, unitPrice: 100, discountAmount: 0, taxAmount: 0 }],
        payments: [],
      }),
    /committed to active Sales Orders/i
  );
  await assert.rejects(
    () =>
      customerCreditService.refundAdvance(compId, adminId, store1, custA, {
        amount: 50,
        paymentMethod: "CASH",
        reason: "Try refund committed advance",
      }),
    /committed to active Sales Orders/i
  );
  console.log("CHECK 5 PASSED: Order-specific advance cannot be consumed by unrelated POS or refund.");

  // CHECK 6: Void Sale original warehouse restoration & branch block
  const manualWh2Sale = await saleService.createOnlineSale(
    compId,
    store1,
    adminId,
    {
      storeId: store1,
      channel: "MANUAL",
      customerId: custA,
      items: [{ productId: prod2, quantity: 5, unitPrice: 100, discountAmount: 0, taxAmount: 0 }],
      payments: [{ method: "CASH", amount: 500 }],
    },
    wh2
  );
  await assert.rejects(
    () => saleService.voidSale(compId, manualWh2Sale.id, "Cross branch test", cashier2Id, "STORE_MANAGER", store2),
    /Forbidden/i
  );
  await saleService.voidSale(compId, manualWh2Sale.id, "Restore W2 check", adminId, "SUPER_ADMIN", store1);
  const sbWh2Restored = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod2, warehouseId: wh2 } } });
  assert.equal(Number(sbWh2Restored.quantity), 50);
  console.log("CHECK 6 PASSED: voidSale restored original secondary warehouse wh2 and blocked cross-branch void.");

  // CHECK 7: Register reconciliation & closing
  const reg2Sess = await posService.openRegister(compId, store2, cashier2Id, 10000, {
    role: "CASHIER",
    requestedRegisterId: "reg-02",
  });
  await prisma.stockBalance.create({ data: { id: "sb-azam-1", productId: prod1, warehouseId: whAzam, quantity: 100, reservedQuantity: 0 } });
  await saleService.createOnlineSale(compId, store2, cashier2Id, {
    storeId: store2,
    channel: "MANUAL",
    customerId: custA,
    items: [{ productId: prod1, quantity: 10, unitPrice: 500, discountAmount: 0, taxAmount: 0 }],
    payments: [],
  });
  const cashPosSale = await posService.checkout(compId, cashier2Id, {
    storeId: store2,
    channel: "POS",
    items: [{ productId: prod1, quantity: 10, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
    payments: [{ method: "CASH", amount: 45000 }],
  });
  await customerCreditService.receivePayment(compId, cashier2Id, store2, {
    customerId: custA,
    amount: 5000,
    paymentMethod: "CASH",
    storeId: store2,
  });
  await customerCreditService.receivePayment(compId, cashier2Id, store2, {
    customerId: custA,
    amount: 9000,
    paymentMethod: "CARD",
    storeId: store2,
  });
  const ordStore2 = await salesOrderService.createOrder(compId, cashier2Id, { role: "CASHIER", userStoreId: store2 }, {
    storeId: store2, warehouseId: whAzam, customerId: custA, status: "PENDING",
    items: [{ productId: prod1, orderedQty: 5, unitPrice: 1000 }],
  });
  await salesOrderService.receiveAdvance(compId, ordStore2.id, cashier2Id, { role: "CASHIER", userStoreId: store2 }, {
    amount: 2500,
    paymentMethod: "CASH",
  });
  await saleService.processReturn(
    compId,
    store2,
    {
      saleId: cashPosSale.saleId,
      items: [{ saleItemId: (await verifyAdmin.saleItem.findFirst({ where: { saleId: cashPosSale.saleId } })).id, quantity: 1, isRestocked: true }],
      refundMethod: "CASH",
      refundAmount: 2000,
      reason: "Test cash return",
    },
    cashier2Id
  );
  const regSummary = await posService.getActiveRegister(compId, cashier2Id);
  assert.equal(Number(regSummary.expectedCash), 60500);
  const closedReg = await posService.closeRegister(compId, cashier2Id, reg2Sess.id, 60500, "Shift close verified");
  assert.equal(Number(closedReg.expectedCash), 60500);
  assert.equal(Number(closedReg.difference), 0);
  const persistedClosed = await verifyAdmin.cashRegisterSession.findUnique({ where: { id: reg2Sess.id } });
  assert.equal(persistedClosed.status, "CLOSED");
  assert.equal(Number(persistedClosed.expectedCash), 60500);
  console.log("CHECK 7 PASSED: Register cash reconciliation & close exact (Float 10k + Sale 45k + CashPay 5k + CashSOAdv 2.5k - Refund 2k = 60.5k, Card 9k excluded).");

  // CHECK 7B: Missing/empty/invalid/unauthorized sessionId
  await assert.rejects(() => posService.closeRegister(compId, cashier2Id, "", 0), /session ID is required/i);
  await assert.rejects(() => posService.closeRegister(compId, cashier2Id, undefined, 0), /session ID is required/i);
  await assert.rejects(() => posService.closeRegister(compId, cashier2Id, "invalid-sess-id", 0), /not found/i);
  await assert.rejects(() => posService.recordCashMovement(compId, cashier2Id, "", "IN", 100), /session ID is required/i);
  await assert.rejects(() => posService.recordCashMovement(compId, cashier2Id, session.id, "IN", 100), /own active register/i);
  console.log("CHECK 7B PASSED: Missing/empty/invalid/unauthorized sessionId rejected cleanly.");

  // CHECK 7C: Cancel vs Fulfill race & duplicate advance allocation
  const ordRace = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING",
    items: [{ productId: prod1, orderedQty: 4, unitPrice: 100 }],
  });
  await salesOrderService.confirmOrder(compId, ordRace.id, adminId, { role: "SUPER_ADMIN" });
  const raceItem = (await salesOrderService.listOrders(compId, { role: "SUPER_ADMIN" })).items.find((o) => o.id === ordRace.id).items[0];
  const preRaceRes = Number((await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod1, warehouseId: wh1 } } })).reservedQuantity);
  const cancelVsFulfill = await Promise.allSettled([
    salesOrderService.cancelOrder(compId, ordRace.id, adminId, { role: "SUPER_ADMIN" }, "Concurrent cancel race"),
    salesOrderService.fulfillOrder(compId, ordRace.id, adminId, { role: "SUPER_ADMIN" }, {
      items: [{ orderItemId: raceItem.id, quantity: 4 }],
      payments: [{ method: "BANK_TRANSFER", amount: 400 }],
    }),
  ]);
  assert.equal(cancelVsFulfill.filter((r) => r.status === "fulfilled").length, 1);
  const postRaceBal = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod1, warehouseId: wh1 } } });
  assert.equal(Number(postRaceBal.reservedQuantity), preRaceRes - 4);

  const ordAdvDup = await salesOrderService.createOrder(compId, adminId, { role: "SUPER_ADMIN" }, {
    storeId: store1, warehouseId: wh1, customerId: custA, status: "PENDING",
    items: [{ productId: prod1, orderedQty: 2, unitPrice: 100 }],
  });
  await salesOrderService.confirmOrder(compId, ordAdvDup.id, adminId, { role: "SUPER_ADMIN" });
  await salesOrderService.receiveAdvance(compId, ordAdvDup.id, adminId, { role: "SUPER_ADMIN" }, { amount: 100, paymentMethod: "BANK_TRANSFER" });
  const advDupItem = (await salesOrderService.listOrders(compId, { role: "SUPER_ADMIN" })).items.find((o) => o.id === ordAdvDup.id).items[0];
  await Promise.all([
    salesOrderService.fulfillOrder(compId, ordAdvDup.id, adminId, { role: "SUPER_ADMIN" }, {
      items: [{ orderItemId: advDupItem.id, quantity: 1 }],
      applyAdvanceAmount: 100,
    }),
    salesOrderService.fulfillOrder(compId, ordAdvDup.id, adminId, { role: "SUPER_ADMIN" }, {
      items: [{ orderItemId: advDupItem.id, quantity: 1 }],
      applyAdvanceAmount: 100,
    }),
  ]);
  const persistedAdvDup = await verifyAdmin.salesOrder.findUnique({ where: { id: ordAdvDup.id } });
  assert.equal(Number(persistedAdvDup.advanceApplied), 100);
  console.log("CHECK 7C PASSED: Concurrent cancel vs fulfill and duplicate advance allocation prevented cleanly.");

  // CHECK 8: Atomic Rollback
  const preRollbackBal = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod1, warehouseId: wh1 } } });
  const preSalesCount = await verifyAdmin.sale.count({ where: { companyId: compId } });
  await assert.rejects(
    () =>
      prisma.$transaction(async (tx) => {
        await tx.stockBalance.update({ where: { id: preRollbackBal.id }, data: { quantity: { decrement: 10 } } });
        throw new Error("INJECTED_MID_TX_FAILURE");
      }),
    /INJECTED_MID_TX_FAILURE/
  );
  const postRollbackBal = await verifyAdmin.stockBalance.findUnique({ where: { productId_warehouseId: { productId: prod1, warehouseId: wh1 } } });
  assert.equal(Number(postRollbackBal.quantity), Number(preRollbackBal.quantity));
  assert.equal(await verifyAdmin.sale.count({ where: { companyId: compId } }), preSalesCount);
  console.log("CHECK 8 PASSED: Atomic rollback verified cleanly.");

  await prisma.$disconnect();
  await verifyAdmin.$disconnect();
  await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${MIG_DB}\``);
  await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${VERIFY_DB}\``);
  await adminClient.$disconnect();
  console.log("ALL REAL MYSQL VERIFICATION CHECKS PASSED & SCRATCH DATABASES CLEANED UP.");
}

run().catch((err) => {
  console.error("REAL MYSQL VERIFICATION FAILED:", err);
  process.exit(1);
});
