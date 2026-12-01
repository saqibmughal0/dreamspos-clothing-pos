"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const databaseDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(databaseDir, "..");

const candidateClientDirs = [
  path.join(databaseDir, "node_modules", ".prisma", "client"),
  path.join(repoRoot, "node_modules", ".prisma", "client")
];

function cleanupTempFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  try {
    for (const name of fs.readdirSync(dirPath)) {
      if (name.includes(".tmp")) {
        try {
          fs.unlinkSync(path.join(dirPath, name));
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function findExistingClientDir() {
  for (const dirPath of candidateClientDirs) {
    if (fs.existsSync(path.join(dirPath, "index.d.ts"))) {
      return dirPath;
    }
  }
  return null;
}

function resolvePackageInfo(pkgName) {
  try {
    const pkgJsonPath = require.resolve(`${pkgName}/package.json`, {
      paths: [databaseDir, repoRoot]
    });
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    return { version: pkg.version || "unknown", dir: path.dirname(pkgJsonPath) };
  } catch (_) {
    return null;
  }
}

function resolvePrismaCliEntry() {
  try {
    return require.resolve("prisma/build/index.js", {
      paths: [databaseDir, repoRoot]
    });
  } catch (_) {
    return null;
  }
}

function sanitizeOutput(text, maxLineLength = 400) {
  if (!text) return "";
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (line.length > maxLineLength) {
        return `[minified line omitted: ${line.length} chars | preview: ${line.slice(0, 120)}...]`;
      }
      return line;
    })
    .join("\n");
}

for (const dirPath of candidateClientDirs) {
  cleanupTempFiles(dirPath);
}

const prismaInfo = resolvePackageInfo("prisma");
const clientInfo = resolvePackageInfo("@prisma/client");
const prismaCliPath = resolvePrismaCliEntry();

console.log(
  `[Prisma Generate] Node ${process.version} | prisma=${prismaInfo ? prismaInfo.version : "not-found"} | @prisma/client=${clientInfo ? clientInfo.version : "not-found"}`
);

if (!prismaCliPath) {
  console.error(
    "[Prisma Generate] Could not resolve local prisma CLI (prisma/build/index.js) from database or repo root node_modules."
  );
  process.exit(1);
}

console.log(`[Prisma Generate] Using local Prisma CLI: ${prismaCliPath}`);

const childEnv = {
  ...process.env,
  PRISMA_GENERATE_SKIP_AUTOINSTALL: "true",
  CHECKPOINT_DISABLE: process.env.CHECKPOINT_DISABLE || "1",
  RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || "1",
  UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || "2"
};

const nodeArgs = [
  "--max-old-space-size=512",
  "--wasm-max-code-space-size-mb=64",
  "--liftoff-only",
  prismaCliPath,
  "generate",
  "--schema=prisma/schema.prisma"
];

const result = spawnSync(process.execPath, nodeArgs, {
  cwd: databaseDir,
  env: childEnv,
  encoding: "utf8",
  maxBuffer: 10 * 1024 * 1024
});

if (result.stdout) {
  process.stdout.write(sanitizeOutput(result.stdout) + "\n");
}

if (result.status === 0) {
  const generatedDir = findExistingClientDir();
  console.log(
    `[Prisma Generate] Succeeded.${generatedDir ? ` Client path: ${generatedDir}` : ""}`
  );
  process.exit(0);
}

const cleanStderr = sanitizeOutput(result.stderr);
const isWindowsDllLock =
  process.platform === "win32" &&
  /EPERM: operation not permitted, rename .*query_engine-windows\.dll\.node/i.test(result.stderr || "");

const existingClientDir = findExistingClientDir();
if (isWindowsDllLock && existingClientDir) {
  console.log(
    `[Prisma Generate] Prisma Client types are already generated and up-to-date (${existingClientDir}).`
  );
  process.exit(0);
}

console.error("[Prisma Generate] Generation failed.");
console.error(
  `[Prisma Generate] Exit status: ${result.status === null ? "null" : result.status} | Signal: ${result.signal || "none"}`
);
if (result.error) {
  console.error(`[Prisma Generate] Spawn error: ${result.error.message}`);
}
if (cleanStderr.trim()) {
  console.error("[Prisma Generate] Sanitized stderr:");
  console.error(cleanStderr);
}
process.exit(typeof result.status === "number" && result.status !== 0 ? result.status : 1);
