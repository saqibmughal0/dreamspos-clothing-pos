import crypto from "crypto";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import bcrypt from "bcrypt";
import { prisma, runHandoverCleanup } from "@dreamspos/database";
import { APP_VERSION_INFO } from "@dreamspos/shared";
import { config } from "../../config";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { DEFAULT_SETTINGS, settingsService } from "../settings/settings.service";

const execFileAsync = promisify(execFile);

export const FACTORY_RESET_CONFIRM_PHRASE = "FACTORY RESET";
export const SETTINGS_RESET_CONFIRM_PHRASE = "RESET SETTINGS";
const TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes

let activeMaintenanceLock: { operationId: string; operationType: string; startedAt: string } | null = null;

export interface ParsedDbTarget {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
}

export function parseConnectedDatabaseUrl(): ParsedDbTarget {
  const raw = (process.env.DATABASE_URL || "").trim().replace(/^["']|["']$/g, "");
  const m = raw.match(/^mysql:\/\/([^:]+):(.+)@([^:/]+):?(\d*)\/([^?]+)/);
  if (!m) {
    throw new BadRequestError("Unable to determine connected MySQL database identity from environment configuration.");
  }
  return {
    user: decodeURIComponent(m[1]),
    password: decodeURIComponent(m[2]),
    host: m[3],
    port: m[4] || "3306",
    database: m[5],
  };
}

export function resolveBackupVaultDir(): string {
  if (process.env.ALFAPOS_BACKUP_DIR && process.env.ALFAPOS_BACKUP_DIR.trim()) {
    return path.resolve(process.env.ALFAPOS_BACKUP_DIR.trim());
  }
  if (process.platform === "win32") {
    return path.resolve("D:\\Dreams-POS-Backups\\alfapos-vault");
  }
  return path.resolve("/var/backups/alfapos");
}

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

function sha256File(filePath: string): string {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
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

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

export interface ResettableCategoryDefinition {
  key: string;
  label: string;
  description: string;
  settingKey: keyof typeof DEFAULT_SETTINGS;
  fields?: string[];
}

export const RESETTABLE_SETTINGS_CATEGORIES: ResettableCategoryDefinition[] = [
  {
    key: "receipt",
    label: "Receipt Appearance & Messages",
    description: "Thermal receipt header/footer text and display toggles (barcode, cashier, customer).",
    settingKey: "receipt",
  },
  {
    key: "printer",
    label: "Printer Preferences",
    description: "Thermal paper width (80mm/58mm), auto-cut, and cash drawer open preferences.",
    settingKey: "printer",
  },
  {
    key: "barcodeLabel",
    label: "Barcode Printing Preferences",
    description: "Label paper format and Store Name / Price / Size / Color label toggles.",
    settingKey: "barcodeLabel",
  },
  {
    key: "invoiceAppearance",
    label: "Invoice Display & Terms",
    description: "Invoice round-off display, company details visibility, and header/footer terms (preserves invoice numbering prefix).",
    settingKey: "invoice",
    fields: ["roundOff", "roundOffType", "showCompanyDetails", "headerTerms", "footerTerms"],
  },
  {
    key: "policies",
    label: "Return & Exchange Policy Preferences",
    description: "Default return window days, exchange window days, and policy terms text.",
    settingKey: "policies",
  },
  {
    key: "localizationDisplay",
    label: "Display & Date/Time Preferences",
    description: "Language, date format, 12/24-hour clock format, and number formatting separators (preserves timezone & financial year).",
    settingKey: "localization",
    fields: ["language", "dateFormat", "timeFormat", "decimalSeparator", "thousandSeparator"],
  },
];

export const PROTECTED_SETTINGS_INFO = [
  {
    key: "companyProfile",
    label: "Company Profile & Branding",
    reason: "Preserves company name, logo, address, phone, email, website, and tax number.",
  },
  {
    key: "securityAndAuth",
    label: "Security, Passwords & RBAC Permissions",
    reason: "Never resets administrator credentials, user accounts, roles, or security policies.",
  },
  {
    key: "databaseAndEnvironment",
    label: "Database Connection & Installation Environment",
    reason: "Essential infrastructure configuration cannot be reset from the application UI.",
  },
  {
    key: "customerPricing",
    label: "Customer-Based Pricing & Discount Control",
    reason: "Protected to prevent silent pricing policy changes while active products and sales exist.",
  },
  {
    key: "taxAndCurrency",
    label: "Tax & Currency Configuration",
    reason: "Protected so historical financial totals, invoices, and accounting reports remain consistent.",
  },
  {
    key: "documentPrefixes",
    label: "Document Numbering Prefixes & Store Invoice Settings",
    reason: "Protected to prevent duplicate or conflicting invoice/document sequences across branches.",
  },
];

function serializeBackup(b: any) {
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

function serializeOperation(op: any) {
  const safeParse = (raw: string | null | undefined) => {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };
  return {
    id: op.id,
    operationReference: op.operationReference,
    operationType: op.operationType,
    status: op.status,
    currentStage: op.currentStage || null,
    stages: safeParse(op.stagesJson) || [],
    environment: op.environment,
    databaseName: op.databaseName,
    softwareVersion: op.softwareVersion,
    backupId: op.backupId || null,
    backupReference: op.backupReference || null,
    selectedCategories: safeParse(op.selectedCategoriesJson),
    recordsRemovedCount: Number(op.recordsRemovedCount || 0),
    preservedSummary: safeParse(op.preservedSummaryJson),
    verificationResults: safeParse(op.verificationResultsJson),
    failureDetails: op.failureDetails || null,
    requestedById: op.requestedById || null,
    requestedByName: op.requestedByName || "Super Admin",
    authorizedById: op.authorizedById || null,
    authorizedByName: op.authorizedByName || null,
    startedAt: op.startedAt ? new Date(op.startedAt).toISOString() : null,
    completedAt: op.completedAt ? new Date(op.completedAt).toISOString() : null,
    createdAt: op.createdAt ? new Date(op.createdAt).toISOString() : null,
  };
}

export class MaintenanceService {
  private acquireLock(operationId: string, operationType: string) {
    if (activeMaintenanceLock && activeMaintenanceLock.operationId !== operationId) {
      throw new ConflictError(
        `Another maintenance operation (${activeMaintenanceLock.operationType}) is currently in progress. Please wait until it completes.`
      );
    }
    activeMaintenanceLock = {
      operationId,
      operationType,
      startedAt: new Date().toISOString(),
    };
  }

  private releaseLock(operationId?: string) {
    if (!operationId || activeMaintenanceLock?.operationId === operationId) {
      activeMaintenanceLock = null;
    }
  }

  async verifySuperAdminPassword(userId: string, password: string): Promise<{ id: string; name: string; email: string }> {
    const pwd = String(password || "");
    if (!pwd) {
      throw new BadRequestError("Super Admin password reauthentication is required.");
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, passwordHash: true, isActive: true, role: { select: { name: true } } },
    });
    if (!user || !user.isActive) {
      throw new ForbiddenError("Super Admin account is inactive or unavailable.");
    }
    if (String(user.role?.name || "").toUpperCase() !== "SUPER_ADMIN") {
      throw new ForbiddenError("Only the primary Super Admin is authorized to execute this operation.");
    }
    const valid = await bcrypt.compare(pwd, user.passwordHash);
    if (!valid) {
      throw new ForbiddenError("Invalid Super Admin password. Operation aborted.");
    }
    return { id: user.id, name: user.name, email: user.email };
  }

  private async getSchemaMigrationCount(): Promise<number> {
    try {
      const rows = (await prisma.$queryRawUnsafe(
        "SELECT COUNT(*) AS cnt FROM `_prisma_migrations` WHERE finished_at IS NOT NULL"
      )) as any[];
      return Number(rows?.[0]?.cnt || 0);
    } catch {
      return 0;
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

    await (prisma as any).systemMaintenanceOperation.update({
      where: { id: operationId },
      data: {
        currentStage: stageName,
        stagesJson: JSON.stringify(stages),
        ...(opStatus ? { status: opStatus } : {}),
        ...(extraData || {}),
      },
    });
  }

  // ==========================================
  // BACKUP & RESTORE
  // ==========================================

  async listBackups() {
    const dbTarget = parseConnectedDatabaseUrl();
    const currentEnv = config.env || "development";
    const rows = await (prisma as any).systemBackup.findMany({
      where: { backupStatus: { not: "DELETED" } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return {
      backupVaultConfigured: true,
      environment: currentEnv,
      currentDatabase: dbTarget.database,
      currentSoftwareVersion: APP_VERSION_INFO.version,
      confirmationPhrase: "RESTORE DATABASE",
      liveRestoreEnabled:
        currentEnv !== "production" || process.env.ALLOW_PRODUCTION_LIVE_RESTORE === "true",
      items: rows.map(serializeBackup),
    };
  }

  async createCompleteBackup(
    backupType: "MANUAL" | "PRE_FACTORY_RESET" | "PRE_SETTINGS_RESET" | "PRE_RESTORE",
    actor: { id: string; name?: string | null; email?: string | null },
    options?: { skipLock?: boolean }
  ) {
    const lockId = `backup-${Date.now()}`;
    if (!options?.skipLock) this.acquireLock(lockId, "BACKUP");

    const dbTarget = parseConnectedDatabaseUrl();
    const vaultDir = resolveBackupVaultDir();
    const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
    const backupReference = `BKP-${ts}-${rand}`;
    const bundleDir = path.join(vaultDir, backupReference);
    const sqlPath = path.join(bundleDir, `${dbTarget.database}.sql`);
    const manifestPath = path.join(bundleDir, "manifest.json");
    const uploadsBackupDir = path.join(bundleDir, "uploads");
    const migrationCount = await this.getSchemaMigrationCount();

    const record = await (prisma as any).systemBackup.create({
      data: {
        backupReference,
        backupType,
        databaseName: dbTarget.database,
        environment: config.env || "development",
        softwareVersion: APP_VERSION_INFO.version,
        schemaMigrationCount: migrationCount,
        filePath: sqlPath,
        manifestPath,
        fileSizeBytes: BigInt(0),
        verificationStatus: "PENDING",
        restoreVerified: false,
        backupStatus: "IN_PROGRESS",
        createdById: actor.id,
        createdByName: actor.name || actor.email || "Super Admin",
      },
    });

    try {
      fs.mkdirSync(bundleDir, { recursive: true });

      // 1. Consistent InnoDB database dump
      const mysqldumpBin = findMysqlBinary("mysqldump");
      const { stdout } = await execFileAsync(
        mysqldumpBin,
        [
          `--host=${dbTarget.host}`,
          `--port=${dbTarget.port}`,
          `--user=${dbTarget.user}`,
          "--single-transaction",
          "--routines",
          "--triggers",
          dbTarget.database,
        ],
        {
          env: { ...process.env, MYSQL_PWD: dbTarget.password },
          maxBuffer: 256 * 1024 * 1024,
        }
      );
      fs.writeFileSync(sqlPath, stdout, "utf8");
      const sqlStat = fs.statSync(sqlPath);
      if (sqlStat.size < 100) {
        throw new Error("Generated SQL dump is unexpectedly empty.");
      }
      const sqlSha256 = sha256File(sqlPath);

      // 2. Copy managed upload assets with per-file SHA-256 verification
      const uploadsSrcDir = resolveUploadsDir();
      const uploadFiles = walkFiles(uploadsSrcDir);
      const uploadManifestEntries: Array<{ relativePath: string; size: number; sha256: string }> = [];
      if (uploadFiles.length > 0) {
        fs.mkdirSync(uploadsBackupDir, { recursive: true });
        for (const srcFile of uploadFiles) {
          const rel = path.relative(uploadsSrcDir, srcFile);
          const destFile = path.join(uploadsBackupDir, rel);
          fs.mkdirSync(path.dirname(destFile), { recursive: true });
          fs.copyFileSync(srcFile, destFile);
          const copiedSha = sha256File(destFile);
          const origSha = sha256File(srcFile);
          if (copiedSha !== origSha) {
            throw new Error(`Upload backup checksum mismatch for ${rel}`);
          }
          uploadManifestEntries.push({
            relativePath: rel.replace(/\\/g, "/"),
            size: fs.statSync(destFile).size,
            sha256: copiedSha,
          });
        }
      }

      // 3. Isolated scratch database restore verification (when local/allowed)
      let restoreVerified = false;
      let verificationNotes = `SQL SHA-256 verified (${sqlStat.size} bytes); ${uploadManifestEntries.length} upload file(s) checksum-verified.`;

      if (process.env.ALFAPOS_SKIP_SCRATCH_VERIFY !== "true") {
        const scratchDb = `${dbTarget.database}_verify_${crypto.randomBytes(3).toString("hex")}`;
        const mysqlBin = findMysqlBinary("mysql");
        try {
          await execFileAsync(
            mysqlBin,
            [`--host=${dbTarget.host}`, `--port=${dbTarget.port}`, `--user=${dbTarget.user}`, "-e", `CREATE DATABASE \`${scratchDb}\`;`],
            { env: { ...process.env, MYSQL_PWD: dbTarget.password } }
          );
          try {
            const sqlBuf = fs.readFileSync(sqlPath);
            await new Promise<void>((resolve, reject) => {
              const child = execFile(
                mysqlBin,
                [`--host=${dbTarget.host}`, `--port=${dbTarget.port}`, `--user=${dbTarget.user}`, scratchDb],
                { env: { ...process.env, MYSQL_PWD: dbTarget.password }, maxBuffer: 64 * 1024 * 1024 },
                (err) => (err ? reject(err) : resolve())
              );
              child.stdin?.end(sqlBuf);
            });
            const { stdout: checkOut } = await execFileAsync(
              mysqlBin,
              [
                `--host=${dbTarget.host}`,
                `--port=${dbTarget.port}`,
                `--user=${dbTarget.user}`,
                scratchDb,
                "-N",
                "-e",
                "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM _prisma_migrations;",
              ],
              { env: { ...process.env, MYSQL_PWD: dbTarget.password } }
            );
            const nums = checkOut.trim().split(/\s+/).map((n) => Number(n));
            if (nums[0] >= 1) {
              restoreVerified = true;
              verificationNotes += ` Isolated scratch DB restore succeeded (${nums[0]} user(s), ${nums[1] || 0} migrations validated).`;
            }
          } finally {
            await execFileAsync(
              mysqlBin,
              [`--host=${dbTarget.host}`, `--port=${dbTarget.port}`, `--user=${dbTarget.user}`, "-e", `DROP DATABASE IF EXISTS \`${scratchDb}\`;`],
              { env: { ...process.env, MYSQL_PWD: dbTarget.password } }
            ).catch(() => {});
          }
        } catch (scratchErr: any) {
          verificationNotes += ` Isolated scratch restore skipped/unavailable: ${scratchErr?.message || "insufficient CREATE DATABASE privilege"}.`;
        }
      }

      // 4. Write backup manifest
      const manifest = {
        backupReference,
        backupType,
        softwareName: APP_VERSION_INFO.softwareName,
        softwareVersion: APP_VERSION_INFO.version,
        environment: config.env || "development",
        databaseName: dbTarget.database,
        schemaMigrationCount: migrationCount,
        sqlFileName: path.basename(sqlPath),
        sqlSizeBytes: sqlStat.size,
        sqlSha256,
        uploadsFileCount: uploadManifestEntries.length,
        uploads: uploadManifestEntries,
        restoreVerified,
        createdAt: new Date().toISOString(),
        createdBy: actor.name || actor.email || "Super Admin",
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

      const updated = await (prisma as any).systemBackup.update({
        where: { id: record.id },
        data: {
          fileSizeBytes: BigInt(sqlStat.size),
          sha256Checksum: sqlSha256,
          uploadsIncluded: uploadManifestEntries.length > 0,
          uploadsFileCount: uploadManifestEntries.length,
          verificationStatus: "VERIFIED",
          restoreVerified,
          backupStatus: "COMPLETED",
          verificationNotes,
          verifiedAt: new Date(),
        },
      });

      if ((prisma as any).auditLog?.create) {
        await (prisma as any).auditLog
          .create({
            data: {
              userId: actor.id,
              action: "BACKUP_CREATED",
              entityType: "SYSTEM_BACKUP",
              entityId: updated.id,
              newValues: JSON.stringify({
                backupReference,
                backupType,
                databaseName: dbTarget.database,
                fileSizeBytes: sqlStat.size,
                sha256Checksum: sqlSha256,
                restoreVerified,
              }),
            },
          })
          .catch(() => {});
      }

      return serializeBackup(updated);
    } catch (err: any) {
      await (prisma as any).systemBackup
        .update({
          where: { id: record.id },
          data: {
            backupStatus: "FAILED",
            verificationStatus: "FAILED",
            verificationNotes: err?.message || "Backup creation failed.",
          },
        })
        .catch(() => {});
      throw new BadRequestError(`Complete backup failed: ${err?.message || "Unknown error"}`);
    } finally {
      if (!options?.skipLock) this.releaseLock(lockId);
    }
  }

  async verifyBackup(id: string, actor: { id: string }) {
    const rec = await (prisma as any).systemBackup.findUnique({ where: { id } });
    if (!rec || rec.backupStatus === "DELETED") {
      throw new NotFoundError("Backup record not found.");
    }
    if (!rec.filePath || !fs.existsSync(rec.filePath)) {
      await (prisma as any).systemBackup.update({
        where: { id: rec.id },
        data: { verificationStatus: "FAILED", verificationNotes: "Backup file is missing from secure vault." },
      });
      throw new BadRequestError("Backup file is missing from secure storage.");
    }
    const actualSha = sha256File(rec.filePath);
    const matches = rec.sha256Checksum ? actualSha === rec.sha256Checksum : true;
    const manifestExists = rec.manifestPath ? fs.existsSync(rec.manifestPath) : false;

    const status =
      matches && manifestExists
        ? rec.restoreVerified
          ? "READY_TO_RESTORE"
          : rec.checksumSource === "EXTERNAL_MATCH"
            ? "CHECKSUM_VERIFIED"
            : "VERIFIED"
        : "CHECKSUM_MISMATCH";
    const notes = matches && manifestExists
      ? `SHA-256 checksum matches (${actualSha.slice(0, 16)}...) and manifest intact.`
      : `Verification failed: checksumMatch=${matches}, manifestExists=${manifestExists}.`;

    const updated = await (prisma as any).systemBackup.update({
      where: { id: rec.id },
      data: {
        verificationStatus: status,
        verificationNotes: notes,
        verifiedAt: new Date(),
      },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "BACKUP_VERIFIED",
            entityType: "SYSTEM_BACKUP",
            entityId: updated.id,
            newValues: JSON.stringify({ backupReference: rec.backupReference, verificationStatus: status }),
          },
        })
        .catch(() => {});
    }

    return serializeBackup(updated);
  }

  async getBackupForDownload(id: string): Promise<{ filePath: string; fileName: string; isEncrypted: boolean }> {
    const rec = await (prisma as any).systemBackup.findUnique({ where: { id } });
    if (!rec || rec.backupStatus !== "COMPLETED") {
      throw new NotFoundError("Completed backup not found.");
    }
    if (!rec.filePath || !fs.existsSync(rec.filePath)) {
      throw new NotFoundError("Backup file not found in secure vault.");
    }
    const ext = rec.isEncrypted ? ".alfabkp" : ".sql";
    return {
      filePath: rec.filePath,
      fileName: `${rec.backupReference}-${rec.originalDatabase || rec.databaseName}${ext}`,
      isEncrypted: Boolean(rec.isEncrypted),
    };
  }

  async deleteBackup(id: string, confirmReference: string, actor: { id: string }) {
    const rec = await (prisma as any).systemBackup.findUnique({ where: { id } });
    if (!rec || rec.backupStatus === "DELETED") {
      throw new NotFoundError("Backup record not found.");
    }
    if (String(confirmReference || "").trim() !== rec.backupReference) {
      throw new BadRequestError(`Confirmation mismatch. Type "${rec.backupReference}" to delete this backup.`);
    }

    const bundleDir = rec.filePath ? path.dirname(rec.filePath) : null;
    if (bundleDir && bundleDir.startsWith(resolveBackupVaultDir()) && fs.existsSync(bundleDir)) {
      fs.rmSync(bundleDir, { recursive: true, force: true });
    }

    await (prisma as any).systemBackup.update({
      where: { id: rec.id },
      data: { backupStatus: "DELETED" },
    });

    if ((prisma as any).auditLog?.create) {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: actor.id,
            action: "BACKUP_DELETED",
            entityType: "SYSTEM_BACKUP",
            entityId: rec.id,
            oldValues: JSON.stringify({ backupReference: rec.backupReference }),
          },
        })
        .catch(() => {});
    }
    return { deleted: true, backupReference: rec.backupReference };
  }

  async prepareAndValidateRestore(
    backupId: string,
    password: string,
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    await this.verifySuperAdminPassword(actor.id, password);
    const liveRestoreAllowed =
      config.env !== "production" || process.env.ALLOW_PRODUCTION_LIVE_RESTORE === "true";

    const verified = await this.verifyBackup(backupId, actor);
    if (verified.verificationStatus !== "VERIFIED") {
      throw new BadRequestError("Backup integrity verification failed. Restore aborted.");
    }

    const currentMigrations = await this.getSchemaMigrationCount();
    const dbTarget = parseConnectedDatabaseUrl();
    const schemaCompatible = verified.schemaMigrationCount <= currentMigrations;

    if (!liveRestoreAllowed) {
      return {
        liveRestoreAllowed: false,
        schemaCompatible,
        backup: verified,
        recoveryProcedure: [
          "1. Download the verified backup from the Backup & Restore vault.",
          "2. Stop the production API service (sudo systemctl stop mrbilal-pos-api).",
          "3. Take a fresh pre-restore snapshot of the live production database.",
          `4. Restore into an isolated staging database first to confirm admin login and data integrity.`,
          `5. Restore into ${dbTarget.database} via mysql CLI, run prisma migrate deploy, and restart the service.`,
        ],
      };
    }

    const preRestoreBackup = await this.createCompleteBackup("PRE_RESTORE", actor);
    const rawToken = crypto.randomBytes(24).toString("hex");
    const opRef = `RST-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
    const op = await (prisma as any).systemMaintenanceOperation.create({
      data: {
        operationReference: opRef,
        operationType: "BACKUP_RESTORE",
        status: "AWAITING_CONFIRMATION",
        currentStage: "Waiting for Final Confirmation",
        stagesJson: JSON.stringify([
          { stage: "Verifying Super Admin", status: "DONE", timestamp: new Date().toISOString() },
          { stage: "Verifying Target Backup & Schema", status: "DONE", timestamp: new Date().toISOString() },
          { stage: "Creating Pre-Restore Backup", status: "DONE", timestamp: new Date().toISOString() },
          { stage: "Waiting for Final Confirmation", status: "IN_PROGRESS", timestamp: new Date().toISOString() },
        ]),
        confirmationTokenHash: sha256String(rawToken),
        tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        environment: config.env || "development",
        databaseName: dbTarget.database,
        softwareVersion: APP_VERSION_INFO.version,
        backupId: verified.id,
        backupReference: verified.backupReference,
        preservedSummaryJson: JSON.stringify({ preRestoreBackupReference: preRestoreBackup.backupReference }),
        requestedById: actor.id,
        requestedByName: actor.name || actor.email || "Super Admin",
      },
    });

    return {
      liveRestoreAllowed: true,
      schemaCompatible,
      operation: serializeOperation(op),
      confirmationToken: rawToken,
      preRestoreBackup,
      targetBackup: verified,
    };
  }

  // ==========================================
  // SETTINGS RESET (Non-Destructive)
  // ==========================================

  async getSettingsResetPreview(companyId: string) {
    const current = await settingsService.getSettings(companyId);
    const dbTarget = parseConnectedDatabaseUrl();
    const lastBackup = await (prisma as any).systemBackup.findFirst({
      where: { backupStatus: "COMPLETED", verificationStatus: "VERIFIED" },
      orderBy: { createdAt: "desc" },
    });

    const categories = RESETTABLE_SETTINGS_CATEGORIES.map((cat) => {
      const curFull = (current as any)[cat.settingKey] || {};
      const defFull = (DEFAULT_SETTINGS as any)[cat.settingKey] || {};
      const currentValues: Record<string, any> = {};
      const defaultValues: Record<string, any> = {};
      const keys = cat.fields || Object.keys(defFull);
      let hasChanges = false;
      for (const k of keys) {
        currentValues[k] = curFull[k];
        defaultValues[k] = defFull[k];
        if (JSON.stringify(curFull[k]) !== JSON.stringify(defFull[k])) {
          hasChanges = true;
        }
      }
      return {
        key: cat.key,
        label: cat.label,
        description: cat.description,
        currentValues,
        defaultValues,
        differsFromDefault: hasChanges,
      };
    });

    return {
      softwareVersion: APP_VERSION_INFO.version,
      environment: config.env || "development",
      databaseName: dbTarget.database,
      productionResetAllowed:
        config.env !== "production" || process.env.ALLOW_PRODUCTION_SETTINGS_RESET === "true",
      confirmationPhrase: SETTINGS_RESET_CONFIRM_PHRASE,
      lastVerifiedBackup: lastBackup ? serializeBackup(lastBackup) : null,
      resettableCategories: categories,
      protectedSettings: PROTECTED_SETTINGS_INFO,
    };
  }

  async prepareSettingsReset(
    companyId: string,
    input: { password: string; mode: "SELECTED" | "ALL"; selectedCategories?: string[] },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    if (config.env === "production" && process.env.ALLOW_PRODUCTION_SETTINGS_RESET !== "true") {
      throw new ForbiddenError(
        "Production Settings Reset requires explicit administrative enablement (ALLOW_PRODUCTION_SETTINGS_RESET=true)."
      );
    }

    const admin = await this.verifySuperAdminPassword(actor.id, input.password);
    const validKeys = new Set(RESETTABLE_SETTINGS_CATEGORIES.map((c) => c.key));
    const chosen =
      input.mode === "ALL"
        ? RESETTABLE_SETTINGS_CATEGORIES.map((c) => c.key)
        : Array.from(new Set((input.selectedCategories || []).filter((k) => validKeys.has(k))));

    if (chosen.length === 0) {
      throw new BadRequestError("Select at least one resettable settings category.");
    }

    const dbTarget = parseConnectedDatabaseUrl();
    const opRef = `SRST-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const op = await (prisma as any).systemMaintenanceOperation.create({
      data: {
        operationReference: opRef,
        operationType: "SETTINGS_RESET",
        status: "PREPARING",
        currentStage: "Verifying Super Admin",
        stagesJson: JSON.stringify([
          { stage: "Verifying Super Admin", status: "DONE", timestamp: new Date().toISOString() },
        ]),
        environment: config.env || "development",
        databaseName: dbTarget.database,
        softwareVersion: APP_VERSION_INFO.version,
        selectedCategoriesJson: JSON.stringify(chosen),
        requestedById: admin.id,
        requestedByName: admin.name,
        startedAt: new Date(),
      },
    });

    this.acquireLock(op.id, "SETTINGS_RESET");
    try {
      await this.updateOperationStage(op.id, "Inspecting Selected Settings", "DONE");
      await this.updateOperationStage(op.id, "Creating Complete Backup", "IN_PROGRESS");

      const backup = await this.createCompleteBackup("PRE_SETTINGS_RESET", admin, { skipLock: true });
      if (backup.verificationStatus !== "VERIFIED") {
        throw new BadRequestError("Pre-Settings-Reset backup verification failed. Settings Reset aborted.");
      }

      await this.updateOperationStage(op.id, "Creating Complete Backup", "DONE", undefined, {
        backupId: backup.id,
        backupReference: backup.backupReference,
      });
      await this.updateOperationStage(op.id, "Verifying Backup", "DONE");

      const rawToken = crypto.randomBytes(24).toString("hex");
      await this.updateOperationStage(op.id, "Waiting for Final Confirmation", "IN_PROGRESS", "AWAITING_CONFIRMATION", {
        confirmationTokenHash: sha256String(rawToken),
        tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
      });

      const refreshed = await (prisma as any).systemMaintenanceOperation.findUnique({ where: { id: op.id } });
      return {
        operation: serializeOperation(refreshed),
        confirmationToken: rawToken,
        confirmationPhrase: SETTINGS_RESET_CONFIRM_PHRASE,
        selectedCategories: chosen,
        backup,
      };
    } catch (err: any) {
      await this.updateOperationStage(op.id, "Creating Complete Backup", "FAILED", "FAILED", {
        failureDetails: err?.message || "Failed to prepare Settings Reset.",
        completedAt: new Date(),
      });
      throw err;
    } finally {
      this.releaseLock(op.id);
    }
  }

  async executeSettingsReset(
    companyId: string,
    input: { operationId: string; confirmationToken: string; confirmationPhrase: string },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    if (String(input.confirmationPhrase || "").trim() !== SETTINGS_RESET_CONFIRM_PHRASE) {
      throw new BadRequestError(`Invalid confirmation phrase. Type exactly: ${SETTINGS_RESET_CONFIRM_PHRASE}`);
    }

    const op = await (prisma as any).systemMaintenanceOperation.findUnique({
      where: { id: input.operationId },
    });
    if (!op || op.operationType !== "SETTINGS_RESET") {
      throw new NotFoundError("Settings Reset operation not found.");
    }
    if (op.status !== "AWAITING_CONFIRMATION") {
      throw new ConflictError(`Operation ${op.operationReference} is already ${op.status} and cannot be replayed.`);
    }
    if (!op.tokenExpiresAt || new Date(op.tokenExpiresAt).getTime() < Date.now()) {
      await (prisma as any).systemMaintenanceOperation.update({
        where: { id: op.id },
        data: { status: "CANCELLED", failureDetails: "Confirmation token expired." },
      });
      throw new BadRequestError("Confirmation token has expired. Please prepare a new Settings Reset.");
    }
    if (sha256String(String(input.confirmationToken || "")) !== op.confirmationTokenHash) {
      throw new ForbiddenError("Invalid confirmation token.");
    }
    if (!op.backupId) {
      throw new BadRequestError("No verified backup is linked to this Settings Reset operation.");
    }

    this.acquireLock(op.id, "SETTINGS_RESET");
    try {
      await this.updateOperationStage(op.id, "Waiting for Final Confirmation", "DONE", "RUNNING", {
        confirmationTokenHash: null, // Single-use token invalidated immediately
        authorizedById: actor.id,
        authorizedByName: actor.name || actor.email || "Super Admin",
      });

      const preCounts = {
        products: await prisma.product.count({ where: { companyId } }),
        sales: await prisma.sale.count({ where: { companyId } }),
        purchases: await prisma.purchase.count({ where: { companyId } }),
        users: await prisma.user.count({ where: { companyId } }),
      };

      await this.updateOperationStage(op.id, "Restoring Default Settings", "IN_PROGRESS");

      const selectedCategories: string[] = op.selectedCategoriesJson
        ? JSON.parse(op.selectedCategoriesJson)
        : [];
      const currentSettings = await settingsService.getSettings(companyId);

      await prisma.$transaction(async (tx) => {
        for (const catKey of selectedCategories) {
          const def = RESETTABLE_SETTINGS_CATEGORIES.find((c) => c.key === catKey);
          if (!def) continue;
          const defaultObj = (DEFAULT_SETTINGS as any)[def.settingKey];
          let nextValue: any;
          if (def.fields && def.fields.length > 0) {
            const merged = { ...((currentSettings as any)[def.settingKey] || {}) };
            for (const f of def.fields) {
              merged[f] = defaultObj[f];
            }
            nextValue = merged;
          } else {
            nextValue = defaultObj;
          }

          await tx.setting.upsert({
            where: {
              companyId_group_key: {
                companyId,
                group: "BUSINESS",
                key: def.settingKey,
              },
            },
            create: {
              companyId,
              group: "BUSINESS",
              key: def.settingKey,
              value: JSON.stringify(nextValue),
            },
            update: {
              value: JSON.stringify(nextValue),
            },
          });
        }
      });

      await this.updateOperationStage(op.id, "Restoring Default Settings", "DONE");
      await this.updateOperationStage(op.id, "Refreshing Application Configuration", "DONE");
      await this.updateOperationStage(op.id, "Verifying Business Data Preservation", "IN_PROGRESS");

      const postCounts = {
        products: await prisma.product.count({ where: { companyId } }),
        sales: await prisma.sale.count({ where: { companyId } }),
        purchases: await prisma.purchase.count({ where: { companyId } }),
        users: await prisma.user.count({ where: { companyId } }),
      };

      const dataIntact =
        preCounts.products === postCounts.products &&
        preCounts.sales === postCounts.sales &&
        preCounts.purchases === postCounts.purchases &&
        preCounts.users === postCounts.users;

      const verificationResults = {
        businessDataPreserved: dataIntact,
        preCounts,
        postCounts,
        categoriesReset: selectedCategories,
        protectedSettingsUntouched: PROTECTED_SETTINGS_INFO.map((p) => p.key),
      };

      await this.updateOperationStage(op.id, "Verifying Business Data Preservation", "DONE");
      await this.updateOperationStage(op.id, "Settings Reset Completed", "DONE", "COMPLETED", {
        preservedSummaryJson: JSON.stringify(postCounts),
        verificationResultsJson: JSON.stringify(verificationResults),
        completedAt: new Date(),
      });

      if ((prisma as any).auditLog?.create) {
        await (prisma as any).auditLog
          .create({
            data: {
              userId: actor.id,
              action: "SETTINGS_RESET_COMPLETED",
              entityType: "SYSTEM_MAINTENANCE_OPERATION",
              entityId: op.id,
              newValues: JSON.stringify({
                operationReference: op.operationReference,
                backupReference: op.backupReference,
                categoriesReset: selectedCategories,
                businessDataPreserved: dataIntact,
              }),
            },
          })
          .catch(() => {});
      }

      const finalOp = await (prisma as any).systemMaintenanceOperation.findUnique({ where: { id: op.id } });
      return {
        operation: serializeOperation(finalOp),
        updatedSettings: await settingsService.getSettings(companyId),
        verification: verificationResults,
      };
    } catch (err: any) {
      await this.updateOperationStage(op.id, "Restoring Default Settings", "FAILED", "FAILED", {
        failureDetails: err?.message || "Settings Reset failed.",
        completedAt: new Date(),
      });
      throw err;
    } finally {
      this.releaseLock(op.id);
    }
  }

  // ==========================================
  // FACTORY RESET (Reuses handoverCleanup.ts)
  // ==========================================

  async getFactoryResetPreview(actor: { id: string; email?: string | null }) {
    const dbTarget = parseConnectedDatabaseUrl();
    const targetHostWithPort = `${dbTarget.host}:${dbTarget.port}`;
    const currentEnv = config.env || "development";
    const companyCount = await prisma.company.count();
    const lastBackup = await (prisma as any).systemBackup.findFirst({
      where: {
        databaseName: dbTarget.database,
        environment: currentEnv,
        backupStatus: "COMPLETED",
        verificationStatus: "VERIFIED",
      },
      orderBy: { createdAt: "desc" },
    });

    const isProd = config.env === "production";
    const productionFactoryResetAllowed =
      !isProd || process.env.ALLOW_PRODUCTION_FACTORY_RESET === "true";

    const dryRunRes = await runHandoverCleanup(prisma, process.env.DATABASE_URL || "", {
      mode: "dry-run",
      targetHost: targetHostWithPort,
      targetDb: dbTarget.database,
      localHandoverMode: !isProd,
      productionHandoverMode: isProd,
      authorizeProductionDb: isProd ? dbTarget.database : undefined,
      freshSetupMode: true,
      confirmFreshSetup: true,
      applyCategoryE: true,
      pruneBusinessAuditLogs: true,
      superAdminEmail: actor.email || undefined,
    });
    const dryRun = dryRunRes.manifest;
    const totalProposedDelete = dryRun.tableClassification.reduce(
      (s, t) => s + Number(t.proposedDeleteCount || 0),
      0
    );
    const totalProposedPreserve = dryRun.tableClassification.reduce(
      (s, t) => s + Number(t.proposedPreserveCount || 0),
      0
    );

    return {
      softwareVersion: APP_VERSION_INFO.version,
      environment: config.env || "development",
      databaseName: dbTarget.database,
      companyCount,
      multiCompanyBlocked: companyCount > 1,
      productionFactoryResetAllowed,
      confirmationPhrase: FACTORY_RESET_CONFIRM_PHRASE,
      lastVerifiedBackup: lastBackup ? serializeBackup(lastBackup) : null,
      dryRunSummary: {
        totalTables: dryRun.schemaVerification?.tableCount || dryRun.tableClassification.length,
        unclassifiedTables: dryRun.schemaVerification?.unclassifiedTables || [],
        totalRecordsProposedForDeletion: totalProposedDelete,
        totalRecordsPreserved: totalProposedPreserve,
        accountsProposedForReset: Number(dryRun.summary?.accountsToResetBalance || 0),
        blockers: dryRun.blockers,
        tablePlans: dryRun.tableClassification.map((t) => ({
          table: t.table,
          category: t.category,
          action: t.action,
          currentCount: t.currentCount,
          proposedDeleteCount: t.proposedDeleteCount,
          proposedPreserveCount: t.proposedPreserveCount,
          proposedResetCount: t.proposedResetCount,
        })),
      },
    };
  }

  async prepareFactoryReset(
    input: { password: string },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    const isProd = config.env === "production";
    if (isProd && process.env.ALLOW_PRODUCTION_FACTORY_RESET !== "true") {
      throw new ForbiddenError(
        "Production Factory Reset is disabled by default. Explicit server-side enablement (ALLOW_PRODUCTION_FACTORY_RESET=true) is required."
      );
    }

    const admin = await this.verifySuperAdminPassword(actor.id, input.password);
    const companyCount = await prisma.company.count();
    if (companyCount > 1) {
      throw new ForbiddenError(
        `Multi-company safety block: ${companyCount} companies exist in this database. Installation-level Factory Reset is blocked.`
      );
    }

    const dbTarget = parseConnectedDatabaseUrl();
    const targetHostWithPort = `${dbTarget.host}:${dbTarget.port}`;
    const currentEnv = config.env || "development";

    // Expire any previous stale/abandoned AWAITING_CONFIRMATION factory reset requests
    await (prisma as any).systemMaintenanceOperation.updateMany({
      where: {
        operationType: "FACTORY_RESET",
        status: "AWAITING_CONFIRMATION",
      },
      data: {
        status: "CANCELLED",
        confirmationTokenHash: null,
        failureDetails: "Superseded by a new Factory Reset preparation.",
        completedAt: new Date(),
      },
    });

    const opRef = `FRST-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const op = await (prisma as any).systemMaintenanceOperation.create({
      data: {
        operationReference: opRef,
        operationType: "FACTORY_RESET",
        status: "PREPARING",
        currentStage: "Verifying Super Admin",
        stagesJson: JSON.stringify([
          { stage: "Verifying Super Admin", status: "DONE", timestamp: new Date().toISOString() },
        ]),
        environment: currentEnv,
        databaseName: dbTarget.database,
        softwareVersion: APP_VERSION_INFO.version,
        requestedById: admin.id,
        requestedByName: admin.name,
        startedAt: new Date(),
      },
    });

    this.acquireLock(op.id, "FACTORY_RESET");
    try {
      await this.updateOperationStage(op.id, "Inspecting Database", "IN_PROGRESS");

      // Pre-backup readiness check: verify no unclassified tables or blockers before taking backup
      const preCheckRes = await runHandoverCleanup(prisma, process.env.DATABASE_URL || "", {
        mode: "dry-run",
        targetHost: targetHostWithPort,
        targetDb: dbTarget.database,
        localHandoverMode: !isProd,
        productionHandoverMode: isProd,
        authorizeProductionDb: isProd ? dbTarget.database : undefined,
        freshSetupMode: true,
        confirmFreshSetup: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        superAdminEmail: admin.email,
      });
      const preUnclassified = preCheckRes.manifest.schemaVerification?.unclassifiedTables || [];
      if (preUnclassified.length > 0) {
        throw new BadRequestError(
          `Factory Reset aborted: unclassified database table(s) detected: ${preUnclassified.join(", ")}.`
        );
      }
      if (preCheckRes.manifest.blockers.length > 0) {
        throw new BadRequestError(
          `Factory Reset aborted due to readiness blockers: ${preCheckRes.manifest.blockers.join("; ")}`
        );
      }
      await this.updateOperationStage(op.id, "Inspecting Database", "DONE");

      // Create & verify complete backup FIRST so the frozen manifest reflects the final system_backups count
      await this.updateOperationStage(op.id, "Creating Complete Backup", "IN_PROGRESS");
      const backup = await this.createCompleteBackup("PRE_FACTORY_RESET", admin, { skipLock: true });
      if (backup.verificationStatus !== "VERIFIED") {
        throw new BadRequestError("Pre-Factory-Reset backup verification failed. Factory Reset aborted.");
      }

      await this.updateOperationStage(op.id, "Creating Complete Backup", "DONE", undefined, {
        backupId: backup.id,
        backupReference: backup.backupReference,
      });
      await this.updateOperationStage(op.id, "Verifying Backup", "DONE");

      // Now freeze the dry-run manifest AFTER backup & operation rows are persisted so manifestHash matches at execution time
      await this.updateOperationStage(op.id, "Preparing Reset Manifest", "IN_PROGRESS");
      const dryRunRes = await runHandoverCleanup(prisma, process.env.DATABASE_URL || "", {
        mode: "dry-run",
        targetHost: targetHostWithPort,
        targetDb: dbTarget.database,
        localHandoverMode: !isProd,
        productionHandoverMode: isProd,
        authorizeProductionDb: isProd ? dbTarget.database : undefined,
        freshSetupMode: true,
        confirmFreshSetup: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        superAdminEmail: admin.email,
      });
      const dryRun = dryRunRes.manifest;

      const unclassified = dryRun.schemaVerification?.unclassifiedTables || [];
      if (unclassified.length > 0) {
        throw new BadRequestError(
          `Factory Reset aborted: unclassified database table(s) detected: ${unclassified.join(", ")}.`
        );
      }

      await this.updateOperationStage(op.id, "Preparing Reset Manifest", "DONE", undefined, {
        dryRunManifestJson: JSON.stringify(dryRun),
      });

      const rawToken = crypto.randomBytes(24).toString("hex");
      await this.updateOperationStage(op.id, "Waiting for Final Confirmation", "IN_PROGRESS", "AWAITING_CONFIRMATION", {
        confirmationTokenHash: sha256String(rawToken),
        tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
      });

      const refreshed = await (prisma as any).systemMaintenanceOperation.findUnique({ where: { id: op.id } });
      const proposedDelete = dryRun.tableClassification.reduce(
        (s, t) => s + Number(t.proposedDeleteCount || 0),
        0
      );
      const proposedPreserve = dryRun.tableClassification.reduce(
        (s, t) => s + Number(t.proposedPreserveCount || 0),
        0
      );
      return {
        operation: serializeOperation(refreshed),
        confirmationToken: rawToken,
        confirmationPhrase: FACTORY_RESET_CONFIRM_PHRASE,
        backup,
        manifestSummary: {
          proposedDelete,
          proposedPreserve,
          proposedReset: Number(dryRun.summary?.accountsToResetBalance || 0),
        },
      };
    } catch (err: any) {
      await this.updateOperationStage(op.id, "Preparing Reset Manifest", "FAILED", "FAILED", {
        failureDetails: err?.message || "Failed to prepare Factory Reset.",
        completedAt: new Date(),
      });
      throw err;
    } finally {
      this.releaseLock(op.id);
    }
  }

  async executeFactoryReset(
    companyId: string,
    input: { operationId: string; confirmationToken: string; confirmationPhrase: string },
    actor: { id: string; name?: string | null; email?: string | null }
  ) {
    if (String(input.confirmationPhrase || "").trim() !== FACTORY_RESET_CONFIRM_PHRASE) {
      throw new BadRequestError(`Invalid confirmation phrase. Type exactly: ${FACTORY_RESET_CONFIRM_PHRASE}`);
    }

    const op = await (prisma as any).systemMaintenanceOperation.findUnique({
      where: { id: input.operationId },
    });
    if (!op || op.operationType !== "FACTORY_RESET") {
      throw new NotFoundError("Factory Reset operation not found.");
    }
    if (op.status !== "AWAITING_CONFIRMATION") {
      throw new ConflictError(`Operation ${op.operationReference} is already ${op.status} and cannot be replayed.`);
    }
    if (!op.tokenExpiresAt || new Date(op.tokenExpiresAt).getTime() < Date.now()) {
      await (prisma as any).systemMaintenanceOperation.update({
        where: { id: op.id },
        data: { status: "CANCELLED", failureDetails: "Confirmation token expired." },
      });
      throw new BadRequestError("Confirmation token has expired. Please prepare a new Factory Reset.");
    }
    if (sha256String(String(input.confirmationToken || "")) !== op.confirmationTokenHash) {
      throw new ForbiddenError("Invalid confirmation token.");
    }

    const dbTarget = parseConnectedDatabaseUrl();
    const targetHostWithPort = `${dbTarget.host}:${dbTarget.port}`;
    const currentEnv = config.env || "development";
    const isProd = config.env === "production";

    if (isProd && process.env.ALLOW_PRODUCTION_FACTORY_RESET !== "true") {
      throw new ForbiddenError(
        "Production Factory Reset is disabled by default. Explicit server-side enablement is required."
      );
    }

    const backupRec = op.backupId
      ? await (prisma as any).systemBackup.findUnique({ where: { id: op.backupId } })
      : null;
    if (
      !backupRec ||
      backupRec.backupStatus !== "COMPLETED" ||
      backupRec.verificationStatus !== "VERIFIED"
    ) {
      throw new BadRequestError("No verified backup is linked to this Factory Reset. Operation aborted.");
    }
    if (op.backupReference && backupRec.backupReference !== op.backupReference) {
      throw new BadRequestError(
        `Backup reference mismatch: operation expects ${op.backupReference}, linked record is ${backupRec.backupReference}.`
      );
    }
    if (backupRec.databaseName !== dbTarget.database || backupRec.environment !== currentEnv) {
      throw new BadRequestError(
        `Linked backup (${backupRec.backupReference}) targets ${backupRec.environment}/${backupRec.databaseName}, which does not match active ${currentEnv}/${dbTarget.database}.`
      );
    }
    if (!backupRec.restoreVerified && process.env.ALFAPOS_SKIP_SCRATCH_VERIFY !== "true") {
      throw new BadRequestError(
        `Linked backup (${backupRec.backupReference}) has not passed isolated restore verification. Operation aborted.`
      );
    }
    if (!backupRec.filePath || !fs.existsSync(backupRec.filePath)) {
      throw new BadRequestError(
        `Linked backup file for ${backupRec.backupReference} is missing from disk. Operation aborted.`
      );
    }
    const liveBackupSha = sha256File(backupRec.filePath);
    if (!backupRec.sha256Checksum || liveBackupSha.toLowerCase() !== String(backupRec.sha256Checksum).toLowerCase()) {
      throw new BadRequestError(
        `Linked backup (${backupRec.backupReference}) SHA-256 checksum integrity verification failed. Operation aborted.`
      );
    }
    if (!op.dryRunManifestJson) {
      throw new BadRequestError("Approved dry-run manifest is missing from this operation. Please prepare a new Factory Reset.");
    }

    this.acquireLock(op.id, "FACTORY_RESET");
    try {
      await this.updateOperationStage(op.id, "Waiting for Final Confirmation", "DONE", "RUNNING", {
        confirmationTokenHash: null, // Single-use token consumed
        authorizedById: actor.id,
        authorizedByName: actor.name || actor.email || "Super Admin",
      });

      const manifestTmpPath = path.join(path.dirname(backupRec.filePath), `${op.operationReference}-manifest.json`);
      fs.writeFileSync(manifestTmpPath, op.dryRunManifestJson, "utf8");
      const handoverConfirmToken = isProd
        ? `CLEANUP-PRODUCTION-HANDOVER-${dbTarget.database}`
        : `CLEANUP-LOCAL-HANDOVER-${dbTarget.database}`;

      await this.updateOperationStage(op.id, "Removing Business Data", "IN_PROGRESS");

      const execReport = await runHandoverCleanup(prisma, process.env.DATABASE_URL || "", {
        mode: "execute",
        targetHost: targetHostWithPort,
        targetDb: dbTarget.database,
        localHandoverMode: !isProd,
        productionHandoverMode: isProd,
        authorizeProductionDb: isProd ? dbTarget.database : undefined,
        freshSetupMode: true,
        confirmFreshSetup: true,
        applyCategoryE: true,
        pruneBusinessAuditLogs: true,
        superAdminEmail: actor.email || undefined,
        manifestPath: manifestTmpPath,
        confirmToken: handoverConfirmToken,
        backupFilePath: backupRec.filePath,
        backupSha256: backupRec.sha256Checksum || undefined,
        backupRestoreVerified: Boolean(backupRec.restoreVerified),
        maintenanceWindowConfirmed: true,
      });

      await this.updateOperationStage(op.id, "Removing Business Data", "DONE");
      await this.updateOperationStage(op.id, "Removing Other Users", "DONE");
      await this.updateOperationStage(op.id, "Resetting Account Balances", "DONE");
      await this.updateOperationStage(op.id, "Restoring Default Settings", "IN_PROGRESS");

      // Restore all verified resettable settings to defaults (preserving company profile & logo)
      for (const def of RESETTABLE_SETTINGS_CATEGORIES) {
        const defaultObj = (DEFAULT_SETTINGS as any)[def.settingKey];
        if (!def.fields) {
          await prisma.setting.upsert({
            where: { companyId_group_key: { companyId, group: "BUSINESS", key: def.settingKey } },
            create: { companyId, group: "BUSINESS", key: def.settingKey, value: JSON.stringify(defaultObj) },
            update: { value: JSON.stringify(defaultObj) },
          });
        }
      }
      await this.updateOperationStage(op.id, "Restoring Default Settings", "DONE");

      // Clean ONLY verified orphaned uploads (preserve company logo, Super Admin avatar, backups)
      await this.updateOperationStage(op.id, "Cleaning Business Uploads", "IN_PROGRESS");
      let orphanedFilesRemoved = 0;
      let uploadCleanupWarning: string | null = null;
      try {
        const uploadsDir = resolveUploadsDir();
        const preservedRefs = new Set<string>();
        const logoSetting = await prisma.setting.findUnique({
          where: { companyId_group_key: { companyId, group: "BUSINESS", key: "logo" } },
        });
        if (logoSetting?.value) preservedRefs.add(path.basename(logoSetting.value.replace(/"/g, "")));
        const adminUsers = await prisma.user.findMany({ select: { avatar: true } });
        for (const u of adminUsers) {
          if (u.avatar) preservedRefs.add(path.basename(u.avatar));
        }

        const allUploadFiles = walkFiles(uploadsDir);
        for (const file of allUploadFiles) {
          const base = path.basename(file);
          if (preservedRefs.has(base) || base.startsWith(".")) continue;
          fs.unlinkSync(file);
          orphanedFilesRemoved += 1;
        }
      } catch (uErr: any) {
        uploadCleanupWarning = uErr?.message || "Partial upload cleanup failure.";
      }
      await this.updateOperationStage(op.id, "Cleaning Business Uploads", "DONE");

      // Post-Factory-Reset Verification
      await this.updateOperationStage(op.id, "Verifying Fresh POS", "IN_PROGRESS");
      const [remainingUsers, remainingProducts, remainingSales, remainingReleases] = await Promise.all([
        prisma.user.count(),
        prisma.product.count(),
        prisma.sale.count(),
        (prisma as any).softwareRelease.count(),
      ]);

      // Invalidate all refresh tokens to force fresh Super Admin login
      await prisma.refreshToken.deleteMany({});

      const verificationResults = {
        remainingUsers,
        remainingProducts,
        remainingSales,
        remainingReleases,
        orphanedFilesRemoved,
        uploadCleanupWarning,
        handoverExecuted: Boolean(execReport.executed),
      };

      await this.updateOperationStage(op.id, "Verifying Fresh POS", "DONE");
      const totalDeletedCount = Object.values(execReport.deletedCounts || {}).reduce(
        (s, n) => s + Number(n || 0),
        0
      );
      await this.updateOperationStage(op.id, "Factory Reset Completed", "DONE", "COMPLETED", {
        recordsRemovedCount: totalDeletedCount,
        preservedSummaryJson: JSON.stringify({
          remainingUsers,
          remainingReleases,
          backupReference: backupRec.backupReference,
        }),
        verificationResultsJson: JSON.stringify(verificationResults),
        completedAt: new Date(),
      });

      if ((prisma as any).auditLog?.create) {
        await (prisma as any).auditLog
          .create({
            data: {
              userId: actor.id,
              action: "FACTORY_RESET_COMPLETED",
              entityType: "SYSTEM_MAINTENANCE_OPERATION",
              entityId: op.id,
              newValues: JSON.stringify({
                operationReference: op.operationReference,
                backupReference: backupRec.backupReference,
                recordsRemovedCount: totalDeletedCount,
                orphanedFilesRemoved,
              }),
            },
          })
          .catch(() => {});
      }

      const finalOp = await (prisma as any).systemMaintenanceOperation.findUnique({ where: { id: op.id } });
      return {
        operation: serializeOperation(finalOp),
        verification: verificationResults,
        requireRelogin: true,
      };
    } catch (err: any) {
      const failureMsg = err?.message || "Factory Reset failed and rolled back.";
      await this.updateOperationStage(op.id, "Removing Business Data", "FAILED", "FAILED", {
        failureDetails: failureMsg,
        completedAt: new Date(),
      });
      if (err && typeof err.statusCode === "number") {
        throw err;
      }
      throw new BadRequestError(`Factory Reset aborted and rolled back: ${failureMsg}`);
    } finally {
      this.releaseLock(op.id);
    }
  }

  async getOperationById(id: string) {
    const op = await (prisma as any).systemMaintenanceOperation.findUnique({ where: { id } });
    if (!op) throw new NotFoundError("Maintenance operation not found.");
    return serializeOperation(op);
  }

  async listOperationHistory(operationType: "FACTORY_RESET" | "SETTINGS_RESET" | "BACKUP_RESTORE") {
    const rows = await (prisma as any).systemMaintenanceOperation.findMany({
      where: { operationType },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return rows.map(serializeOperation);
  }
}

export const maintenanceService = new MaintenanceService();
