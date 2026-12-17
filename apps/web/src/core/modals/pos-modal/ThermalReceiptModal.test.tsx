import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeEach } from "vitest";
import { ThermalReceiptModal } from "./ThermalReceiptModal";
import { usePosStore } from "../../posStore";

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

  it("4. Renders Lower-Value Exchange Refund to Customer & Refund Method across A4, 80mm, and 58mm receipts without Item Name or bottom invoice number", () => {
    const exchangeSale = {
      ...SAMPLE_SALE,
      isExchange: true,
      originalInvoiceNumber: "INV-20261214-0001",
      invoiceNumber: "EX-20261216-1234",
      subtotal: 13800,
      discountAmount: 0,
      totalAmount: 13800,
      newBillTotal: 13800,
      previousBillAdjustment: 16026.43,
      remainingPayable: 0,
      refundToCustomer: 2226.43,
      refundMethod: "CASH",
      returnedItems: [
        {
          articleCode: "ART-BR-01",
          name: "Bridal Suit",
          quantity: 1,
          netUnitRate: 16026.43,
          adjustmentAmount: 16026.43,
          isRestocked: true,
        },
      ],
    };

    for (const fmt of ["invoice", "80mm", "58mm"] as const) {
      const html = renderToStaticMarkup(
        <ThermalReceiptModal saleData={exchangeSale} onClose={() => {}} initialFormat={fmt} />
      );
      expect(html).toContain("Refund to Customer (Cash)");
      expect(html).toContain("Rs 2,226.43");
      expect(html).toContain("ART-BR-01");
      expect(html).not.toContain("Bridal Suit");
      expect(html).not.toContain("* EX-20261216-1234 *");
    }
  });

  it("5. Hides Item Disc / Pcs column and Item Discounts summary row when NO item has an item-level discount (A4, 80mm, 58mm)", () => {
    const noDiscountSale = {
      ...SAMPLE_SALE,
      subtotal: 2000,
      discountAmount: 0,
      totalAmount: 2000,
      paidAmount: 2000,
      payments: [{ method: "CASH", amount: 2000 }],
      items: [
        {
          productId: "prod-1",
          name: "Silk Kurta",
          sku: "KRT-002",
          articleCode: "ART-2026-002",
          quantity: 2,
          unitPrice: 1000,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 2000,
        },
      ],
    };

    const a4Html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={noDiscountSale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(a4Html).toContain("Sr #");
    expect(a4Html).toContain("Article Code");
    expect(a4Html).toContain("Qty");
    expect(a4Html).toContain("Rate");
    expect(a4Html).toContain("Amount");
    expect(a4Html).not.toContain("Item Disc / Pcs");
    expect(a4Html).not.toContain("Item Discounts");

    for (const fmt of ["80mm", "58mm"] as const) {
      const thermalHtml = renderToStaticMarkup(
        <ThermalReceiptModal saleData={noDiscountSale} onClose={() => {}} initialFormat={fmt} />
      );
      expect(thermalHtml).not.toContain("Item Disc / Pcs");
      expect(thermalHtml).not.toContain("Item Discounts");
      expect(thermalHtml).not.toContain("Disc:");
    }
  });

  it("6. Retains Item Disc / Pcs column when multiple products have mixed discounts (one discounted, one zero)", () => {
    const mixedSale = {
      ...SAMPLE_SALE,
      subtotal: 4800,
      discountAmount: 0,
      totalAmount: 4800,
      paidAmount: 4800,
      payments: [{ method: "CASH", amount: 4800 }],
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
        {
          productId: "prod-2",
          name: "Plain Shawl",
          sku: "SHW-005",
          articleCode: "ART-2026-005",
          quantity: 1,
          unitPrice: 3000,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 3000,
        },
      ],
    };

    const a4Html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={mixedSale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(a4Html).toContain("Item Disc / Pcs");
    expect(a4Html).toContain("Item Discounts");
    expect(a4Html).toContain("ART-2026-002");
    expect(a4Html).toContain("ART-2026-005");
  });

  it("7. Overall bill discount alone does NOT trigger Item Disc / Pcs column or Item Discounts row, while showing Overall Discount separately", () => {
    const overallOnlySale = {
      ...SAMPLE_SALE,
      subtotal: 2000,
      discountAmount: 250,
      totalAmount: 1750,
      paidAmount: 1750,
      payments: [{ method: "CASH", amount: 1750 }],
      items: [
        {
          productId: "prod-1",
          name: "Silk Kurta",
          sku: "KRT-002",
          articleCode: "ART-2026-002",
          quantity: 2,
          unitPrice: 1000,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 2000,
        },
      ],
    };

    const a4Html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={overallOnlySale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(a4Html).not.toContain("Item Disc / Pcs");
    expect(a4Html).not.toContain("Item Discounts");
    expect(a4Html).toContain("Overall Discount");
    expect(a4Html).toContain("-Rs 250");
  });

  it("8. Historical invoice reprint determines Item Disc / Pcs visibility strictly from saved transaction data, not current POS cart", () => {
    // Put a discounted item in the live POS cart
    usePosStore.getState().resetPosContext();
    usePosStore.getState().addItem({
      id: "live-cart-prod",
      name: "Live Cart Item",
      sku: "LC-1",
      sellingPrice: 5000,
    });
    usePosStore.getState().updateUnitDiscount("live-cart-prod", 300);

    // Reprint a historical sale with ZERO item discounts
    const historicalNoDiscSale = {
      ...SAMPLE_SALE,
      invoiceNumber: "INV-HIST-0009",
      subtotal: 4500,
      discountAmount: 0,
      totalAmount: 4500,
      paidAmount: 4500,
      payments: [{ method: "CASH", amount: 4500 }],
      items: [
        {
          productId: "hist-1",
          name: "Historical Suit",
          sku: "HS-1",
          articleCode: "ART-HIST-01",
          quantity: 1,
          unitPrice: 4500,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 4500,
        },
      ],
    };

    const html = renderToStaticMarkup(
      <ThermalReceiptModal saleData={historicalNoDiscSale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(html).toContain("INV-HIST-0009");
    expect(html).not.toContain("Item Disc / Pcs");
    expect(html).not.toContain("Item Discounts");

    usePosStore.getState().resetPosContext();
  });

  it("9. Displays dynamic store-wise address & WhatsApp/Phone label across A4, 80mm, and 58mm, preserves historical snapshots, and omits missing fields", () => {
    const canalSale = {
      ...SAMPLE_SALE,
      storeId: "store-canal",
      storeName: "Canal Point",
      storeAddress: "First Floor Canal Point Near EURO Store Lahore.",
      storeWhatsapp: "03214040470",
      storePhone: "042-35711111",
    };
    const azamPhoneOnlySale = {
      ...SAMPLE_SALE,
      storeId: "store-azam",
      storeName: "Azam Market",
      storeAddress: "Shop 14, Azam Cloth Market, Lahore.",
      storePhone: "042-37654321",
      storeWhatsapp: "",
    };
    const historicalSnapshotSale = {
      ...SAMPLE_SALE,
      storeId: "store-azam",
      storeName: "Azam Market",
      storeAddressSnapshot: "Original Shop 14, Azam Market",
      storePhoneSnapshot: "042-1111111",
      storeWhatsappSnapshot: null,
      store: {
        address: "NEW Updated Store Address",
        phone: "042-9999999",
        whatsapp: "0300-9999999",
      },
    };
    const missingContactSale = {
      ...SAMPLE_SALE,
      storeId: "store-brand-new",
      storeName: "New Branch",
      storeAddress: "",
      storePhone: "",
      storeWhatsapp: "",
    };

    for (const fmt of ["invoice", "80mm", "58mm"] as const) {
      const canalHtml = renderToStaticMarkup(
        <ThermalReceiptModal saleData={canalSale} onClose={() => {}} initialFormat={fmt} />
      );
      expect(canalHtml).toContain("First Floor Canal Point Near EURO Store Lahore.");
      expect(canalHtml).toContain("WhatsApp: 03214040470");

      const azamHtml = renderToStaticMarkup(
        <ThermalReceiptModal saleData={azamPhoneOnlySale} onClose={() => {}} initialFormat={fmt} />
      );
      expect(azamHtml).toContain("Shop 14, Azam Cloth Market, Lahore.");
      expect(azamHtml).toContain("Phone: 042-37654321");
      expect(azamHtml).not.toContain("WhatsApp:");
      expect(azamHtml).not.toContain("Canal Point");
      expect(azamHtml).not.toContain("03214040470");
    }

    const histHtml = renderToStaticMarkup(
      <ThermalReceiptModal saleData={historicalSnapshotSale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(histHtml).toContain("Original Shop 14, Azam Market");
    expect(histHtml).toContain("Phone: 042-1111111");
    expect(histHtml).not.toContain("NEW Updated Store Address");
    expect(histHtml).not.toContain("0300-9999999");

    const missingHtml = renderToStaticMarkup(
      <ThermalReceiptModal saleData={missingContactSale} onClose={() => {}} initialFormat="invoice" />
    );
    expect(missingHtml).not.toContain("First Floor Canal Point");
    expect(missingHtml).not.toContain("03214040470");
    expect(missingHtml).not.toContain("WhatsApp:");
    expect(missingHtml).not.toContain("Phone:");
  });

  it("10. Applies store-wise invoiceSettings snapshot (header/footer/policy/toggles) across A4, 80mm, and 58mm receipts", () => {
    const storeConfiguredSale = {
      ...SAMPLE_SALE,
      storeId: "store-azam",
      storeName: "Azam Market",
      invoiceSettingsSnapshot: JSON.stringify({
        storeId: "store-azam",
        storeName: "Azam Market",
        storeAddress: "Shop 22, New Azam Plaza, Lahore",
        phone: "042-37650000",
        whatsapp: "0300-7778899",
        email: "azam@bilalofficial.com",
        website: "www.bilalofficial.com",
        receiptHeaderMessage: "Azam Market Exclusive Outlet",
        receiptFooterMessage: "Thanks from Azam Market!",
        showInvoiceBarcode: true,
        showCashierName: false,
        showCustomerName: true,
        policyTerms: "Exchange within 7 days at Azam Market.",
      }),
    };

    for (const fmt of ["invoice", "80mm", "58mm"] as const) {
      const html = renderToStaticMarkup(
        <ThermalReceiptModal saleData={storeConfiguredSale} onClose={() => {}} initialFormat={fmt} />
      );
      expect(html).toContain("Shop 22, New Azam Plaza, Lahore");
      expect(html).toContain("WhatsApp: 0300-7778899");
      expect(html).toContain("azam@bilalofficial.com");
      expect(html).toContain("Azam Market Exclusive Outlet");
      expect(html).toContain("Thanks from Azam Market!");
      expect(html).toContain("Exchange within 7 days at Azam Market.");
      expect(html).not.toContain("Canal Road Cashier");
    }
  });
});
