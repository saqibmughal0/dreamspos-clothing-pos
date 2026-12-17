import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import StockTransferSlipModal from "./StockTransferSlipModal";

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
  totalQuantity: 35,
  shippingCharge: 500,
  items: [
    {
      id: "item-1",
      productId: "prod-1",
      productArticleCode: "AD6123",
      productName: "Embroidered Lawn 3-Piece",
      productSku: "LWN-001",
      quantity: 10,
      unitCost: 2500,
      unitPrice: 7500,
      variantColor: "Emerald",
      variantSize: "Medium",
    },
    {
      id: "item-2",
      productId: "prod-2",
      productArticleCode: "ART-2026-02",
      productName: "Festive Silk Kurta",
      productSku: "SLK-002",
      quantity: 15,
      unitCost: 1800,
      unitPrice: null,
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

  it("renders exact 4 product columns (Sr #, Article Code, Qty, Price (Rs)) without Product Name, SKU, variants, or billing fields", () => {
    const html = renderToStaticMarkup(
      <StockTransferSlipModal transfer={SAMPLE_TRANSFER} onClose={() => {}} />
    );

    // Exact 4 column headers
    const headers = [...html.matchAll(/<th\b[^>]*>(.*?)<\/th>/g)].map((m) => m[1]);
    expect(headers).toEqual([
      "Sr #",
      "Article Code",
      "Qty",
      "Price (Rs)",
    ]);

    // Multi-product rows rendered with recorded price snapshot and dash for missing historical price
    expect(html).toContain("AD6123");
    expect(html).toContain("10 Pcs");
    expect(html).toContain("7,500");
    expect(html).not.toContain("Embroidered Lawn 3-Piece");
    expect(html).not.toContain("LWN-001");

    expect(html).toContain("ART-2026-02");
    expect(html).toContain("15 Pcs");
    expect(html).toContain(">—<");
    expect(html).not.toContain("Festive Silk Kurta");
    expect(html).not.toContain("SLK-002");

    // No clothing size/color variants
    expect(html).not.toContain("Emerald");
    expect(html).not.toContain("Medium");

    // No cost price, discount, tax, grand total, or payment info
    expect(html).not.toContain("2500");
    expect(html).not.toContain("1800");
    expect(html).not.toContain("Discount");
    expect(html).not.toContain("Grand Total");
    expect(html).not.toContain("Sales Tax");
  });

  it("renders transfer summary with Shipping Charges, notes, 3 signature blocks, DRAFT badge, and omits footer text", () => {
    const draftHtml = renderToStaticMarkup(
      <StockTransferSlipModal
        transfer={{ ...SAMPLE_TRANSFER, status: "DRAFT" }}
        onClose={() => {}}
      />
    );

    expect(draftHtml).toContain("Draft");
    expect(draftHtml).toContain("Total Products");
    expect(draftHtml).toContain("Total Quantity");
    expect(draftHtml).toContain("25 Pcs");
    expect(draftHtml).toContain("Shipping Charges");
    expect(draftHtml).toContain("Rs 500");
    expect(draftHtml).toContain("Handle silk suits carefully during transit.");

    expect(draftHtml).toContain("Prepared By");
    expect(draftHtml).toContain("Dispatched By");
    expect(draftHtml).toContain("Received By");

    expect(draftHtml).not.toContain("System Generated Stock Transfer Slip");
    expect(draftHtml).not.toContain("Powered by Blank Slate Technology Pvt. Ltd.");

    expect(draftHtml).toContain(">Print<");
    expect(draftHtml).toContain(">Close<");
  });

  it("uses currentSellingPrice as clean reference via column heading for historical transfers (no asterisk or footnote), and preserves valid zero price snapshots", () => {
    const historicalTransfer = {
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
        {
          id: "hist-2",
          productId: "prod-hist-2",
          productArticleCode: "ART-2026-02",
          quantity: 5,
          unitPrice: null,
        },
      ],
    };
    const histHtml = renderToStaticMarkup(
      <StockTransferSlipModal
        transfer={historicalTransfer}
        products={[{ id: "prod-hist-2", sellingPrice: 3200 }]}
        onClose={() => {}}
      />
    );

    // Displays clean per-piece fallback prices (NOT 1000 * 4500 = 4,500,000), NO asterisk, NO footnote
    expect(histHtml).toContain(">Current Price (Rs)<");
    expect(histHtml).toContain(">4,500<");
    expect(histHtml).not.toContain("4,500,000");
    expect(histHtml).toContain(">3,200<");
    expect(histHtml).not.toContain(">*<");
    expect(histHtml).not.toContain("Historical transfer without a recorded price snapshot");
    expect(histHtml).not.toContain("displaying current product selling price");

    // Valid 0 price snapshot is NOT treated as missing and keeps standard "Price (Rs)" heading
    const zeroPriceTransfer = {
      ...SAMPLE_TRANSFER,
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
      <StockTransferSlipModal transfer={zeroPriceTransfer} onClose={() => {}} />
    );
    expect(zeroHtml).toContain(">Price (Rs)<");
    expect(zeroHtml).toContain(">0<");
    expect(zeroHtml).not.toContain("9,999");
    expect(zeroHtml).not.toContain("Current Price (Rs)");
    expect(zeroHtml).not.toContain(">*<");
  });
});
