import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { computeSaleReturnLines } from "./PosSalesReturnModal";
import { SalesReturnReceiptModal } from "./SalesReturnReceiptModal";

describe("POS Sales Return Modal Helpers & Printable Return Receipt", () => {
  it("1. Computes eligible return quantities and net unit refund from original invoice prices & discounts", () => {
    const sale = {
      id: "sale-1",
      subtotal: 4000,
      discountAmount: 400, // 10% overall discount
      taxAmount: 0,
      totalAmount: 3600,
      returns: [
        {
          id: "ret-prev",
          status: "COMPLETED",
          items: [{ saleItemId: "si-1", quantity: 1 }],
        },
      ],
      items: [
        {
          id: "si-1",
          productId: "p1",
          quantity: 3,
          unitPrice: 1500,
          discountAmount: 500,
          taxAmount: 0,
          totalPrice: 4000,
          product: { name: "Silk Kurta", articleCode: "ART-01", sku: "KRT-01" },
        },
      ],
    };

    const lines = computeSaleReturnLines(sale);
    expect(lines).toHaveLength(1);
    expect(lines[0].soldQty).toBe(3);
    expect(lines[0].prevReturnedQty).toBe(1);
    expect(lines[0].availableQty).toBe(2);
    // 4000 / 3 * 0.9 = 1200.00
    expect(lines[0].effectiveUnitRefund).toBe(1200);
  });

  it("2. Renders printable Sales Return Receipt with store-wise Invoice Settings across A4, 80mm, and 58mm", () => {
    const returnData = {
      returnNumber: "RET-20261217-1234",
      originalInvoiceNumber: "INV-20261216-0001",
      storeName: "Azam Market",
      cashierName: "Azam Cashier",
      registerReference: "REG: 02",
      customerName: "Bilal Ahmed",
      customerPhone: "03001234567",
      reason: "Size / Fit Issue",
      refundMethod: "CASH",
      refundAmount: 1800,
      dueReduction: 0,
      monetaryRefund: 1800,
      createdAt: "2026-12-17T07:30:00.000Z",
      invoiceSettings: {
        storeId: "store-azam",
        storeName: "Azam Market",
        storeAddress: "Shop 14, Azam Cloth Market, Lahore.",
        phone: "042-37654321",
        whatsapp: "",
        email: "azam@bilalofficial.com",
        receiptFooterMessage: "Thank you for visiting Azam Market!",
      },
      receiptItems: [
        {
          productName: "Silk Kurta",
          articleCode: "ART-01",
          sku: "KRT-01",
          quantity: 1,
          refundAmount: 1800,
          condition: "SELLABLE",
          isRestocked: true,
        },
      ],
    };

    for (const fmt of ["invoice", "80mm", "58mm"] as const) {
      const html = renderToStaticMarkup(
        <SalesReturnReceiptModal returnData={returnData} onClose={() => {}} initialFormat={fmt} />
      );
      expect(html).toContain("RET-20261217-1234");
      expect(html).toContain("INV-20261216-0001");
      expect(html).toContain("Azam Market");
      expect(html).toContain("Shop 14, Azam Cloth Market, Lahore.");
      expect(html).toContain("Phone: 042-37654321");
      expect(html).toContain("Bilal Ahmed");
      expect(html).toContain("Silk Kurta");
      expect(html).toContain("Size / Fit Issue");
      expect(html).toContain("Azam Cashier");
      expect(html).toContain("Rs 1,800");
    }
  });
});
