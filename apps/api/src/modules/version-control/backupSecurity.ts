import crypto from "crypto";
import fs from "fs";
import zlib from "zlib";
import { config } from "../../config";
import { BadRequestError } from "../../utils/errors";

export const NATIVE_ENCRYPTED_MAGIC = Buffer.from("ALFAPOSENC1\n", "utf8");
export const MAX_BACKUP_UPLOAD_BYTES = Number(process.env.ALFAPOS_MAX_BACKUP_UPLOAD_MB || 250) * 1024 * 1024;
export const MAX_DECOMPRESSED_SQL_BYTES = Number(process.env.ALFAPOS_MAX_DECOMPRESSED_SQL_MB || 1024) * 1024 * 1024;

function deriveVaultEncryptionKey(): Buffer {
  const secret = (process.env.ALFAPOS_BACKUP_ENCRYPTION_KEY || config.jwt.secret || "alfapos-dev-vault-key").trim();
  return crypto.scryptSync(secret, "alfapos-backup-vault-v1", 32);
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function isEncryptedBackupBuffer(buf: Buffer): boolean {
  return buf.length > NATIVE_ENCRYPTED_MAGIC.length + 28 && buf.subarray(0, NATIVE_ENCRYPTED_MAGIC.length).equals(NATIVE_ENCRYPTED_MAGIC);
}

export function isEncryptedBackupFile(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, "r");
  try {
    const header = Buffer.alloc(NATIVE_ENCRYPTED_MAGIC.length);
    const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
    return bytesRead === header.length && header.equals(NATIVE_ENCRYPTED_MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Encrypt raw SQL bytes using AES-256-GCM with an authenticated magic header.
 * Format: [ALFAPOSENC1\n (12B)][IV (12B)][AuthTag (16B)][Ciphertext (N B)]
 */
export function encryptBackupBuffer(plaintext: Buffer): Buffer {
  const key = deriveVaultEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([NATIVE_ENCRYPTED_MAGIC, iv, authTag, encrypted]);
}

export function decryptBackupBuffer(payload: Buffer): Buffer {
  if (!isEncryptedBackupBuffer(payload)) {
    return payload;
  }
  const key = deriveVaultEncryptionKey();
  const offset = NATIVE_ENCRYPTED_MAGIC.length;
  const iv = payload.subarray(offset, offset + 12);
  const authTag = payload.subarray(offset + 12, offset + 28);
  const ciphertext = payload.subarray(offset + 28);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new BadRequestError("Unable to decrypt native ALFAPOS backup file. File may be corrupted or encrypted with a different key.");
  }
}

export function writeEncryptedBackupFile(destPath: string, rawSqlBuffer: Buffer): { encryptedSize: number; encryptedSha256: string } {
  const enc = encryptBackupBuffer(rawSqlBuffer);
  fs.writeFileSync(destPath, enc);
  return {
    encryptedSize: enc.length,
    encryptedSha256: sha256Buffer(enc),
  };
}

export function readDecryptedSqlFromVault(filePath: string): Buffer {
  const raw = fs.readFileSync(filePath);
  return isEncryptedBackupBuffer(raw) ? decryptBackupBuffer(raw) : raw;
}

/**
 * Parses a standard Linux sha256sum file or raw 64-char hex checksum file.
 * Extracts ONLY the 64-character hex digest and NEVER accesses any path listed in the file.
 */
export function parseExternalSha256File(rawText: string): string {
  const cleaned = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new BadRequestError("Uploaded SHA-256 verification file is empty.");
  }
  const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0) || "";
  // Support: "<64-hex>  /path/to/file.sql", "<64-hex> *file.sql", "SHA256 (file.sql) = <64-hex>", or bare "<64-hex>"
  const stdMatch = firstLine.match(/^\s*([a-fA-F0-9]{64})(?:\s+\*?.*)?$/);
  if (stdMatch) {
    return stdMatch[1].toLowerCase();
  }
  const bsdMatch = firstLine.match(/^SHA256\s*\([^)]*\)\s*=\s*([a-fA-F0-9]{64})\s*$/i);
  if (bsdMatch) {
    return bsdMatch[1].toLowerCase();
  }
  throw new BadRequestError(
    "Invalid SHA-256 checksum file format. Expected a 64-character hexadecimal SHA-256 hash (standard sha256sum format)."
  );
}

