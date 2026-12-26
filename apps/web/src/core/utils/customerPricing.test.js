import { describe, it, expect } from "vitest";
import {
  formatPricingCategoryLabel,
  normalizePricingCategory,
  validateProductPricingForm,
} from "./customerPricing";
import { usePosStore } from "../posStore";

describe("Frontend Customer-Based Pricing Utilities & POS Cart Repricing", () => {
  it("validates product pricing hierarchy (Cost <= Super Wholesale <= Wholesale <= Retail / Walk-in)", () => {
    expect(
      validateProductPricingForm(
        { costPrice: "4000", superWholesalePrice: "4200", wholesalePrice: "4500", sellingPrice: "7500" },
        true
      )
    ).toEqual({});

    // Equal adjacent prices allowed
    expect(
      validateProductPricingForm(
        { costPrice: "4000", superWholesalePrice: "4000", wholesalePrice: "4000", sellingPrice: "4000" },
        true
      )
    ).toEqual({});

    // Missing tiers blocked when feature ON, allowed when feature OFF
    const missingOn = validateProductPricingForm(
      { costPrice: "4000", superWholesalePrice: "", wholesalePrice: "", sellingPrice: "7500" },
      true
    );
    expect(missingOn.superWholesalePrice).toBeTruthy();
    expect(missingOn.wholesalePrice).toBeTruthy();

    expect(
      validateProductPricingForm(
        { costPrice: "4000", superWholesalePrice: "", wholesalePrice: "", sellingPrice: "7500" },
        false
      )
    ).toEqual({});

    // Invalid hierarchy blocked
    const bad = validateProductPricingForm(
      { costPrice: "4000", superWholesalePrice: "3900", wholesalePrice: "4500", sellingPrice: "4400" },
      true
    );
    expect(bad.superWholesalePrice).toContain("Cost");
    expect(bad.sellingPrice).toContain("Wholesale");
  });

  it("normalizes and formats customer pricing categories cleanly", () => {
    expect(normalizePricingCategory("SUPER_WHOLESALE")).toBe("SUPER_WHOLESALE");
    expect(normalizePricingCategory("Wholesale")).toBe("WHOLESALE");
    expect(normalizePricingCategory(null)).toBe("WALK_IN");
    expect(formatPricingCategoryLabel("SUPER_WHOLESALE")).toBe("Super Wholesale");
    expect(formatPricingCategoryLabel("WHOLESALE")).toBe("Wholesale");
    expect(formatPricingCategoryLabel("WALK_IN")).toBe("Retail / Walk-in");
  });

  it("reprices POS cart items and clears manual discounts when switching customer categories", () => {
    usePosStore.getState().clearCart();
    usePosStore.getState().addItem({
      id: "prod-1",
      name: "Embroidered Lawn",
      sku: "LWN-001",
      sellingPrice: 7500,
      taxRate: 0,
      stockQty: 50,
      maxDiscountPerPiece: 3000,
      hasValidCostPrice: true,
    });
    usePosStore.getState().updateUnitDiscount("prod-1", 500);
    usePosStore.getState().setOrderDiscount(200);

    expect(usePosStore.getState().cart[0].price).toBe(7500);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(500);
    expect(usePosStore.getState().orderDiscount).toBe(200);

    // Switch to Wholesale customer: price updates to 4,500, maxDiscountPerPiece to 300, manual discounts cleared
    usePosStore.getState().syncCartWithCatalog(
      [
        {
          id: "prod-1",
          sellingPrice: 4500,
          effectiveSellingPrice: 4500,
          stockQuantity: 50,
          maxDiscountPerPiece: 300,
          hasValidCostPrice: true,
        },
      ],
      { repriceItems: true, clearManualDiscounts: true }
    );

    const updated = usePosStore.getState();
    expect(updated.cart[0].price).toBe(4500);
    expect(updated.cart[0].unitDiscount).toBe(0);
    expect(updated.cart[0].discount).toBe(0);
    expect(updated.cart[0].maxDiscountPerPiece).toBe(300);
    expect(updated.orderDiscount).toBe(0);

    // Quantity 10 Pcs across repeated switches: Retail (75,000) -> Super Wholesale (42,000) -> Wholesale (45,000)
    usePosStore.getState().updateQuantity("prod-1", 10);
    usePosStore.getState().syncCartWithCatalog(
      [{ id: "prod-1", sellingPrice: 4200, effectiveSellingPrice: 4200, stockQuantity: 50, maxDiscountPerPiece: 200, hasValidCostPrice: true }],
      { repriceItems: true, clearManualDiscounts: true }
    );
    expect(usePosStore.getState().getGrandTotal()).toBe(42000);

    usePosStore.getState().syncCartWithCatalog(
      [{ id: "prod-1", sellingPrice: 4500, effectiveSellingPrice: 4500, stockQuantity: 50, maxDiscountPerPiece: 300, hasValidCostPrice: true }],
      { repriceItems: true, clearManualDiscounts: true }
    );
    expect(usePosStore.getState().getGrandTotal()).toBe(45000);

    usePosStore.getState().syncCartWithCatalog(
      [{ id: "prod-1", sellingPrice: 7500, effectiveSellingPrice: 7500, stockQuantity: 50, maxDiscountPerPiece: 3000, hasValidCostPrice: true }],
      { repriceItems: true, clearManualDiscounts: true }
    );
    expect(usePosStore.getState().getGrandTotal()).toBe(75000);

    usePosStore.getState().clearCart();
  });
});
