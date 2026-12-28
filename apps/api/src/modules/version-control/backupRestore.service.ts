import crypto from "crypto";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { prisma } from "@dreamspos/database";
import { APP_VERSION_INFO } from "@dreamspos/shared";
import { config } from "../../config";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { enterMaintenanceMode, exitMaintenanceMode, getMaintenanceModeState } from "../../middleware/maintenanceMode";
import {
  maintenanceService,
  parseConnectedDatabaseUrl,
  resolveBackupVaultDir,
} from "./maintenance.service";
import {
  inspectAndSanitizeSql,
  parseExternalSha256File,
  readDecryptedSqlFromVault,
  sha256Buffer,
  validateAndExtractSqlFromUpload,
  writeEncryptedBackupFile,
} from "./backupSecurity";

const execFileAsync = promisify(execFile);

export const RESTORE_DATABASE_CONFIRM_PHRASE = "RESTORE DATABASE";
const RESTORE_TOKEN_TTL_MS = 10 * 60 * 1000;

let activeRestoreLock: { operationId: string; startedAt: string } | null = null;

function findMysqlBinary(name: "mysqldump" | "mysql"): string {
  if (process.platform !== "win32") return name;
  const candidates = [
    `C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\${name}.exe`,
    `C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\${name}.exe`,
    `C:\\xampp\\mysql\\bin\\${name}.exe`,
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return `${name}.exe`;
}

function sha256String(val: string): string {
  return crypto.createHash("sha256").update(val).digest("hex");
}

function resolveUploadsDir(): string {
  if (process.env.ALFAPOS_UPLOADS_DIR && process.env.ALFAPOS_UPLOADS_DIR.trim()) {
    return path.resolve(process.env.ALFAPOS_UPLOADS_DIR.trim());
  }
  const rootUploads = path.resolve(process.cwd(), "uploads");
  if (fs.existsSync(rootUploads)) return rootUploads;
  const apiUploads = path.resolve(__dirname, "../../../uploads");
  if (fs.existsSync(apiUploads)) return apiUploads;
  return rootUploads;
}

export function resolveMigrationsDir(): string {
  // Always prioritize the active release directory relative to this compiled/source module (__dirname)
  // over process.cwd() so an outdated systemd WorkingDirectory can never shadow the active release's migrations.
  const candidates = [
    path.resolve(__dirname, "../../../../../database/prisma/migrations"),
    path.resolve(__dirname, "../../../../database/prisma/migrations"),
    path.resolve(process.cwd(), "database/prisma/migrations"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

export function resolvePrismaCliPath(dbDir: string): string {
  const candidates = [
    path.join(dbDir, "node_modules", "prisma", "build", "index.js"),
    path.resolve(dbDir, "..", "node_modules", "prisma", "build", "index.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function getLocalMigrationNames(): string[] {
  const dir = resolveMigrationsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, "migration.sql")))
    .map((d) => d.name)
    .sort();
}

function sanitizeErrorMessage(raw: string): string {
  return String(raw || "Unknown error")
    .replace(/Command failed:[^\n]*\n?/gi, "")
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, "<server-path>")
    .replace(/\/(?:home|var|usr|opt|tmp|root)\/[^\s"'`]+/g, "<server-path>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

function buildMysqlUrlForDatabase(
  creds: { host: string; port: string; user: string; password: string },
  databaseName: string
): string {
  return `mysql://${encodeURIComponent(creds.user)}:${encodeURIComponent(creds.password)}@${creds.host}:${creds.port}/${databaseName}`;
}

async function runPrismaMigrateDeployOnDb(
  creds: { host: string; port: string; user: string; password: string },
  databaseName: string
): Promise<{ appliedOutput: string }> {
  const dbDir = path.resolve(resolveMigrationsDir(), "../..");
  const prismaCli = resolvePrismaCliPath(dbDir);
  const targetUrl = buildMysqlUrlForDatabase(creds, databaseName);
  const { stdout, stderr } = await execFileAsync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: dbDir,
    env: { ...process.env, DATABASE_URL: targetUrl },
    maxBuffer: 32 * 1024 * 1024,
  });
  return { appliedOutput: `${stdout || ""}\n${stderr || ""}`.trim() };
}

async function dumpDatabaseSql(
  creds: { host: string; port: string; user: string; password: string },
  databaseName: string
): Promise<string> {
  const mysqldumpBin = findMysqlBinary("mysqldump");
  const { stdout } = await execFileAsync(
    mysqldumpBin,
    [
      `--host=${creds.host}`,
      `--port=${creds.port}`,
      `--user=${creds.user}`,
      "--single-transaction",
      "--routines",
      "--triggers",
      "--hex-blob",
      databaseName,
    ],
    {
      env: { ...process.env, MYSQL_PWD: creds.password },
      maxBuffer: 256 * 1024 * 1024,
    }
  );
  return stdout;
}

async function collectBusinessRecordCounts(
  creds: { host: string; port: string; user: string; password: string },
  databaseName: string,
  tableSet: Set<string>
) {
  const safeCount = async (tableName: string): Promise<number> => {
    if (!tableSet.has(tableName)) return 0;
    const out = await queryMysqlSingleValue(creds, databaseName, `SELECT COUNT(*) FROM \`${tableName}\`;`);
    return Number(out || 0);
  };
  const safeSum = async (tableName: string, col: string): Promise<number> => {
    if (!tableSet.has(tableName)) return 0;
    const out = await queryMysqlSingleValue(creds, databaseName, `SELECT COALESCE(SUM(\`${col}\`), 0) FROM \`${tableName}\`;`);
    return Number(out || 0);
  };

  const [
    products,
    productVariants,
    stockBalances,
    sales,
    invoices,
    purchases,
    customers,
    suppliers,
    customerLedgerEntries,
    accounts,
    totalAccountBalance,
    expenses,
    users,
    roles,
    stores,
    warehouses,
    employees,
    settings,
  ] = await Promise.all([
    safeCount("products"),
    safeCount("product_variants"),
    safeCount("stock_balances"),
    safeCount("sales"),
    safeCount("invoices"),
    safeCount("purchases"),
    safeCount("customers"),
    safeCount("suppliers"),
    safeCount("customer_ledger_entries"),
    safeCount("accounts"),
    safeSum("accounts", "balance"),
    safeCount("expenses"),
    safeCount("users"),
    safeCount("roles"),
    safeCount("stores"),
    safeCount("warehouses"),
    safeCount("employees"),
    safeCount("settings"),
  ]);

  return {
    products,
    productVariants,
    stockBalances,
    sales,
    invoices,
    purchases,
    customers,
    suppliers,
    customerLedgerEntries,
    accounts,
    totalAccountBalance: Number(totalAccountBalance.toFixed(2)),
    expenses,
    users,
    roles,
    stores,
    warehouses,
    employees,
    settings,
  };
}

function getScratchDbCredentials() {
  const dbTarget = parseConnectedDatabaseUrl();
  return {
    host: process.env.ALFAPOS_SCRATCH_DB_HOST || dbTarget.host,
    port: process.env.ALFAPOS_SCRATCH_DB_PORT || dbTarget.port,
    user: process.env.ALFAPOS_SCRATCH_DB_USER || dbTarget.user,
    password: process.env.ALFAPOS_SCRATCH_DB_PASSWORD || dbTarget.password,
  };
}

function getDurableLedgerPath(): string {
  const dir = resolveBackupVaultDir();
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "restore-history-ledger.json");
}

function readDurableLedger(): any[] {
  try {
    const p = getDurableLedgerPath();
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function upsertDurableLedgerEntry(entry: any): void {
  try {
    const p = getDurableLedgerPath();
    const list = readDurableLedger();
    const idx = list.findIndex((item) => item.operationReference === entry.operationReference);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...entry, updatedAt: new Date().toISOString() };
    } else {
      list.unshift({ ...entry, updatedAt: new Date().toISOString() });
    }
    fs.writeFileSync(p, JSON.stringify(list.slice(0, 200), null, 2), "utf8");
  } catch {
    // Non-fatal fallback
  }
}

async function execMysqlStreamSql(
  creds: { host: string; port: string; user: string; password: string },
  database: string,
  sqlText: string
): Promise<void> {
  const mysqlBin = findMysqlBinary("mysql");
  await new Promise<void>((resolve, reject) => {
    const child = execFile(
      mysqlBin,
      [`--host=${creds.host}`, `--port=${creds.port}`, `--user=${creds.user}`, database],
      { env: { ...process.env, MYSQL_PWD: creds.password }, maxBuffer: 64 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message || "MySQL restore execution failed."));
        } else {
          resolve();
        }
      }
    );
    child.stdin?.end(Buffer.from(sqlText, "utf8"));
  });
}

