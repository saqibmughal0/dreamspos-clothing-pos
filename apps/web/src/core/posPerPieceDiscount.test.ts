import { describe, it, expect, beforeEach } from "vitest";
import { usePosStore } from "./posStore";
import { normalizeReceiptItems, normalizeReceiptTotals } from "./utils/receiptHelpers";

describe("POS Cart — Per-Piece Item Discount & Article-Based Display", () => {
  beforeEach(() => {
    usePosStore.getState().clearCart();
    usePosStore.setState({ heldOrders: [] });
  });

  it.each([
    { qty: 1, rate: 1000, discPerPcs: 10, expectedTotalDisc: 10, expectedNet: 990 },
    { qty: 5, rate: 1000, discPerPcs: 10, expectedTotalDisc: 50, expectedNet: 4950 },
    { qty: 10, rate: 1000, discPerPcs: 10, expectedTotalDisc: 100, expectedNet: 9900 },
    { qty: 5, rate: 1000, discPerPcs: 100, expectedTotalDisc: 500, expectedNet: 4500 },
    { qty: 10, rate: 1000, discPerPcs: 100, expectedTotalDisc: 1000, expectedNet: 9000 },
    { qty: 20, rate: 2500, discPerPcs: 50, expectedTotalDisc: 1000, expectedNet: 49000 },
    { qty: 10, rate: 1000, discPerPcs: 0, expectedTotalDisc: 0, expectedNet: 10000 },
    { qty: 3, rate: 1250.5, discPerPcs: 10.25, expectedTotalDisc: 30.75, expectedNet: 3720.75 },
  ])(
    "calculates Qty=$qty, Rate=$rate, Disc/Pcs=$discPerPcs -> TotalDisc=$expectedTotalDisc, Net=$expectedNet",
    ({ qty, rate, discPerPcs, expectedTotalDisc, expectedNet }) => {
      const store = usePosStore.getState();
      store.addItem({
        id: "prod-1",
        name: "Silk Kurta",
        articleCode: "ART-2026-03",
        unitName: "Pcs",
        sku: "KRT-003",
        sellingPrice: rate,
        taxRate: 0,
      });
      store.updateQuantity("prod-1", qty);
      store.updateUnitDiscount("prod-1", discPerPcs);

      const item = usePosStore.getState().cart[0];
      expect(item.articleCode).toBe("ART-2026-03");
      expect(item.name).toBe("Silk Kurta"); // internal product name preserved
      expect(item.sku).toBe("KRT-003"); // internal SKU preserved
      expect(item.price).toBe(rate); // unit selling price never mutated by discount
      expect(item.unitDiscount).toBe(discPerPcs);
      expect(item.discount).toBe(expectedTotalDisc);
      expect(usePosStore.getState().getSubtotal()).toBe(expectedNet);
      expect(usePosStore.getState().getGrandTotal()).toBe(expectedNet);
    }
  );

  it("preserves per-piece discount on quantity increase, decrease, and duplicate scan", () => {
    const store = usePosStore.getState();
    store.addItem({
      id: "prod-1",
      name: "Silk Kurta",
      articleCode: "ART-2026-03",
      sku: "KRT-003",
      sellingPrice: 1000,
      taxRate: 0,
    });
    store.updateQuantity("prod-1", 5);
    store.updateUnitDiscount("prod-1", 100);
    expect(usePosStore.getState().cart[0].discount).toBe(500);
    expect(usePosStore.getState().getSubtotal()).toBe(4500);

    // Increase to 10
    store.updateQuantity("prod-1", 10);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(100);
    expect(usePosStore.getState().cart[0].discount).toBe(1000);
    expect(usePosStore.getState().getSubtotal()).toBe(9000);

    // Decrease to 2
    store.updateQuantity("prod-1", 2);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(100);
    expect(usePosStore.getState().cart[0].discount).toBe(200);
    expect(usePosStore.getState().getSubtotal()).toBe(1800);

    // Scan / add same article again -> qty 3, unitDiscount stays 100, total discount 300
    store.addItem({
      id: "prod-1",
      name: "Silk Kurta",
      articleCode: "ART-2026-03",
      sku: "KRT-003",
      sellingPrice: 1000,
      taxRate: 0,
    });
    expect(usePosStore.getState().cart[0].quantity).toBe(3);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(100);
    expect(usePosStore.getState().cart[0].discount).toBe(300);
    expect(usePosStore.getState().getSubtotal()).toBe(2700);
  });

  it("calculates multiple articles independently with Gross Subtotal, Total Item Discount, Customer Discount, and Hold/Resume", () => {
    const store = usePosStore.getState();
    const rows = [
      { id: "p1", code: "AD1920", name: "Suit 1", qty: 10, rate: 1000, disc: 10 },
      { id: "p2", code: "AD1921", name: "Suit 2", qty: 5, rate: 2500, disc: 100 },
      { id: "p3", code: "AD1922", name: "Suit 3", qty: 20, rate: 1500, disc: 50 },
      { id: "p4", code: "AD1923", name: "Suit 4", qty: 5, rate: 3000, disc: 0 },
    ];
    for (const r of rows) {
      store.addItem({ id: r.id, name: r.name, articleCode: r.code, sku: r.code, sellingPrice: r.rate, taxRate: 0 });
      store.updateQuantity(r.id, r.qty);
      store.updateUnitDiscount(r.id, r.disc);
    }

    expect(usePosStore.getState().getItemCount()).toBe(40);
    expect(usePosStore.getState().getGrossSubtotal()).toBe(67500);
    expect(usePosStore.getState().getTotalItemDiscount()).toBe(1600);
    expect(usePosStore.getState().getSubtotal()).toBe(65900);

    // Hold order and recall -> preserves articleCode, unitDiscount, discount, and totals
    store.holdCurrentOrder("Wholesale Hold");
    expect(usePosStore.getState().cart.length).toBe(0);
    const heldId = usePosStore.getState().heldOrders[0].id;
    store.recallOrder(heldId);
    expect(usePosStore.getState().cart.length).toBe(4);
    expect(usePosStore.getState().cart[1].articleCode).toBe("AD1921");
    expect(usePosStore.getState().cart[1].unitDiscount).toBe(100);
    expect(usePosStore.getState().cart[1].discount).toBe(500);
    expect(usePosStore.getState().getSubtotal()).toBe(65900);

    // Customer 10% discount applies cleanly on Net Subtotal (65,900) without double-deducting item discounts
    store.setCustomer({ id: "cust-1", name: "Ahmed Traders", discountType: "PERCENTAGE", discountPercent: 10 });
    expect(usePosStore.getState().getEffectiveOrderDiscount()).toBe(6590);
    expect(usePosStore.getState().getGrandTotal()).toBe(59310);
  });

  it("clamps invalid, negative, NaN, and excessive per-piece discounts safely", () => {
    const store = usePosStore.getState();
    store.addItem({ id: "p1", name: "Kurta", articleCode: null, sku: "K-1", sellingPrice: 1000, taxRate: 0 });
    store.updateQuantity("p1", 5);

    // Negative -> 0
    store.updateUnitDiscount("p1", -50);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(0);
    expect(usePosStore.getState().cart[0].discount).toBe(0);

    // NaN -> 0
    store.updateUnitDiscount("p1", Number.NaN);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(0);

    // Exceeding unit rate (1500 > 1000) -> clamped to 1000, line total = 0 (never negative)
    store.updateUnitDiscount("p1", 1500);
    expect(usePosStore.getState().cart[0].unitDiscount).toBe(1000);
    expect(usePosStore.getState().cart[0].discount).toBe(5000);
    expect(usePosStore.getState().getSubtotal()).toBe(0);
  });

  it("computes Overall Discount (Rs) + Sales Tax (Rs) + Item Disc/Pcs accurately and resets/holds cleanly", () => {
    const store = usePosStore.getState();
    store.addItem({ id: "silk-1", name: "Silk Kurta", articleCode: "ART-2026-03", sku: "KRT-003", sellingPrice: 1500, taxRate: 0 });
    store.updateQuantity("silk-1", 5);
    store.updateUnitDiscount("silk-1", 500);

    // Baseline: Gross 7,500 - Item Disc 2,500 = Sub Total 5,000
    expect(usePosStore.getState().getGrossSubtotal()).toBe(7500);
    expect(usePosStore.getState().getTotalItemDiscount()).toBe(2500);
    expect(usePosStore.getState().getSubtotal()).toBe(5000);
    expect(usePosStore.getState().getGrandTotal()).toBe(5000);

    // Overall Discount only: 5,000 - 200 = 4,800
    store.setOrderDiscount(200);
    expect(usePosStore.getState().getGrandTotal()).toBe(4800);

    // Overall Discount + Sales Tax: 5,000 - 200 + 100 = 4,900
    store.setOrderTax(100);
    expect(usePosStore.getState().getTotalTax()).toBe(100);
    expect(usePosStore.getState().getGrandTotal()).toBe(4900);

    // Hold and Recall preserves unitDiscount, orderDiscount, and orderTax
    store.holdCurrentOrder("Hold With Tax & Overall Disc");
    expect(usePosStore.getState().orderDiscount).toBe(0);
    expect(usePosStore.getState().orderTax).toBe(0);
    const heldId = usePosStore.getState().heldOrders[0].id;
    store.recallOrder(heldId);
    expect(usePosStore.getState().orderDiscount).toBe(200);
    expect(usePosStore.getState().orderTax).toBe(100);
    expect(usePosStore.getState().getGrandTotal()).toBe(4900);

    // Sales Tax only (0 overall discount): 5,000 + 100 = 5,100
    store.setOrderDiscount(0);
    expect(usePosStore.getState().getGrandTotal()).toBe(5100);

    // Negative / excessive clamping
    store.setOrderDiscount(-100);
    expect(usePosStore.getState().orderDiscount).toBe(0);
    store.setOrderDiscount(99999);
    expect(usePosStore.getState().orderDiscount).toBe(5000);
    store.setOrderTax(-50);
    expect(usePosStore.getState().orderTax).toBe(0);

    // Clear Cart resets manual overall discount and manual sales tax to 0
    store.setOrderDiscount(200);
    store.setOrderTax(100);
    store.clearCart();
    expect(usePosStore.getState().orderDiscount).toBe(0);
    expect(usePosStore.getState().orderTax).toBe(0);
  });

  it("normalizes receipt items & totals with true Gross Amount, Item Disc/Pcs, Article Code, and historical compatibility", () => {
    const saleItems = normalizeReceiptItems([
      {
        name: "Silk Kurta",
        articleCode: "ART-2026-03",
        quantity: 5,
        unitPrice: 1500,
        discountAmount: 2500,
        totalPrice: 5000,
      },
    ]);
    expect(saleItems[0].articleCode).toBe("ART-2026-03");
    expect(saleItems[0].discountAmount).toBe(2500);

    const totals = normalizeReceiptTotals(
      {
        subtotal: 5000,
        discountAmount: 200,
        taxAmount: 100,
        shippingFee: 0,
        totalAmount: 4900,
        paidAmount: 4900,
        dueAmount: 0,
        paymentStatus: "PAID",
      },
      [{ method: "CASH", amount: 5000 }],
      saleItems
    );
    expect(totals.grossAmount).toBe(7500);
    expect(totals.itemDiscountTotal).toBe(2500);
    expect(totals.subtotal).toBe(5000);
    expect(totals.discountAmount).toBe(200);
    expect(totals.taxAmount).toBe(100);
    expect(totals.netBill).toBe(4900);
    expect(totals.changeDue).toBe(100);

    // Historical invoice with no item discounts preserves grossAmount === subtotal
    const legacyItems = normalizeReceiptItems([
      { name: "Legacy Suit", quantity: 2, unitPrice: 2000, totalPrice: 4000 },
    ]);
    const legacyTotals = normalizeReceiptTotals(
      { subtotal: 4000, discountAmount: 0, taxAmount: 0, totalAmount: 4000, paidAmount: 4000, dueAmount: 0 },
      [{ method: "CASH", amount: 4000 }],
      legacyItems
    );
    expect(legacyTotals.grossAmount).toBe(4000);
    expect(legacyTotals.itemDiscountTotal).toBe(0);
    expect(legacyTotals.subtotal).toBe(4000);
  });

  it("14. Multi-Branch POS: Held Orders retain storeId/registerReference and resetPosContext clears previous user register on logout", () => {
    const store = usePosStore.getState();
    store.setActiveRegisterSession({
      id: "sess-azam",
      storeId: "store-azam",
      storeName: "Azam Market",
      registerId: "reg-02",
      registerReference: "REG: 02",
    });
    store.addItem({
      id: "prod-mb-1",
      name: "Embroidered Suit",
      articleCode: "ART-2026-05",
      sku: "EMB-05",
      sellingPrice: 3000,
      taxRate: 0,
    });
    store.holdCurrentOrder("Azam Hold 1");

    const held = usePosStore.getState().heldOrders;
    expect(held.length).toBeGreaterThanOrEqual(1);
    const latestHeld = held[held.length - 1];
    expect(latestHeld.storeId).toBe("store-azam");
    expect(latestHeld.storeName).toBe("Azam Market");
    expect(latestHeld.registerReference).toBe("REG: 02");

    // Simulate logout -> resetPosContext clears activeRegisterSession and cart so next user never sees Azam Market / REG: 02
    usePosStore.getState().resetPosContext();
    expect(usePosStore.getState().activeRegisterSession).toBeNull();
    expect(usePosStore.getState().cart).toHaveLength(0);
  });
});
