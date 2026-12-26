import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import StockTransferSlipModal, {
  calculateTransferSlipTotals,
  resolveTransferItemRate,
} from "./StockTransferSlipModal";

const SAMPLE_TRANSFER = {
  id: "trf-001",
  refNumber: "TRF-2026-0042",
  fromLocationType: "WAREHOUSE",
  toLocationType: "STORE",
  fromLocationLabel: "Main Warehouse (Warehouse)",
  toLocationLabel: "Azam Market (Store)",
  dateTimeCombined: "16/12/2026 — 04:35:20 PM",
  dateTimeDisplay: "16/12/2026 — 04:35:20 PM (Dispatched)",
  createdByName: "Saqib Admin",
  status: "IN_TRANSIT",
  notes: "Handle silk suits carefully during transit.",
  noOfProducts: 2,
  totalQuantity: 150,
  shippingCharge: 500,
  items: [
    {
      id: "item-1",
      productId: "prod-1",
      productArticleCode: "ART-2026-01",
      productName: "Embroidered Lawn 3-Piece",
      productSku: "LWN-001",
      quantity: 100,
      unitCost: 1200,
      unitPrice: 2000,
      currentSellingPrice: 2800,
      variantColor: "Emerald",
      variantSize: "Medium",
    },
    {
      id: "item-2",
      productId: "prod-2",
      productArticleCode: "ART-2026-02",
      productName: "Festive Silk Kurta",
      productSku: "SLK-002",
      quantity: 50,
      unitCost: 1800,
      unitPrice: 3000,
      currentSellingPrice: 4100,
    },
  ],
};

