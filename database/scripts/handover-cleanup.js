#!/usr/bin/env node
/**
 * Plain Node.js v22 CLI wrapper for Dream POS Handover Cleanup.
 * Runs directly via `node database/scripts/handover-cleanup.js ...` with ZERO `npx`/`tsx`
 * downloads and ZERO Bash `source .env` parsing issues.
 *
 * NOTE: `--env-file <path>` is parsed by this script itself (passed AFTER the script path)
 * and strictly overrides any inherited shell DATABASE_URL so a stale environment variable
 * can never silently redirect cleanup to the wrong database.
 */
const path = require("path");
const { loadEnvFileSafe, parseCleanupArgs, runHandoverCleanup } = require("../dist/handoverCleanup");

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Dream POS Handover Cleanup CLI",
        "Supported flags:",
        "  --dry-run                         Read-only inspection and manifest generation (default)",
        "  --execute                         Execute atomic cleanup (requires all confirmation & backup flags)",
        "  --env-file <path>                 Load DATABASE_URL safely from env file",
        "  --target-host <host>              Confirm exact host from manifest",
        "  --target-db <name>                Confirm exact database name from manifest",
        "  --confirm-token <token>           Confirm CLEANUP-HANDOVER-<db>",
        "  --manifest <path>                 Path to approved dry-run manifest JSON",
        "  --manifest-out <path>             Write dry-run manifest JSON to path",
        "  --backup-file <path>              Path to verified fresh SQL backup",
        "  --backup-sha256 <hex>             SHA-256 checksum of backup file",
        "  --backup-restore-verified         Attest scratch restore verification passed",
        "  --maintenance-window-confirmed    Attest local writers/servers are stopped",
        "  --apply-category-e                Apply selective Category E cleanup",
        "  --prune-business-audit-logs       Prune identified testing business audit logs",
        "  --keep-category-ids <csv>         Category IDs to retain under --apply-category-e",
        "  --keep-expense-category-ids <csv> Expense category IDs to retain",
        "  --keep-income-category-ids <csv>  Income category IDs to retain",
        "  --remove-inactive-users           Opt-in removal of explicitly allowlisted inactive users",
        "  --remove-inactive-user-ids <csv>  Comma-separated exact primary keys of inactive users to remove",
        "  --protected-user-ids <csv>        Comma-separated exact primary keys of active protected users",
        "  --fresh-setup                     Opt-in complete Fresh-Setup mode (clears stores, warehouses, registers, brands, units, obsolete settings; unassigns users.storeId)",
        "  --confirm-fresh-setup             Required secondary confirmation flag paired with --fresh-setup",
        "  --production-handover             Dedicated explicitly authorized production handover mode (restricted to mrbilal_pos; preserves 1 Super Admin and all 6 built-in system roles + permissions)",
        "  --local-handover                  Dedicated local client handover mode (restricted to local dreamspos; preserves 1 Super Admin, built-in system roles, and security audit logs)",
        "  --authorize-production-db <name>  Explicit production database authorization (must match mrbilal_pos)",
        "  --super-admin-email <email>       Email of the single existing Super Admin user to preserve in production handover mode",
      ].join("\n")
    );
    return;
  }

  let opts;
  try {
    opts = parseCleanupArgs(argv);
  } catch (err) {
    console.error("[HANDOVER CLEANUP ABORTED]", err && err.message ? err.message : err);
    process.exitCode = 1;
    return;
  }

  if (opts.envFilePath) {
    const resolvedEnv = path.resolve(opts.envFilePath);
    const loaded = loadEnvFileSafe(resolvedEnv);
    if (!loaded.DATABASE_URL) {
      console.error(`[HANDOVER CLEANUP ABORTED] --env-file "${resolvedEnv}" does not define DATABASE_URL.`);
      process.exitCode = 1;
      return;
    }
    // Strictly override any inherited shell DATABASE_URL
    process.env.DATABASE_URL = loaded.DATABASE_URL;
  }

  const dbUrl = process.env.DATABASE_URL || "";
  if (!dbUrl) {
    console.error("[HANDOVER CLEANUP ABORTED] DATABASE_URL is not set. Pass --env-file <path> or set DATABASE_URL.");
    process.exitCode = 1;
    return;
  }

  const { prisma } = require("../dist/index");
  try {
    const result = await runHandoverCleanup(prisma, dbUrl, opts);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error("[HANDOVER CLEANUP ABORTED]", err && err.message ? err.message : err);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
