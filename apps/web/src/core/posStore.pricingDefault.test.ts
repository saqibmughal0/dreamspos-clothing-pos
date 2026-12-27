import { describe, it, expect, beforeEach } from "vitest";
import { buildDefaultPricingCustomer, usePosStore } from "./posStore";
import { resolveEffectivePosPricingAccess } from "../feature-module/pos/pos";

describe("POS Default Pricing Category Initialization & Reset Lifecycle", () => {
  beforeEach(() => {
    usePosStore.getState().setDefaultPricingCategory("WALK_IN");
    usePosStore.getState().resetPosContext();
  });

  it("1. resolveEffectivePosPricingAccess resolves Canal Point, Azam Market, invalid default fallback, empty rule block, and disabled mode", () => {
    // Canal Point Cashier
    const canal = resolveEffectivePosPricingAccess({
      featureEnabled: true,
      restricted: true,
      allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
      defaultCategory: "SUPER_WHOLESALE",
    });
    expect(canal.defaultCategory).toBe("SUPER_WHOLESALE");
    expect(canal.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE"]);
    expect(canal.configError).toBe("");

    // Azam Market Cashier
    const azam = resolveEffectivePosPricingAccess({
      featureEnabled: true,
      restricted: true,
      allowedCategories: ["WHOLESALE", "WALK_IN"],
      defaultCategory: "WALK_IN",
    });
    expect(azam.defaultCategory).toBe("WALK_IN");
    expect(azam.allowedCategories).toEqual(["WHOLESALE", "WALK_IN"]);
    expect(azam.configError).toBe("");

    // Invalid default falls back deterministically to first allowed category
    const fallback = resolveEffectivePosPricingAccess({
      featureEnabled: true,
      restricted: true,
      allowedCategories: ["SUPER_WHOLESALE", "WHOLESALE"],
      defaultCategory: "WALK_IN",
    });
    expect(fallback.defaultCategory).toBe("SUPER_WHOLESALE");

    // Empty allowed categories produces blocking configuration error
    const empty = resolveEffectivePosPricingAccess({
      featureEnabled: true,
      restricted: true,
      allowedCategories: [],
      defaultCategory: "WALK_IN",
    });
    expect(empty.configError).toContain("No authorized pricing category");

    // Feature disabled -> unrestricted
    const off = resolveEffectivePosPricingAccess({ featureEnabled: false });
    expect(off.restricted).toBe(false);
    expect(off.allowedCategories).toEqual(["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"]);
    expect(off.defaultCategory).toBe("WALK_IN");
  });

  it("2. Canal Point Cashier: clearCart, setCustomer(null), holdCurrentOrder, and resetPosContext ALWAYS restore Super Wholesale (never WALK_IN)", () => {
    const store = usePosStore.getState();
    store.setDefaultPricingCategory("SUPER_WHOLESALE");
    store.setCustomer(buildDefaultPricingCustomer("SUPER_WHOLESALE"));
    expect(usePosStore.getState().customer?.pricingCategory).toBe("SUPER_WHOLESALE");
    expect(usePosStore.getState().customer?.name).toBe("Super Wholesale");

    // Assign registered customer, then remove -> restores Super Wholesale
    store.setCustomer({
      id: "cust-1",
      name: "Wholesale Client",
      customerType: "WHOLESALE",
      pricingCategory: "WHOLESALE",
    });
    expect(usePosStore.getState().customer?.pricingCategory).toBe("WHOLESALE");
    store.setCustomer(null);
    expect(usePosStore.getState().customer?.pricingCategory).toBe("SUPER_WHOLESALE");

    // Add item, Hold Order -> new cart restores Super Wholesale, Held Order preserves WHOLESALE on recall
    store.setCustomer(buildDefaultPricingCustomer("WHOLESALE"));
    store.addItem({
      id: "p-1",
      name: "Cotton Kurta",
      sku: "SKU-01",
      sellingPrice: 4500,
    });
    store.holdCurrentOrder("Hold-1");
    expect(usePosStore.getState().cart.length).toBe(0);
    expect(usePosStore.getState().customer?.pricingCategory).toBe("SUPER_WHOLESALE");

    const heldId = usePosStore.getState().heldOrders[0].id;
    store.recallOrder(heldId);
    expect(usePosStore.getState().cart.length).toBe(1);
    expect(usePosStore.getState().customer?.pricingCategory).toBe("WHOLESALE");

    // Clear All / Reset Cart / Post-checkout -> restores Super Wholesale
    store.clearCart();
    expect(usePosStore.getState().customer?.pricingCategory).toBe("SUPER_WHOLESALE");

    // Reset POS Context -> restores Super Wholesale
    store.resetPosContext();
    expect(usePosStore.getState().customer?.pricingCategory).toBe("SUPER_WHOLESALE");
  });

  it("3. Azam Market Cashier: clearCart restores Retail / Walk-in (WALK_IN)", () => {
    const store = usePosStore.getState();
    store.setDefaultPricingCategory("WALK_IN");
    store.setCustomer(buildDefaultPricingCustomer("WHOLESALE"));
    store.clearCart();
    expect(usePosStore.getState().customer?.pricingCategory).toBe("WALK_IN");
    expect(usePosStore.getState().customer?.name).toBe("Retail / Walk-in");
  });
});