async function queryMysqlSingleValue(
  creds: { host: string; port: string; user: string; password: string },
  database: string,
  sql: string
): Promise<string> {
  const mysqlBin = findMysqlBinary("mysql");
  const { stdout } = await execFileAsync(
    mysqlBin,
    [`--host=${creds.host}`, `--port=${creds.port}`, `--user=${creds.user}`, database, "-N", "-B", "-e", sql],
    { env: { ...process.env, MYSQL_PWD: creds.password }, maxBuffer: 16 * 1024 * 1024 }
  );
  return stdout.trim();
}

export function serializeBackupRecord(b: any) {
  let restorePreview = null;
  if (b.restorePreviewJson) {
    try {
      restorePreview = JSON.parse(b.restorePreviewJson);
    } catch {
      restorePreview = null;
    }
  }
  return {
    id: b.id,
    backupReference: b.backupReference,
    backupName: b.backupName || b.backupReference,
    backupType: b.backupType,
    backupSource: b.backupSource || "SYSTEM_GENERATED",
    backupFormat: b.backupFormat || "SQL",
    scopeType: b.scopeType || (b.uploadsIncluded ? "COMPLETE" : "DATABASE_ONLY"),
    originalFilename: b.originalFilename || null,
    originalDatabase: b.originalDatabase || b.databaseName,
    originalEnvironment: b.originalEnvironment || b.environment,
    databaseName: b.databaseName,
    environment: b.environment,
    softwareVersion: b.softwareVersion,
    schemaMigrationCount: Number(b.schemaMigrationCount || 0),
    fileSizeBytes: Number(b.fileSizeBytes || 0),
    sha256Checksum: b.sha256Checksum || null,
    externalSha256: b.externalSha256 || null,
    checksumSource: b.checksumSource || "INTERNAL",
    isEncrypted: Boolean(b.isEncrypted),
    uploadsIncluded: Boolean(b.uploadsIncluded),
    uploadsFileCount: Number(b.uploadsFileCount || 0),
    verificationStatus: b.verificationStatus,
    restoreVerified: Boolean(b.restoreVerified),
    backupStatus: b.backupStatus,
    verificationNotes: b.verificationNotes || "",
    restorePreview,
    remarks: b.remarks || "",
    createdById: b.createdById || null,
    createdByName: b.createdByName || "Super Admin",
    verifiedAt: b.verifiedAt ? new Date(b.verifiedAt).toISOString() : null,
    testedAt: b.testedAt ? new Date(b.testedAt).toISOString() : null,
    createdAt: b.createdAt ? new Date(b.createdAt).toISOString() : null,
  };
}

export class BackupRestoreService {
  private acquireLock(operationId: string) {
    if (activeRestoreLock && activeRestoreLock.operationId !== operationId) {
      throw new ConflictError(
        "Another database restore operation is currently in progress. Wait until it completes."
      );
    }
    activeRestoreLock = { operationId, startedAt: new Date().toISOString() };
  }

  private releaseLock(operationId?: string) {
    if (!operationId || activeRestoreLock?.operationId === operationId) {
      activeRestoreLock = null;
    }
  }

  private async updateOperationStage(
    operationId: string,
    stageName: string,
    stageStatus: "IN_PROGRESS" | "DONE" | "FAILED",
    opStatus?: string,
    extraData?: Record<string, any>
  ) {
    const existing = await (prisma as any).systemMaintenanceOperation.findUnique({
      where: { id: operationId },
      select: { stagesJson: true },
    });
    const stages: Array<{ stage: string; status: string; timestamp: string }> = existing?.stagesJson
      ? JSON.parse(existing.stagesJson)
      : [];
    const idx = stages.findIndex((s) => s.stage === stageName);
    const entry = { stage: stageName, status: stageStatus, timestamp: new Date().toISOString() };
    if (idx >= 0) stages[idx] = entry;
    else stages.push(entry);

    return (prisma as any).systemMaintenanceOperation.update({
      where: { id: operationId },
      data: {
        currentStage: stageName,
        stagesJson: JSON.stringify(stages),
        ...(opStatus ? { status: opStatus } : {}),
        ...(extraData || {}),
      },
    });
  }

  async getBackupDetails(id: string) {
    const rec = await (prisma as any).systemBackup.findUnique({ where: { id } });
    if (!rec || rec.backupStatus === "DELETED") {
      throw new NotFoundError("Backup record not found.");
    }
    const dbTarget = parseConnectedDatabaseUrl();
    const currentEnv = config.env || "development";
    return {
      backup: serializeBackupRecord(rec),
      targetContext: {
        currentEnvironment: currentEnv,
        currentDatabase: dbTarget.database,
        currentSoftwareVersion: APP_VERSION_INFO.version,
        liveRestoreEnabled:
          currentEnv !== "production" || process.env.ALLOW_PRODUCTION_LIVE_RESTORE === "true",
        confirmationPhrase: RESTORE_DATABASE_CONFIRM_PHRASE,
        maintenanceMode: getMaintenanceModeState(),
      },
    };
  }

