import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { ThermalReceiptModal } from "./ThermalReceiptModal";

const SAMPLE_SALE = {
  id: "sale-test-1",
  invoiceNumber: "INV-20261214-0001",
  createdAt: "2026-12-14T10:30:00.000Z",
  customerName: "Walk-in Customer",
  cashierName: "Canal Road Cashier",
  storeName: "M.Bilal",
  registerName: "REG-01",
  subtotal: 2000,
  discountAmount: 100,
  taxAmount: 0,
  totalAmount: 1900,
  paidAmount: 1900,
  dueAmount: 0,
  paymentStatus: "PAID",
  payments: [{ method: "CASH", amount: 1900 }],
  items: [
    {
      productId: "prod-1",
      name: "Silk Kurta",
      sku: "KRT-002",
      articleCode: "ART-2026-002",
      quantity: 2,
      unitPrice: 1000,
      discountAmount: 200,
      taxAmount: 0,
      totalPrice: 1800,
    },
  ],
};

describe("ThermalReceiptModal Component Render Regression (A4, 80mm, 58mm)", () => {
  it("1. Renders A4 / PDF Style invoice cleanly with 6-column layout and NO Item Name", () => {
    const html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={SAMPLE_SALE} onClose={() => {}} initialFormat="invoice" />
    );

    expect(html).toContain("INV-20261214-0001");
    expect(html).toContain("Sr #");
    expect(html).toContain("Article Code");
    expect(html).toContain("Qty");
    expect(html).toContain("Rate");
    expect(html).toContain("Item Disc / Pcs");
    expect(html).toContain("Amount");
    expect(html).toContain("ART-2026-002");

    // Product name and Item Name column must NOT appear
    expect(html).not.toContain("Item Name");
    expect(html).not.toContain("Silk Kurta");
  });

  it("2. Renders 80 mm Thermal receipt cleanly with Article Code heading, NO product name, and NO duplicate bottom invoice number", () => {
    const html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={SAMPLE_SALE} onClose={() => {}} initialFormat="80mm" />
    );

    expect(html).toContain("INV-20261214-0001");
    expect(html).toContain("Article Code");
    expect(html).toContain("ART-2026-002");
    expect(html).not.toContain("Item Name");
    expect(html).not.toContain("Silk Kurta");
    expect(html).not.toContain("* INV-20261214-0001 *");
  });

  it("3. Renders 58 mm Thermal receipt cleanly with Article Code heading, NO product name, and NO duplicate bottom invoice number", () => {
    const html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={SAMPLE_SALE} onClose={() => {}} initialFormat="58mm" />
    );

    expect(html).toContain("INV-20261214-0001");
    expect(html).toContain("Article Code");
    expect(html).toContain("ART-2026-002");
    expect(html).not.toContain("Item Name");
    expect(html).not.toContain("Silk Kurta");
    expect(html).not.toContain("* INV-20261214-0001 *");
  });
});
