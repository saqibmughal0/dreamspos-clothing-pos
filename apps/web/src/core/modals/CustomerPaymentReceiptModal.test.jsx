import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeEach } from "vitest";
import CustomerPaymentReceiptModal, {
  amountToPakistaniRupeesWords,
  normalizePaymentReceiptData,
  buildPaymentReceiptPrintHtml,
} from "./CustomerPaymentReceiptModal";

vi.mock("../apiClient", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({
      data: {
        success: true,
        data: {
          companyName: "M. BILAL COLLECTIONS",
          companyAddress: "123 Liberty Market, Lahore",
          companyPhone: "+92 300 1234567",
          companyEmail: "info@bilalofficial.com",
          companyWebsite: "https://bilalofficial.com",
          receiptFooter: "Thank you for your business with M. Bilal Collections.",
        },
      },
    }),
  },
}));

const MOCK_SETTINGS = {
  shopName: "M. BILAL COLLECTIONS",
  address: "123 Liberty Market, Lahore",
  whatsapp: "+92 300 1234567",
  email: "info@bilalofficial.com",
  website: "https://bilalofficial.com",
  receipt: {
    footerMessage: "Thank you for your business with M. Bilal Collections.",
  },
};

describe("CustomerPaymentReceiptModal helpers & rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("amountToPakistaniRupeesWords", () => {
    it("formats whole rupee amounts accurately", () => {
      expect(amountToPakistaniRupeesWords(10000)).toBe("Ten Thousand Rupees Only");
      expect(amountToPakistaniRupeesWords(125450)).toBe(
        "One Hundred Twenty Five Thousand Four Hundred Fifty Rupees Only"
      );
    });

    it("formats rupees and paisa accurately", () => {
      expect(amountToPakistaniRupeesWords(1500.75)).toBe(
        "One Thousand Five Hundred Rupees and Seventy Five Paisa Only"
      );
      expect(amountToPakistaniRupeesWords(0.5)).toBe("Zero Rupees and Fifty Paisa Only");
    });

    it("handles zero cleanly", () => {
      expect(amountToPakistaniRupeesWords(0)).toBe("Zero Rupees Only");
    });
  });

  describe("normalizePaymentReceiptData", () => {
    it("handles advance-only payments with zero allocations", () => {
      const data = normalizePaymentReceiptData(
        {
          id: "pay-1",
          receiptNumber: "RCP-20261227-0001",
          paymentDate: "2026-12-27T10:30:00.000Z",
          paymentMethod: "CASH",
          amount: 10000,
          allocatedAmount: 0,
          advanceAmount: 10000,
          previousBalance: 0,
          newBalance: 0,
          remainingAdvance: 10000,
          status: "POSTED",
          allocations: [],
          customer: {
            name: "Ali Traders",
            code: "CUST-001",
            phone: "03001112222",
            customerType: "WHOLESALE",
            address: "Azam Cloth Market, Lahore",
          },
          receivedBy: { name: "Cashier One", role: { name: "CASHIER" } },
          store: { name: "Azam Market", code: "ST-01" },
        },
        null
      );

      expect(data.receiptNumber).toBe("RCP-20261227-0001");
      expect(data.amountReceived).toBe(10000);
      expect(data.allocatedAmount).toBe(0);
      expect(data.advanceAmount).toBe(10000);
      expect(data.remainingAdvance).toBe(10000);
      expect(data.allocations).toHaveLength(0);
      expect(data.customerName).toBe("Ali Traders");
      expect(data.storeName).toBe("Azam Market");
      expect(data.storeCode).toBe("ST-01");
    });

    it("does not fabricate remainingAdvance for historical payment reprints", () => {
      const data = normalizePaymentReceiptData(
        {
          id: "pay-hist-1",
          receiptNumber: "RCP-20261220-0042",
          paymentDate: "2026-12-20T09:00:00.000Z",
          paymentMethod: "BANK_TRANSFER",
          referenceNumber: "TXN-889900",
          amount: 25000,
          allocatedAmount: 25000,
          advanceAmount: 0,
          previousBalance: 40000,
          newBalance: 15000,
          status: "POSTED",
          allocations: [
            { id: "a1", invoiceNumber: "INV-2026-101", invoiceStatus: "PAID", amount: 15000 },
            { id: "a2", invoiceNumber: "INV-2026-102", invoiceStatus: "PARTIAL", amount: 10000 },
          ],
        },
        {
          name: "Bilal Wholesale House & Textiles Pvt Ltd",
          code: "CUST-099",
          phone: "03219998877",
          address: "Shop 45, Ground Floor, Pakistan Cloth Market, Shah Alam Gate, Lahore",
        }
      );

      expect(data.remainingAdvance).toBeNull();
      expect(data.allocations).toHaveLength(2);
      expect(data.allocations[0].invoiceNumber).toBe("INV-2026-101");
      expect(data.allocations[1].invoiceStatus).toBe("PARTIAL");
      expect(data.customerName).toBe("Bilal Wholesale House & Textiles Pvt Ltd");
    });
  });

  describe("buildPaymentReceiptPrintHtml", () => {
    it("generates isolated A4 portrait print HTML without modal controls", () => {
      const sheet = { outerHTML: '<div class="cpr-sheet">PAYMENT RECEIPT RCP-20261227-0001</div>' };

      const html = buildPaymentReceiptPrintHtml(sheet, "Payment Receipt - RCP-20261227-0001");
      expect(html).toContain("size: A4 portrait;");
      expect(html).toContain("margin: 12mm;");
      expect(html).toContain("PAYMENT RECEIPT RCP-20261227-0001");
      expect(html).not.toContain("Download PDF");
      expect(html).not.toContain("modal-header");
    });
  });

  describe("CustomerPaymentReceiptModal component rendering", () => {
    it("hides Allocated Invoices table for advance-only payments and shows Remaining Available Advance when present", () => {
      const advancePayment = {
        id: "pay-adv-1",
        receiptNumber: "RCP-20261227-0009",
        paymentDate: "2026-12-27T12:00:00.000Z",
        paymentMethod: "CASH",
        amount: 10000,
        allocatedAmount: 0,
        advanceAmount: 10000,
        previousBalance: 0,
        newBalance: 0,
        remainingAdvance: 10000,
        status: "POSTED",
        notes: "Advance deposit for upcoming bridal order",
        allocations: [],
        customer: {
          name: "Hina Boutique",
          code: "CUST-010",
          phone: "03005556677",
          customerType: "RETAIL",
        },
        receivedBy: { name: "Ahmed Cashier", role: { name: "CASHIER" } },
      };

      const html = renderToStaticMarkup(
        <CustomerPaymentReceiptModal
          payment={advancePayment}
          businessSettings={MOCK_SETTINGS}
          onClose={vi.fn()}
        />
      );

      expect(html).toContain("PAYMENT RECEIPT");
      expect(html).toContain("M. BILAL COLLECTIONS");
      expect(html).toContain("Ten Thousand Rupees Only");
      expect(html).toContain("Remaining Available Advance");
      expect(html).not.toContain("Allocated Invoices");
      expect(html).toContain("Received By");
      expect(html).toContain("Customer Signature");
      expect(html).toContain("Authorized By");
    });

    it("renders Allocated Invoices table for invoice-allocated payments and omits Remaining Available Advance on historical reprint", () => {
      const invoicePayment = {
        id: "pay-inv-1",
        receiptNumber: "RCP-20261227-0010",
        paymentDate: "2026-12-27T14:15:00.000Z",
        paymentMethod: "BANK_TRANSFER",
        referenceNumber: "BNK-991122",
        amount: 35000,
        allocatedAmount: 35000,
        advanceAmount: 0,
        previousBalance: 50000,
        newBalance: 15000,
        status: "POSTED",
        allocations: [
          { id: "alloc-1", sale: { invoiceNumber: "INV-2026-501", paymentStatus: "PAID" }, amount: 20000 },
          { id: "alloc-2", sale: { invoiceNumber: "INV-2026-502", paymentStatus: "PARTIAL" }, amount: 15000 },
        ],
        customer: {
          name: "Sana Garments",
          code: "CUST-020",
          phone: "03331112233",
          customerType: "SUPER_WHOLESALE",
        },
        receivedBy: { name: "Super Admin", role: { name: "SUPER_ADMIN" } },
      };

      const html = renderToStaticMarkup(
        <CustomerPaymentReceiptModal
          payment={invoicePayment}
          businessSettings={MOCK_SETTINGS}
          onClose={vi.fn()}
        />
      );

      expect(html).toContain("Allocated Invoices");
      expect(html).toContain("INV-2026-501");
      expect(html).toContain("INV-2026-502");
      expect(html).not.toContain("Remaining Available Advance");
    });
  });
});
