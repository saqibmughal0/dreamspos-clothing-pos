import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { ClothingExchangeModal } from "./ClothingExchangeModal";

const SAMPLE_ORIG_SALE = {
  id: "sale-orig-1",
  invoiceNumber: "INV-20261216-0001",
  customerName: "Walk-in Customer",
  subtotal: 5000,
  discountAmount: 0,
  taxAmount: 0,
  totalAmount: 5000,
  paidAmount: 5000,
  dueAmount: 0,
  returns: [
    {
      status: "COMPLETED",
      items: [{ saleItemId: "si-1", quantity: 2 }],
    },
  ],
  items: [
    {
      id: "si-1",
      productId: "prod-1",
      product: { articleCode: "ART-2026-01", name: "Embroidered Lawn Suit" },
      quantity: 5,
      returnedQty: 2,
      unitPrice: 1000,
      discountAmount: 0,
      taxAmount: 0,
      totalPrice: 5000,
    },
    {
      id: "si-2",
      productId: "prod-2",
      product: { articleCode: "ART-2026-02", name: "Chiffon Dupatta" },
      quantity: 2,
      returnedQty: 0,
      unitPrice: 500,
      discountAmount: 0,
      taxAmount: 0,
      totalPrice: 1000,
    },
  ],
};

describe("ClothingExchangeModal — 9-Column Layout & Optional Remarks Regression", () => {
  it("1. Renders exact 9 columns (Article Code, Orig Qty, Eligible, Orig Rate, Disc/Pc, Net Rate, Return Qty, Remarks, Adjustment) and removes Item Name, Prev Ret, and Condition", () => {
    const html = renderToStaticMarkup(
      <ClothingExchangeModal
        isOpen={true}
        onClose={() => {}}
        initialSelectedSale={SAMPLE_ORIG_SALE}
      />
    );

    // Exact 9 column headings present in order
    const expectedHeadings = [
      "Article Code",
      "Orig Qty",
      "Eligible",
      "Orig Rate",
      "Disc/Pc",
      "Net Rate",
      "Return Qty",
      "Remarks",
      "Adjustment",
    ];
    let lastIndex = -1;
    for (const heading of expectedHeadings) {
      const idx = html.indexOf(heading, lastIndex + 1);
      expect(idx).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }

    // Removed columns & dropdown options must NOT appear
    expect(html).not.toContain("Item Name");
    expect(html).not.toContain("Prev Ret");
    expect(html).not.toContain(">Condition<");
    expect(html).not.toContain("Resellable");
    expect(html).not.toContain("Embroidered Lawn Suit");
    expect(html).not.toContain("Chiffon Dupatta");

    // Article codes visible
    expect(html).toContain("ART-2026-01");
    expect(html).toContain("ART-2026-02");

    // Independent optional Remarks inputs rendered for each row
    const remarksMatches = html.match(/Enter remarks \(optional\)/g) || [];
    expect(remarksMatches).toHaveLength(2);

    // Internal Prev Ret eligibility preserved: Orig Qty 5 - alreadyReturnedQty 2 = Eligible 3
    expect(html).toContain(">3<");
  });

  it("2. Scenario A (Lower-Value Exchange) renders Refund to Customer row, Refund Payment Method selector, and removes obsolete blocking warning", () => {
    const html = renderToStaticMarkup(
      <ClothingExchangeModal
        isOpen={true}
        onClose={() => {}}
        initialSelectedSale={{
          ...SAMPLE_ORIG_SALE,
          subtotal: 16026.43,
          totalAmount: 16026.43,
          paidAmount: 16026.43,
          returns: [],
          items: [
            {
              id: "si-1",
              productId: "prod-1",
              product: { articleCode: "ART-BR-01", name: "Bridal Suit" },
              quantity: 1,
              unitPrice: 16026.43,
              discountAmount: 0,
              taxAmount: 0,
              totalPrice: 16026.43,
            },
          ],
        }}
        initialReturnSelections={{
          "si-1": { saleItemId: "si-1", quantity: 1, isRestocked: true },
        }}
        initialReplacementCart={[
          {
            productId: "prod-new-1",
            articleCode: "ART-NEW-01",
            name: "Festive Suit",
            sku: "FS-01",
            stockQuantity: 10,
            unitPrice: 13800,
            quantity: 1,
            unitDiscount: 0,
            taxRate: 0,
          },
        ]}
      />
    );

    expect(html).not.toContain("Lower-Value Exchange Blocked");
    expect(html).toContain("Refund to Customer");
    expect(html).toContain("Refund Payment Method");
    expect(html).toContain("Rs 2,226.43");
    expect(html).toContain("Complete Exchange &amp; Refund Rs 2,226.43");
  });
});
