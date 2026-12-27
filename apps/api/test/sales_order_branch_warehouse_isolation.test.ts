import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";
import { salesOrderService } from "../src/modules/sales/salesOrder.service";
import { branchPricingAccessService } from "../src/modules/settings/branchPricingAccess.service";
import { prisma } from "@dreamspos/database";

describe("Sales Orders — Strict Branch & Warehouse Access Isolation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Rejects cross-branch createOrder (403) for Canal Point Cashier, Normal Admin, and non-system SUPER_ADMIN", async () => {
    for (const scope of [
      { role: UserRole.CASHIER, userStoreId: "st-canal", isSystemRole: true },
      { role: UserRole.ADMIN, userStoreId: "st-canal", isSystemRole: true },
      { role: UserRole.SUPER_ADMIN, userStoreId: "st-canal", isSystemRole: false },
      { role: UserRole.ADMIN, userStoreId: null, isSystemRole: true },
    ]) {
      await expect(
        salesOrderService.createOrder("comp-1", "u-1", scope, {
          storeId: "st-azam",
          warehouseId: "wh-azam",
          items: [{ productId: "p-1", orderedQty: 2, unitPrice: 1000 }],
        })
      ).rejects.toThrow(/authorized branch|another branch/i);
    }
  });

  it("2. Rejects unauthorized fulfillment warehouse (Main Warehouse or Azam Market Warehouse) for Canal Point user (403) and mismatched store warehouse even for Super Admin", async () => {
    // Canal Point Cashier tries Main Warehouse (storeId: null) -> 403
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "st-canal", name: "Canal Point", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-main", name: "Main Warehouse", storeId: null, isActive: true } as any);

    await expect(
      salesOrderService.createOrder(
        "comp-1",
        "u-cashier",
        { role: UserRole.CASHIER, userStoreId: "st-canal", isSystemRole: true },
        {
          storeId: "st-canal",
          warehouseId: "wh-main",
          items: [{ productId: "p-1", orderedQty: 2, unitPrice: 1000 }],
        }
      )
    ).rejects.toThrow("Selected fulfillment warehouse is not authorized for your assigned branch");

    // Genuine Super Admin tries Canal Point + Azam Market Warehouse -> 403
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "st-canal", name: "Canal Point", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam", isActive: true } as any);

    await expect(
      salesOrderService.createOrder(
        "comp-1",
        "u-sa",
        { role: UserRole.SUPER_ADMIN, userStoreId: null, isSystemRole: true },
        {
          storeId: "st-canal",
          warehouseId: "wh-azam",
          items: [{ productId: "p-1", orderedQty: 2, unitPrice: 1000 }],
        }
      )
    ).rejects.toThrow("does not belong to the chosen branch");
  });

  it("3. Rejects cross-branch confirmOrder (stock reservation) and fulfillOrder (403) without mutating stock", async () => {
    const stockSpy = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        salesOrder: {
          findFirst: vi.fn().mockResolvedValue({
            id: "so-azam-1",
            orderNumber: "SO-001",
            storeId: "st-azam",
            warehouseId: "wh-azam",
            status: "DRAFT",
            items: [],
          }),
        },
        stockBalance: { updateMany: stockSpy },
      };
      return fn(tx);
    });

    await expect(
      salesOrderService.confirmOrder("comp-1", "so-azam-1", "u-canal", {
        role: UserRole.ADMIN,
        userStoreId: "st-canal",
        isSystemRole: true,
      })
    ).rejects.toThrow("cannot confirm a sales order for another branch");

    await expect(
      salesOrderService.fulfillOrder(
        "comp-1",
        "so-azam-1",
        "u-canal",
        { role: UserRole.CASHIER, userStoreId: "st-canal", isSystemRole: true },
        { items: [{ orderItemId: "oi-1", quantity: 1 }] }
      )
    ).rejects.toThrow("cannot fulfill a sales order for another branch");

    expect(stockSpy).not.toHaveBeenCalled();
  });

  it("4. Enforces Canal Point Cashier pricing category restrictions (blocks WALK_IN 403) during createOrder", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "st-canal", name: "Canal Point", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-canal", name: "Canal Point Store Inventory", storeId: "st-canal", isActive: true } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([{ id: "p-1", name: "Kurta", sellingPrice: 5000, costPrice: 2000 }] as any);
    vi.spyOn(branchPricingAccessService, "getEffectiveAccessForUser").mockResolvedValueOnce({
      featureEnabled: true,
      restricted: true,
      unrestrictedReason: null,
      storeId: "st-canal",
      storeName: "Canal Point",
      roleName: "CASHIER",
      ruleId: "r-1",
      allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
      defaultCategory: "SUPER_WHOLESALE",
      availableCategories: [
        { code: "SUPER_WHOLESALE", label: "Super Wholesale" },
        { code: "WHOLESALE", label: "Wholesale" },
      ],
    });
    vi.spyOn(branchPricingAccessService, "assertPricingCategoryAllowed").mockRejectedValueOnce(
      new Error("This customer pricing category is not permitted for your branch.")
    );

    await expect(
      salesOrderService.createOrder(
        "comp-1",
        "u-cashier",
        { role: UserRole.CASHIER, userStoreId: "st-canal", isSystemRole: true },
        {
          storeId: "st-canal",
          warehouseId: "wh-canal",
          pricingCategory: "WALK_IN",
          items: [{ productId: "p-1", orderedQty: 1, unitPrice: 5000 }],
        }
      )
    ).rejects.toThrow("This customer pricing category is not permitted for your branch.");
  });
});