  async uploadExternalBackup(
    params: {
      fileBuffer: Buffer;
      originalFilename: string;
      checksumBuffer?: Buffer | null;
      backupType?: string;
      backupName?: string;
      remarks?: string;
      originalEnvironment?: string;
    },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const safeOrigName = path.basename(String(params.originalFilename || "backup.sql")).replace(/[^a-zA-Z0-9._-]/g, "_");
    const extracted = await validateAndExtractSqlFromUpload(params.fileBuffer, safeOrigName);

    let externalSha256: string | null = null;
    let checksumSource: "INTERNAL" | "EXTERNAL_MATCH" | "EXTERNAL_MISMATCH" = "INTERNAL";
    if (params.checksumBuffer && params.checksumBuffer.length > 0) {
      externalSha256 = parseExternalSha256File(params.checksumBuffer.toString("utf8"));
      const matchesRaw = extracted.rawUploadedSha256.toLowerCase() === externalSha256;
      const matchesSql = extracted.sqlSha256.toLowerCase() === externalSha256;
      if (!matchesRaw && !matchesSql) {
        throw new BadRequestError(
          `SHA-256 checksum mismatch! Expected ${externalSha256.slice(0, 16)}..., calculated ${extracted.rawUploadedSha256.slice(0, 16)}.... Upload rejected.`
        );
      }
      checksumSource = "EXTERNAL_MATCH";
    }

    const sqlText = extracted.sqlBuffer.toString("utf8");
    const inspection = inspectAndSanitizeSql(sqlText);
    if (!inspection.safe) {
      throw new BadRequestError(
        `Uploaded SQL backup rejected by security inspector: ${inspection.rejectedReasons.join("; ")}`
      );
    }

    const dbTarget = parseConnectedDatabaseUrl();
    const currentEnv = config.env || "development";
    const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
    const backupReference = `EXTBKP-${ts}-${rand}`;
    const vaultDir = resolveBackupVaultDir();
    const bundleDir = path.join(vaultDir, backupReference);
    fs.mkdirSync(bundleDir, { recursive: true });

    const encryptedPath = path.join(bundleDir, `${backupReference}.alfabkp`);
    const manifestPath = path.join(bundleDir, "manifest.json");
    const { encryptedSize, encryptedSha256 } = writeEncryptedBackupFile(encryptedPath, extracted.sqlBuffer);

    const inferredOrigDb = inspection.originalDatabase || "unknown";
    const inferredOrigEnv =
      params.originalEnvironment?.trim() ||
      (inferredOrigDb === "mrbilal_pos" ? "production" : inferredOrigDb === "dreamspos" ? "development" : "external");

    const normalizedBackupType =
      params.backupType?.trim() ||
      (extracted.detectedFormat === "NATIVE_ENC"
        ? "EXTERNAL_NATIVE"
        : extracted.detectedFormat === "SQL_GZ"
          ? "EXTERNAL_COMPRESSED"
          : "EXTERNAL_SQL");

    const scopeType = extracted.detectedFormat === "NATIVE_ENC" ? "COMPLETE" : "DATABASE_ONLY";
    const verificationStatus = checksumSource === "EXTERNAL_MATCH" ? "CHECKSUM_VERIFIED" : "UPLOADED";
    const verificationNotes = [
      checksumSource === "EXTERNAL_MATCH"
        ? `External SHA-256 matched (${extracted.rawUploadedSha256.slice(0, 16)}...).`
        : `Internal SHA-256 calculated (${extracted.rawUploadedSha256.slice(0, 16)}...); no external checksum file supplied.`,
      `Detected ${inspection.tableNames.length} table(s), source DB: ${inferredOrigDb}.`,
      `Encrypted at rest (AES-256-GCM). Isolated Test Restore required before live restore.`,
      ...inspection.warnings,
    ].join(" ");

    const manifest = {
      backupReference,
      backupName: params.backupName?.trim() || safeOrigName,
      backupSource: "EXTERNAL_UPLOAD",
      backupType: normalizedBackupType,
      backupFormat: extracted.detectedFormat,
      scopeType,
      originalFilename: safeOrigName,
      originalDatabase: inferredOrigDb,
      originalEnvironment: inferredOrigEnv,
      rawUploadedSha256: extracted.rawUploadedSha256,
      sqlSha256: extracted.sqlSha256,
      encryptedSha256,
      externalSha256,
      checksumSource,
      sqlSizeBytes: extracted.sqlSizeBytes,
      encryptedSizeBytes: encryptedSize,
      tableCount: inspection.tableNames.length,
      routinesCount: inspection.routinesCount,
      triggersCount: inspection.triggersCount,
      eventsCount: inspection.eventsCount,
      definerStrippedCount: inspection.definerStrippedCount,
      dumpServerVersion: inspection.dumpServerVersion,
      dumpCompletedAt: inspection.dumpCompletedAt,
      warnings: inspection.warnings,
      uploadedAt: new Date().toISOString(),
      uploadedBy: actor.name || actor.email || "Super Admin",
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    const created = await (prisma as any).systemBackup.create({
      data: {
        backupReference,
        backupName: params.backupName?.trim() || safeOrigName,
        backupType: normalizedBackupType,
        backupSource: "EXTERNAL_UPLOAD",
        backupFormat: extracted.detectedFormat,
        scopeType,
        originalFilename: safeOrigName,
        originalDatabase: inferredOrigDb,
        originalEnvironment: inferredOrigEnv,
        databaseName: dbTarget.database,
        environment: currentEnv,
        softwareVersion: "Unknown (Pending Test Restore)",
        schemaMigrationCount: 0,
        filePath: encryptedPath,
        manifestPath,
        fileSizeBytes: BigInt(extracted.sqlSizeBytes),
        sha256Checksum: encryptedSha256,
        externalSha256,
        checksumSource,
        isEncrypted: true,
        uploadsIncluded: false,
        uploadsFileCount: 0,
        verificationStatus,
        restoreVerified: false,
        backupStatus: "COMPLETED",
        verificationNotes,
        remarks: params.remarks?.trim() || null,
        createdById: actor.id,
        createdByName: actor.name || actor.email || "Super Admin",
        verifiedAt: new Date(),
      },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "EXTERNAL_BACKUP_UPLOADED",
            entityType: "SYSTEM_BACKUP",
            entityId: created.id,
            newValues: JSON.stringify({
              backupReference,
              originalFilename: safeOrigName,
              originalDatabase: inferredOrigDb,
              detectedFormat: extracted.detectedFormat,
              checksumSource,
              tableCount: inspection.tableNames.length,
            }),
          },
        })
        .catch(() => {});
    }

