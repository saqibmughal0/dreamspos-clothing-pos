"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "..");

const REQUIRED_WORKSPACES = [
  "apps/api/package.json",
  "packages/shared/package.json",
  "database/package.json"
];

function getNodeModulesStatus(repoRoot) {
  const nmPath = path.join(repoRoot, "node_modules");
  try {
    const stat = fs.lstatSync(nmPath);
    if (stat.isSymbolicLink()) {
      return `symlink -> ${fs.readlinkSync(nmPath)}`;
    }
    if (stat.isDirectory()) {
      return "directory (local dir inside repo root; not deleted)";
    }
    return "other";
  } catch (_) {
    return "missing";
  }
}

function getPackageVersion(pkgName, repoRoot) {
  try {
    const pkgPath = require.resolve(`${pkgName}/package.json`, {
      paths: [path.join(repoRoot, "database"), repoRoot]
    });
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return `${pkg.version} (${path.dirname(pkgPath)})`;
  } catch (_) {
    return "not-found";
  }
}

function buildChildEnv(repoRoot, { includeDev = false } = {}) {
  const env = { ...process.env };

  // Strip npm context variables inherited from CloudLinux nodevenv/.../lib
  // so child npm resolves workspaces strictly from REPO_ROOT.
  const keysToDelete = [
    "INIT_CWD",
    "npm_package_json",
    "npm_config_local_prefix",
    "npm_config_omit",
    "npm_config_production",
    "npm_config_only",
    "npm_lifecycle_event",
    "npm_lifecycle_script",
    "npm_command"
  ];

  for (const key of keysToDelete) {
    delete env[key];
  }

  if (includeDev) {
    delete env.NODE_ENV;
  }

  env.PWD = repoRoot;

  const rootBin = path.join(repoRoot, "node_modules", ".bin");
  const currentPath = env.PATH || env.Path || "";
  const delimiter = path.delimiter;
  const nextPath = currentPath ? `${rootBin}${delimiter}${currentPath}` : rootBin;
  env.PATH = nextPath;
  if (process.platform === "win32" && "Path" in env) {
    env.Path = nextPath;
  }

  return env;
}

function runNpm(args, { repoRoot, includeDev = false }) {
  const env = buildChildEnv(repoRoot, { includeDev });
  const npmExecPath = process.env.npm_execpath;

  let command;
  let commandArgs;
  let useShell = false;

  if (npmExecPath && fs.existsSync(npmExecPath) && /\.(c?js|mjs)$/i.test(npmExecPath)) {
    command = process.execPath;
    commandArgs = [npmExecPath, ...args];
  } else if (process.platform === "win32") {
    command = "npm.cmd";
    commandArgs = args;
    useShell = true;
  } else {
    command = "npm";
    commandArgs = args;
  }

  console.log(`[cpanel-deploy] Executing in ${repoRoot}: npm ${args.join(" ")}`);
  const result = spawnSync(command, commandArgs, {
    cwd: repoRoot,
    env,
    stdio: "inherit",
    shell: useShell
  });

  if (result.error) {
    console.error(`[cpanel-deploy] Failed to spawn npm: ${result.error.message}`);
    process.exit(1);
  }

  if (typeof result.status === "number" && result.status !== 0) {
    process.exit(result.status);
  }
}

function assertWorkspaceFiles(repoRoot) {
  for (const relPath of REQUIRED_WORKSPACES) {
    const fullPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(fullPath)) {
      console.error(`[cpanel-deploy] Missing required workspace manifest: ${fullPath}`);
      process.exit(1);
    }
  }
}

function runAction(action, extraArgs = []) {
  console.log(`[cpanel-deploy] Action: ${action}`);
  console.log(`[cpanel-deploy] Node.js: ${process.version}`);
  console.log(`[cpanel-deploy] Initial CWD: ${process.cwd()}`);
  console.log(`[cpanel-deploy] Resolved Repo Root: ${REPO_ROOT}`);
  console.log(`[cpanel-deploy] node_modules before: ${getNodeModulesStatus(REPO_ROOT)}`);

  assertWorkspaceFiles(REPO_ROOT);

  switch (action) {
    case "install-api": {
      runNpm(
        [
          "install",
          "--include=dev",
          "--no-audit",
          "--no-fund",
          "--workspace=apps/api",
          "--workspace=packages/shared",
          "--workspace=database",
          "--include-workspace-root",
          ...extraArgs
        ],
        { repoRoot: REPO_ROOT, includeDev: true }
      );
      console.log(`[cpanel-deploy] node_modules after: ${getNodeModulesStatus(REPO_ROOT)}`);
      break;
    }

    case "prisma-generate": {
      console.log(`[cpanel-deploy] prisma: ${getPackageVersion("prisma", REPO_ROOT)}`);
      console.log(`[cpanel-deploy] @prisma/client: ${getPackageVersion("@prisma/client", REPO_ROOT)}`);
      runNpm(["run", "db:generate", ...extraArgs], { repoRoot: REPO_ROOT });
      break;
    }

    case "build-api": {
      runNpm(["run", "db:generate"], { repoRoot: REPO_ROOT });
      runNpm(["run", "build:api", ...extraArgs], { repoRoot: REPO_ROOT });

      const builtEntry = path.join(REPO_ROOT, "apps/api/dist/server.js");
      if (!fs.existsSync(builtEntry)) {
        console.error(`[cpanel-deploy] Build finished but ${builtEntry} was not created.`);
        process.exit(1);
      }
      console.log(`[cpanel-deploy] Verified compiled API entry: ${builtEntry}`);
      break;
    }

    default: {
      console.error(`[cpanel-deploy] Unknown action "${action}". Expected: install-api | prisma-generate | build-api`);
      process.exit(1);
    }
  }
}

module.exports = runAction;

if (require.main === module) {
  const [, , action, ...extraArgs] = process.argv;
  runAction(action, extraArgs);
}
