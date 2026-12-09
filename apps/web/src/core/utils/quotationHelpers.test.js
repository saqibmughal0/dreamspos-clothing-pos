import { describe, it, expect } from "vitest";
import {
  hydrateQuotationItemForEditor,
  calculateQuotationLine,
  calculateQuotationSummary,
  validateQuotationItems,
  buildQuotationItemsPayload,
  formatPerUnitDiscountDisplay,
} from "./quotationHelpers";

describe("Quotation Per-Unit Item Discount Calculations & Historical Safeguards", () => {
  it.each([
    { qty: 1, rate: 1000, unitDisc: 10, expectedDisc: 10, expectedTotal: 990 },
    { qty: 5, rate: 1000, unitDisc: 10, expectedDisc: 50, expectedTotal: 4950 },
    { qty: 10, rate: 1000, unitDisc: 10, expectedDisc: 100, expectedTotal: 9900 },
    { qty: 20, rate: 2500, unitDisc: 50, expectedDisc: 1000, expectedTotal: 49000 },
    { qty: 50, rate: 1500, unitDisc: 100, expectedDisc: 5000, expectedTotal: 70000 },
    { qty: 10, rate: 1000, unitDisc: 0, expectedDisc: 0, expectedTotal: 10000 },
    { qty: 3, rate: 1250.5, unitDisc: 10.25, expectedDisc: 30.75, expectedTotal: 3720.75 },
  ])(
    "calculates Qty=$qty, Rate=$rate, Disc/Unit=$unitDisc -> TotalDisc=$expectedDisc, LineTotal=$expectedTotal",
    ({ qty, rate, unitDisc, expectedDisc, expectedTotal }) => {
      const line = calculateQuotationLine({
        quantity: String(qty),
        unitPrice: String(rate),
        unitDiscount: String(unitDisc),
        preserveStoredLineDiscount: null,
      });

      expect(line.totalDiscount).toBe(expectedDisc);
      expect(line.lineTotal).toBe(expectedTotal);
      expect(line.netUnitRate).toBe(Math.round((rate - unitDisc) * 100) / 100);
    }
  );

  it("recalculates accurately when quantity, rate, or per-unit discount changes dynamically", () => {
    const row = { quantity: "5", unitPrice: "1000", unitDiscount: "10", preserveStoredLineDiscount: null };
    expect(calculateQuotationLine(row).lineTotal).toBe(4950);

    // Quantity changes after entering discount
    const qtyChanged = { ...row, quantity: "10" };
    expect(calculateQuotationLine(qtyChanged).totalDiscount).toBe(100);
    expect(calculateQuotationLine(qtyChanged).lineTotal).toBe(9900);

    // Rate changes after entering discount
    const rateChanged = { ...qtyChanged, unitPrice: "1200" };
    expect(calculateQuotationLine(rateChanged).totalDiscount).toBe(100);
    expect(calculateQuotationLine(rateChanged).lineTotal).toBe(11900);

    // Discount changes after entering quantity
    const discChanged = { ...rateChanged, unitDiscount: "25" };
    expect(calculateQuotationLine(discChanged).totalDiscount).toBe(250);
    expect(calculateQuotationLine(discChanged).lineTotal).toBe(11750);
  });

  it("calculates multi-article quotations independently with overall discount and sales tax (no double discounting)", () => {
    const items = [
      { productId: "p1", productName: "AD1920", quantity: "10", unitPrice: "1000", unitDiscount: "10" },
      { productId: "p2", productName: "AD1921", quantity: "20", unitPrice: "2500", unitDiscount: "50" },
      { productId: "p3", productName: "AD1922", quantity: "5", unitPrice: "3000", unitDiscount: "100" },
      { productId: "p4", productName: "AD1923", quantity: "10", unitPrice: "1500", unitDiscount: "0" },
    ];

    const summary = calculateQuotationSummary(items, 0, 0);
    expect(summary.totalQuantity).toBe(45);
    expect(summary.grossAmount).toBe(90000);
    expect(summary.totalItemDiscount).toBe(1600);
    expect(summary.subtotal).toBe(88400);
    expect(summary.grandTotal).toBe(88400);

    // With Overall Discount Rs 400 and Sales Tax Rs 1,000 (applied after item discounts, zero double deduction)
    const withTaxAndOverall = calculateQuotationSummary(items, 400, 1000);
    expect(withTaxAndOverall.subtotal).toBe(88400);
    expect(withTaxAndOverall.overallDiscount).toBe(400);
    expect(withTaxAndOverall.taxAmount).toBe(1000);
    expect(withTaxAndOverall.grandTotal).toBe(89000);

    // Removing an article (AD1922) does not affect remaining articles
    const afterRemoval = calculateQuotationSummary(
      items.filter((i) => i.productId !== "p3"),
      0,
      0
    );
    expect(afterRemoval.totalQuantity).toBe(40);
    expect(afterRemoval.totalItemDiscount).toBe(1100);
    expect(afterRemoval.subtotal).toBe(73900);
  });

  it("maintains exact round-trip consistency (Create -> Backend Payload -> Reopen Edit -> Save) without double multiplication", () => {
    const editorItems = [
      { productId: "p1", productName: "Suit A", quantity: "10", unitPrice: "1000", unitDiscount: "10" },
      { productId: "p2", productName: "Suit B", quantity: "3", unitPrice: "1250.5", unitDiscount: "10.25" },
    ];

    // Payload sends Total Line Discount to existing backend contract
    const payload = buildQuotationItemsPayload(editorItems);
    expect(payload[0].discountAmount).toBe(100);
    expect(payload[1].discountAmount).toBe(30.75);

    // Reopen saved backend items in Edit mode
    const reopened = payload.map((saved) => hydrateQuotationItemForEditor(saved));
    expect(reopened[0].unitDiscount).toBe("10");
    expect(reopened[0].preserveStoredLineDiscount).toBeNull();
    expect(reopened[1].unitDiscount).toBe("10.25");
    expect(reopened[1].preserveStoredLineDiscount).toBeNull();

    // Resaving without changes produces identical totals (never multiplies 100 * 10 = 1000!)
    const resavedPayload = buildQuotationItemsPayload(reopened);
    expect(resavedPayload[0].discountAmount).toBe(100);
    expect(resavedPayload[1].discountAmount).toBe(30.75);
    expect(calculateQuotationSummary(reopened).subtotal).toBe(13620.75);
  });

  it("preserves exact historical lump-sum discount when indivisible by quantity until intentionally edited", () => {
    // Historical quotation: Qty 3, Rate 1000, old lump-sum discountAmount = Rs 10 (10/3 = 3.33 -> 3.33*3 = 9.99 != 10.00)
    const historicalSaved = {
      productId: "p-hist",
      productName: "Legacy Suit",
      quantity: 3,
      unitPrice: 1000,
      discountAmount: 10,
    };

    const hydrated = hydrateQuotationItemForEditor(historicalSaved);
    expect(hydrated.preserveStoredLineDiscount).toBe(10);

    // Editing unrelated fields (like notes) preserves the exact Rs 10.00 total discount & Rs 2,990.00 line total
    const untouchedLine = calculateQuotationLine(hydrated);
    expect(untouchedLine.totalDiscount).toBe(10);
    expect(untouchedLine.lineTotal).toBe(2990);

    // Intentionally editing quantity clears preserveStoredLineDiscount and applies per-unit calculation
    const intentionallyEdited = { ...hydrated, quantity: "6", unitDiscount: "10", preserveStoredLineDiscount: null };
    const editedLine = calculateQuotationLine(intentionallyEdited);
    expect(editedLine.totalDiscount).toBe(60);
    expect(editedLine.lineTotal).toBe(5940);
  });

  it("validates invalid quantities, negative rates, negative discounts, and per-unit discounts exceeding rate", () => {
    expect(validateQuotationItems([])).toMatch(/at least one article/i);
    expect(
      validateQuotationItems([{ productName: "A", quantity: "0", unitPrice: "1000", unitDiscount: "0" }])
    ).toMatch(/Quantity must be greater than 0/i);
    expect(
      validateQuotationItems([{ productName: "A", quantity: "5", unitPrice: "-10", unitDiscount: "0" }])
    ).toMatch(/Rate cannot be negative/i);
    expect(
      validateQuotationItems([{ productName: "A", quantity: "5", unitPrice: "1000", unitDiscount: "-5" }])
    ).toMatch(/Per-unit discount cannot be negative/i);
    expect(
      validateQuotationItems([{ productName: "A", quantity: "5", unitPrice: "1000", unitDiscount: "1001" }])
    ).toMatch(/cannot exceed the unit rate/i);
    expect(
      validateQuotationItems([{ productName: "A", quantity: "5", unitPrice: "1000", unitDiscount: "1000" }])
    ).toBeNull();
    expect(
      validateQuotationItems([{ productName: "A", quantity: "5", unitPrice: "1000", unitDiscount: "10" }])
    ).toBeNull();
  });

  it("formats per-unit discount for Quotation Preview, Print, and PDF without altering stored totals", () => {
    const fmt = (v) => `Rs ${Number(v).toFixed(2)}`;
    // Exact example: Qty 10, Rate 1000, Stored Total Line Discount 1000 -> Rs 100.00 / pc
    expect(formatPerUnitDiscountDisplay(1000, 10, fmt)).toBe("Rs 100.00");
    // Exact summary verification: Line Amount 9000, Overall Discount 500 -> Grand Total 8500
    const summary = calculateQuotationSummary(
      [{ quantity: "10", unitPrice: "1000", unitDiscount: "100" }],
      500,
      0
    );
    expect(summary.subtotal).toBe(9000);
    expect(summary.grandTotal).toBe(8500);
    // Non-evenly divisible historical lump-sum discount shows approximation indicator (~)
    expect(formatPerUnitDiscountDisplay(10, 3, fmt)).toBe("~Rs 3.33");
    // Zero discount or zero quantity safely displays dash
    expect(formatPerUnitDiscountDisplay(0, 10, fmt)).toBe("—");
    expect(formatPerUnitDiscountDisplay(100, 0, fmt)).toBe("—");
  });
});