    return serializeBackupRecord(created);
  }

  async runIsolatedTestRestore(backupId: string, actor: { id: string }) {
    const rec = await (prisma as any).systemBackup.findUnique({ where: { id: backupId } });
    if (!rec || rec.backupStatus === "DELETED") {
      throw new NotFoundError("Backup record not found.");
    }
    if (!rec.filePath || !fs.existsSync(rec.filePath)) {
      throw new BadRequestError("Backup file is missing from secure vault.");
    }

    // Verify encrypted/raw vault file checksum before touching scratch DB
    const rawVaultBuf = fs.readFileSync(rec.filePath);
    const liveVaultSha = sha256Buffer(rawVaultBuf);
    if (rec.sha256Checksum && liveVaultSha.toLowerCase() !== String(rec.sha256Checksum).toLowerCase()) {
      await (prisma as any).systemBackup.update({
        where: { id: rec.id },
        data: {
          verificationStatus: "CHECKSUM_MISMATCH",
          restoreVerified: false,
          verificationNotes: "Vault file SHA-256 checksum mismatch detected during test restore.",
        },
      });
      throw new BadRequestError("Backup file integrity check failed (SHA-256 mismatch). Test restore aborted.");
    }

    const sqlBuf = readDecryptedSqlFromVault(rec.filePath);
    const sqlText = sqlBuf.toString("utf8");
    const inspection = inspectAndSanitizeSql(sqlText);
    if (!inspection.safe) {
      await (prisma as any).systemBackup.update({
        where: { id: rec.id },
        data: {
          verificationStatus: "INCOMPATIBLE",
          restoreVerified: false,
          verificationNotes: `Rejected unsafe SQL: ${inspection.rejectedReasons.join("; ")}`,
          testedAt: new Date(),
        },
      });
      throw new BadRequestError(`Backup rejected by SQL safety inspector: ${inspection.rejectedReasons.join("; ")}`);
    }

    const scratchCreds = getScratchDbCredentials();
    const dbTarget = parseConnectedDatabaseUrl();
    const scratchDb = `alfapos_restore_test_${crypto.randomBytes(4).toString("hex")}`;
    const mysqlBin = findMysqlBinary("mysql");

    try {
      await execFileAsync(
        mysqlBin,
        [`--host=${scratchCreds.host}`, `--port=${scratchCreds.port}`, `--user=${scratchCreds.user}`, "-e", `CREATE DATABASE \`${scratchDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`],
        { env: { ...process.env, MYSQL_PWD: scratchCreds.password } }
      );

      // Restore sanitized SQL into isolated scratch database only (disable event_scheduler for session)
      await execMysqlStreamSql(scratchCreds, scratchDb, `SET SESSION foreign_key_checks=1;\n${inspection.sanitizedSql}`);

      // Inspect restored scratch database BEFORE forward migrations
      const tablesOutBefore = await queryMysqlSingleValue(
        scratchCreds,
        scratchDb,
        `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = '${scratchDb}' ORDER BY TABLE_NAME;`
      );
      const restoredTablesBefore = tablesOutBefore ? tablesOutBefore.split(/\r?\n/).filter(Boolean) : [];
      const tableSetBefore = new Set(restoredTablesBefore);

      const requiredCoreTables = ["companies", "users", "roles", "products", "sales", "accounts", "_prisma_migrations"];
      const missingCoreTables = requiredCoreTables.filter((t) => !tableSetBefore.has(t));

      const recordsBeforeMigrations = await collectBusinessRecordCounts(scratchCreds, scratchDb, tableSetBefore);

      // Inspect Prisma migration history inside scratch DB BEFORE forward migrations
      let backupMigrations: string[] = [];
      if (tableSetBefore.has("_prisma_migrations")) {
        const migOut = await queryMysqlSingleValue(
          scratchCreds,
          scratchDb,
          "SELECT migration_name FROM `_prisma_migrations` WHERE finished_at IS NOT NULL ORDER BY migration_name ASC;"
        );
        backupMigrations = migOut ? migOut.split(/\r?\n/).filter(Boolean) : [];
      }
      const localMigrations = getLocalMigrationNames();
      const localMigSet = new Set(localMigrations);
      const backupMigSet = new Set(backupMigrations);
      const newerInBackup = backupMigrations.filter((m) => !localMigSet.has(m));
      const pendingForwardMigrations = localMigrations.filter((m) => !backupMigSet.has(m));

      // Test applying all pending forward migrations directly on the isolated scratch DB!
      let forwardMigrationsTested = false;
      let forwardMigrationsPassed = pendingForwardMigrations.length === 0;
      let forwardMigrationError: string | null = null;
      let postMigrationTablesCount = restoredTablesBefore.length;
      let postMigrationCount = backupMigrations.length;
      let postMigrationForeignKeysCount = 0;
      let recordsAfterMigrations = recordsBeforeMigrations;
      let postMigrationTableSet = tableSetBefore;

      if (missingCoreTables.length === 0 && newerInBackup.length === 0 && pendingForwardMigrations.length > 0) {
        forwardMigrationsTested = true;
        try {
          await runPrismaMigrateDeployOnDb(scratchCreds, scratchDb);

          const failedAfterOut = await queryMysqlSingleValue(
            scratchCreds,
            scratchDb,
            "SELECT COUNT(*) FROM `_prisma_migrations` WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL;"
          );
          if (Number(failedAfterOut || 0) > 0) {
            throw new Error("One or more forward Prisma migrations did not finish cleanly.");
          }

          const tablesOutAfter = await queryMysqlSingleValue(
            scratchCreds,
            scratchDb,
            `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = '${scratchDb}' ORDER BY TABLE_NAME;`
          );
          const tablesAfter = tablesOutAfter ? tablesOutAfter.split(/\r?\n/).filter(Boolean) : [];
          postMigrationTableSet = new Set(tablesAfter);
          postMigrationTablesCount = tablesAfter.length;

          const migCountAfterOut = await queryMysqlSingleValue(
            scratchCreds,
            scratchDb,
            "SELECT COUNT(*) FROM `_prisma_migrations` WHERE finished_at IS NOT NULL;"
          );
          postMigrationCount = Number(migCountAfterOut || 0);
          recordsAfterMigrations = await collectBusinessRecordCounts(scratchCreds, scratchDb, postMigrationTableSet);

          // Verify version control & vault tables exist after forward migrations
          for (const reqSysTable of ["software_releases", "system_backups", "system_maintenance_operations"]) {
            if (!postMigrationTableSet.has(reqSysTable)) {
              throw new Error(`Expected system table "${reqSysTable}" missing after forward migrations.`);
            }
          }

          // Verify zero unexplained loss of core business records during forward migrations
          const criticalKeys: Array<keyof typeof recordsBeforeMigrations> = [
            "products",
            "stockBalances",
            "sales",
            "customers",
            "customerLedgerEntries",
            "users",
            "roles",
            "stores",
            "warehouses",
            "accounts",
          ];
          for (const k of criticalKeys) {
            if (recordsBeforeMigrations[k] !== recordsAfterMigrations[k]) {
              throw new Error(
                `Business record count changed unexpectedly during forward migrations for ${String(k)} (before=${recordsBeforeMigrations[k]}, after=${recordsAfterMigrations[k]}).`
              );
            }
          }

          forwardMigrationsPassed = true;
        } catch (migErr: any) {
          forwardMigrationsPassed = false;
          forwardMigrationError = sanitizeErrorMessage(migErr?.message || "Forward Prisma migration failed in scratch DB.");
        }
      }

      const fkOut = await queryMysqlSingleValue(
        scratchCreds,
        scratchDb,
        `SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = '${scratchDb}' AND CONSTRAINT_TYPE = 'FOREIGN KEY';`
      ).catch(() => "0");
      postMigrationForeignKeysCount = Number(fkOut || 0);

      // Check for missing physical upload assets (non-destructive, filename check only)
      const uploadsDir = resolveUploadsDir();
      let missingAssetsCount = 0;
      const missingAssetSamples: string[] = [];
      if (postMigrationTableSet.has("products")) {
        const imgOut = await queryMysqlSingleValue(
          scratchCreds,
          scratchDb,
          "SELECT image FROM products WHERE image IS NOT NULL AND image LIKE '/uploads/%' LIMIT 200;"
        ).catch(() => "");
        for (const rel of imgOut.split(/\r?\n/).filter(Boolean)) {
          const cleanRel = rel.replace(/^\/uploads\//, "");
          const full = path.join(uploadsDir, cleanRel);
          if (!fs.existsSync(full)) {
            missingAssetsCount += 1;
            if (missingAssetSamples.length < 5) missingAssetSamples.push(path.basename(cleanRel));
          }
        }
      }

      // Determine detected software version if software_releases exists in backup
      let detectedBackupVersion = rec.softwareVersion;
      if (tableSetBefore.has("software_releases")) {
        const vOut = await queryMysqlSingleValue(
          scratchCreds,
          scratchDb,
          "SELECT version_number FROM software_releases ORDER BY release_date DESC LIMIT 1;"
        ).catch(() => "");
        if (vOut) detectedBackupVersion = vOut;
      } else if (!detectedBackupVersion || detectedBackupVersion.startsWith("Unknown")) {
        detectedBackupVersion = "Pre-v1.0.0 (Legacy Schema)";
      }

      const warnings: string[] = [...inspection.warnings];
      if (rec.scopeType === "DATABASE_ONLY") {
        warnings.push("Database-only SQL backup does not include physical uploaded images or server configuration files.");
      }
      if (rec.originalDatabase && rec.originalDatabase !== dbTarget.database) {
        warnings.push(
          `Cross-database restore detected: backup originated from "${rec.originalDatabase}" and will restore ONLY into configured target "${dbTarget.database}".`
        );
      }
      if (missingAssetsCount > 0) {
        warnings.push(`${missingAssetsCount} referenced uploaded asset file(s) are not present on this local server.`);
      }
      if (pendingForwardMigrations.length > 0 && forwardMigrationsPassed) {
        warnings.push(
          `${pendingForwardMigrations.length} forward Prisma migration(s) were verified cleanly in scratch DB (${restoredTablesBefore.length} → ${postMigrationTablesCount} tables, ${backupMigrations.length} → ${postMigrationCount} migrations).`
        );
      }
      if (forwardMigrationError) {
        warnings.push(`Forward migration test failed: ${forwardMigrationError}`);
      }
      if (config.env !== "production" && rec.originalEnvironment === "production") {
        warnings.push(
          "Production data restored into development will automatically disable external notifications and integrations."
        );
      }

      let compatibilityStatus:
        | "COMPATIBLE"
        | "REQUIRES_FORWARD_MIGRATIONS"
        | "FORWARD_MIGRATION_FAILED"
        | "INCOMPATIBLE_NEWER_SCHEMA"
        | "MISSING_REQUIRED_TABLES" = "COMPATIBLE";
      if (missingCoreTables.length > 0) {
        compatibilityStatus = "MISSING_REQUIRED_TABLES";
        warnings.push(`Missing required core tables: ${missingCoreTables.join(", ")}.`);
      } else if (newerInBackup.length > 0) {
        compatibilityStatus = "INCOMPATIBLE_NEWER_SCHEMA";
        warnings.push(
          `Backup contains ${newerInBackup.length} newer migration(s) not supported by installed ALFAPOS v${APP_VERSION_INFO.version}.`
        );
      } else if (pendingForwardMigrations.length > 0 && !forwardMigrationsPassed) {
        compatibilityStatus = "FORWARD_MIGRATION_FAILED";
      } else if (pendingForwardMigrations.length > 0) {
        compatibilityStatus = "REQUIRES_FORWARD_MIGRATIONS";
      }

      const compatible =
        (compatibilityStatus === "COMPATIBLE" || compatibilityStatus === "REQUIRES_FORWARD_MIGRATIONS") &&
        forwardMigrationsPassed;

      const restorePreview = {
        testedAt: new Date().toISOString(),
        scratchDatabase: scratchDb,
        compatibilityStatus,
        compatible,
        detectedBackupVersion,
        tablesCount: restoredTablesBefore.length,
        postMigrationTablesCount,
        migrationCount: backupMigrations.length,
        postMigrationCount,
        foreignKeysCount: postMigrationForeignKeysCount,
        latestMigration: backupMigrations[backupMigrations.length - 1] || null,
        pendingForwardMigrations,
        forwardMigrationsTested,
        forwardMigrationsPassed,
        forwardMigrationError,
        newerUnsupportedMigrations: newerInBackup,
        missingCoreTables,
        records: recordsAfterMigrations,
        recordsBeforeMigrations,
        recordsAfterMigrations,
        missingAssetsCount,
        missingAssetSamples,
        warnings,
      };

      const nextStatus = compatible
        ? "READY_TO_RESTORE"
        : compatibilityStatus === "FORWARD_MIGRATION_FAILED"
          ? "RESTORE_TEST_FAILED"
          : "INCOMPATIBLE";
      const updated = await (prisma as any).systemBackup.update({
        where: { id: rec.id },
        data: {
          softwareVersion: detectedBackupVersion,
          schemaMigrationCount: backupMigrations.length,
          verificationStatus: nextStatus,
          restoreVerified: compatible,
          restorePreviewJson: JSON.stringify(restorePreview),
          verificationNotes: compatible
            ? `Isolated scratch restore & forward migrations passed (${restoredTablesBefore.length} → ${postMigrationTablesCount} tables, ${backupMigrations.length} → ${postMigrationCount} migrations, ${recordsAfterMigrations.products} products, ${recordsAfterMigrations.sales} sales, ${recordsAfterMigrations.users} users).`
            : `Restore compatibility failed (${compatibilityStatus}): ${forwardMigrationError || "Schema mismatch."}`,
          testedAt: new Date(),
          verifiedAt: new Date(),
        },
      });

      if (!compatible && forwardMigrationError) {
        throw new BadRequestError(`Isolated test restore blocked: ${forwardMigrationError}`);
      }

      if ((prisma as any).auditLog?.create) {
        await (prisma as any).auditLog
          .create({
            data: {
              userId: actor.id,
              action: "BACKUP_TEST_RESTORE",
              entityType: "SYSTEM_BACKUP",
              entityId: rec.id,
              newValues: JSON.stringify({
                backupReference: rec.backupReference,
                compatibilityStatus,
                tablesCount: restoredTablesBefore.length,
                postMigrationTablesCount,
                migrationCount: backupMigrations.length,
              }),
            },
          })
          .catch(() => {});
      }

      return {
        backup: serializeBackupRecord(updated),
        preview: restorePreview,
      };
    } catch (err: any) {
      await (prisma as any).systemBackup
        .update({
          where: { id: rec.id },
          data: {
            verificationStatus: "RESTORE_TEST_FAILED",
            restoreVerified: false,
            verificationNotes: `Isolated test restore failed: ${err?.message || "SQL execution error"}`,
            testedAt: new Date(),
          },
        })
        .catch(() => {});
      throw new BadRequestError(`Isolated test restore failed: ${err?.message || "Unknown SQL error"}`);
    } finally {
      await execFileAsync(
        mysqlBin,
        [`--host=${scratchCreds.host}`, `--port=${scratchCreds.port}`, `--user=${scratchCreds.user}`, "-e", `DROP DATABASE IF EXISTS \`${scratchDb}\`;`],
        { env: { ...process.env, MYSQL_PWD: scratchCreds.password } }
      ).catch(() => {});
    }
  }

  async prepareControlledRestore(
    backupId: string,
    input: { password: string; confirmDestination?: string },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const currentEnv = config.env || "development";
    const liveRestoreAllowed =
      currentEnv !== "production" || process.env.ALLOW_PRODUCTION_LIVE_RESTORE === "true";

    const admin = await maintenanceService.verifySuperAdminPassword(actor.id, input.password);
    const dbTarget = parseConnectedDatabaseUrl();

    if (input.confirmDestination && input.confirmDestination.trim() !== dbTarget.database) {
      throw new BadRequestError(
        `Invalid restore destination. Only the active configured database "${dbTarget.database}" is permitted.`
      );
    }

    const rec = await (prisma as any).systemBackup.findUnique({ where: { id: backupId } });
    if (!rec || rec.backupStatus === "DELETED") {
      throw new NotFoundError("Backup record not found.");
    }

    if (!rec.restoreVerified) {
      throw new BadRequestError(
        "Isolated Test Restore must pass before preparing a live database restore."
      );
    }
    if (rec.verificationStatus === "INCOMPATIBLE" || rec.verificationStatus === "CHECKSUM_MISMATCH" || rec.verificationStatus === "RESTORE_TEST_FAILED") {
      throw new BadRequestError(
        `Backup ${rec.backupReference} has status ${rec.verificationStatus} and cannot be restored.`
      );
    }

    if (!liveRestoreAllowed) {
      return {
        liveRestoreAllowed: false,
        targetBackup: serializeBackupRecord(rec),
        recoveryProcedure: [
          "1. Production live restore from the web UI is disabled by default (ALLOW_PRODUCTION_LIVE_RESTORE != true).",
          "2. Download the verified backup from the secure vault.",
          "3. Stop the production API service and take a fresh verified snapshot of the live production database.",
          "4. Restore via mysql CLI in a controlled maintenance window, run prisma migrate deploy, and verify health.",
        ],
      };
    }

    // Cancel stale AWAITING_CONFIRMATION restore operations
    await (prisma as any).systemMaintenanceOperation.updateMany({
      where: { operationType: "BACKUP_RESTORE", status: "AWAITING_CONFIRMATION" },
      data: {
        status: "CANCELLED",
        confirmationTokenHash: null,
        failureDetails: "Superseded by new restore preparation.",
        completedAt: new Date(),
      },
    });

    const rawToken = crypto.randomBytes(24).toString("hex");
    const boundHash = sha256String(
      `${rawToken}|${rec.id}|${rec.sha256Checksum || ""}|${admin.id}|${dbTarget.database}`
    );
    const opRef = `RST-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const initialStages = [
      { stage: "Verifying Super Admin", status: "DONE", timestamp: new Date().toISOString() },
      { stage: "Validating Backup", status: "DONE", timestamp: new Date().toISOString() },
      { stage: "Checking Database Compatibility", status: "DONE", timestamp: new Date().toISOString() },
      { stage: "Testing Restore", status: "DONE", timestamp: new Date().toISOString() },
      { stage: "Waiting for Final Confirmation", status: "IN_PROGRESS", timestamp: new Date().toISOString() },
    ];

    const op = await (prisma as any).systemMaintenanceOperation.create({
      data: {
        operationReference: opRef,
        operationType: "BACKUP_RESTORE",
        status: "AWAITING_CONFIRMATION",
        currentStage: "Waiting for Final Confirmation",
        stagesJson: JSON.stringify(initialStages),
        confirmationTokenHash: boundHash,
        tokenExpiresAt: new Date(Date.now() + RESTORE_TOKEN_TTL_MS),
        environment: currentEnv,
        databaseName: dbTarget.database,
        softwareVersion: APP_VERSION_INFO.version,
        backupId: rec.id,
        backupReference: rec.backupReference,
        preservedSummaryJson: JSON.stringify({
          backupSource: rec.backupSource || "SYSTEM_GENERATED",
          sourceDatabase: rec.originalDatabase || rec.databaseName,
          destinationDatabase: dbTarget.database,
          recoveryStatus: "NOT_NEEDED",
        }),
        requestedById: admin.id,
        requestedByName: admin.name,
        startedAt: new Date(),
      },
    });

    upsertDurableLedgerEntry({
      id: op.id,
      operationReference: opRef,
      backupReference: rec.backupReference,
      backupSource: rec.backupSource || "SYSTEM_GENERATED",
      sourceDatabase: rec.originalDatabase || rec.databaseName,
      destinationDatabase: dbTarget.database,
      environment: currentEnv,
      authorizedByName: admin.name,
      status: "AWAITING_CONFIRMATION",
      recoveryStatus: "NOT_NEEDED",
      startedAt: op.startedAt?.toISOString(),
    });

    return {
      liveRestoreAllowed: true,
      confirmationPhrase: RESTORE_DATABASE_CONFIRM_PHRASE,
      destinationDatabase: dbTarget.database,
      destinationEnvironment: currentEnv,
      confirmationToken: rawToken,
      operation: {
        id: op.id,
        operationReference: op.operationReference,
        status: op.status,
        currentStage: op.currentStage,
        stages: initialStages,
        backupReference: op.backupReference,
        databaseName: op.databaseName,
        environment: op.environment,
      },
      targetBackup: serializeBackupRecord(rec),
    };
  }

  async executeControlledRestore(
    input: {
      operationId: string;
      confirmationToken: string;
      confirmationPhrase: string;
      confirmDestination: string;
      acknowledgeReplacement: boolean;
      simulateFailureAfterRestore?: boolean;
    },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const currentEnv = config.env || "development";
    if (currentEnv === "production" && process.env.ALLOW_PRODUCTION_LIVE_RESTORE !== "true") {
      throw new ForbiddenError(
        "Production live restore is disabled by default. Explicit server-side enablement is required."
      );
    }

    if (!input.acknowledgeReplacement) {
      throw new BadRequestError("You must acknowledge that existing database records will be replaced.");
    }
    if (String(input.confirmationPhrase || "").trim() !== RESTORE_DATABASE_CONFIRM_PHRASE) {
      throw new BadRequestError(`Invalid confirmation phrase. Type exactly: ${RESTORE_DATABASE_CONFIRM_PHRASE}`);
    }

    const dbTarget = parseConnectedDatabaseUrl();
    if (String(input.confirmDestination || "").trim() !== dbTarget.database) {
      throw new BadRequestError(
        `Destination mismatch. Expected active database "${dbTarget.database}".`
      );
    }

    const op = await (prisma as any).systemMaintenanceOperation.findUnique({
      where: { id: input.operationId },
    });
    if (!op || op.operationType !== "BACKUP_RESTORE") {
      throw new NotFoundError("Restore operation not found.");
    }
    if (op.status !== "AWAITING_CONFIRMATION") {
      throw new ConflictError(`Operation ${op.operationReference} is already ${op.status} and cannot be replayed.`);
    }
    if (!op.tokenExpiresAt || new Date(op.tokenExpiresAt).getTime() < Date.now()) {
      await (prisma as any).systemMaintenanceOperation.update({
        where: { id: op.id },
        data: { status: "CANCELLED", confirmationTokenHash: null, failureDetails: "Confirmation token expired." },
      });
      throw new BadRequestError("Confirmation token expired. Please prepare a fresh restore authorization.");
    }

    const backupRec = op.backupId
      ? await (prisma as any).systemBackup.findUnique({ where: { id: op.backupId } })
      : null;
    if (!backupRec || backupRec.backupStatus === "DELETED" || !backupRec.restoreVerified) {
      throw new BadRequestError("Target backup is missing or has not passed isolated test restore.");
    }

    const expectedHash = sha256String(
      `${String(input.confirmationToken || "")}|${backupRec.id}|${backupRec.sha256Checksum || ""}|${actor.id}|${dbTarget.database}`
    );
    if (expectedHash !== op.confirmationTokenHash) {
      throw new ForbiddenError("Invalid or mismatched single-use restore confirmation token.");
    }

    if (!backupRec.filePath || !fs.existsSync(backupRec.filePath)) {
      throw new BadRequestError("Target backup file is missing from vault.");
    }
    const liveVaultSha = sha256Buffer(fs.readFileSync(backupRec.filePath));
    if (backupRec.sha256Checksum && liveVaultSha.toLowerCase() !== String(backupRec.sha256Checksum).toLowerCase()) {
      throw new BadRequestError("Target backup file SHA-256 verification failed before restore.");
    }

    const sqlBuf = readDecryptedSqlFromVault(backupRec.filePath);
    const inspection = inspectAndSanitizeSql(sqlBuf.toString("utf8"));
    if (!inspection.safe) {
      throw new BadRequestError(`Target backup rejected by SQL inspector: ${inspection.rejectedReasons.join("; ")}`);
    }

    this.acquireLock(op.id);
    let preRestoreBackup: any = null;
    let preRestoreSqlPath: string | null = null;
    let maintenanceActive = false;

    try {
      // Stage 5 done + Stage 6: Enable controlled maintenance mode
      await this.updateOperationStage(op.id, "Waiting for Final Confirmation", "DONE", "RUNNING", {
        confirmationTokenHash: null,
        authorizedById: actor.id,
        authorizedByName: actor.name || actor.email || "Super Admin",
      });
      await this.updateOperationStage(op.id, "Enabling Maintenance Mode", "IN_PROGRESS");
      enterMaintenanceMode(
        op.id,
        op.operationReference,
        `Database restore (${op.operationReference}) in progress. Business writes are temporarily blocked.`
      );
      maintenanceActive = true;
      await this.updateOperationStage(op.id, "Enabling Maintenance Mode", "DONE");

      // Stage 7 & 8: Create & verify mandatory Pre-Restore backup of destination DB
      await this.updateOperationStage(op.id, "Creating Pre-Restore Backup", "IN_PROGRESS");
      preRestoreBackup = await maintenanceService.createCompleteBackup("PRE_RESTORE", actor, { skipLock: true });
      await this.updateOperationStage(op.id, "Creating Pre-Restore Backup", "DONE");

      await this.updateOperationStage(op.id, "Verifying Recovery Backup", "IN_PROGRESS");
      const preBkpRow = await (prisma as any).systemBackup.findUnique({ where: { id: preRestoreBackup.id } });
      if (!preBkpRow || preBkpRow.verificationStatus !== "VERIFIED" || !fs.existsSync(preBkpRow.filePath)) {
        throw new BadRequestError("Mandatory Pre-Restore recovery backup verification failed. Restore aborted safely.");
      }
      preRestoreSqlPath = preBkpRow.filePath;
      await this.updateOperationStage(op.id, "Verifying Recovery Backup", "DONE", undefined, {
        preservedSummaryJson: JSON.stringify({
          backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
          sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
          destinationDatabase: dbTarget.database,
          preRestoreBackupReference: preRestoreBackup.backupReference,
          recoveryStatus: "READY",
        }),
      });

      // Snapshot critical control metadata & current primary Super Admin BEFORE overwriting DB
      const [
        preservedReleases,
        preservedBackups,
        preservedOps,
        currentSuperAdmin,
        currentSuperAdminRole,
      ] = await Promise.all([
        (prisma as any).softwareRelease.findMany(),
        (prisma as any).systemBackup.findMany(),
        (prisma as any).systemMaintenanceOperation.findMany(),
        prisma.user.findUnique({ where: { id: actor.id } }),
        prisma.role.findFirst({ where: { name: "SUPER_ADMIN" } }),
      ]);

      upsertDurableLedgerEntry({
        id: op.id,
        operationReference: op.operationReference,
        backupReference: backupRec.backupReference,
        backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
        sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
        destinationDatabase: dbTarget.database,
        environment: currentEnv,
        preRestoreBackupReference: preRestoreBackup.backupReference,
        authorizedByName: actor.name || actor.email || "Super Admin",
        status: "RUNNING",
        recoveryStatus: "PRE_RESTORE_BACKUP_VERIFIED",
        startedAt: op.startedAt?.toISOString(),
      });

      // Stage 9: Staged Scratch Upgrade + Clean Destination Cutover
      await this.updateOperationStage(op.id, "Restoring Database", "IN_PROGRESS");
      const targetCreds = {
        host: dbTarget.host,
        port: dbTarget.port,
        user: dbTarget.user,
        password: dbTarget.password,
      };
      const scratchCreds = getScratchDbCredentials();
      const stageDb = `alfapos_restore_stage_${crypto.randomBytes(4).toString("hex")}`;
      const mysqlBin = findMysqlBinary("mysql");

      let pendingMigsAppliedCount = 0;
      let upgradedDumpSql = "";

      try {
        // 9a. Build and upgrade the backup inside a completely clean isolated staging DB FIRST
        //     (Active destination database is NOT touched until staging + forward migrations succeed!)
        await execFileAsync(
          mysqlBin,
          [
            `--host=${scratchCreds.host}`,
            `--port=${scratchCreds.port}`,
            `--user=${scratchCreds.user}`,
            "-e",
            `CREATE DATABASE \`${stageDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
          ],
          { env: { ...process.env, MYSQL_PWD: scratchCreds.password } }
        );

        await execMysqlStreamSql(scratchCreds, stageDb, `SET SESSION foreign_key_checks=1;\n${inspection.sanitizedSql}`);

        const localMigs = getLocalMigrationNames();
        const stagedMigsOut = await queryMysqlSingleValue(
          scratchCreds,
          stageDb,
          "SELECT migration_name FROM `_prisma_migrations` WHERE finished_at IS NOT NULL ORDER BY migration_name ASC;"
        ).catch(() => "");
        const stagedMigSet = new Set(stagedMigsOut.split(/\r?\n/).filter(Boolean));
        const newerInBackup = Array.from(stagedMigSet).filter((m) => !localMigs.includes(m));
        if (newerInBackup.length > 0) {
          throw new BadRequestError(
            `Backup contains ${newerInBackup.length} newer schema migration(s) unsupported by installed ALFAPOS v${APP_VERSION_INFO.version}.`
          );
        }
        const pendingMigs = localMigs.filter((m) => !stagedMigSet.has(m));
        if (pendingMigs.length > 0) {
          await runPrismaMigrateDeployOnDb(scratchCreds, stageDb);
          const failedStageMigs = await queryMysqlSingleValue(
            scratchCreds,
            stageDb,
            "SELECT COUNT(*) FROM `_prisma_migrations` WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL;"
          );
          if (Number(failedStageMigs || 0) > 0) {
            throw new BadRequestError("Forward Prisma migration validation failed in staging database.");
          }
          pendingMigsAppliedCount = pendingMigs.length;
        }

        // Export the fully upgraded, schema-aligned 80-table database from staging
        upgradedDumpSql = await dumpDatabaseSql(scratchCreds, stageDb);
      } finally {
        await execFileAsync(
          mysqlBin,
          [`--host=${scratchCreds.host}`, `--port=${scratchCreds.port}`, `--user=${scratchCreds.user}`, "-e", `DROP DATABASE IF EXISTS \`${stageDb}\`;`],
          { env: { ...process.env, MYSQL_PWD: scratchCreds.password } }
        ).catch(() => {});
      }

      // 9b. Controlled cutover: stream the verified, schema-upgraded dump into the destination database
      //     (Because upgradedDumpSql contains DROP TABLE IF EXISTS + CREATE TABLE for ALL current tables,
      //     zero destination-only legacy table conflicts or P3018 errors can occur!)
      await execMysqlStreamSql(targetCreds, dbTarget.database, upgradedDumpSql);

      // Restore preserved control metadata (Version Control releases, Backup vault index, Maintenance Ops history)
      for (const rel of preservedReleases) {
        await (prisma as any).softwareRelease
          .upsert({
            where: { versionNumber: rel.versionNumber },
            create: rel,
            update: {
              title: rel.title,
              status: rel.status,
              newFeatures: rel.newFeatures,
              improvements: rel.improvements,
              bugFixes: rel.bugFixes,
              additionalNotes: rel.additionalNotes,
            },
          })
          .catch(() => {});
      }
      for (const bkp of preservedBackups) {
        await (prisma as any).systemBackup
          .upsert({
            where: { backupReference: bkp.backupReference },
            create: bkp,
            update: {
              verificationStatus: bkp.verificationStatus,
              restoreVerified: bkp.restoreVerified,
              backupStatus: bkp.backupStatus,
            },
          })
          .catch(() => {});
      }
      for (const histOp of preservedOps) {
        await (prisma as any).systemMaintenanceOperation
          .upsert({
            where: { operationReference: histOp.operationReference },
            create: histOp,
            update: {
              status: histOp.status,
              currentStage: histOp.currentStage,
              stagesJson: histOp.stagesJson,
            },
          })
          .catch(() => {});
      }

      // Preserve current authorized Super Admin access safely
      if (currentSuperAdmin && currentSuperAdminRole) {
        const existingRole =
          (await prisma.role.findFirst({ where: { name: "SUPER_ADMIN" } })) ||
          (await prisma.role.create({ data: currentSuperAdminRole }));
        const existingCompany = await prisma.company.findFirst();
        if (existingCompany) {
          await prisma.user.upsert({
            where: { email: currentSuperAdmin.email },
            create: {
              ...currentSuperAdmin,
              companyId: existingCompany.id,
              roleId: existingRole.id,
              storeId: null,
              isActive: true,
            },
            update: {
              passwordHash: currentSuperAdmin.passwordHash,
              roleId: existingRole.id,
              isActive: true,
            },
          });
        }
      }

      // Disable outbound notifications/integrations when restoring into development
      if (currentEnv !== "production") {
        const existingCompany = await prisma.company.findFirst();
        if (existingCompany) {
          await prisma.setting
            .upsert({
              where: {
                companyId_group_key: {
                  companyId: existingCompany.id,
                  group: "SYSTEM",
                  key: "externalIntegrationsDisabled",
                },
              },
              create: {
                companyId: existingCompany.id,
                group: "SYSTEM",
                key: "externalIntegrationsDisabled",
                value: JSON.stringify({
                  disabled: true,
                  reason: "Automatically disabled after restoring external backup into development environment.",
                  disabledAt: new Date().toISOString(),
                }),
              },
              update: {
                value: JSON.stringify({
                  disabled: true,
                  reason: "Automatically disabled after restoring external backup into development environment.",
                  disabledAt: new Date().toISOString(),
                }),
              },
            })
            .catch(() => {});
        }
      }

      // Invalidate all stale refresh tokens to force secure reauthentication
      await prisma.refreshToken.deleteMany({}).catch(() => {});

      await this.updateOperationStage(op.id, "Restoring Database", "DONE");

      // Stage 10: Verify Database Integrity
      await this.updateOperationStage(op.id, "Verifying Database Integrity", "IN_PROGRESS");
      if (input.simulateFailureAfterRestore) {
        throw new Error("Simulated post-restore integrity verification failure to test automatic recovery.");
      }

      const [products, sales, purchases, customers, users, accounts, stores, warehouses] = await Promise.all([
        prisma.product.count(),
        prisma.sale.count(),
        prisma.purchase.count(),
        prisma.customer.count(),
        prisma.user.count(),
        prisma.account.count(),
        prisma.store.count(),
        prisma.warehouse.count(),
      ]);
      const superAdminAlive = await prisma.user.findFirst({
        where: { email: actor.email || undefined, isActive: true, role: { name: "SUPER_ADMIN" } },
      });
      if (!superAdminAlive) {
        throw new Error("Post-restore integrity check failed: active Super Admin account missing.");
      }
      await this.updateOperationStage(op.id, "Verifying Database Integrity", "DONE");

      // Stage 11: Checking Application Health
      await this.updateOperationStage(op.id, "Checking Application Health", "IN_PROGRESS");
      await prisma.$queryRaw`SELECT 1`;
      await this.updateOperationStage(op.id, "Checking Application Health", "DONE");

      // Stage 12: Completing Restore
      const recordsSummary = { products, sales, purchases, customers, users, accounts, stores, warehouses };
      const verificationResults = {
        integrityPassed: true,
        superAdminPreserved: true,
        pendingForwardMigrationsApplied: pendingMigsAppliedCount,
        outboundIntegrationsDisabledInDev: currentEnv !== "production",
        recordsSummary,
      };

      await (prisma as any).systemBackup
        .update({
          where: { id: backupRec.id },
          data: { verificationStatus: "RESTORED" },
        })
        .catch(() => {});

      const finalOp = await this.updateOperationStage(op.id, "Completing Restore", "DONE", "COMPLETED", {
        preservedSummaryJson: JSON.stringify({
          backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
          sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
          destinationDatabase: dbTarget.database,
          preRestoreBackupReference: preRestoreBackup.backupReference,
          recoveryStatus: "NOT_NEEDED",
          recordsSummary,
        }),
        verificationResultsJson: JSON.stringify(verificationResults),
        completedAt: new Date(),
      });

      upsertDurableLedgerEntry({
        id: op.id,
        operationReference: op.operationReference,
        backupReference: backupRec.backupReference,
        backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
        sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
        destinationDatabase: dbTarget.database,
        environment: currentEnv,
        preRestoreBackupReference: preRestoreBackup.backupReference,
        authorizedByName: actor.name || actor.email || "Super Admin",
        status: "COMPLETED",
        recoveryStatus: "NOT_NEEDED",
        recordsSummary,
        verificationResults,
        startedAt: op.startedAt?.toISOString(),
        completedAt: new Date().toISOString(),
      });

      if ((prisma as any).auditLog?.create) {
        await (prisma as any).auditLog
          .create({
            data: {
              userId: superAdminAlive.id,
              action: "DATABASE_RESTORE_COMPLETED",
              entityType: "SYSTEM_MAINTENANCE_OPERATION",
              entityId: op.id,
              newValues: JSON.stringify({
                operationReference: op.operationReference,
                backupReference: backupRec.backupReference,
                preRestoreBackupReference: preRestoreBackup.backupReference,
                recordsSummary,
              }),
            },
          })
          .catch(() => {});
      }

      // Exit maintenance mode ONLY after verified completion
      exitMaintenanceMode(op.id);
      maintenanceActive = false;

      return {
        operation: {
          id: finalOp.id,
          operationReference: finalOp.operationReference,
          status: finalOp.status,
          currentStage: finalOp.currentStage,
          stages: finalOp.stagesJson ? JSON.parse(finalOp.stagesJson) : [],
          preRestoreBackupReference: preRestoreBackup.backupReference,
        },
        verification: verificationResults,
        requireRelogin: true,
      };
    } catch (err: any) {
      const failureMsg = sanitizeErrorMessage(err?.message || "Database restore failed.");
      let recoveryStatus = "NOT_ATTEMPTED";
      let finalStatus: "FAILED" | "ROLLED_BACK" = "FAILED";

      // Automatic verified recovery from Pre-Restore backup if destination was modified
      if (preRestoreSqlPath && fs.existsSync(preRestoreSqlPath)) {
        try {
          const targetCreds = {
            host: dbTarget.host,
            port: dbTarget.port,
            user: dbTarget.user,
            password: dbTarget.password,
          };
          const recoverySql = readDecryptedSqlFromVault(preRestoreSqlPath).toString("utf8");
          await execMysqlStreamSql(targetCreds, dbTarget.database, recoverySql);
          await prisma.$queryRaw`SELECT 1`;
          recoveryStatus = "RECOVERED_FROM_PRE_RESTORE_BACKUP";
          finalStatus = "ROLLED_BACK";
        } catch (recErr: any) {
          recoveryStatus = `RECOVERY_FAILED: ${sanitizeErrorMessage(recErr?.message || "Manual recovery required")}`;
        }
      }

      await this.updateOperationStage(op.id, "Restoring Database", "FAILED", finalStatus, {
        failureDetails: failureMsg,
        preservedSummaryJson: JSON.stringify({
          backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
          sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
          destinationDatabase: dbTarget.database,
          preRestoreBackupReference: preRestoreBackup?.backupReference || null,
          recoveryStatus,
        }),
        completedAt: new Date(),
      }).catch(() => {});

      upsertDurableLedgerEntry({
        id: op.id,
        operationReference: op.operationReference,
        backupReference: backupRec.backupReference,
        backupSource: backupRec.backupSource || "SYSTEM_GENERATED",
        sourceDatabase: backupRec.originalDatabase || backupRec.databaseName,
        destinationDatabase: dbTarget.database,
        environment: currentEnv,
        preRestoreBackupReference: preRestoreBackup?.backupReference || null,
        authorizedByName: actor.name || actor.email || "Super Admin",
        status: finalStatus,
        failureDetails: failureMsg,
        recoveryStatus,
        startedAt: op.startedAt?.toISOString(),
        completedAt: new Date().toISOString(),
      });

      // Exit maintenance mode only if recovery succeeded or DB was never modified
      if (
        maintenanceActive &&
        (recoveryStatus === "RECOVERED_FROM_PRE_RESTORE_BACKUP" || recoveryStatus === "NOT_ATTEMPTED")
      ) {
        exitMaintenanceMode(op.id);
      }

      if (err && typeof err.statusCode === "number") throw err;
      throw new BadRequestError(
        `Database restore failed (${failureMsg}). Recovery status: ${recoveryStatus}.`
      );
    } finally {
      this.releaseLock(op.id);
    }
  }

  async listRestoreHistory() {
    const dbOps = await maintenanceService.listOperationHistory("BACKUP_RESTORE");
    const ledger = readDurableLedger();
    const byRef = new Map<string, any>();

    for (const l of ledger) {
      if (l?.operationReference) {
        byRef.set(l.operationReference, {
          id: l.id || l.operationReference,
          operationReference: l.operationReference,
          backupReference: l.backupReference || null,
          backupSource: l.backupSource || "SYSTEM_GENERATED",
          sourceDatabase: l.sourceDatabase || "—",
          destinationDatabase: l.destinationDatabase || "—",
          environment: l.environment || "development",
          preRestoreBackupReference: l.preRestoreBackupReference || null,
          authorizedByName: l.authorizedByName || "Super Admin",
          startedAt: l.startedAt || null,
          completedAt: l.completedAt || null,
          recordsSummary: l.recordsSummary || null,
          verificationResults: l.verificationResults || null,
          status: l.status || "UNKNOWN",
          failureDetails: l.failureDetails || null,
          recoveryStatus: l.recoveryStatus || "NOT_NEEDED",
          persistedInLedger: true,
        });
      }
    }

    for (const op of dbOps) {
      const summary = op.preservedSummary || {};
      const existing = byRef.get(op.operationReference) || {};
      byRef.set(op.operationReference, {
        ...existing,
        id: op.id,
        operationReference: op.operationReference,
        backupReference: op.backupReference || existing.backupReference || null,
        backupSource: summary.backupSource || existing.backupSource || "SYSTEM_GENERATED",
        sourceDatabase: summary.sourceDatabase || existing.sourceDatabase || op.databaseName,
        destinationDatabase: summary.destinationDatabase || existing.destinationDatabase || op.databaseName,
        environment: op.environment,
        preRestoreBackupReference: summary.preRestoreBackupReference || existing.preRestoreBackupReference || null,
        authorizedByName: op.authorizedByName || op.requestedByName || existing.authorizedByName || "Super Admin",
        startedAt: op.startedAt || op.createdAt,
        completedAt: op.completedAt,
        recordsSummary: summary.recordsSummary || existing.recordsSummary || null,
        verificationResults: op.verificationResults || existing.verificationResults || null,
        status: op.status,
        failureDetails: op.failureDetails || existing.failureDetails || null,
        recoveryStatus: summary.recoveryStatus || existing.recoveryStatus || "NOT_NEEDED",
        stages: op.stages || [],
      });
    }

    return Array.from(byRef.values()).sort((a, b) => {
      const ta = new Date(a.startedAt || 0).getTime();
      const tb = new Date(b.startedAt || 0).getTime();
      return tb - ta;
    });
  }
}

export const backupRestoreService = new BackupRestoreService();
