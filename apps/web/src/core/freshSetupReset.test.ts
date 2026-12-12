import { describe, it, expect, beforeEach } from "vitest";
import { usePosStore } from "./posStore";

describe("Fresh-Setup POS Store Session & Empty-State Reset", () => {
  beforeEach(() => {
    usePosStore.getState().resetPosContext();
  });

  it("starts with a clean zeroed cart, Walk-in Customer, and null active register session", () => {
    const state = usePosStore.getState();
    expect(state.cart).toEqual([]);
    expect(state.heldOrders).toEqual([]);
    expect(state.lastCompletedSale).toBeNull();
    expect(state.activeRegisterSession).toBeNull();
    expect(state.customer.id).toBeNull();
    expect(state.customer.name).toBe("Walk-in Customer");
    expect(state.getSubtotal()).toBe(0);
    expect(state.getGrandTotal()).toBe(0);
  });

  it("resetPosContext wipes cart items, held orders, discounts, and register session on login/logout", () => {
    usePosStore.getState().addItem({
      id: "prod-1",
      name: "Test Article",
      articleCode: "ART-01",
      sku: "SKU-01",
      sellingPrice: 2500,
      taxRate: 0,
      taxType: "EXCLUSIVE",
      stockQty: 10,
    });
    usePosStore.getState().setOrderDiscount(200);
    usePosStore.getState().setActiveRegisterSession({ id: "sess-1", storeId: "store-1" });
    usePosStore.getState().holdCurrentOrder("Old Customer");

    expect(usePosStore.getState().heldOrders.length).toBe(1);
    expect(usePosStore.getState().activeRegisterSession).not.toBeNull();

    usePosStore.getState().resetPosContext();

    const after = usePosStore.getState();
    expect(after.cart).toEqual([]);
    expect(after.heldOrders).toEqual([]);
    expect(after.orderDiscount).toBe(0);
    expect(after.activeRegisterSession).toBeNull();
    expect(after.getGrandTotal()).toBe(0);
  });
});
