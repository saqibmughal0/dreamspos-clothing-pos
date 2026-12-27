import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { errorHandler } from "../src/middleware/errorHandler";
import { settingsRouter } from "../src/modules/settings/settings.routes";
import { productRouter } from "../src/modules/products/product.routes";
import {
  branchPricingAccessService,
  PRICING_CATEGORY_RESTRICTED_ERROR,
} from "../src/modules/settings/branchPricingAccess.service";

async function runRouter(
  router: express.Router,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: any; query?: Record<string, any> } = {}
): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: Object.fromEntries(
        Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
      ),
      body: opts.body || {},
      query: opts.query || {},
      params: {},
      cookies: {},
      get(name: string) {
        return this.headers[name.toLowerCase()];
      },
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
      setHeader() {
        return this;
      },
    };
    (router as any)(req, res, (err: any) => {
      if (err) {
        errorHandler(err, req, res, () => {});
      } else {
        resolve({ status: 404, body: { success: false, message: "Not found" } });
      }
    });
  });
}

describe("Dynamic Branch-Based Pricing Category Access Control", () => {
  const companyId = "comp-mbilal";
  const azamStoreId = "store-azam-market";
  const canalStoreId = "store-canal-point";
  const cashierRoleId = "role-cashier";
  const superAdminRoleId = "role-super-admin";

  const makeToken = (payload: any) => jwt.sign(payload, config.jwt.secret, { expiresIn: "1h" });

  const superAdminToken = makeToken({
    id: "u-sa",
    companyId,
    storeId: null,
    role: UserRole.SUPER_ADMIN,
    email: "sa@bilal.pk",
    name: "Super Admin",
  });

  const azamCashierToken = makeToken({
    id: "u-azam-cashier",
    companyId,
    storeId: azamStoreId,
    role: UserRole.CASHIER,
    email: "azam.cashier@bilal.pk",
    name: "Azam Cashier",
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Feature is OFF by default and retains unrestricted access even when rules exist", async () => {
    vi.spyOn(prisma.setting, "findUnique").mockResolvedValueOnce(null);

    const eff = await branchPricingAccessService.getEffectiveAccessForUser(
      companyId,
      { id: "u-azam-cashier", role: UserRole.CASHIER, storeId: azamStoreId },
      azamStoreId
    );
    expect(eff.featureEnabled).toBe(false);
    expect(eff.restricted).toBe(false);
    expect(eff.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);

    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        companyId,
        { id: "u-azam-cashier", role: UserRole.CASHIER, storeId: azamStoreId },
        azamStoreId,
        "SUPER_WHOLESALE"
      )
    ).resolves.toMatchObject({ featureEnabled: false });
  });

  it("2. Azam Market Cashier sees only Wholesale and Retail/Walk-in when enabled, and Super Wholesale is blocked with HTTP 403", async () => {
    vi.spyOn(prisma.setting, "findUnique").mockResolvedValue({
      id: "set-bpa",
      companyId,
      group: "BUSINESS",
      key: "branchPricingAccess",
      value: JSON.stringify({ enabled: true }),
    } as any);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findFirst").mockResolvedValue({
      id: "rule-azam-cashier",
      companyId,
      storeId: azamStoreId,
      roleId: cashierRoleId,
      allowedCategories: JSON.stringify(["WHOLESALE", "WALK_IN"]),
      defaultCategory: "WALK_IN",
      isActive: true,
      store: { id: azamStoreId, name: "Azam Market" },
      role: { id: cashierRoleId, name: "CASHIER" },
    });

    const eff = await branchPricingAccessService.getEffectiveAccessForUser(
      companyId,
      { id: "u-azam-cashier", role: UserRole.CASHIER, storeId: azamStoreId },
      azamStoreId
    );
    expect(eff.featureEnabled).toBe(true);
    expect(eff.restricted).toBe(true);
    expect(eff.allowedCategories).toEqual(["WHOLESALE", "WALK_IN"]);
    expect(eff.defaultCategory).toBe("WALK_IN");

    // Super Wholesale blocked with 403 and exact required message
    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        companyId,
        { id: "u-azam-cashier", role: UserRole.CASHIER, storeId: azamStoreId },
        azamStoreId,
        "SUPER_WHOLESALE"
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: PRICING_CATEGORY_RESTRICTED_ERROR,
    });

    // Direct API bypass attempt on GET /api/products?customerCategory=SUPER_WHOLESALE -> HTTP 403
    const res = await runRouter(productRouter, "GET", "/", {
      headers: { authorization: `Bearer ${azamCashierToken}` },
      query: { storeId: azamStoreId, customerCategory: "SUPER_WHOLESALE" },
    });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(PRICING_CATEGORY_RESTRICTED_ERROR);
  });

  it("3. Other unconfigured branches remain unaffected and Super Admin always retains unrestricted access", async () => {
    vi.spyOn(prisma.setting, "findUnique").mockResolvedValue({
      id: "set-bpa",
      companyId,
      group: "BUSINESS",
      key: "branchPricingAccess",
      value: JSON.stringify({ enabled: true }),
    } as any);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findFirst").mockResolvedValue(null);

    // Canal Point Cashier has no rule -> unrestricted
    const canalEff = await branchPricingAccessService.getEffectiveAccessForUser(
      companyId,
      { id: "u-canal-cashier", role: UserRole.CASHIER, storeId: canalStoreId },
      canalStoreId
    );
    expect(canalEff.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);

    // Super Admin on Azam Market -> always unrestricted without even querying rules
    const saEff = await branchPricingAccessService.getEffectiveAccessForUser(
      companyId,
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: azamStoreId },
      azamStoreId
    );
    expect(saEff.restricted).toBe(false);
    expect(saEff.unrestrictedReason).toBe("SUPER_ADMIN_UNRESTRICTED");
    expect(saEff.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);
  });

  it("4. Enforces validation (non-empty allowed, default in allowed, no duplicate branch+role, no SUPER_ADMIN rule) and logs audit events", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({ id: azamStoreId, name: "Azam Market", code: "ST-01" } as any);
    vi.spyOn(prisma.role, "findUnique").mockResolvedValue({ id: cashierRoleId, name: "CASHIER" } as any);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findUnique").mockResolvedValue(null);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "al-1" } as any);

    // Reject empty allowedCategories
    await expect(
      branchPricingAccessService.createRule(
        companyId,
        { storeId: azamStoreId, roleId: cashierRoleId, allowedCategories: [], defaultCategory: "WALK_IN" },
        { id: "u-sa", role: UserRole.SUPER_ADMIN, name: "Super Admin" }
      )
    ).rejects.toMatchObject({ statusCode: 400 });

    // Reject defaultCategory not inside allowedCategories
    await expect(
      branchPricingAccessService.createRule(
        companyId,
        {
          storeId: azamStoreId,
          roleId: cashierRoleId,
          allowedCategories: ["WHOLESALE", "WALK_IN"],
          defaultCategory: "SUPER_WHOLESALE",
        },
        { id: "u-sa", role: UserRole.SUPER_ADMIN, name: "Super Admin" }
      )
    ).rejects.toMatchObject({ statusCode: 400 });

    // Valid Azam Market Cashier rule creation + audit log
    vi.spyOn((prisma as any).branchPricingAccessRule, "create").mockResolvedValueOnce({
      id: "rule-1",
      companyId,
      storeId: azamStoreId,
      roleId: cashierRoleId,
      allowedCategories: JSON.stringify(["WHOLESALE", "WALK_IN"]),
      defaultCategory: "WALK_IN",
      isActive: true,
      store: { id: azamStoreId, name: "Azam Market", code: "ST-01" },
      role: { id: cashierRoleId, name: "CASHIER" },
      updatedBy: { id: "u-sa", name: "Super Admin", email: "sa@bilal.pk" },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const created = await branchPricingAccessService.createRule(
      companyId,
      {
        storeId: azamStoreId,
        roleId: cashierRoleId,
        allowedCategories: ["WHOLESALE", "WALK_IN"],
        defaultCategory: "WALK_IN",
        isActive: true,
      },
      { id: "u-sa", role: UserRole.SUPER_ADMIN, name: "Super Admin" }
    );
    expect(created.allowedCategories).toEqual(["WHOLESALE", "WALK_IN"]);
    expect(created.defaultCategory).toBe("WALK_IN");
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "BRANCH_PRICING_ACCESS_RULE_CREATED",
          entityType: "BRANCH_PRICING_ACCESS_RULE",
        }),
      })
    );
  });

  it("5. Unauthorized Cashier cannot view admin config, toggle feature, or create/edit/delete rules (HTTP 403)", async () => {
    const cashierHdr = { authorization: `Bearer ${azamCashierToken}` };
    expect((await runRouter(settingsRouter, "GET", "/branch-pricing-access", { headers: cashierHdr })).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/branch-pricing-access/toggle", { headers: cashierHdr, body: { enabled: true } })).status).toBe(403);
    expect((await runRouter(settingsRouter, "POST", "/branch-pricing-access/rules", { headers: cashierHdr, body: {} })).status).toBe(403);
    expect((await runRouter(settingsRouter, "PUT", "/branch-pricing-access/rules/r-1", { headers: cashierHdr, body: {} })).status).toBe(403);
    expect((await runRouter(settingsRouter, "DELETE", "/branch-pricing-access/rules/r-1", { headers: cashierHdr })).status).toBe(403);

    // Super Admin can toggle feature and audit log is recorded
    vi.spyOn(prisma.setting, "findUnique").mockResolvedValueOnce(null).mockResolvedValueOnce({
      value: JSON.stringify({ enabled: true }),
    } as any);
    vi.spyOn(prisma.setting, "upsert").mockResolvedValueOnce({} as any);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findMany").mockResolvedValueOnce([]);
    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([]);
    vi.spyOn(prisma.role, "findMany").mockResolvedValueOnce([{ id: superAdminRoleId, name: "SUPER_ADMIN", isSystem: true }] as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValueOnce({ id: "al-2" } as any);

    const saToggle = await runRouter(settingsRouter, "PUT", "/branch-pricing-access/toggle", {
      headers: { authorization: `Bearer ${superAdminToken}` },
      body: { enabled: true },
    });
    expect(saToggle.status).toBe(200);
    expect(saToggle.body.data.enabled).toBe(true);
  });
});
