"use strict";

const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_EMAIL = "hmsaqibmughal@gmail.com";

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
  const prisma = getPrismaClient();

  try {
    const user = await prisma.user.findUnique({
      where: { email: targetEmail },
      include: { company: true, store: true, role: true }
    });

    if (!user) {
      console.error(`[verify-super-admin] FAIL: User ${targetEmail} not found.`);
      process.exit(1);
    }

    const roles = await prisma.role.findMany({ select: { name: true } });
    const roleNames = roles.map((r) => r.name).sort();

    const [
      userCount,
      storeCount,
      warehouseCount,
      registerCount,
      settingCount,
      productCount,
      customerCount,
      saleCount,
      stockCount
    ] = await Promise.all([
      prisma.user.count(),
      prisma.store.count({ where: { companyId: user.companyId } }),
      prisma.warehouse.count({ where: { companyId: user.companyId } }),
      prisma.cashRegister.count(),
      prisma.setting.count({ where: { companyId: user.companyId } }),
      prisma.product.count(),
      prisma.customer.count(),
      prisma.sale.count(),
      prisma.stockBalance.count()
    ]);

    const checks = [
      { name: "Super Admin email matches", ok: user.email === targetEmail },
      { name: "Account is active", ok: user.isActive === true },
      { name: "Email is verified", ok: user.emailVerified === true },
      { name: "DB role is SUPER_ADMIN", ok: user.role?.name === "SUPER_ADMIN" },
      {
        name: "Bcrypt password hash preserved (60 chars)",
        ok: typeof user.passwordHash === "string" && user.passwordHash.startsWith("$2") && user.passwordHash.length === 60
      },
      { name: "Company linked", ok: Boolean(user.company?.id) },
      { name: "Store linked", ok: Boolean(user.store?.id) },
      {
        name: "Operational roles present (SUPER_ADMIN, ADMIN, CASHIER)",
        ok: ["SUPER_ADMIN", "ADMIN", "CASHIER"].every((r) => roleNames.includes(r))
      },
      { name: "Only Super Admin user present (no demo/cashier users)", ok: userCount === 1 },
      {
        name: "Zero test/demo business records (products/customers/sales/stock)",
        ok: productCount === 0 && customerCount === 0 && saleCount === 0 && stockCount === 0
      }
    ];

    console.log("=== SUPER ADMIN MIGRATION VERIFICATION ===");
    console.log({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role?.name,
      isActive: user.isActive,
      emailVerified: user.emailVerified,
      company: `${user.company?.name} (${user.company?.code})`,
      store: `${user.store?.name} (${user.store?.code})`,
      roles: roleNames,
      counts: {
        users: userCount,
        stores: storeCount,
        warehouses: warehouseCount,
        cashRegisters: registerCount,
        settings: settingCount,
        products: productCount,
        customers: customerCount,
        sales: saleCount,
        stockBalances: stockCount
      }
    });

    let allPassed = true;
    for (const c of checks) {
      console.log(`  [${c.ok ? "PASS" : "FAIL"}] ${c.name}`);
      if (!c.ok) allPassed = false;
    }

    if (!allPassed) {
      process.exit(1);
    }

    console.log("\nAll Super Admin migration and RBAC prerequisite checks PASSED.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[verify-super-admin] Failed:", err.message);
  process.exit(1);
});