/**
 * Safely gunzips a buffer with a strict upper bound to prevent decompression bombs.
 */
export async function safeGunzipBuffer(gzBuffer: Buffer, maxOutputBytes = MAX_DECOMPRESSED_SQL_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const gunzip = zlib.createGunzip();

    gunzip.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxOutputBytes) {
        gunzip.destroy();
        reject(
          new BadRequestError(
            `Compressed backup exceeds maximum allowed decompressed size (${Math.round(maxOutputBytes / (1024 * 1024))} MB). Possible decompression bomb rejected.`
          )
        );
        return;
      }
      chunks.push(chunk);
    });

    gunzip.on("end", () => resolve(Buffer.concat(chunks)));
    gunzip.on("error", () =>
      reject(new BadRequestError("Uploaded .sql.gz file is corrupted or not a valid GZIP archive."))
    );

    gunzip.end(gzBuffer);
  });
}

function isBinaryOrArchivePayload(buf: Buffer): string | null {
  if (buf.length < 4) return "File is too small to be a valid database backup.";
  // PE/EXE (MZ)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return "Executable binary files (.exe/.dll) are not allowed.";
  // ELF
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return "ELF executable binaries are not allowed.";
  // ZIP / JAR / DOCX / XLSX
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
    return "ZIP archives are not supported for database restore. Upload a .sql, .sql.gz, or native .alfabkp backup.";
  }
  // RAR
  if (buf.subarray(0, 4).toString("ascii") === "Rar!") return "RAR archives are not allowed.";
  // 7z
  if (buf[0] === 0x37 && buf[1] === 0x7a && buf[2] === 0xbc && buf[3] === 0xaf) return "7z archives are not allowed.";
  // TAR header ("ustar" at offset 257)
  if (buf.length > 265 && buf.subarray(257, 262).toString("ascii") === "ustar") {
    return "TAR application archives (.tar/.tar.gz) are not permitted for database restore. Upload a MySQL .sql or .sql.gz dump.";
  }
  return null;
}

export interface ExtractedBackupUpload {
  detectedFormat: "SQL" | "SQL_GZ" | "NATIVE_ENC";
  rawUploadedSha256: string;
  sqlSha256: string;
  sqlBuffer: Buffer;
  sqlSizeBytes: number;
}

export async function validateAndExtractSqlFromUpload(
  uploadedBuffer: Buffer,
  originalFilename: string
): Promise<ExtractedBackupUpload> {
  if (!uploadedBuffer || uploadedBuffer.length === 0) {
    throw new BadRequestError("Uploaded backup file is empty.");
  }
  if (uploadedBuffer.length > MAX_BACKUP_UPLOAD_BYTES) {
    throw new BadRequestError(
      `Backup file exceeds maximum upload limit (${Math.round(MAX_BACKUP_UPLOAD_BYTES / (1024 * 1024))} MB).`
    );
  }

  const lowerName = String(originalFilename || "").toLowerCase();
  if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz") || lowerName.endsWith(".tar") || lowerName.endsWith(".zip")) {
    throw new BadRequestError(
      "Application archives (.tar.gz/.zip) are not supported for database restore. Upload a MySQL .sql, .sql.gz, or native .alfabkp backup."
    );
  }

  const rawUploadedSha256 = sha256Buffer(uploadedBuffer);

  // 1. Native ALFAPOS encrypted format
  if (isEncryptedBackupBuffer(uploadedBuffer)) {
    const decrypted = decryptBackupBuffer(uploadedBuffer);
    assertValidSqlContent(decrypted);
    return {
      detectedFormat: "NATIVE_ENC",
      rawUploadedSha256,
      sqlSha256: sha256Buffer(decrypted),
      sqlBuffer: decrypted,
      sqlSizeBytes: decrypted.length,
    };
  }

  // 2. GZIP compressed MySQL dump (.sql.gz) — magic bytes 1f 8b
  if (uploadedBuffer.length >= 2 && uploadedBuffer[0] === 0x1f && uploadedBuffer[1] === 0x8b) {
    const decompressed = await safeGunzipBuffer(uploadedBuffer);
    const archiveErr = isBinaryOrArchivePayload(decompressed);
    if (archiveErr) throw new BadRequestError(archiveErr);
    assertValidSqlContent(decompressed);
    return {
      detectedFormat: "SQL_GZ",
      rawUploadedSha256,
      sqlSha256: sha256Buffer(decompressed),
      sqlBuffer: decompressed,
      sqlSizeBytes: decompressed.length,
    };
  }

  // 3. Reject binaries / archives
  const binErr = isBinaryOrArchivePayload(uploadedBuffer);
  if (binErr) {
    throw new BadRequestError(binErr);
  }

  // 4. Plain MySQL .sql dump
  assertValidSqlContent(uploadedBuffer);
  return {
    detectedFormat: "SQL",
    rawUploadedSha256,
    sqlSha256: rawUploadedSha256,
    sqlBuffer: uploadedBuffer,
    sqlSizeBytes: uploadedBuffer.length,
  };
}

