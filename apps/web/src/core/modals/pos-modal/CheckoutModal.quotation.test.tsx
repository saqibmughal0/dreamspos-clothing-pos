// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import fs from "fs";
import path from "path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { apiClient } from "../../apiClient";
import { CheckoutModal } from "./CheckoutModal";

describe("CheckoutModal (Quotation Place Order & Payment) + QuotationList Integration", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const sampleQuotation = {
    id: "qt-100",
    quotationNumber: "QT-20261224-0009",
    storeId: "store-1",
    customerId: null,
    customerName: "Walk-in Customer",
    subtotal: 6000,
    discountAmount: 500,
    taxAmount: 0,
    totalAmount: 5500,
    items: [
      {
        productId: "p-1",
        articleCode: "ART-01",
        quantity: 2,
        unitPrice: 3000,
        discountAmount: 0,
        totalPrice: 6000,
      },
    ],
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    (apiClient.get as any).mockResolvedValue({ data: { success: true, data: { currency: { symbol: "Rs" } } } });
    (apiClient.post as any).mockResolvedValue({
      data: {
        success: true,
        data: {
          quotation: { id: "qt-100", status: "CONVERTED", convertedSaleId: "sale-99" },
          invoiceData: {
            saleId: "sale-99",
            invoiceNumber: "INV-QT-20261224-0001-12",
            quotationNumber: "QT-20261224-0009",
            totalAmount: 5500,
            paidAmount: 5500,
            dueAmount: 0,
            payments: [{ method: "CASH", amount: 5500 }],
          },
        },
      },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("1. Renders Place Order & Payment modal with all 7 payment methods, Quotation Ref, Cancel (no API call), and Confirm Order", async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(CheckoutModal, {
          isOpen: true,
          quotationOrder: sampleQuotation,
          onClose,
          onSuccess,
        })
      );
    });

    const text = container.textContent || "";
    expect(text).toContain("Place Order & Payment");
    expect(text).toContain("QT-20261224-0009");
    expect(text).toContain("Order Payable Amount:");
    expect(text).toContain("Walk-in Customer");
    for (const label of ["Cash", "Card", "Bank", "JazzCash", "Easypaisa", "Cheque", "Split Payment"]) {
      expect(text).toContain(label);
    }

    // Cancel closes without calling API
    const cancelBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Cancel"
    );
    expect(cancelBtn).toBeTruthy();
    await act(async () => {
      cancelBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(apiClient.post).not.toHaveBeenCalled();

    // Confirm Order submits to /sales/quotations/:id/convert-to-sale and triggers onSuccess
    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Order")
    );
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn!.click();
    });

    expect(apiClient.post).toHaveBeenCalledWith(
      "/sales/quotations/qt-100/convert-to-sale",
      expect.objectContaining({
        payments: [{ method: "CASH", amount: 5500, referenceNumber: undefined }],
        isCreditSale: false,
      })
    );
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        saleId: "sale-99",
        invoiceNumber: "INV-QT-20261224-0001-12",
      })
    );
  });

  it("2. QuotationList replaces Convert to Sale with Place Order and mounts CheckoutModal + ThermalReceiptModal", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../../feature-module/sales/quotationlist.jsx"),
      "utf-8"
    );
    expect(src).not.toContain("Convert to Sale");
    expect(src).toContain("Place Order");
    expect(src).toContain("CheckoutModal");
    expect(src).toContain("ThermalReceiptModal");
    expect(src).toContain("handleOpenPlaceOrder");
    expect(src).toContain("handlePlaceOrderSuccess");
  });
});
