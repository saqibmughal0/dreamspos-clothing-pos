"use strict";

const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_EMAIL = "hmsaqibmughal@gmail.com";
const DEFAULT_OUT = path.join(REPO_ROOT, "backups", "super-admin-bundle.json");
const OPERATIONAL_ROLES = ["SUPER_ADMIN", "ADMIN", "CASHIER"];

function loadEnvIfNeeded() {
  if (!process.env.DATABASE_URL) {
    const envPath = path.join(REPO_ROOT, ".env");
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
      process.loadEnvFile(envPath);
    }
  }
}

function getPrismaClient() {
  const clientPath = require.resolve("@prisma/client", {
    paths: [path.join(REPO_ROOT, "database"), REPO_ROOT]
  });
  const { PrismaClient } = require(clientPath);
  return new PrismaClient();
}

function parseArg(prefix, fallback) {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

async function main() {
  loadEnvIfNeeded();

  const targetEmail = parseArg("--email=", DEFAULT_EMAIL).trim().toLowerCase();
  const outPath = path.resolve(parseArg("--out=", DEFAULT_OUT));

  const prisma = getPrismaClient();

  try {
    const user = await prisma.user.findUnique({
      where: { email: targetEmail },
      include: { company: true, store: true, role: true }
    });

    if (!user) {
      console.error(`[export-super-admin] User not found: ${targetEmail}`);
      process.exit(1);
    }

    if (!user.passwordHash || !user.passwordHash.startsWith("$2")) {
      console.error("[export-super-admin] User does not have a valid bcrypt password hash.");
      process.exit(1);
    }

    const roles = await prisma.role.findMany({
      where: { name: { in: OPERATIONAL_ROLES } },
      orderBy: { name: "asc" }
    });

    const superAdminRole = roles.find((r) => r.name === "SUPER_ADMIN");
    if (!superAdminRole) {
      console.error("[export-super-admin] Required SUPER_ADMIN role not found in local database.");
      process.exit(1);
    }

    const roleIds = roles.map((r) => r.id);
    const rolePermissions = await prisma.rolePermission.findMany({
      where: { roleId: { in: roleIds } }
    });

    const permissionIds = [...new Set(rolePermissions.map((rp) => rp.permissionId))];
    const permissions = permissionIds.length
      ? await prisma.permission.findMany({ where: { id: { in: permissionIds } } })
      : [];

    const stores = await prisma.store.findMany({
      where: { companyId: user.companyId },
      orderBy: { createdAt: "asc" }
    });

    const warehouses = await prisma.warehouse.findMany({
      where: { companyId: user.companyId },
      orderBy: { createdAt: "asc" }
    });

    const storeIds = stores.map((s) => s.id);
    const cashRegisters = storeIds.length
      ? await prisma.cashRegister.findMany({
          where: { storeId: { in: storeIds } },
          orderBy: { createdAt: "asc" }
        })
      : [];

    const settings = await prisma.setting.findMany({
      where: { companyId: user.companyId, group: "BUSINESS" },
      orderBy: { key: "asc" }
    });

    const bundle = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      company: {
        id: user.company.id,
        name: user.company.name,
        code: user.company.code,
        email: user.company.email,
        phone: user.company.phone,
        currency: user.company.currency
      },
      stores: stores.map((s) => ({
        id: s.id,
        companyId: s.companyId,
        name: s.name,
        code: s.code,
        address: s.address,
        phone: s.phone,
        isActive: s.isActive
      })),
      warehouses: warehouses.map((w) => ({
        id: w.id,
        companyId: w.companyId,
        name: w.name,
        code: w.code,
        phone: w.phone,
        email: w.email,
        address: w.address
      })),
      cashRegisters: cashRegisters.map((r) => ({
        id: r.id,
        storeId: r.storeId,
        name: r.name,
        terminalId: r.terminalId,
        isActive: r.isActive
      })),
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem
      })),
      permissions: permissions.map((p) => ({
        id: p.id,
        slug: p.slug,
        module: p.module,
        description: p.description
      })),
      rolePermissions: rolePermissions.map((rp) => ({
        roleId: rp.roleId,
        permissionId: rp.permissionId
      })),
      settings: settings.map((st) => ({
        id: st.id,
        companyId: st.companyId,
        group: st.group,
        key: st.key,
        value: st.value
      })),
      superAdmin: {
        id: user.id,
        companyId: user.companyId,
        storeId: user.storeId,
        roleId: superAdminRole.id,
        name: user.name,
        email: user.email,
        passwordHash: user.passwordHash,
        avatar: user.avatar,
        phone: user.phone,
        emailVerified: user.emailVerified,
        isActive: user.isActive
      }
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2), { encoding: "utf8", mode: 0o600 });

    console.log("[export-super-admin] Export completed (local database untouched).");
    console.log(`[export-super-admin] Output file: ${outPath}`);
    console.log(
      `[export-super-admin] Records exported: company=1, stores=${bundle.stores.length}, warehouses=${bundle.warehouses.length}, cashRegisters=${bundle.cashRegisters.length}, roles=${bundle.roles.length}, permissions=${bundle.permissions.length}, settings=${bundle.settings.length}, users=1 (${bundle.superAdmin.email} -> SUPER_ADMIN)`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[export-super-admin] Failed:", err.message);
  process.exit(1);
});
