import { describe, it, expect, beforeEach } from "vitest";
import {
  validatePosQuantityInput,
  validatePosItemDiscount,
  validatePosCartProtection,
} from "./posDiscountProtection";
import { usePosStore } from "./posStore";

describe("POS Frontend Integer Quantity, Discount Input & Cost Price Protection", () => {
  beforeEach(() => {
    usePosStore.getState().resetPosContext();
  });

  it("1. Validates whole-number manual quantities and active store stock limits", () => {
    expect(validatePosQuantityInput("1", 10)).toEqual({ valid: true, value: 1 });
    expect(validatePosQuantityInput("5", 10)).toEqual({ valid: true, value: 5 });
    expect(validatePosQuantityInput("100", 1000)).toEqual({ valid: true, value: 100 });
    expect(validatePosQuantityInput("1000", 1000)).toEqual({ valid: true, value: 1000 });

    expect(validatePosQuantityInput("0", 10).valid).toBe(false);
    expect(validatePosQuantityInput("-5", 10).valid).toBe(false);
    expect(validatePosQuantityInput("1.5", 10).valid).toBe(false);
    expect(validatePosQuantityInput("11", 10)).toEqual({
      valid: false,
      value: 11,
      error: "Only 10 in stock at this store.",
    });
  });

  it("2. Enforces whole-number item discount and exact cashier max discount message (Cost 4,200 / Selling 4,500)", () => {
    const item = {
      name: "Silk Kurta",
      price: 4500,
      maxDiscountPerPiece: 300,
      hasValidCostPrice: true,
    };

    expect(validatePosItemDiscount(item, "", true)).toEqual({ valid: true, value: 0 });
    expect(validatePosItemDiscount(item, "0", true)).toEqual({ valid: true, value: 0 });
    expect(validatePosItemDiscount(item, "100", true)).toEqual({ valid: true, value: 100 });
    expect(validatePosItemDiscount(item, "300", true)).toEqual({ valid: true, value: 300 });

    expect(validatePosItemDiscount(item, "301", true)).toEqual({
      valid: false,
      value: 301,
      error: "Selling price cannot be lower than the product cost price. Maximum allowed discount for this item is Rs 300.",
    });
    expect(validatePosItemDiscount(item, "310", true)).toEqual({
      valid: false,
      value: 310,
      error: "Selling price cannot be lower than the product cost price. Maximum allowed discount for this item is Rs 300.",
    });
    expect(validatePosItemDiscount(item, "4500", true)).toEqual({
      valid: false,
      value: 4500,
      error: "Selling price cannot be lower than the product cost price. Maximum allowed discount for this item is Rs 300.",
    });
    expect(validatePosItemDiscount(item, "10.5", true).valid).toBe(false);
    expect(validatePosItemDiscount(item, "-50", true).valid).toBe(false);

    // Global Minimum Selling Price Protection: Non-cashier (Admin/Super Admin) is ALSO blocked below cost price
    expect(validatePosItemDiscount(item, "300", false)).toEqual({ valid: true, value: 300 });
    expect(validatePosItemDiscount(item, "500", false)).toEqual({
      valid: false,
      value: 500,
      error: "Selling price cannot be lower than the product cost price. Maximum allowed discount for this item is Rs 300.",
    });
    expect(validatePosItemDiscount(item, "4500", false).valid).toBe(false);
    expect(validatePosItemDiscount(item, "12.5", false).valid).toBe(false);
  });

  it("3. Blocks overall discount bypass on single and multi-product carts and rejects missing cost price", () => {
    const cart = [
      {
        cartKey: "p1",
        productId: "p1",
        name: "Kurta",
        price: 4500,
        quantity: 1,
        unitDiscount: 0,
        discount: 0,
        stockQty: 20,
        maxDiscountPerPiece: 300,
        hasValidCostPrice: true,
      },
      {
        cartKey: "p2",
        productId: "p2",
        name: "Shawl",
        price: 2000,
        quantity: 1,
        unitDiscount: 0,
        discount: 0,
        stockQty: 20,
        maxDiscountPerPiece: 1000,
        hasValidCostPrice: true,
      },
    ];

    const ok = validatePosCartProtection({
      cart,
      effectiveOrderDiscount: 433,
      isCashier: true,
    });
    expect(ok.valid).toBe(true);
    expect(ok.maxAllowedOverallDiscount).toBe(433);

    const blocked = validatePosCartProtection({
      cart,
      effectiveOrderDiscount: 434,
      isCashier: true,
    });
    expect(blocked.valid).toBe(false);
    expect(blocked.orderDiscountError).toContain("Rs 433");

    const invalidCost = validatePosCartProtection({
      cart: [{ ...cart[0], maxDiscountPerPiece: null, hasValidCostPrice: false }],
      effectiveOrderDiscount: 0,
      isCashier: true,
    });
    expect(invalidCost.valid).toBe(false);
    expect(invalidCost.blockingReason).toMatch(/Cost price is missing or invalid/i);
  });

  it("4. Revalidates restored held orders when synced with updated catalog limits", () => {
    const store = usePosStore.getState();
    store.addItem({
      id: "p1",
      name: "Kurta",
      sku: "K-1",
      sellingPrice: 4500,
      stockQty: 10,
      maxDiscountPerPiece: 300,
      hasValidCostPrice: true,
    });
    store.updateUnitDiscount("p1", 300);
    store.holdCurrentOrder("Held #1");

    const heldId = usePosStore.getState().heldOrders[0].id;
    usePosStore.getState().recallOrder(heldId);
    // Suppose admin updated cost price so max discount is now Rs 200
    usePosStore.getState().syncCartWithCatalog([
      { id: "p1", stockQuantity: 10, maxDiscountPerPiece: 200, hasValidCostPrice: true },
    ]);

    const validation = validatePosCartProtection({
      cart: usePosStore.getState().cart,
      effectiveOrderDiscount: usePosStore.getState().getEffectiveOrderDiscount(),
      isCashier: true,
    });
    expect(validation.valid).toBe(false);
    expect(validation.itemDiscountErrors["p1"]).toBe(
      "Selling price cannot be lower than the product cost price. Maximum allowed discount for this item is Rs 200."
    );
  });
});
