import { describe, it, expect } from "vitest";
import {
  DEFAULT_RECEIPT_BRANDING,
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  resolveReceiptBranding,
} from "./receiptHelpers";

describe("ThermalReceiptModal Normalization Helpers (Online & POS Receipts)", () => {
  it("1. Safely normalizes cashier as string, Prisma object, null, or missing name without crashing", () => {
    expect(getCashierName({ cashierName: "  Saqib Mughal  " })).toBe("Saqib Mughal");
    expect(getCashierName({ cashier: "  POS Cashier  " })).toBe("POS Cashier");
    expect(
      getCashierName({
        cashier: { id: "u-1", name: "Saqib Mughal", email: "saqib@bilal.pk", avatar: null },
      })
    ).toBe("Saqib Mughal");
    expect(getCashierName({ cashier: { id: "u-2", email: "staff@bilal.pk" } })).toBe("staff@bilal.pk");
    expect(getCashierName({ cashier: null })).toBe("");
    expect(getCashierName({ cashier: {} })).toBe("");
    expect(getCashierName(undefined)).toBe("");
  });

  it("2. Safely normalizes Walk-in Customer and registered Prisma customer objects", () => {
    expect(getCustomerDetails({ customer: null })).toEqual({
      name: "Walk-in Customer",
      phone: "",
      address: "",
    });
    expect(
      getCustomerDetails({
        customer: { id: "c-1", name: "Ali Raza", phone: "0300-1234567", address: "Lahore" },
      })
    ).toEqual({
      name: "Ali Raza",
      phone: "0300-1234567",
      address: "Lahore",
    });
    expect(getCustomerDetails({ customerName: "Sara" })).toEqual({
      name: "Sara",
      phone: "",
      address: "",
    });
  });

  it("3. Extracts real product name, variant color/size, and totalPrice from saved Prisma SaleItem records", () => {
    const items = normalizeReceiptItems([
      {
        id: "si-1",
        quantity: 1,
        unitPrice: 500,
        totalPrice: 500,
        size: "M",
        color: "Black",
        product: { id: "p-1", name: "Cotton" },
        variant: { id: "v-1", size: "M", color: "Black" },
      },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("Cotton");
    expect(items[0].color).toBe("Black");
    expect(items[0].size).toBe("M");
    expect(items[0].totalPrice).toBe(500);
  });

  it("4. Computes partial payment receipt accurately (530 total, 500 paid, 30 due, Partial status, 0 change)", () => {
    const totals = normalizeReceiptTotals(
      {
        subtotal: 500,
        discountAmount: 0,
        taxAmount: 20,
        shippingFee: 10,
        totalAmount: 530,
        paidAmount: 500,
        dueAmount: 30,
        paymentStatus: "PARTIAL",
      },
      [{ method: "CASH", amount: 500 }]
    );

    expect(totals.netBill).toBe(530);
    expect(totals.paidAmount).toBe(500);
    expect(totals.dueAmount).toBe(30);
    expect(totals.changeDue).toBe(0);
    expect(totals.paymentStatusLabel).toBe("Partial");
  });

  it("5. Computes fully paid cash sale with change returned accurately", () => {
    const totals = normalizeReceiptTotals(
      {
        subtotal: 500,
        discountAmount: 20,
        taxAmount: 0,
        shippingFee: 10,
        totalAmount: 490,
        paidAmount: 490,
        dueAmount: 0,
        paymentStatus: "PAID",
      },
      [{ method: "CASH", amount: 1000 }]
    );

    expect(totals.netBill).toBe(490);
    expect(totals.paidAmount).toBe(490);
    expect(totals.dueAmount).toBe(0);
    expect(totals.changeDue).toBe(510);
    expect(totals.paymentStatusLabel).toBe("Paid");
  });

  it("6. Replaces legacy Dreams Apparel / New York demo settings with M. Bilal Collection branding and strips demo tagline & tax ID", () => {
    const resolvedFromDemo = resolveReceiptBranding({
      shopName: "Dreams Apparel Retail",
      address: "100 Fashion Avenue, New York, NY",
      phone: "+1 800 555 0199",
      email: "store@dreamsapparel.com",
      website: "https://dreamsapparel.com",
      taxNumber: "US-TAX-8829104",
      receipt: {
        headerMessage: "Welcome to Dreams Apparel — Contemporary Urban Wear",
      },
    });

    expect(resolvedFromDemo).toEqual({
      heading: "M. Bilal Collection",
      address: "First Floor Canal Point Near EURO Store Lahore.",
      whatsapp: "03214040470",
      email: "info@bilalofficail.com",
      website: "www.bilalofficial.com",
      headerMessage: "",
      taxNumber: "",
    });

    // Empty settings also fall back cleanly to M. Bilal Collection defaults with no tagline or tax ID
    expect(resolveReceiptBranding(null)).toEqual({
      ...DEFAULT_RECEIPT_BRANDING,
      headerMessage: "",
      taxNumber: "",
    });
  });
});
