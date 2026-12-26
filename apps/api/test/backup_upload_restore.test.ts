import { describe, it, expect } from "vitest";
import zlib from "zlib";
import {
  encryptBackupBuffer,
  decryptBackupBuffer,
  isEncryptedBackupBuffer,
  parseExternalSha256File,
  validateAndExtractSqlFromUpload,
  inspectAndSanitizeSql,
  sha256Buffer,
} from "../src/modules/version-control/backupSecurity";
import {
  enterMaintenanceMode,
  exitMaintenanceMode,
  isMaintenanceModeActive,
  maintenanceModeGuard,
} from "../src/middleware/maintenanceMode";

const SAMPLE_AWS_MYSQLDUMP = `-- MySQL dump 10.13  Distrib 8.0.40, for Linux (x86_64)
--
-- Host: localhost    Database: mrbilal_pos
-- ------------------------------------------------------
-- Server version	8.0.40-0ubuntu0.22.04.1

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
DROP TABLE IF EXISTS \`users\`;
CREATE TABLE \`users\` (
  \`id\` varchar(191) NOT NULL,
  \`email\` varchar(191) NOT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO \`users\` VALUES ('u1','admin@example.com');
CREATE DEFINER=\`mrbilal\`@\`localhost\` TRIGGER \`trg_test\` BEFORE INSERT ON \`users\` FOR EACH ROW SET NEW.email = LOWER(NEW.email);
CREATE EVENT \`ev_cleanup\` ON SCHEDULE EVERY 1 DAY ENABLE DO SELECT 1;
-- Dump completed on 2026-12-25 20:36:44
`;

describe("Backup Security, Format Validation & SQL Inspector", () => {
  it("encrypts and decrypts native ALFAPOS backup format with AES-256-GCM", () => {
    const raw = Buffer.from(SAMPLE_AWS_MYSQLDUMP, "utf8");
    const enc = encryptBackupBuffer(raw);
    expect(isEncryptedBackupBuffer(enc)).toBe(true);
    expect(enc.toString("utf8")).not.toContain("CREATE TABLE");
    const dec = decryptBackupBuffer(enc);
    expect(dec.equals(raw)).toBe(true);
  });

  it("rejects tampered native encrypted backup files", () => {
    const enc = encryptBackupBuffer(Buffer.from(SAMPLE_AWS_MYSQLDUMP, "utf8"));
    enc[enc.length - 1] ^= 0xff;
    expect(() => decryptBackupBuffer(enc)).toThrow(/decrypt/i);
  });

  it("parses standard Linux sha256sum files with absolute paths without accessing paths", () => {
    const digest = sha256Buffer(Buffer.from(SAMPLE_AWS_MYSQLDUMP, "utf8"));
    const shaFile = `${digest}  /home/ubuntu/backups/mrbilal_pos_pre_deployment_20261225_203644.sql\n`;
    expect(parseExternalSha256File(shaFile)).toBe(digest);
  });

  it("accepts valid .sql, .sql.gz, and native encrypted .alfabkp uploads", async () => {
    const raw = Buffer.from(SAMPLE_AWS_MYSQLDUMP, "utf8");
    const resSql = await validateAndExtractSqlFromUpload(raw, "mrbilal_pos_pre_deployment_20261225_203644.sql");
    expect(resSql.detectedFormat).toBe("SQL");

    const gz = zlib.gzipSync(raw);
    const resGz = await validateAndExtractSqlFromUpload(gz, "mrbilal_pos_backup.sql.gz");
    expect(resGz.detectedFormat).toBe("SQL_GZ");
    expect(resGz.sqlBuffer.equals(raw)).toBe(true);

    const enc = encryptBackupBuffer(raw);
    const resEnc = await validateAndExtractSqlFromUpload(enc, "BKP-2026.alfabkp");
    expect(resEnc.detectedFormat).toBe("NATIVE_ENC");
    expect(resEnc.sqlBuffer.equals(raw)).toBe(true);
  });

  it("rejects executables, ZIP/TAR archives, scripts, and corrupted gzip files", async () => {
    await expect(
      validateAndExtractSqlFromUpload(Buffer.from("MZ\x90\x00binary"), "bad.sql")
    ).rejects.toThrow(/Executable/i);

    await expect(
      validateAndExtractSqlFromUpload(Buffer.from("PK\x03\x04zipdata"), "archive.zip")
    ).rejects.toThrow(/archives/i);

    await expect(
      validateAndExtractSqlFromUpload(Buffer.from("#!/bin/bash\nrm -rf /"), "script.sql")
    ).rejects.toThrow(/script/i);

    await expect(
      validateAndExtractSqlFromUpload(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad]), "corrupt.sql.gz")
    ).rejects.toThrow(/corrupted/i);
  });

  it("extracts AWS metadata, strips DEFINER, disables CREATE EVENT, and rejects unsafe SQL", () => {
    const safeRes = inspectAndSanitizeSql(SAMPLE_AWS_MYSQLDUMP);
    expect(safeRes.safe).toBe(true);
    expect(safeRes.originalDatabase).toBe("mrbilal_pos");
    expect(safeRes.tableNames).toContain("users");
    expect(safeRes.definerStrippedCount).toBe(1);
    expect(safeRes.sanitizedSql).not.toContain("DEFINER=");
    expect(safeRes.sanitizedSql).toContain("DISABLE DO SELECT 1");

    const unsafeUse = inspectAndSanitizeSql("USE `other_db`;\nCREATE TABLE t (id INT);");
    expect(unsafeUse.safe).toBe(false);
    expect(unsafeUse.rejectedReasons.some((r) => /USE/i.test(r))).toBe(true);

    const unsafeGrant = inspectAndSanitizeSql("CREATE TABLE t (id INT);\nGRANT ALL ON *.* TO 'x'@'%';");
    expect(unsafeGrant.safe).toBe(false);

    const unsafeOutfile = inspectAndSanitizeSql("CREATE TABLE t (id INT);\nSELECT * FROM users INTO OUTFILE '/tmp/pwn';");
    expect(unsafeOutfile.safe).toBe(false);
  });

  it("enforces controlled maintenance mode on business writes while allowing health & version-control", () => {
    enterMaintenanceMode("op-1", "RST-TEST", "Maintenance active");
    expect(isMaintenanceModeActive()).toBe(true);

    let statusSent = 0;
    let nextCalled = false;
    const mockRes: any = {
      status(code: number) {
        statusSent = code;
        return { json: () => {} };
      },
    };
    maintenanceModeGuard({ path: "/api/sales", method: "POST" } as any, mockRes, () => {
      nextCalled = true;
    });
    expect(statusSent).toBe(503);
    expect(nextCalled).toBe(false);

    let healthNext = false;
    maintenanceModeGuard({ path: "/api/health", method: "GET" } as any, mockRes, () => {
      healthNext = true;
    });
    expect(healthNext).toBe(true);

    exitMaintenanceMode("op-1");
    expect(isMaintenanceModeActive()).toBe(false);
  });
});