function assertValidSqlContent(buf: Buffer): void {
  const head = buf.subarray(0, Math.min(buf.length, 32768)).toString("utf8");
  // Reject shell scripts, PHP, HTML/JS
  const trimmed = head.trimStart();
  if (/^(#!\/|<\?php|<!doctype\s+html|<html|<script)/i.test(trimmed)) {
    throw new BadRequestError("Uploaded file appears to be a script or HTML document, not a MySQL SQL backup.");
  }
  // Check for binary NUL bytes in header (hex-blob SQL dumps are ASCII hex 0x..., not raw NULs)
  if (buf.subarray(0, Math.min(buf.length, 4096)).includes(0x00)) {
    throw new BadRequestError("Uploaded file contains unexpected binary data and is not a valid text MySQL SQL dump.");
  }
  const hasSqlMarkers = /(CREATE\s+TABLE|INSERT\s+INTO|MySQL\s+dump|MariaDB\s+dump|\/\*!40101\s+SET|DROP\s+TABLE\s+IF\s+EXISTS)/i.test(
    head
  );
  if (!hasSqlMarkers) {
    throw new BadRequestError(
      "Uploaded file does not contain recognizable MySQL dump headers or SQL table definitions."
    );
  }
}

export interface SqlInspectionResult {
  safe: boolean;
  rejectedReasons: string[];
  warnings: string[];
  originalDatabase: string | null;
  originalHost: string | null;
  dumpServerVersion: string | null;
  dumpCompletedAt: string | null;
  tableNames: string[];
  routinesCount: number;
  triggersCount: number;
  eventsCount: number;
  definerStrippedCount: number;
  sanitizedSql: string;
}

const DANGEROUS_SQL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Database switching statement (USE ...)", regex: /^\s*USE\s+`?[a-zA-Z0-9_]+`?\s*;/im },
  { label: "CREATE DATABASE statement", regex: /^\s*CREATE\s+(?:DATABASE|SCHEMA)\b/im },
  { label: "DROP DATABASE statement", regex: /^\s*DROP\s+(?:DATABASE|SCHEMA)\b/im },
  { label: "ALTER DATABASE statement", regex: /^\s*ALTER\s+(?:DATABASE|SCHEMA)\b/im },
  { label: "User account management (CREATE/ALTER/DROP USER)", regex: /^\s*(?:CREATE|ALTER|DROP)\s+USER\b/im },
  { label: "Privilege escalation (GRANT / REVOKE)", regex: /^\s*(?:GRANT|REVOKE)\s+/im },
  { label: "Global server configuration change (SET GLOBAL / SET PERSIST)", regex: /^\s*SET\s+(?:GLOBAL|PERSIST|PERSIST_ONLY|@@global\.)/im },
  { label: "Server file access (INTO OUTFILE / INTO DUMPFILE)", regex: /\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i },
  { label: "Server file read (LOAD DATA / LOAD_FILE)", regex: /\b(?:LOAD\s+DATA(?:\s+LOCAL)?\s+INFILE|LOAD_FILE\s*\()/i },
  { label: "Server plugin/component modification", regex: /^\s*(?:INSTALL|UNINSTALL)\s+(?:PLUGIN|COMPONENT)\b/im },
  { label: "Server control statement (SHUTDOWN / RESET / PURGE BINARY LOGS)", regex: /^\s*(?:SHUTDOWN|RESET\s+MASTER|PURGE\s+BINARY\s+LOGS)\b/im },
];

/**
 * Inspects SQL dump for unsafe directives, extracts mysqldump metadata, strips DEFINER clauses safely,
 * and ensures scheduled CREATE EVENT statements are kept DISABLED.
 */
export function inspectAndSanitizeSql(sqlText: string): SqlInspectionResult {
  const rejectedReasons: string[] = [];
  const warnings: string[] = [];

  // Extract metadata from mysqldump header/footer comments
  const head = sqlText.slice(0, 8192);
  const tail = sqlText.slice(-2048);

  const hostDbMatch = head.match(/--\s*Host:\s*(\S+)\s+Database:\s*(\S+)/i);
  const originalHost = hostDbMatch ? hostDbMatch[1] : null;
  const originalDatabase = hostDbMatch ? hostDbMatch[2].replace(/[`'"]/g, "") : null;

  const verMatch = head.match(/--\s*Server version\s+([^\r\n]+)/i);
  const dumpServerVersion = verMatch ? verMatch[1].trim() : null;

  const completedMatch = tail.match(/--\s*Dump completed on\s+([^\r\n]+)/i);
  const dumpCompletedAt = completedMatch ? completedMatch[1].trim() : null;
  if (!dumpCompletedAt) {
    warnings.push("SQL dump does not end with a standard mysqldump completion footer; verify the dump is not truncated.");
  }

  // Strip SQL line comments (-- ...) for statement inspection without mutating string literals unnecessarily
  const lines = sqlText.split(/\r?\n/);
  const nonCommentSql = lines.filter((l) => !l.trimStart().startsWith("--")).join("\n");

  for (const rule of DANGEROUS_SQL_PATTERNS) {
    if (rule.regex.test(nonCommentSql)) {
      rejectedReasons.push(`Blocked unsafe SQL directive: ${rule.label}`);
    }
  }

  // Extract CREATE TABLE names
  const tableNames: string[] = [];
  const createTableRe = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z0-9_]+)`?/gim;
  let m: RegExpExecArray | null;
  while ((m = createTableRe.exec(nonCommentSql)) !== null) {
    if (!tableNames.includes(m[1])) tableNames.push(m[1]);
  }
  if (tableNames.length === 0) {
    rejectedReasons.push("SQL backup contains no CREATE TABLE definitions.");
  }

  // Count routines, triggers, events
  const routinesCount = (nonCommentSql.match(/\bCREATE\b[^;\n]*\b(?:PROCEDURE|FUNCTION)\b/gi) || []).length;
  const triggersCount = (nonCommentSql.match(/\bCREATE\b[^;\n]*\bTRIGGER\b/gi) || []).length;
  const eventsCount = (nonCommentSql.match(/\bCREATE\b[^;\n]*\bEVENT\b/gi) || []).length;

  // Safely strip DEFINER=`user`@`host` so cross-host dumps restore cleanly under target credentials
  let definerStrippedCount = 0;
  let sanitizedSql = sqlText.replace(/DEFINER\s*=\s*`[^`]+`@`[^`]+`/gi, () => {
    definerStrippedCount += 1;
    return "";
  });
  sanitizedSql = sanitizedSql.replace(/\/\*!50013\s+DEFINER\s*=\s*`[^`]+`@`[^`]+`\s+SQL\s+SECURITY\s+DEFINER\s*\*\//gi, () => {
    definerStrippedCount += 1;
    return "";
  });
  if (definerStrippedCount > 0) {
    warnings.push(
      `Stripped ${definerStrippedCount} DEFINER clause(s) for cross-host compatibility.`
    );
  }

  // Prevent imported scheduled events from activating automatically
  if (eventsCount > 0) {
    sanitizedSql = sanitizedSql.replace(/(\bCREATE\b[\s\S]{0,300}?\bEVENT\b[\s\S]{0,300}?)\bENABLE\b/gi, "$1DISABLE");
    warnings.push(
      `Detected ${eventsCount} scheduled MySQL event(s); forced DISABLE state to prevent automatic execution.`
    );
  }

  if (routinesCount > 0 || triggersCount > 0) {
    warnings.push(`Backup contains ${routinesCount} routine(s) and ${triggersCount} trigger(s).`);
  }

  return {
    safe: rejectedReasons.length === 0,
    rejectedReasons,
    warnings,
    originalDatabase,
    originalHost,
    dumpServerVersion,
    dumpCompletedAt,
    tableNames,
    routinesCount,
    triggersCount,
    eventsCount,
    definerStrippedCount,
    sanitizedSql,
  };
}
