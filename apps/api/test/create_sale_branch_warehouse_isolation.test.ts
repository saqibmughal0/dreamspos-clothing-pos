import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
import { branchPricingAccessService } from "../src/modules/settings/branchPricingAccess.service";
import { prisma } from "@dreamspos/database";

function makeToken(role: UserRole, storeId: string | null, isSystemRole = true) {
  return jwt.sign(
    {
      id: `user-${role}-${storeId || "none"}`,
      companyId: "comp-1",
      email: `${role.toLowerCase()}@bilalofficial.com`,
      role,
      storeId,
      isSystemRole,
    },
    config.jwt.secret
  );
}

async function runRouter(
  method: string,
  url: string,
  token: string,
  body: any = {}
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: { authorization: `Bearer ${token}` },
      body,
      query: {},
      params: {},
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
      setHeader() {},
    };
    saleRouter(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Create Sale — Strict Branch & Warehouse Access Isolation", () => {
  const canalCashierToken = makeToken(UserRole.CASHIER, "st-canal", true);
  const azamCashierToken = makeToken(UserRole.CASHIER, "st-azam", true);
  const canalAdminToken = makeToken(UserRole.ADMIN, "st-canal", true);
  const unassignedAdminToken = makeToken(UserRole.ADMIN, null, true);
  const fakeSuperToken = makeToken(UserRole.SUPER_ADMIN, "st-canal", false);
  const genuineSuperToken = makeToken(UserRole.SUPER_ADMIN, null, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. GET /create-context returns ONLY Canal Point & its linked warehouse for Canal Point Cashier and Normal Admin (zero Azam Market, zero Main Warehouse, zero future branches)", async () => {
    for (const token of [canalCashierToken, canalAdminToken, fakeSuperToken]) {
      vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({ storeId: "st-canal" } as any);
      const storeFindSpy = vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([
        { id: "st-canal", name: "Canal Point", code: "ST-01" },
      ] as any);
      const whFindSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
        { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-INV-01", storeId: "st-canal" },
      ] as any);

      const res = await runRouter("GET", "/create-context", token);
      expect(res.status).toBe(200);
      expect(res.body.data.isUnrestricted).toBe(false);
      expect(res.body.data.stores).toEqual([{ id: "st-canal", name: "Canal Point", code: "ST-01" }]);
      expect(res.body.data.warehouses).toEqual([
        { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-INV-01", storeId: "st-canal" },
      ]);
      expect(storeFindSpy).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: "st-canal", isActive: true }) })
      );
      expect(whFindSpy).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ storeId: "st-canal", isActive: true }) })
      );
    }
  });

  it("2. GET /create-context returns empty lists + configError for unassigned non-Super-Admin, and all active branches/warehouses ONLY for genuine system Super Admin", async () => {
    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({ storeId: null } as any);
    const unassignedRes = await runRouter("GET", "/create-context", unassignedAdminToken);
    expect(unassignedRes.status).toBe(200);
    expect(unassignedRes.body.data.isUnrestricted).toBe(false);
    expect(unassignedRes.body.data.stores).toEqual([]);
    expect(unassignedRes.body.data.warehouses).toEqual([]);
    expect(unassignedRes.body.data.configError).toContain("not been assigned an authorized branch");

    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([
      { id: "st-canal", name: "Canal Point", code: "ST-01" },
      { id: "st-azam", name: "Azam Market", code: "ST-02" },
      { id: "st-future", name: "Future Branch", code: "ST-03" },
    ] as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null },
      { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" },
      { id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-02", storeId: "st-azam" },
    ] as any);

    const saRes = await runRouter("GET", "/create-context", genuineSuperToken);
    expect(saRes.status).toBe(200);
    expect(saRes.body.data.isUnrestricted).toBe(true);
    expect(saRes.body.data.stores).toHaveLength(3);
    expect(saRes.body.data.warehouses).toHaveLength(3);
  });

  it("3. POST /sales rejects manipulated branchId (403) for Canal Point Cashier, Azam Market Cashier, and Normal Admin", async () => {
    for (const [token, wrongStore] of [
      [canalCashierToken, "st-azam"],
      [azamCashierToken, "st-canal"],
      [canalAdminToken, "st-azam"],
      [unassignedAdminToken, "st-canal"],
    ] as const) {
      const res = await runRouter("POST", "/", token, {
        storeId: wrongStore,
        channel: "MANUAL",
        items: [{ productId: "p-1", quantity: 1, unitPrice: 1000 }],
        payments: [{ method: "CASH", amount: 1000 }],
      });
      expect(res.status).toBe(403);
    }
  });

  it("4. saleService.createOnlineSale blocks unauthorized warehouseId (Azam Market Warehouse or Main Warehouse) for Canal Point user (403) without deducting stock, AND blocks mismatched store warehouse even for Super Admin", async () => {
    vi.spyOn(branchPricingAccessService, "getEffectiveAccessForUser").mockResolvedValue({
      featureEnabled: false,
      restricted: false,
      unrestrictedReason: "FEATURE_DISABLED",
      storeId: "st-canal",
      storeName: "Canal Point",
      roleName: "CASHIER",
      ruleId: null,
      allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"],
      defaultCategory: "SUPER_WHOLESALE",
      availableCategories: [],
    });
    vi.spyOn(branchPricingAccessService, "assertPricingCategoryAllowed").mockResolvedValue({} as any);

    const stockSpy = vi.fn();
    // Canal Point cashier attempts to deduct from Main Warehouse (storeId: null) -> 403
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        store: { findFirst: vi.fn().mockResolvedValue({ id: "st-canal", name: "Canal Point", isActive: true }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-main", name: "Main Warehouse", storeId: null, isActive: true }) },
        stockBalance: { updateMany: stockSpy },
      };
      return fn(tx);
    });

    await expect(
      saleService.createOnlineSale(
        "comp-1",
        "st-canal",
        "u-cashier-1",
        {
          storeId: "st-canal",
          channel: "MANUAL",
          items: [{ productId: "p-1", quantity: 1, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
          payments: [{ method: "CASH", amount: 1000 }],
        } as any,
        "wh-main",
        UserRole.CASHIER,
        undefined,
        false
      )
    ).rejects.toThrow("Selected warehouse is not authorized for your assigned branch");
    expect(stockSpy).not.toHaveBeenCalled();

    // Super Admin attempts to sell on Canal Point using Azam Market's store warehouse -> 403
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        store: { findFirst: vi.fn().mockResolvedValue({ id: "st-canal", name: "Canal Point", isActive: true }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam", isActive: true }) },
        stockBalance: { updateMany: stockSpy },
      };
      return fn(tx);
    });

    await expect(
      saleService.createOnlineSale(
        "comp-1",
        "st-canal",
        "u-sa",
        {
          storeId: "st-canal",
          channel: "MANUAL",
          items: [{ productId: "p-1", quantity: 1, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
          payments: [{ method: "CASH", amount: 1000 }],
        } as any,
        "wh-azam",
        UserRole.SUPER_ADMIN,
        undefined,
        true
      )
    ).rejects.toThrow("does not belong to the chosen branch");
    expect(stockSpy).not.toHaveBeenCalled();
  });
});
