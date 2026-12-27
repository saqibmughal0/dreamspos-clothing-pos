import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";
import { branchPricingAccessService } from "../src/modules/settings/branchPricingAccess.service";
import { saleService } from "../src/modules/sales/sale.service";
import { prisma } from "@dreamspos/database";

describe("Create Sale — Dynamic Branch-Based Pricing Category Resolution", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Canal Point Cashier: resolves SUPER_WHOLESALE default for generic Walk-in Customer (no 403), allows WHOLESALE, and blocks restricted WALK_IN (403)", async () => {
    const canalPointRule = {
      id: "rule-st01",
      companyId: "comp-1",
      storeId: "st-01",
      isActive: true,
      allowedCategories: JSON.stringify(["SUPER_WHOLESALE", "WHOLESALE"]),
      defaultCategory: "SUPER_WHOLESALE",
      store: { id: "st-01", name: "Canal Point" },
      role: { id: "r-cashier", name: "CASHIER" },
    };

    vi.spyOn(branchPricingAccessService, "isFeatureEnabled").mockResolvedValue(true);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findFirst").mockResolvedValue(canalPointRule);

    const access = await branchPricingAccessService.getEffectiveAccessForUser(
      "comp-1",
      { id: "u-cashier-1", role: UserRole.CASHIER, storeId: "st-01" },
      "st-01"
    );
    expect(access.defaultCategory).toBe("SUPER_WHOLESALE");
    expect(access.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE"]);
    expect(access.allowedCategories).not.toContain("WALK_IN");

    // Authorized default SUPER_WHOLESALE passes
    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        "comp-1",
        { id: "u-cashier-1", role: UserRole.CASHIER, storeId: "st-01" },
        "st-01",
        "SUPER_WHOLESALE"
      )
    ).resolves.toMatchObject({ defaultCategory: "SUPER_WHOLESALE" });

    // Authorized WHOLESALE passes
    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        "comp-1",
        { id: "u-cashier-1", role: UserRole.CASHIER, storeId: "st-01" },
        "st-01",
        "WHOLESALE"
      )
    ).resolves.toMatchObject({ defaultCategory: "SUPER_WHOLESALE" });

    // Restricted WALK_IN throws 403
    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        "comp-1",
        { id: "u-cashier-1", role: UserRole.CASHIER, storeId: "st-01" },
        "st-01",
        "WALK_IN"
      )
    ).rejects.toThrow("This customer pricing category is not permitted for your branch.");
  });

  it("2. Azam Market Cashier: resolves WALK_IN default, allows WHOLESALE, and blocks restricted SUPER_WHOLESALE (403)", async () => {
    const azamRule = {
      id: "rule-st02",
      companyId: "comp-1",
      storeId: "st-02",
      isActive: true,
      allowedCategories: JSON.stringify(["WHOLESALE", "WALK_IN"]),
      defaultCategory: "WALK_IN",
      store: { id: "st-02", name: "Azam Market" },
      role: { id: "r-cashier", name: "CASHIER" },
    };

    vi.spyOn(branchPricingAccessService, "isFeatureEnabled").mockResolvedValue(true);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findFirst").mockResolvedValue(azamRule);

    const access = await branchPricingAccessService.getEffectiveAccessForUser(
      "comp-1",
      { id: "u-cashier-2", role: UserRole.CASHIER, storeId: "st-02" },
      "st-02"
    );
    expect(access.defaultCategory).toBe("WALK_IN");
    expect(access.allowedCategories).toEqual(["WHOLESALE", "WALK_IN"]);

    await expect(
      branchPricingAccessService.assertPricingCategoryAllowed(
        "comp-1",
        { id: "u-cashier-2", role: UserRole.CASHIER, storeId: "st-02" },
        "st-02",
        "SUPER_WHOLESALE"
      )
    ).rejects.toThrow("This customer pricing category is not permitted for your branch.");
  });

  it("3. Genuine Super Admin retains unrestricted access to all 3 pricing categories, and CASHIER rules do not restrict unrelated roles without rules", async () => {
    vi.spyOn(branchPricingAccessService, "isFeatureEnabled").mockResolvedValue(true);
    vi.spyOn((prisma as any).branchPricingAccessRule, "findFirst").mockResolvedValue(null);

    const saAccess = await branchPricingAccessService.getEffectiveAccessForUser(
      "comp-1",
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: "st-01" },
      "st-01"
    );
    expect(saAccess.restricted).toBe(false);
    expect(saAccess.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);

    const adminAccess = await branchPricingAccessService.getEffectiveAccessForUser(
      "comp-1",
      { id: "u-admin", role: UserRole.ADMIN, storeId: "st-01" },
      "st-01"
    );
    expect(adminAccess.restricted).toBe(false);
    expect(adminAccess.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);
  });

  it("4. saleService.createOnlineSale rejects overriding a registered customer's assigned pricing category (403) without deducting stock", async () => {
    vi.spyOn(branchPricingAccessService, "getEffectiveAccessForUser").mockResolvedValue({
      featureEnabled: true,
      restricted: true,
      unrestrictedReason: null,
      storeId: "st-01",
      storeName: "Canal Point",
      roleName: "CASHIER",
      ruleId: "rule-st01",
      allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
      defaultCategory: "SUPER_WHOLESALE",
      availableCategories: [
        { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
        { code: "WHOLESALE", label: "Wholesale" },
      ],
    });

    const stockUpdateSpy = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        store: { findFirst: vi.fn().mockResolvedValue({ id: "st-01", name: "Canal Point", isActive: true }) },
        customer: {
          findFirst: vi.fn().mockResolvedValue({
            id: "cust-ws-1",
            customerType: "WHOLESALE",
            discountType: "PERCENTAGE",
            discountPercent: 0,
          }),
        },
        stockBalance: { updateMany: stockUpdateSpy },
      };
      return fn(tx);
    });

    await expect(
      saleService.createOnlineSale(
        "comp-1",
        "st-01",
        "u-cashier-1",
        {
          storeId: "st-01",
          channel: "MANUAL",
          customerId: "cust-ws-1",
          pricingCategory: "SUPER_WHOLESALE",
          items: [{ productId: "p-1", quantity: 1, unitPrice: 4200, discountAmount: 0, taxAmount: 0 }],
          payments: [{ method: "CASH", amount: 4200 }],
        } as any,
        "wh-1",
        UserRole.CASHIER
      )
    ).rejects.toThrow("Cannot override a registered customer's assigned pricing category.");

    expect(stockUpdateSpy).not.toHaveBeenCalled();
  });
});
