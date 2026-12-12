import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatCurrency } from "./businessSettings";
import {
  DEFAULT_RECEIPT_BRANDING,
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  resolveReceiptBranding,
} from "./receiptHelpers";
import {
  computeFittedLogoDimensions,
  exportExpenseReportToPdf,
  exportGenericReportToPdf,
  exportPurchaseReportToPdf,
  exportSalesReportToPdf,
  exportSingleInvoicePdf,
  exportSingleQuotationPdf,
  resolveInvoicePdfLogo,
} from "./productExport";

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

  it("7. Preserves real non-demo M. Bilal Collection settings while still stripping demo NTN US-TAX-8829104", () => {
    const resolved = resolveReceiptBranding({
      shopName: "M. Bilal Collection",
      address: "First Floor Canal Point Near EURO Store Lahore.",
      phone: "03214040470",
      email: "info@bilalofficail.com",
      website: "www.bilalofficial.com",
      taxNumber: "US-TAX-8829104",
      receipt: {
        headerMessage: "",
      },
    });

    expect(resolved).toEqual({
      heading: "M. Bilal Collection",
      address: "First Floor Canal Point Near EURO Store Lahore.",
      whatsapp: "03214040470",
      email: "info@bilalofficail.com",
      website: "www.bilalofficial.com",
      headerMessage: "",
      taxNumber: "",
    });
  });

  it("8. Produces identical normalized items, customer, cashier, and totals for POS checkout and saved historical invoice payloads", () => {
    const posCheckoutPayload = {
      invoiceNumber: "INV-2026-0042",
      customerName: "Ayesha Khan",
      cashierName: "Bilal Admin",
      subtotal: 4500,
      discountAmount: 500,
      taxAmount: 200,
      shippingFee: 0,
      totalAmount: 4200,
      paidAmount: 4200,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [
        {
          name: "Lawn 3pc Suit",
          sku: "MB-101",
          quantity: 1,
          unitPrice: 4500,
          discountAmount: 500,
          taxAmount: 200,
          totalPrice: 4200,
        },
      ],
      payments: [{ method: "CASH", amount: 5000 }],
    };

    const savedPrismaInvoice = {
      invoiceNumber: "INV-2026-0042",
      customer: { id: "c-9", name: "Ayesha Khan", phone: "0300-1112223", address: "Lahore" },
      cashier: { id: "u-1", name: "Bilal Admin", email: "admin@bilalofficial.com" },
      subtotal: 4500,
      discountAmount: 500,
      taxAmount: 200,
      shippingFee: 0,
      totalAmount: 4200,
      paidAmount: 4200,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [
        {
          id: "si-9",
          quantity: 1,
          unitPrice: 4500,
          discountAmount: 500,
          taxAmount: 200,
          totalPrice: 4200,
          product: { id: "p-9", name: "Lawn 3pc Suit", sku: "MB-101" },
          variant: null,
        },
      ],
      payments: [{ method: "CASH", amount: 5000 }],
    };

    expect(savedPrismaInvoice.invoiceNumber).toBe(posCheckoutPayload.invoiceNumber);
    expect(getCashierName(savedPrismaInvoice)).toBe(getCashierName(posCheckoutPayload));
    expect(getCustomerDetails(savedPrismaInvoice).name).toBe(getCustomerDetails(posCheckoutPayload).name);
    expect(normalizeReceiptTotals(savedPrismaInvoice, savedPrismaInvoice.payments)).toEqual(
      normalizeReceiptTotals(posCheckoutPayload, posCheckoutPayload.payments)
    );

    const posItems = normalizeReceiptItems(posCheckoutPayload.items);
    const savedItems = normalizeReceiptItems(savedPrismaInvoice.items);
    expect(savedItems[0].name).toBe(posItems[0].name);
    expect(savedItems[0].sku).toBe(posItems[0].sku);
    expect(savedItems[0].quantity).toBe(posItems[0].quantity);
    expect(savedItems[0].unitPrice).toBe(posItems[0].unitPrice);
    expect(savedItems[0].totalPrice).toBe(posItems[0].totalPrice);
  });

  it("9. Preserves official logo aspect ratio without stretching and falls back cleanly on load failure", async () => {
    const fitted = computeFittedLogoDimensions(600, 574, 68, 52);
    expect(fitted.height).toBe(52);
    expect(fitted.width).toBeCloseTo(54.36, 1);

    const attempted = [];
    const fallbackLogo = await resolveInvoicePdfLogo(
      { logo: "https://broken.example.com/missing.png" },
      async (url) => {
        attempted.push(url);
        if (url.includes("broken.example.com")) return null;
        return { dataUrl: "data:image/png;base64,abc", width: 600, height: 574 };
      }
    );

    expect(attempted[0]).toBe("https://broken.example.com/missing.png");
    expect(attempted[1]).toBe("/assets/img/logo.png");
    expect(fallbackLogo).toEqual({
      dataUrl: "data:image/png;base64,abc",
      width: 600,
      height: 574,
    });

    const gracefulNull = await resolveInvoicePdfLogo({}, async () => {
      throw new Error("Network failure");
    });
    expect(gracefulNull).toBeNull();
  });

  it("10. Embeds the official M. BILAL PNG logo in downloaded PDFs for historical and new invoices, and handles logo failure gracefully", async () => {
    const logoPath = path.resolve(process.cwd(), "public/assets/img/logo.png");
    const logoBytes = fs.readFileSync(logoPath);
    const logoDataUrl = `data:image/png;base64,${logoBytes.toString("base64")}`;
    const realLogoLoader = async () => ({
      dataUrl: logoDataUrl,
      width: logoBytes.readUInt32BE(16),
      height: logoBytes.readUInt32BE(20),
    });

    const historicalInvoice = {
      invoiceNumber: "INV-2025-0011",
      createdAt: "2025-11-10T09:30:00.000Z",
      customer: { id: "c-1", name: "Historical Buyer", phone: "0300-0001111" },
      cashier: { id: "u-1", name: "Admin Cashier" },
      subtotal: 3000,
      discountAmount: 200,
      taxAmount: 100,
      shippingFee: 0,
      totalAmount: 2900,
      paidAmount: 2900,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [
        {
          quantity: 1,
          unitPrice: 3000,
          discountAmount: 200,
          taxAmount: 100,
          totalPrice: 2900,
          product: { name: "Embroidered Kurti", sku: "EK-01" },
        },
      ],
      payments: [{ method: "CASH", amount: 3000 }],
    };

    const newInvoice = {
      invoiceNumber: "INV-2026-0199",
      createdAt: "2026-12-05T06:45:00.000Z",
      customerName: "Walk-in Customer",
      cashierName: "POS Cashier",
      subtotal: 5500,
      discountAmount: 0,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 5500,
      paidAmount: 5500,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [{ name: "Silk Dupatta", quantity: 2, unitPrice: 2750, totalPrice: 5500 }],
      payments: [{ method: "CARD", amount: 5500 }],
    };

    const historicalDoc = await exportSingleInvoicePdf(
      historicalInvoice,
      { taxNumber: "US-TAX-8829104" },
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const historicalPdfText = historicalDoc.output("datauristring");
    const historicalRaw = Buffer.from(historicalPdfText.split(",")[1], "base64").toString("latin1");
    expect(historicalDoc.getNumberOfPages()).toBe(1);
    expect(historicalRaw).toContain("/Subtype /Image");
    expect(historicalRaw).toContain("M. Bilal Collection");
    expect(historicalRaw).toContain("SALES INVOICE");
    expect(historicalRaw).toContain("INV-2025-0011");
    expect(historicalRaw).not.toContain("* INV-2025-0011 *");
    expect(historicalRaw).not.toContain("US-TAX-8829104");
    expect(historicalRaw).toContain(
      "Garments eligible for return/exchange within 14 days of purchase with original receipt and hangtags intact."
    );
    expect(historicalRaw).toContain(
      "Thank you for shopping with us! Returns within 14 days, exchanges within 30 days."
    );

    const newDoc = await exportSingleInvoicePdf(
      newInvoice,
      {},
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const newRaw = Buffer.from(newDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(newDoc.getNumberOfPages()).toBe(1);
    expect(newRaw).toContain("/Subtype /Image");
    expect(newRaw).toContain("M. Bilal Collection");
    expect(newRaw).toContain("SALES INVOICE");
    expect(newRaw).toContain("INV-2026-0199");
    expect(newRaw).not.toContain("* INV-2026-0199 *");
    expect(newRaw).toContain(
      "Garments eligible for return/exchange within 14 days of purchase with original receipt and hangtags intact."
    );
    expect(newRaw).toContain(
      "Thank you for shopping with us! Returns within 14 days, exchanges within 30 days."
    );

    // Multi-page invoice (35 items) flows across pages without clipping footer
    const multiPageInvoice = {
      ...newInvoice,
      invoiceNumber: "INV-2026-MULTI",
      items: Array.from({ length: 35 }, (_, idx) => ({
        name: `Collection Item #${idx + 1}`,
        quantity: 1,
        unitPrice: 1000,
        totalPrice: 1000,
      })),
      subtotal: 35000,
      totalAmount: 35000,
      paidAmount: 35000,
    };
    const multiDoc = await exportSingleInvoicePdf(
      multiPageInvoice,
      {},
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const multiRaw = Buffer.from(multiDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(multiDoc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    expect(multiRaw).toContain("INV-2026-MULTI");
    expect(multiRaw).toContain(
      "Garments eligible for return/exchange within 14 days of purchase with original receipt and hangtags intact."
    );
    expect(multiRaw).toContain(
      "Thank you for shopping with us! Returns within 14 days, exchanges within 30 days."
    );

    // Graceful degradation when logo fails to load
    const noLogoDoc = await exportSingleInvoicePdf(
      newInvoice,
      {},
      { imageLoader: async () => null, skipSave: true }
    );
    const noLogoRaw = Buffer.from(noLogoDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(noLogoRaw).not.toContain("/Subtype /Image");
    expect(noLogoRaw).toContain("M. Bilal Collection");
    expect(noLogoRaw).toContain("INV-2026-0199");
  });

  it("11. Generates a multi-article M. Bilal Collection QUOTATION PDF with embedded logo and zero SALES INVOICE text", async () => {
    const logoPath = path.resolve(process.cwd(), "public/assets/img/logo.png");
    const logoBytes = fs.readFileSync(logoPath);
    const realLogoLoader = async () => ({
      dataUrl: `data:image/png;base64,${logoBytes.toString("base64")}`,
      width: logoBytes.readUInt32BE(16),
      height: logoBytes.readUInt32BE(20),
    });

    const multiArticleQuotation = {
      quotationNumber: "QT-20261205-0001",
      createdAt: "2026-12-05T07:30:00.000Z",
      validUntil: "2026-12-20T00:00:00.000Z",
      status: "PENDING",
      customerName: "Al-Rehman Cloth House",
      customerPhone: "0300-5551234",
      customerAddress: "Azam Cloth Market, Lahore",
      customerType: "SUPER_WHOLESALE",
      subtotal: 47500,
      discountAmount: 1500,
      taxAmount: 500,
      totalAmount: 46500,
      notes: "Prices valid for 15 days.",
      items: [
        { articleCode: "AD1920", productName: "Lawn 3pc Embroidered", quantity: 5, unitPrice: 2500, discountAmount: 0, totalPrice: 12500 },
        { articleCode: "AD1921", productName: "Chiffon Formal Suit", quantity: 3, unitPrice: 3000, discountAmount: 0, totalPrice: 9000 },
        { articleCode: "AD1922", productName: "Printed Cambric", quantity: 10, unitPrice: 1800, discountAmount: 0, totalPrice: 18000 },
        { articleCode: "AD1923", productName: "Silk Festive Collection", quantity: 2, unitPrice: 4000, discountAmount: 0, totalPrice: 8000 },
      ],
    };

    const quoteDoc = await exportSingleQuotationPdf(
      multiArticleQuotation,
      { taxNumber: "US-TAX-8829104" },
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const quoteRaw = Buffer.from(quoteDoc.output("datauristring").split(",")[1], "base64").toString("latin1");

    expect(quoteDoc.getNumberOfPages()).toBe(1);
    expect(quoteRaw).toContain("/Subtype /Image");
    expect(quoteRaw).toContain("M. Bilal Collection");
    expect(quoteRaw).toContain("QUOTATION");
    expect(quoteRaw).not.toContain("SALES INVOICE");
    expect(quoteRaw).not.toContain("US-TAX-8829104");
    expect(quoteRaw).toContain("QT-20261205-0001");
    expect(quoteRaw).toContain("AD1920");
    expect(quoteRaw).toContain("AD1921");
    expect(quoteRaw).toContain("AD1922");
    expect(quoteRaw).toContain("AD1923");
    expect(quoteRaw).toContain("Al-Rehman Cloth House");
    expect(quoteRaw).toContain("Super Wholesale");
  });

  it("12. Displays persisted Customer Discount (10%) on invoice PDF without recalculating if customer discount later changes", async () => {
    const historicalWithCustomerDiscount = {
      invoiceNumber: "INV-2026-0501",
      createdAt: "2026-12-05T09:00:00.000Z",
      // Customer's current profile was later edited to 25%, but the Sale snapshot recorded 10%
      customer: { id: "c-talha", name: "Talha", phone: "0300-1234567", discountPercent: 25 },
      cashier: { id: "u-1", name: "Admin" },
      subtotal: 20000,
      discountAmount: 2000,
      customerDiscountPercent: 10,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 18000,
      paidAmount: 18000,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [{ name: "Festive 3pc", quantity: 2, unitPrice: 10000, totalPrice: 20000 }],
      payments: [{ method: "CASH", amount: 18000 }],
    };

    const doc = await exportSingleInvoicePdf(
      historicalWithCustomerDiscount,
      {},
      { imageLoader: async () => null, skipSave: true }
    );
    const raw = Buffer.from(doc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(raw).toContain("Customer Discount \\(10%\\)");
    expect(raw).not.toContain("Customer Discount \\(25%\\)");
    expect(raw).toContain("18,000.00");
  });

  it("13. Generates standardized M. Bilal Collection branded Report PDFs with embedded logo, summary strip, filters, and multi-page numbering", async () => {
    const logoPath = path.resolve(process.cwd(), "public/assets/img/logo.png");
    const logoBytes = fs.readFileSync(logoPath);
    const realLogoLoader = async () => ({
      dataUrl: `data:image/png;base64,${logoBytes.toString("base64")}`,
      width: logoBytes.readUInt32BE(16),
      height: logoBytes.readUInt32BE(20),
    });

    // 1. Sales Report PDF
    const salesDoc = await exportSalesReportToPdf(
      [
        {
          productName: "Lawn 3pc Suit",
          sku: "MB-101",
          category: "Unstitched",
          brand: "M. BILAL",
          rawSoldQty: 12,
          rawSoldAmount: 36000,
          rawInstockQty: 25,
        },
      ],
      { totalSales: 36000, totalPaid: 30000, totalUnpaid: 6000, overdue: 1000 },
      { dateLabel: "01 Dec 2026 - 05 Dec 2026", storeLabel: "Main Store" },
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const salesRaw = Buffer.from(salesDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(salesRaw).toContain("/Subtype /Image");
    expect(salesRaw).toContain("M. Bilal Collection");
    expect(salesRaw).toContain("Sales Report");
    expect(salesRaw).toContain("TOTAL AMOUNT");
    expect(salesRaw).toContain("TOTAL PAID");
    expect(salesRaw).toContain("TOTAL UNPAID");
    expect(salesRaw).toContain("OVERDUE");
    expect(salesRaw).toContain("Main Store");
    expect(salesRaw).toContain("Page 1 of 1");
    expect(salesRaw).not.toContain("Dreams Apparel");

    // 2. Purchase Report PDF
    const purchaseDoc = await exportPurchaseReportToPdf(
      [
        {
          productName: "Silk Dupatta",
          sku: "SD-09",
          supplierName: "Lahore Fabrics",
          rawPurchasedQty: 50,
          rawPurchaseAmount: 75000,
          rawInstockQty: 40,
        },
      ],
      { totalPurchaseAmount: 75000, totalPaid: 50000, totalDue: 25000, totalPurchasedQty: 50 },
      { dateLabel: "All Dates" },
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const purchaseRaw = Buffer.from(purchaseDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(purchaseRaw).toContain("/Subtype /Image");
    expect(purchaseRaw).toContain("M. Bilal Collection");
    expect(purchaseRaw).toContain("Purchase Report");
    expect(purchaseRaw).toContain("TOTAL PURCHASES");

    // 3. Expense Report PDF
    const expenseDoc = await exportExpenseReportToPdf(
      [
        {
          expenseName: "Shop Electricity",
          categoryName: "Utilities",
          description: "Monthly bill",
          paymentMethodLabel: "Cash",
          dateFormatted: "05/12/2026",
          rawAmount: 18500,
          status: "Recorded",
        },
      ],
      { totalExpenses: 18500, baseAmount: 18500, taxAmount: 0, expenseCount: 1 },
      { dateLabel: "Dec 2026" },
      { imageLoader: realLogoLoader, skipSave: true }
    );
    const expenseRaw = Buffer.from(expenseDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(expenseRaw).toContain("/Subtype /Image");
    expect(expenseRaw).toContain("M. Bilal Collection");
    expect(expenseRaw).toContain("Expense Report");

    // 4. Generic ReportPage PDF (e.g. Inventory Report) with multi-page rows & clean title stripping
    const manyRows = Array.from({ length: 45 }, (_, idx) => ({
      sku: `SKU-${idx + 1}`,
      name: `Inventory Article ${idx + 1}`,
      category: "Ready to Wear",
      qty: String(10 + idx),
    }));
    const invDoc = await exportGenericReportToPdf({
      reportTitle: "M. BILAL — Inventory Report",
      rows: manyRows,
      columns: [
        { title: "SKU", dataIndex: "sku" },
        { title: "Product", dataIndex: "name" },
        { title: "Category", dataIndex: "category" },
        { title: "Stock Qty", dataIndex: "qty", isNumeric: true },
      ],
      summaryItems: [
        { label: "Total Products", value: "45" },
        { label: "Stock Quantity", value: "1440" },
        { label: "Low Stock Count", value: "3" },
      ],
      filterLabel: "Date: All Dates  |  Store: All Stores",
      filenamePrefix: "MR_BILAL_Inventory_Report",
      options: { imageLoader: realLogoLoader, skipSave: true },
    });
    const invRaw = Buffer.from(invDoc.output("datauristring").split(",")[1], "base64").toString("latin1");
    expect(invDoc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    expect(invRaw).toContain("/Subtype /Image");
    expect(invRaw).toContain("M. Bilal Collection");
    expect(invRaw).toContain("Inventory Report");
    expect(invRaw).toContain("TOTAL PRODUCTS");
    expect(invRaw).toContain("Page 1 of 2");
    expect(invRaw).toContain("Page 2 of 2");
  });

  it("enforces Pakistani Rupees (Rs) and strips legacy USD/$ symbol in formatCurrency", () => {
    expect(formatCurrency(1500)).toBe("Rs 1,500.00");
    expect(formatCurrency(1500, { code: "USD", symbol: "$", position: "PREFIX" })).toBe("Rs 1,500.00");
    expect(formatCurrency(5000, { code: "PKR", symbol: "$", position: "PREFIX" }, { minimumFractionDigits: 0, maximumFractionDigits: 0 })).toBe("Rs 5,000");
    expect(formatCurrency(1250.5, { code: "USD", symbol: "$" })).not.toContain("$");
  });
});
