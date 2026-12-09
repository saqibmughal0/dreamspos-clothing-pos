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
  const opts = parseCleanupArgs(process.argv.slice(2));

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
