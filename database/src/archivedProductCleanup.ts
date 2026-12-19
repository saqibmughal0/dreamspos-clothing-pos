import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { loadEnvFileSafe } from "./handoverCleanup";

export const ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN = "DELETE_ELIGIBLE_ARCHIVED_PRODUCTS";

export interface ArchivedProductDependencies {
  saleItems: number;
  salesReturnItems: number;
  purchaseItems: number;
  purchaseReturnItems: number;
  stockMovements: number;
  stockAdjustmentItems: number;
  stockTransferItems: number;
  stockTransferReceiptItems: number;
  stockCountItems: number;
  damagedStocks: number;
  missingStockCases: number;
  salesOrderItems: number;
  quotationItems: number;
}

export type ArchivedProductClassification =
  | "ELIGIBLE_FOR_PERMANENT_DELETE"
  | "PROTECTED_HAS_HISTORY"
  | "BLOCKED_HAS_STOCK";

export interface ArchivedProductAuditRow {
  id: string;
  companyId: string;
  name: string;
  sku: string;
  barcode: string | null;
  articleCode: string | null;
  totalAvailableStock: number;
  totalReservedStock: number;
  totalVariantStock: number;
  totalReferences: number;
  dependencies: ArchivedProductDependencies;
  classification: ArchivedProductClassification;
  reason: string;
}

export interface ArchivedProductAuditReport {
  mode: "DRY_RUN" | "EXECUTE";
  auditedAt: string;
  targetHost?: string;
  targetDatabase?: string;
  scopedCompanyId?: string | null;
  scopedProductId?: string | null;
  scopedProductStatus?: "ARCHIVED" | "ACTIVE_SKIPPED" | "NOT_FOUND" | null;
  totalInactiveProducts: number;
  eligibleCount: number;
  protectedCount: number;
  blockedByStockCount: number;
  deletedCount: number;
  deletedProductIds: string[];
  rows: ArchivedProductAuditRow[];
}

export interface ArchivedCleanupCliOptions {
  execute: boolean;
  envFilePath?: string;
  targetDb?: string;
  confirmToken?: string;
  companyId?: string;
  productId?: string;
  help?: boolean;
}

export function parseDatabaseTarget(databaseUrl: string): { host: string; database: string } {
  if (!databaseUrl || !databaseUrl.trim()) {
    throw new Error("DATABASE_URL is empty or missing.");
  }
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid connection URL.");
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, "").split("/")[0] || "").trim();
  const host = parsed.hostname || "localhost";
  if (!database) {
    throw new Error("DATABASE_URL does not specify a target database name.");
  }
  return { host, database };
}

export function parseArchivedCleanupArgs(argv: string[]): ArchivedCleanupCliOptions {
  const opts: ArchivedCleanupCliOptions = { execute: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--dry-run") {
      opts.execute = false;
    } else if (arg === "--execute") {
      opts.execute = true;
    } else if (arg === "--env-file") {
      opts.envFilePath = argv[++i];
    } else if (arg.startsWith("--env-file=")) {
      opts.envFilePath = arg.slice("--env-file=".length);
    } else if (arg === "--target-db") {
      opts.targetDb = argv[++i];
    } else if (arg.startsWith("--target-db=")) {
      opts.targetDb = arg.slice("--target-db=".length);
    } else if (arg === "--confirm") {
      opts.confirmToken = argv[++i];
    } else if (arg.startsWith("--confirm=")) {
      opts.confirmToken = arg.slice("--confirm=".length);
    } else if (arg === "--company-id") {
      opts.companyId = argv[++i];
    } else if (arg.startsWith("--company-id=")) {
      opts.companyId = arg.slice("--company-id=".length);
    } else if (arg === "--product-id") {
      opts.productId = argv[++i];
    } else if (arg.startsWith("--product-id=")) {
      opts.productId = arg.slice("--product-id=".length);
    } else {
      throw new Error(`Unknown CLI flag: ${arg}. Run with --help for usage.`);
    }
  }
  return opts;
}

