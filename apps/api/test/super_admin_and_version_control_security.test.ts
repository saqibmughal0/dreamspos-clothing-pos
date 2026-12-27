import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import {
  isGenuineSuperAdminActor,
  resolveEffectiveRole,
  requireGenuineSuperAdmin,
} from "../src/middleware/auth";
import { versionControlRouter } from "../src/modules/version-control/versionControl.routes";
import { hrmRouter } from "../src/modules/hrm/hrm.routes";
import { financeExtendedRouter } from "../src/modules/finance/finance.extended.routes";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { salesOrderRouter } from "../src/modules/sales/salesOrder.routes";
import { prisma } from "@dreamspos/database";

function makeToken(payload: Record<string, any>) {
  return jwt.sign(
    {
      id: "user-1",
      companyId: "comp-1",
      email: "user@bilalofficial.com",
      role: UserRole.CASHIER,
      isSystemRole: true,
      ...payload,
    },
    config.jwt.secret
  );
}

async function runRouter(
  router: any,
  method: string,
  url: string,
  options: { token?: string; body?: any; user?: any } = {}
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
      body: options.body || {},
      query: {},
      params: {},
      user: options.user,
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      send(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      setHeader() {},
    };
    router(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { success: false, message: "Not found" } });
      }
    });
  });
}

