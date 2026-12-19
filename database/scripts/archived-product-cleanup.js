#!/usr/bin/env node
/**
 * Plain Node.js v22 CLI wrapper for Dream POS Archived Product Cleanup.
 * Runs directly via `node database/scripts/archived-product-cleanup.js ...`
 * with built-in safe `--env-file` loading and explicit `--target-db` verification.
 */
const { runArchivedProductCleanupCli } = require("../dist/archivedProductCleanup");

runArchivedProductCleanupCli(process.argv.slice(2)).catch((err) => {
  console.error("[ARCHIVED PRODUCT CLEANUP ABORTED]", err && err.message ? err.message : err);
  process.exit(1);
});