export function resolveArchivedCleanupDatabaseUrl(opts: {
  envFilePath?: string;
  targetDb?: string;
  execute?: boolean;
}): { databaseUrl: string; host: string; database: string; loadedEnvFile: string | null } {
  let loadedEnvFile: string | null = null;

  if (opts.envFilePath) {
    const resolvedEnv = path.resolve(opts.envFilePath);
    const parsedEnv = loadEnvFileSafe(resolvedEnv);
    if (!parsedEnv.DATABASE_URL) {
      throw new Error(`Environment file "${resolvedEnv}" does not define DATABASE_URL.`);
    }
    process.env.DATABASE_URL = parsedEnv.DATABASE_URL;
    loadedEnvFile = resolvedEnv;
  } else if (!process.env.DATABASE_URL) {
    // Convenience auto-discovery for local dry-runs only when DATABASE_URL is unset
    const candidates = [
      path.resolve(process.cwd(), "database/.env"),
      path.resolve(process.cwd(), ".env"),
      path.resolve(__dirname, "../.env")
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const parsedEnv = loadEnvFileSafe(candidate);
        if (parsedEnv.DATABASE_URL) {
          process.env.DATABASE_URL = parsedEnv.DATABASE_URL;
          loadedEnvFile = candidate;
          break;
        }
      }
    }
  }

  const databaseUrl = process.env.DATABASE_URL || "";
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Pass --env-file /path/to/database/.env or set DATABASE_URL."
    );
  }

  const { host, database } = parseDatabaseTarget(databaseUrl);

  if (opts.targetDb && opts.targetDb.trim() !== database) {
    throw new Error(
      `Target database mismatch: --target-db="${opts.targetDb.trim()}" does not match active DATABASE_URL database "${database}". Aborting.`
    );
  }

  if (opts.execute && (!opts.targetDb || opts.targetDb.trim() !== database)) {
    throw new Error(
      `Execution blocked: --target-db=${database} is required alongside --execute to confirm the exact target database.`
    );
  }

  return { databaseUrl, host, database, loadedEnvFile };
}

async function safeCount(model: any, where: any): Promise<number> {
  if (!model || typeof model.count !== "function") return 0;
  return Number(await model.count({ where })) || 0;
}

async function inspectArchivedProduct(
  tx: any,
  product: {
    id: string;
    companyId: string;
    name: string;
    sku: string;
    barcode: string | null;
    articleCode: string | null;
  }
): Promise<ArchivedProductAuditRow> {
  const id = product.id;

  const [stockBalances, variants] = await Promise.all([
    typeof tx.stockBalance?.findMany === "function"
      ? tx.stockBalance.findMany({
          where: { productId: id },
          select: { quantity: true, reservedQuantity: true }
        })
      : Promise.resolve([]),
    typeof tx.productVariant?.findMany === "function"
      ? tx.productVariant.findMany({
          where: { productId: id },
          select: { id: true, stockQty: true }
        })
      : Promise.resolve([])
  ]);

  const variantIds = (variants as any[]).map((v) => v.id).filter(Boolean);
  const productOrVariantWhere =
    variantIds.length > 0
      ? { OR: [{ productId: id }, { variantId: { in: variantIds } }] }
      : { productId: id };

  const [
    saleItems,
    salesReturnItems,
    purchaseItems,
    purchaseReturnItems,
    stockMovements,
    stockAdjustmentItems,
    stockTransferItems,
    stockTransferReceiptItems,
    stockCountItems,
    damagedStocks,
    missingStockCases,
    salesOrderItems,
    quotationItems
  ] = await Promise.all([
    safeCount(tx.saleItem, productOrVariantWhere),
    safeCount(tx.salesReturnItem, productOrVariantWhere),
    safeCount(tx.purchaseItem, productOrVariantWhere),
    safeCount(tx.purchaseReturnItem, productOrVariantWhere),
    safeCount(tx.stockMovement, { productId: id }),
    safeCount(tx.stockAdjustmentItem, productOrVariantWhere),
    safeCount(tx.stockTransferItem, productOrVariantWhere),
    safeCount(tx.stockTransferReceiptItem, { productId: id }),
    safeCount(tx.stockCountItem, { productId: id }),
    safeCount(tx.damagedStock, { productId: id }),
    safeCount(tx.missingStockCase, { productId: id }),
    safeCount(tx.salesOrderItem, { productId: id }),
    safeCount(tx.quotationItem, productOrVariantWhere)
  ]);

  const totalAvailableStock = (stockBalances as any[]).reduce(
    (sum, b) => sum + Math.max(0, Number(b.quantity || 0)),
    0
  );
  const totalReservedStock = (stockBalances as any[]).reduce(
    (sum, b) => sum + Math.max(0, Number(b.reservedQuantity || 0)),
    0
  );
  const totalVariantStock = (variants as any[]).reduce(
    (sum, v) => sum + Math.max(0, Number(v.stockQty || 0)),
    0
  );

  const dependencies: ArchivedProductDependencies = {
    saleItems,
    salesReturnItems,
    purchaseItems,
    purchaseReturnItems,
    stockMovements,
    stockAdjustmentItems,
    stockTransferItems,
    stockTransferReceiptItems,
    stockCountItems,
    damagedStocks,
    missingStockCases,
    salesOrderItems,
    quotationItems
  };

  const totalReferences = Object.values(dependencies).reduce((sum, n) => sum + n, 0);

  let classification: ArchivedProductClassification;
  let reason: string;

  if (totalAvailableStock > 0 || totalReservedStock > 0 || totalVariantStock > 0) {
    classification = "BLOCKED_HAS_STOCK";
    reason = `Has remaining stock (available=${totalAvailableStock}, reserved=${totalReservedStock}, variant=${totalVariantStock}).`;
  } else if (totalReferences > 0) {
    classification = "PROTECTED_HAS_HISTORY";
    const nonZero = Object.entries(dependencies)
      .filter(([, count]) => count > 0)
      .map(([k, count]) => `${k}=${count}`);
    reason = `Protected by historical references: ${nonZero.join(", ")}.`;
  } else {
    classification = "ELIGIBLE_FOR_PERMANENT_DELETE";
    reason = "Zero stock across all branches and zero historical transaction dependencies.";
  }

  return {
    id: product.id,
    companyId: product.companyId,
    name: product.name,
    sku: product.sku,
    barcode: product.barcode,
    articleCode: product.articleCode,
    totalAvailableStock,
    totalReservedStock,
    totalVariantStock,
    totalReferences,
    dependencies,
    classification,
    reason
  };
}