describe("Super Admin Authorization & Exclusive Version Control Security", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects non-system custom roles masquerading as SUPER_ADMIN", () => {
    const spoofedRole = resolveEffectiveRole("fake@example.com", "SUPER_ADMIN", false);
    expect(spoofedRole).toBe(UserRole.CASHIER);
    expect(
      isGenuineSuperAdminActor({
        email: "fake@example.com",
        role: UserRole.SUPER_ADMIN,
        isSystemRole: false,
      })
    ).toBe(false);

    expect(
      isGenuineSuperAdminActor({
        email: "owner@bilalofficial.com",
        role: UserRole.SUPER_ADMIN,
        isSystemRole: true,
      })
    ).toBe(true);
  });

  it("blocks unauthenticated requests (401) and ALL non-Super-Admin roles (403) across Version Control APIs", async () => {
    const vcEndpoints: Array<[string, string]> = [
      ["GET", "/overview"],
      ["GET", "/releases"],
      ["GET", "/releases/whats-new"],
      ["GET", "/releases/rel-1"],
      ["GET", "/backups"],
      ["GET", "/backups/bkp-1/download"],
      ["POST", "/settings-reset/execute"],
      ["POST", "/factory-reset/execute"],
    ];

    // 1. Unauthenticated -> 401
    for (const [method, path] of vcEndpoints) {
      const r = await runRouter(versionControlRouter, method, path);
      expect(r.status).toBe(401);
    }

    // 2. ADMIN, CASHIER, ACCOUNTANT, INVENTORY, SUPERVISOR, and spoofed non-system SUPER_ADMIN -> 403
    const forbiddenTokens = [
      makeToken({ role: UserRole.ADMIN, isSystemRole: true }),
      makeToken({ role: UserRole.STORE_MANAGER, isSystemRole: true }),
      makeToken({ role: UserRole.CASHIER, isSystemRole: true }),
      makeToken({ role: UserRole.ACCOUNTANT, isSystemRole: true }),
      makeToken({ role: UserRole.INVENTORY, isSystemRole: true }),
      makeToken({ role: UserRole.SUPERVISOR, isSystemRole: true }),
      makeToken({ role: UserRole.SUPER_ADMIN, isSystemRole: false, email: "spoof@example.com" }),
    ];

    for (const token of forbiddenTokens) {
      for (const [method, path] of vcEndpoints) {
        const r = await runRouter(versionControlRouter, method, path, { token });
        expect(r.status).toBe(403);
      }
    }
  });

  it("requireGenuineSuperAdmin allows genuine SUPER_ADMIN and blocks ADMIN", () => {
    const nextOk = vi.fn();
    requireGenuineSuperAdmin(
      { user: { id: "sa-1", role: UserRole.SUPER_ADMIN, isSystemRole: true, isGenuineSuperAdmin: true } } as any,
      { status: vi.fn().mockReturnThis(), json: vi.fn() } as any,
      nextOk
    );
    expect(nextOk).toHaveBeenCalledTimes(1);

    const statusSpy = vi.fn().mockReturnThis();
    const jsonSpy = vi.fn();
    const nextBlocked = vi.fn();
    requireGenuineSuperAdmin(
      { user: { id: "ad-1", role: UserRole.ADMIN, isSystemRole: true, isGenuineSuperAdmin: false } } as any,
      { status: statusSpy, json: jsonSpy } as any,
      nextBlocked
    );
    expect(nextBlocked).not.toHaveBeenCalled();
    expect(statusSpy).toHaveBeenCalledWith(403);
  });

  it("enforces financial integrity on HRM Payroll Edit/Delete/Void endpoints", async () => {
    const superToken = makeToken({ role: UserRole.SUPER_ADMIN, isSystemRole: true });

    // Paid payroll cannot be edited or deleted directly (409)
    vi.spyOn(prisma.payroll, "findFirst").mockResolvedValue({
      id: "pay-1",
      companyId: "comp-1",
      status: "PAID",
      basicSalary: 50000,
      allowances: 5000,
      deductions: 0,
      netSalary: 55000,
    } as any);

    const editPaid = await runRouter(hrmRouter, "PUT", "/payrolls/pay-1", {
      token: superToken,
      body: { basicSalary: 60000 },
    });
    expect(editPaid.status).toBe(409);

    const deletePaid = await runRouter(hrmRouter, "DELETE", "/payrolls/pay-1", {
      token: superToken,
    });
    expect(deletePaid.status).toBe(409);

    // Void requires mandatory reason (>= 3 chars)
    const voidNoReason = await runRouter(hrmRouter, "POST", "/payrolls/pay-1/void", {
      token: superToken,
      body: { reason: "x" },
    });
    expect(voidNoReason.status).toBe(400);

    vi.spyOn(prisma.payroll, "update").mockResolvedValue({ id: "pay-1", status: "VOIDED" } as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "log-1" } as any);

    const voidOk = await runRouter(hrmRouter, "POST", "/payrolls/pay-1/void", {
      token: superToken,
      body: { reason: "Duplicate payroll generated in error" },
    });
    expect(voidOk.status).toBe(200);
    expect(voidOk.body.data.status).toBe("VOIDED");
  });

  it("protects core system accounts and prevents duplicate money transfer reversals", async () => {
    const superUser = {
      id: "sa-1",
      companyId: "comp-1",
      role: UserRole.SUPER_ADMIN,
      isSystemRole: true,
      isGenuineSuperAdmin: true,
      email: "owner@bilalofficial.com",
    };

    // System account cannot be deleted (409)
    vi.spyOn(prisma.account, "findFirst").mockResolvedValue({
      id: "acc-sys-1",
      companyId: "comp-1",
      accountNumber: "1001",
      name: "Cash in Hand",
      type: "ASSET",
      balance: 0,
      _count: { journalLines: 0 },
    } as any);

    const delSys = await runRouter(financeExtendedRouter, "DELETE", "/accounts/acc-sys-1", {
      user: superUser,
    });
    expect(delSys.status).toBe(409);

    // Duplicate money transfer reversal blocked (409)
    vi.spyOn(prisma.moneyTransfer, "findFirst").mockResolvedValue({
      id: "trf-1",
      companyId: "comp-1",
      referenceNumber: "TRF-100001",
      fromAccountId: "acc-1",
      toAccountId: "acc-2",
      amount: 10000,
    } as any);
    vi.spyOn(prisma.auditLog, "findFirst").mockResolvedValue({ id: "already-rev" } as any);

    const dupRev = await runRouter(financeExtendedRouter, "POST", "/money-transfers/trf-1/reverse", {
      user: superUser,
      body: { reason: "Already reversed test" },
    });
    expect(dupRev.status).toBe(409);
  });

  it("blocks ADMIN and CASHIER (403) from all newly added Super Admin-exclusive administrative endpoints", async () => {
    const adminToken = makeToken({ role: UserRole.ADMIN, isSystemRole: true });
    const cashierToken = makeToken({ role: UserRole.CASHIER, isSystemRole: true });
    const adminUser = { id: "ad-1", companyId: "comp-1", role: UserRole.ADMIN, isSystemRole: true, isGenuineSuperAdmin: false };

    // HRM new endpoints -> 403 for ADMIN & CASHIER
    expect((await runRouter(hrmRouter, "PUT", "/attendance/att-1", { token: adminToken, body: { status: "ABSENT" } })).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/attendance/att-1", { token: cashierToken })).status).toBe(403);
    expect((await runRouter(hrmRouter, "PUT", "/leaves/lv-1", { token: adminToken, body: { days: 2 } })).status).toBe(403);
    expect((await runRouter(hrmRouter, "DELETE", "/leaves/lv-1", { token: adminToken })).status).toBe(403);
    expect((await runRouter(hrmRouter, "PUT", "/payrolls/p-1", { token: adminToken, body: { basicSalary: 100 } })).status).toBe(403);
    expect((await runRouter(hrmRouter, "POST", "/payrolls/p-1/void", { token: adminToken, body: { reason: "test" } })).status).toBe(403);

    // Finance new endpoints -> 403 for ADMIN
    expect((await runRouter(financeExtendedRouter, "POST", "/accounts", { user: adminUser, body: { name: "X", type: "ASSET" } })).status).toBe(403);
    expect((await runRouter(financeExtendedRouter, "POST", "/money-transfers/t-1/reverse", { user: adminUser, body: { reason: "test" } })).status).toBe(403);
    expect((await runRouter(financeExtendedRouter, "POST", "/journal-entries/j-1/reverse", { user: adminUser, body: { reason: "test" } })).status).toBe(403);

    // Inventory & Purchase & Sales Order new endpoints -> 403 for ADMIN
    expect((await runRouter(inventoryRouter, "DELETE", "/counts/c-1", { token: adminToken })).status).toBe(403);
    expect((await runRouter(inventoryRouter, "DELETE", "/damaged/d-1", { token: adminToken })).status).toBe(403);
    expect((await runRouter(purchaseRouter, "PUT", "/pur-1", { token: adminToken, body: { notes: "x" } })).status).toBe(403);
    expect((await runRouter(salesOrderRouter, "DELETE", "/so-1", { user: adminUser })).status).toBe(403);
  });
});