describe("StockTransferSlipModal", () => {
  it("renders nothing when transfer is null", () => {
    const html = renderToStaticMarkup(
      <StockTransferSlipModal transfer={null} onClose={() => {}} />
    );
    expect(html).toBe("");
  });

  it("calculates exact quantity-based amounts for 1, 100, and 1,000 units at Rate 2,000", () => {
    expect(
      calculateTransferSlipTotals([{ quantity: 1, unitPrice: 2000 }], 0)
    ).toMatchObject({
      totalProducts: 1,
      totalQuantity: 1,
      totalAmount: 2000,
      shippingCharge: 0,
      grandTotal: 2000,
    });

    expect(
      calculateTransferSlipTotals([{ quantity: 100, unitPrice: 2000 }], 0)
    ).toMatchObject({
      totalProducts: 1,
      totalQuantity: 100,
      totalAmount: 200000,
      shippingCharge: 0,
      grandTotal: 200000,
    });

    expect(
      calculateTransferSlipTotals([{ quantity: 1000, unitPrice: 2000 }], 500)
    ).toMatchObject({
      totalProducts: 1,
      totalQuantity: 1000,
      totalAmount: 2000000,
      shippingCharge: 500,
      grandTotal: 2000500,
    });
  });

  it("renders official header branding, document title, transfer info, and A4 print rules", () => {
    const html = renderToStaticMarkup(
      <StockTransferSlipModal transfer={SAMPLE_TRANSFER} onClose={() => {}} />
    );

    expect(html).toContain("/assets/img/logo.png");
    expect(html).toContain("M. BILAL COLLECTIONS");
    expect(html).toContain("STOCK TRANSFER SLIP");
    expect(html).toContain("TRF-2026-0042");
    expect(html).toContain("Main Warehouse");
    expect(html).toContain("(Warehouse)");
    expect(html).toContain("Azam Market");
    expect(html).toContain("(Store)");
    expect(html).toContain("16/12/2026 — 04:35:20 PM");
    expect(html).toContain("Saqib Admin");
    expect(html).toContain("In Transit");
    expect(html).toContain("size: A4 portrait");
    expect(html).toContain("#stock-transfer-slip-printable");
  });

  it("renders exact 5 columns (Sr #, Article Code, Qty, Rate (Rs), Amount (Rs)) and multi-article calculations using original recorded rates", () => {
    const html = renderToStaticMarkup(
      <StockTransferSlipModal transfer={SAMPLE_TRANSFER} onClose={() => {}} />
    );

    const headers = [...html.matchAll(/<th\b[^>]*>(.*?)<\/th>/g)].map((m) => m[1]);
    expect(headers).toEqual([
      "Sr #",
      "Article Code",
      "Qty",
      "Rate (Rs)",
      "Amount (Rs)",
    ]);

    // Row 1: 100 Pcs × 2,000 = 200,000 (uses unitPrice 2,000, NOT currentSellingPrice 2,800)
    expect(html).toContain("ART-2026-01");
    expect(html).toContain("100 Pcs");
    expect(html).toContain(">2,000<");
    expect(html).toContain(">200,000<");
    expect(html).not.toContain("2,800");

    // Row 2: 50 Pcs × 3,000 = 150,000 (uses unitPrice 3,000, NOT currentSellingPrice 4,100)
    expect(html).toContain("ART-2026-02");
    expect(html).toContain("50 Pcs");
    expect(html).toContain(">3,000<");
    expect(html).toContain(">150,000<");
    expect(html).not.toContain("4,100");

    // Confidential cost price and billing/variant fields remain excluded
    expect(html).not.toContain("1,200");
    expect(html).not.toContain("1,800");
    expect(html).not.toContain("Embroidered Lawn 3-Piece");
    expect(html).not.toContain("Emerald");
    expect(html).not.toContain("Discount");
    expect(html).not.toContain("Sales Tax");
  });

  it("renders summary section in exact order with Navy Blue bold Grand Total (with and without shipping)", () => {
    const htmlWithShipping = renderToStaticMarkup(
      <StockTransferSlipModal
        transfer={{ ...SAMPLE_TRANSFER, status: "DRAFT" }}
        onClose={() => {}}
      />
    );

    // Exact summary order
    const idxProducts = htmlWithShipping.indexOf("Total Products");
    const idxQty = htmlWithShipping.indexOf("Total Quantity");
    const idxTotalAmt = htmlWithShipping.indexOf("Total Amount");
    const idxShipping = htmlWithShipping.indexOf("Shipping Charges");
    const idxGrand = htmlWithShipping.indexOf("Grand Total");
    expect(idxProducts).toBeGreaterThan(-1);
    expect(idxQty).toBeGreaterThan(idxProducts);
    expect(idxTotalAmt).toBeGreaterThan(idxQty);
    expect(idxShipping).toBeGreaterThan(idxTotalAmt);
    expect(idxGrand).toBeGreaterThan(idxShipping);

    expect(htmlWithShipping).toContain("150 Pcs");
    expect(htmlWithShipping).toContain("Rs 350,000");
    expect(htmlWithShipping).toContain("Rs 500");
    expect(htmlWithShipping).toContain("Rs 350,500");
    expect(htmlWithShipping).toContain("background-color:#0f172a");
    expect(htmlWithShipping).toContain("Prepared By");
    expect(htmlWithShipping).toContain("Dispatched By");
    expect(htmlWithShipping).toContain("Received By");
    expect(htmlWithShipping).toContain(">Print<");
    expect(htmlWithShipping).toContain(">Close<");

    // Without shipping charges
    const htmlNoShipping = renderToStaticMarkup(
      <StockTransferSlipModal
        transfer={{ ...SAMPLE_TRANSFER, shippingCharge: 0 }}
        onClose={() => {}}
      />
    );
    expect(htmlNoShipping).toContain("Rs 0");
    expect(htmlNoShipping).toContain("Rs 350,000");
    expect(htmlNoShipping).not.toContain("Rs 350,500");
  });

  it("never falls back to currentSellingPrice when historical transfer unitPrice is unavailable, and preserves valid zero unitPrice", () => {
    const historicalMissing = {
      ...SAMPLE_TRANSFER,
      refNumber: "ST-20261216-5235",
      items: [
        {
          id: "hist-1",
          productId: "prod-hist-1",
          productArticleCode: "ART-2026-01",
          quantity: 1000,
          unitPrice: null,
          currentSellingPrice: 4500,
        },
      ],
    };

    expect(resolveTransferItemRate(historicalMissing.items[0])).toBeNull();

    const histHtml = renderToStaticMarkup(
      <StockTransferSlipModal
        transfer={historicalMissing}
        products={[{ id: "prod-hist-1", sellingPrice: 4500 }]}
        onClose={() => {}}
      />
    );

    expect(histHtml).toContain(">Rate (Rs)<");
    expect(histHtml).toContain(">Amount (Rs)<");
    expect(histHtml).not.toContain("4,500");
    expect(histHtml).not.toContain("4,500,000");
    expect(histHtml).toContain("Original unit rate was not recorded");

    // Valid 0 rate snapshot is preserved and calculated as 0
    const zeroRateTransfer = {
      ...SAMPLE_TRANSFER,
      shippingCharge: 250,
      items: [
        {
          id: "zero-1",
          productId: "prod-zero",
          productArticleCode: "ART-ZERO-01",
          quantity: 10,
          unitPrice: 0,
          currentSellingPrice: 9999,
        },
      ],
    };
    const zeroHtml = renderToStaticMarkup(
      <StockTransferSlipModal transfer={zeroRateTransfer} onClose={() => {}} />
    );
    expect(zeroHtml).toContain(">0<");
    expect(zeroHtml).toContain("Rs 0");
    expect(zeroHtml).toContain("Rs 250");
    expect(zeroHtml).not.toContain("9,999");
    expect(zeroHtml).not.toContain("Original unit rate was not recorded");
  });

  it("supports all four transfer location combinations (W->W, W->S, S->W, S->S)", () => {
    const combos = [
      ["WAREHOUSE", "WAREHOUSE", "Main Warehouse", "Backup Warehouse", "(Warehouse)", "(Warehouse)"],
      ["WAREHOUSE", "STORE", "Main Warehouse", "Azam Market", "(Warehouse)", "(Store)"],
      ["STORE", "WAREHOUSE", "Azam Market", "Main Warehouse", "(Store)", "(Warehouse)"],
      ["STORE", "STORE", "Azam Market", "Canal Point", "(Store)", "(Store)"],
    ];

    for (const [fromType, toType, fromName, toName, fromTag, toTag] of combos) {
      const html = renderToStaticMarkup(
        <StockTransferSlipModal
          transfer={{
            ...SAMPLE_TRANSFER,
            fromLocationType: fromType,
            toLocationType: toType,
            fromLocationLabel: `${fromName} ${fromTag}`,
            toLocationLabel: `${toName} ${toTag}`,
          }}
          onClose={() => {}}
        />
      );
      expect(html).toContain(fromName);
      expect(html).toContain(toName);
      expect(html).toContain(fromTag);
      expect(html).toContain(toTag);
      expect(html).toContain("Rs 350,500");
    }
  });
});