async function detectScopedProductStatus(
  db: any,
  productId?: string,
  companyId?: string
): Promise<"ARCHIVED" | "ACTIVE_SKIPPED" | "NOT_FOUND" | null> {
  if (!productId || typeof db.product?.findFirst !== "function") return null;
  const found = await db.product.findFirst({
    where: {
      id: productId,
      ...(companyId ? { companyId } : {})
    },
    select: { id: true, isActive: true }
  });
  if (!found) return "NOT_FOUND";
  return found.isActive ? "ACTIVE_SKIPPED" : "ARCHIVED";
}

export async function auditArchivedProducts(
  db: any,
  options: {
    companyId?: string;
    productId?: string;
    targetHost?: string;
    targetDatabase?: string;
  } = {}
): Promise<ArchivedProductAuditReport> {
  const where: any = { isActive: false };
  if (options.companyId) where.companyId = options.companyId;
  if (options.productId) where.id = options.productId;

  const scopedProductStatus = await detectScopedProductStatus(
    db,
    options.productId,
    options.companyId
  );

  const inactiveProducts = await db.product.findMany({
    where,
    select: {
      id: true,
      companyId: true,
      name: true,
      sku: true,
      barcode: true,
      articleCode: true
    },
    orderBy: { updatedAt: "desc" }
  });

  const rows: ArchivedProductAuditRow[] = [];
  for (const product of inactiveProducts) {
    rows.push(await inspectArchivedProduct(db, product));
  }

  return {
    mode: "DRY_RUN",
    auditedAt: new Date().toISOString(),
    ...(options.targetHost ? { targetHost: options.targetHost } : {}),
    ...(options.targetDatabase ? { targetDatabase: options.targetDatabase } : {}),
    scopedCompanyId: options.companyId || null,
    scopedProductId: options.productId || null,
    scopedProductStatus,
    totalInactiveProducts: rows.length,
    eligibleCount: rows.filter((r) => r.classification === "ELIGIBLE_FOR_PERMANENT_DELETE").length,
    protectedCount: rows.filter((r) => r.classification === "PROTECTED_HAS_HISTORY").length,
    blockedByStockCount: rows.filter((r) => r.classification === "BLOCKED_HAS_STOCK").length,
    deletedCount: 0,
    deletedProductIds: [],
    rows
  };
}

