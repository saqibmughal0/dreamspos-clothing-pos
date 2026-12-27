import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import ShiftClosingReportModal, {
  buildShiftClosingReportPrintHtml,
  resolveShiftVarianceMeta,
} from "./ShiftClosingReportModal";

const MOCK_SETTINGS = {
  shopName: "M. Bilal Collections",
  address: "First Floor Canal Point Near EURO Store Lahore.",
  whatsapp: "03214040470",
  email: "info@bilalofficial.com",
  website: "www.bilalofficial.com",
};

const CLOSED_SHORTAGE_SHIFT = {
  id: "shift-1",
  storeName: "Azam Market",
  registerReference: "REG-01",
  registerName: "Counter 1",
  cashierName: "Ahmed Cashier",
  openedAt: "2026-12-27T05:00:00.000Z",
  closedAt: "2026-12-27T15:30:00.000Z",
  status: "CLOSED",
  openingFloat: 10000,
  cashSalesTotal: 45000,
  cashCustomerPaymentsTotal: 5000,
  cashIn: 2000,
  totalCashOut: 3500,
  manualCashOut: 1000,
  cashExpensesTotal: 2500,
  cashRefundsTotal: 1500,
  cardSalesTotal: 12000,
  bankSalesTotal: 8000,
  expectedCash: 57000,
  closingCash: 56500,
  difference: -500,
  closingNotes: "Short by Rs 500 due to change error.",
};

const OPEN_SHIFT = {
  ...CLOSED_SHORTAGE_SHIFT,
  id: "shift-2",
  status: "OPEN",
  closedAt: null,
  closingCash: null,
  difference: null,
  closingNotes: "",
};

describe("ShiftClosingReportModal — Branding, Financial Parity, Variance & Print", () => {
  it("classifies open, balanced, shortage, and excess shift variances accurately", () => {
    expect(resolveShiftVarianceMeta(OPEN_SHIFT).amountText).toBe("Pending");
    expect(resolveShiftVarianceMeta(CLOSED_SHORTAGE_SHIFT).amountText).toContain("Shortage");
    expect(
      resolveShiftVarianceMeta({ ...CLOSED_SHORTAGE_SHIFT, closingCash: 57000, difference: 0 }).amountText
    ).toContain("Balanced");
    expect(
      resolveShiftVarianceMeta({ ...CLOSED_SHORTAGE_SHIFT, closingCash: 57300, difference: 300 }).amountText
    ).toContain("Excess");
  });

  it("renders closed shift report with Stock Transfer Slip branding, all financial rows, non-cash section, notes & 3 signatures", () => {
    const html = renderToStaticMarkup(
      <ShiftClosingReportModal
        shift={CLOSED_SHORTAGE_SHIFT}
        businessSettings={MOCK_SETTINGS}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Shift Closing Report — REG-01 (Azam Market)");
    expect(html).toContain("M. BILAL COLLECTIONS");
    expect(html).toContain("SHIFT CLOSING REPORT");
    expect(html).toContain("Opening Cash Float");
    expect(html).toContain("Cash Sales (Net)");
    expect(html).toContain("Cash Customer Dues Received");
    expect(html).toContain("Total Cash Out");
    expect(html).toContain("Manual Cash Out");
    expect(html).toContain("Cash Expenses (Automatic)");
    expect(html).toContain("Cash Refunds");
    expect(html).toContain("Card Sales (Non-Cash)");
    expect(html).toContain("Bank Transfer Sales (Non-Cash)");
    expect(html).toContain("Expected Closing Cash");
    expect(html).toContain("Rs 57,000.00");
    expect(html).toContain("Rs 56,500.00");
    expect(html).toContain("Shortage");
    expect(html).toContain("Short by Rs 500 due to change error.");
    expect(html).toContain("Cashier Signature");
    expect(html).toContain("Verified By");
    expect(html).toContain("Authorized By");
  });

  it("renders open shift with Still Open and Pending counted/variance labels", () => {
    const html = renderToStaticMarkup(
      <ShiftClosingReportModal
        shift={OPEN_SHIFT}
        businessSettings={MOCK_SETTINGS}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Still Open");
    expect(html).toContain("Pending");
    expect(html).toContain("OPEN");
  });

  it("generates isolated A4 portrait print HTML without modal controls or app chrome", () => {
    const html = buildShiftClosingReportPrintHtml(
      { outerHTML: '<div id="shift-closing-report-printable">SHIFT CLOSING REPORT REG-01</div>' },
      "Shift Closing Report - REG-01"
    );
    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("SHIFT CLOSING REPORT REG-01");
    expect(html).not.toContain("modal-footer");
  });
});
