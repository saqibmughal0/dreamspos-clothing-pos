import { describe, it, expect } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  resolveMigrationsDir,
  resolvePrismaCliPath,
} from "../src/modules/version-control/backupRestore.service";

describe("Backup & Restore — Active Release Migration Path Resolution (AWS Hotfix Preservation)", () => {
  it("prioritizes the active release's database/prisma/migrations even when process.cwd() points to an outdated directory", () => {
    const origCwd = process.cwd();
    const fakeOldReleaseDir = fs.mkdtempSync(path.join(os.tmpdir(), "old-release-cwd-"));
    try {
      // Simulate an outdated working directory containing an older migration set
      const fakeOldMigrations = path.join(fakeOldReleaseDir, "database", "prisma", "migrations");
      fs.mkdirSync(path.join(fakeOldMigrations, "20250101000000_old_only"), { recursive: true });
      fs.writeFileSync(
        path.join(fakeOldMigrations, "20250101000000_old_only", "migration.sql"),
        "-- old"
      );

      process.chdir(fakeOldReleaseDir);

      const resolved = resolveMigrationsDir();
      expect(path.normalize(resolved)).not.toBe(path.normalize(fakeOldMigrations));
      expect(fs.existsSync(path.join(resolved, "20261228103500_add_stock_transfer_pricing_basis", "migration.sql"))).toBe(true);

      const dbDir = path.resolve(resolved, "../..");
      const prismaCli = resolvePrismaCliPath(dbDir);
      expect(fs.existsSync(prismaCli)).toBe(true);
    } finally {
      process.chdir(origCwd);
      fs.rmSync(fakeOldReleaseDir, { recursive: true, force: true });
    }
  });
});
