"use strict";

const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");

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

  const fileArg = parseArg("--file=", "");
  if (!fileArg) {
    console.error("[import-super-admin] Usage: node scripts/import-super-admin.cjs --file=<path-to-bundle.json>");
    process.exit(1);
  }

  const bundlePath = path.resolve(fileArg);
  if (!fs.existsSync(bundlePath)) {
    console.error(`[import-super-admin] Bundle file not found: ${bundlePath}`);
    process.exit(1);
  }

  const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
  if (!bundle.company || !bundle.superAdmin || !Array.isArray(bundle.roles)) {
    console.error("[import-super-admin] Invalid bundle format.");
    process.exit(1);
  }

  if (!bundle.superAdmin.passwordHash || !bundle.superAdmin.passwordHash.startsWith("$2")) {
    console.error("[import-super-admin] Bundle is missing a valid bcrypt password hash.");
    process.exit(1);
  }

  const prisma = getPrismaClient();

  try {
    await prisma.$transaction(async (tx) => {
      // 1. Company
      await tx.company.upsert({
        where: { id: bundle.company.id },
        update: {
          name: bundle.company.name,
          code: bundle.company.code,
          email: bundle.company.email,
          phone: bundle.company.phone,
          currency: bundle.company.currency
        },
        create: bundle.company
      });

      // 2. Stores
      for (const store of bundle.stores || []) {
        await tx.store.upsert({
          where: { id: store.id },
          update: {
            companyId: store.companyId,
            name: store.name,
            code: store.code,
            address: store.address,
            phone: store.phone,
            isActive: store.isActive
          },
          create: store
        });
      }

      // 3. Warehouses
      for (const wh of bundle.warehouses || []) {
        await tx.warehouse.upsert({
          where: { id: wh.id },
          update: {
            companyId: wh.companyId,
            name: wh.name,
            code: wh.code,
            phone: wh.phone,
            email: wh.email,
            address: wh.address
          },
          create: wh
        });
      }

      // 4. Cash Registers
      for (const reg of bundle.cashRegisters || []) {
        await tx.cashRegister.upsert({
          where: { id: reg.id },
          update: {
            storeId: reg.storeId,
            name: reg.name,
            terminalId: reg.terminalId,
            isActive: reg.isActive
          },
          create: reg
        });
      }

      // 5. Operational Roles (SUPER_ADMIN, ADMIN, CASHIER)
      const resolvedRoleIds = new Map();
      for (const role of bundle.roles) {
        const saved = await tx.role.upsert({
          where: { name: role.name },
          update: {
            description: role.description,
            isSystem: role.isSystem
          },
          create: {
            id: role.id,
            name: role.name,
            description: role.description,
            isSystem: role.isSystem
          }
        });
        resolvedRoleIds.set(role.id, saved.id);
        resolvedRoleIds.set(role.name, saved.id);
      }

      // 6. Permissions & RolePermissions (if any)
      const resolvedPermIds = new Map();
      for (const perm of bundle.permissions || []) {
        const saved = await tx.permission.upsert({
          where: { slug: perm.slug },
          update: {
            module: perm.module,
            description: perm.description
          },
          create: perm
        });
        resolvedPermIds.set(perm.id, saved.id);
      }

      for (const rp of bundle.rolePermissions || []) {
        const roleId = resolvedRoleIds.get(rp.roleId) || rp.roleId;
        const permissionId = resolvedPermIds.get(rp.permissionId) || rp.permissionId;
        await tx.rolePermission.upsert({
          where: { roleId_permissionId: { roleId, permissionId } },
          update: {},
          create: { roleId, permissionId }
        });
      }

      // 7. Business Settings
      for (const setting of bundle.settings || []) {
        await tx.setting.upsert({
          where: {
            companyId_group_key: {
              companyId: setting.companyId,
              group: setting.group,
              key: setting.key
            }
          },
          update: { value: setting.value },
          create: setting
        });
      }

      // 8. Super Admin User (preserving exact UUID and passwordHash)
      const superAdminRoleId =
        resolvedRoleIds.get("SUPER_ADMIN") ||
        resolvedRoleIds.get(bundle.superAdmin.roleId) ||
        bundle.superAdmin.roleId;

      await tx.user.upsert({
        where: { email: bundle.superAdmin.email },
        update: {
          companyId: bundle.superAdmin.companyId,
          storeId: bundle.superAdmin.storeId,
          roleId: superAdminRoleId,
          name: bundle.superAdmin.name,
          passwordHash: bundle.superAdmin.passwordHash,
          avatar: bundle.superAdmin.avatar,
          phone: bundle.superAdmin.phone,
          emailVerified: bundle.superAdmin.emailVerified,
          isActive: true
        },
        create: {
          id: bundle.superAdmin.id,
          companyId: bundle.superAdmin.companyId,
          storeId: bundle.superAdmin.storeId,
          roleId: superAdminRoleId,
          name: bundle.superAdmin.name,
          email: bundle.superAdmin.email,
          passwordHash: bundle.superAdmin.passwordHash,
          avatar: bundle.superAdmin.avatar,
          phone: bundle.superAdmin.phone,
          emailVerified: bundle.superAdmin.emailVerified,
          isActive: true
        }
      });
    });

    console.log("[import-super-admin] Atomic import succeeded.");
    console.log(
      `[import-super-admin] Imported Super Admin: ${bundle.superAdmin.name} <${bundle.superAdmin.email}> (company=${bundle.company.code}, stores=${(bundle.stores || []).length}, warehouses=${(bundle.warehouses || []).length}, roles=${bundle.roles.length}, settings=${(bundle.settings || []).length})`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[import-super-admin] Failed:", err.message);
  process.exit(1);
});