export async function purgeEligibleArchivedProducts(
  db: any,
  options: {
    companyId?: string;
    productId?: string;
    execute?: boolean;
    confirmToken?: string;
    targetHost?: string;
    targetDatabase?: string;
  } = {}
): Promise<ArchivedProductAuditReport> {
  if (!options.execute) {
    return auditArchivedProducts(db, {
      companyId: options.companyId,
      productId: options.productId,
      targetHost: options.targetHost,
      targetDatabase: options.targetDatabase
    });
  }

  if (options.confirmToken !== ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN) {
    throw new Error(
      `Execution blocked: --confirm=${ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN} is required.`
    );
  }

  return await db.$transaction(async (tx: any) => {
    const where: any = { isActive: false };
    if (options.companyId) where.companyId = options.companyId;
    if (options.productId) where.id = options.productId;

    const scopedProductStatus = await detectScopedProductStatus(
      tx,
      options.productId,
      options.companyId
    );

    const inactiveProducts = await tx.product.findMany({
      where,
      select: {
        id: true,
        companyId: true,
        name: true,
        sku: true,
        barcode: true,
        articleCode: true
      },
      orderBy: { updatedAt: "desc" }
    });

    const rows: ArchivedProductAuditRow[] = [];
    const deletedProductIds: string[] = [];

    for (const product of inactiveProducts) {
      // Acquire InnoDB row-level write locks before inspecting & deleting
      if (typeof tx.$queryRaw === "function") {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} AND is_active = 0 FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM stock_balances WHERE product_id = ${product.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM product_variants WHERE product_id = ${product.id} FOR UPDATE`;
      }

      const auditRow = await inspectArchivedProduct(tx, product);
      rows.push(auditRow);

      if (auditRow.classification === "ELIGIBLE_FOR_PERMANENT_DELETE") {
        await tx.stockBalance.deleteMany({ where: { productId: product.id } });
        await tx.productVariant.deleteMany({ where: { productId: product.id } });
        await tx.product.delete({ where: { id: product.id } });
        deletedProductIds.push(product.id);
      }
    }

    return {
      mode: "EXECUTE" as const,
      auditedAt: new Date().toISOString(),
      ...(options.targetHost ? { targetHost: options.targetHost } : {}),
      ...(options.targetDatabase ? { targetDatabase: options.targetDatabase } : {}),
      scopedCompanyId: options.companyId || null,
      scopedProductId: options.productId || null,
      scopedProductStatus,
      totalInactiveProducts: rows.length,
      eligibleCount: rows.filter((r) => r.classification === "ELIGIBLE_FOR_PERMANENT_DELETE").length,
      protectedCount: rows.filter((r) => r.classification === "PROTECTED_HAS_HISTORY").length,
      blockedByStockCount: rows.filter((r) => r.classification === "BLOCKED_HAS_STOCK").length,
      deletedCount: deletedProductIds.length,
      deletedProductIds,
      rows
    };
  });
}

export function getArchivedCleanupHelpText(): string {
  return [
    "Dream POS — Archived (Soft-Deleted) Product Safe Cleanup CLI",
    "",
    "Usage:",
    "  node database/scripts/archived-product-cleanup.js [options]",
    "  node database/dist/archivedProductCleanup.js [options]",
    "",
    "Options:",
    "  --dry-run                         Read-only audit report of archived products (default)",
    "  --env-file <path>                 Safely load DATABASE_URL from specified .env file",
    "  --target-db <db_name>             Verify exact target database name (required with --execute)",
    "  --product-id <uuid>               Scope audit/cleanup to a single archived product ID",
    "  --company-id <uuid>               Scope audit/cleanup to a specific company ID",
    "  --execute                         Permanently delete ONLY eligible archived products (0 stock, 0 history)",
    `  --confirm ${ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN}`,
    "                                    Required confirmation token when --execute is specified",
    "  --help, -h                        Show this help message"
  ].join("\n");
}

export async function runArchivedProductCleanupCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArchivedCleanupArgs(argv);
  if (opts.help) {
    console.log(getArchivedCleanupHelpText());
    return;
  }

  const resolved = resolveArchivedCleanupDatabaseUrl({
    envFilePath: opts.envFilePath,
    targetDb: opts.targetDb,
    execute: opts.execute
  });

  const prisma = new PrismaClient({
    datasources: {
      db: { url: resolved.databaseUrl }
    }
  });

  try {
    const report = await purgeEligibleArchivedProducts(prisma, {
      companyId: opts.companyId,
      productId: opts.productId,
      execute: opts.execute,
      confirmToken: opts.confirmToken,
      targetHost: resolved.host,
      targetDatabase: resolved.database
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  runArchivedProductCleanupCli().catch((err) => {
    console.error("[ARCHIVED PRODUCT CLEANUP ABORTED]", err?.message || err);
    process.exit(1);
  });
}
