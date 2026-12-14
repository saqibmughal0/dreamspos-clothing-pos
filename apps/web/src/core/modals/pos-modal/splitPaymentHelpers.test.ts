import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  computeSplitFromCard,
  computeSplitFromCash,
  createInitialSplitState,
  recalculateSplitForPayable,
  roundMoney,
  validateSplitAllocation,
} from "./splitPaymentHelpers";

describe("POS Automatic Split Payment Calculation", () => {
  it("1. Bill Rs 2,500, Cash Rs 2,000 -> Card automatically Rs 500", () => {
    const res = computeSplitFromCash(2500, "2000");
    expect(res.cashValue).toBe(2000);
    expect(res.cardValue).toBe(500);
    expect(res.cardInput).toBe("500");

    const v = validateSplitAllocation({
      payable: 2500,
      cashInput: res.cashInput,
      cardInput: res.cardInput,
    });
    expect(v.valid).toBe(true);
    expect(v.cashValue).toBe(2000);
    expect(v.cardValue).toBe(500);
  });

  it("2. Bill Rs 2,500, Cash Rs 1,000 -> Card automatically Rs 1,500", () => {
    const res = computeSplitFromCash(2500, "1000");
    expect(res.cashValue).toBe(1000);
    expect(res.cardValue).toBe(1500);
    expect(res.cardInput).toBe("1500");
  });

  it("3. Bidirectional: Bill Rs 2,500, Card Rs 500 -> Cash automatically Rs 2,000", () => {
    const res = computeSplitFromCard(2500, "500");
    expect(res.cardValue).toBe(500);
    expect(res.cashValue).toBe(2000);
    expect(res.cashInput).toBe("2000");
    expect(res.lastEdited).toBe("CARD");
  });

  it("4. Boundary cases: Cash Rs 0 (or empty) -> Card full payable; Cash full payable -> Card Rs 0", () => {
    const zeroCash = computeSplitFromCash(2500, "0");
    expect(zeroCash.cashValue).toBe(0);
    expect(zeroCash.cardValue).toBe(2500);
    expect(zeroCash.cardInput).toBe("2500");

    const emptyCash = computeSplitFromCash(2500, "");
    expect(emptyCash.cashValue).toBe(0);
    expect(emptyCash.cardValue).toBe(2500);
    expect(emptyCash.cardInput).toBe("2500");

    const fullCash = computeSplitFromCash(2500, "2500");
    expect(fullCash.cashValue).toBe(2500);
    expect(fullCash.cardValue).toBe(0);
    expect(fullCash.cardInput).toBe("0");
  });

  it("5. Rejects negative and excessive amounts cleanly", () => {
    const negCash = computeSplitFromCash(2500, "-100");
    const vNeg = validateSplitAllocation({
      payable: 2500,
      cashInput: negCash.cashInput,
      cardInput: negCash.cardInput,
    });
    expect(vNeg.valid).toBe(false);
    expect(vNeg.error).toMatch(/cannot be negative/i);

    const excessCash = computeSplitFromCash(2500, "3000");
    const vExcessCash = validateSplitAllocation({
      payable: 2500,
      cashInput: excessCash.cashInput,
      cardInput: excessCash.cardInput,
    });
    expect(vExcessCash.valid).toBe(false);
    expect(vExcessCash.error).toMatch(/cannot exceed the payable amount/i);

    const excessCard = computeSplitFromCard(2500, "2600");
    const vExcessCard = validateSplitAllocation({
      payable: 2500,
      cashInput: excessCard.cashInput,
      cardInput: excessCard.cardInput,
    });
    expect(vExcessCard.valid).toBe(false);
    expect(vExcessCard.error).toMatch(/cannot exceed the payable amount/i);
  });

  it("6. Preserves exact 2-decimal precision with no floating-point drift", () => {
    const res1 = computeSplitFromCash(2500, "1999.99");
    expect(res1.cardValue).toBe(500.01);
    expect(res1.cardInput).toBe("500.01");

    const res2 = computeSplitFromCard(100.1, "33.35");
    expect(res2.cashValue).toBe(66.75);
    expect(res2.cashInput).toBe("66.75");

    const initOdd = createInitialSplitState(99.99);
    expect(initOdd.cashValue).toBe(50);
    expect(initOdd.cardValue).toBe(49.99);
    expect(roundMoney(initOdd.cashValue + initOdd.cardValue)).toBe(99.99);
  });

  it("7. Recalculates opposite field accurately when payable changes (e.g. after discount, tax, or customer advance)", () => {
    // Cashier typed Cash = 1000 on 2500 -> Card = 1500; then customer advance reduces payable to 2200 -> Card becomes 1200
    const afterAdvanceCash = recalculateSplitForPayable(2200, "CASH", "1000", "1500");
    expect(afterAdvanceCash.cashValue).toBe(1000);
    expect(afterAdvanceCash.cardValue).toBe(1200);
    expect(afterAdvanceCash.cardInput).toBe("1200");

    // Cashier typed Card = 600 on 2500 -> Cash = 1900; then payable changes to 2000 -> Cash becomes 1400
    const afterAdvanceCard = recalculateSplitForPayable(2000, "CARD", "1900", "600");
    expect(afterAdvanceCard.cardValue).toBe(600);
    expect(afterAdvanceCard.cashValue).toBe(1400);
    expect(afterAdvanceCard.cashInput).toBe("1400");
  });

  it("8. CheckoutModal wires bidirectional handlers, validation feedback, and disables Complete Sale when invalid", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "CheckoutModal.tsx"),
      "utf-8"
    );
    expect(source).toContain("handleSplitCashChange");
    expect(source).toContain("handleSplitCardChange");
    expect(source).toContain("recalculateSplitForPayable");
    expect(source).toContain("isSplitInvalid");
    expect(source).toContain("disabled={submitting || isSplitInvalid || (!isRegisteredCustomer && newInvoiceDue > 0)}");
  });
});
