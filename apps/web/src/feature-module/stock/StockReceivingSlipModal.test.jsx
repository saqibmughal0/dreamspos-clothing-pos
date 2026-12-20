// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import StockReceivingSlipModal from "./StockReceivingSlipModal";

const SAMPLE_SLIP = {
  transferId: "tr-100",
  transferNumber: "TRF-2026-0100",
  status: "PARTIALLY_RECEIVED",
  fromLocationName: "Main Warehouse",
  fromLocationType: "WAREHOUSE",
  toLocationName: "Azam Market",
  toLocationType: "STORE",
  dispatchedAt: "2026-12-19T08:00:00.000Z",
  transferredByName: "Saqib Mughal",
  dispatchedByName: "Saqib Mughal",
  transferNotes: "Winter delivery",
  cumulativeSummary: {
    totalArticles: 1,
    totalDispatchedQty: 100,
    totalReceivedQty: 80,
    totalDamagedQty: 5,
    totalMissingQty: 5,
    totalPendingQty: 10,
  },
  receiptCount: 2,
  latestReceiptId: "rcp-2",
  receipts: [
    {
      id: "rcp-1",
      batchNumber: 1,
      receiptNumber: "RCV-2026-0001",
      receivedAt: "2026-12-19T10:15:00.000Z",
      receivedByName: "M. Zeeshan",
      receivedByRole: "CASHIER",
      receivingLocation: "Azam Market",
      verifiedByName: null,
      notes: "Batch 1 checked",
      items: [
        {
          srNo: 1,
          transferItemId: "ti-1",
          articleCode: "AD1920",
          productName: "Embroidered Lawn",
          unitName: "Pcs",
          dispatchedQty: 100,
          receiptReceivedQty: 50,
          receiptDamagedQty: 5,
          receiptMissingQty: 5,
          cumulativeReceivedQty: 50,
          pendingQty: 10,
          remarks: "5 damaged",
        },
      ],
      summary: {
        totalArticles: 1,
        totalDispatchedQty: 100,
        totalReceivedQty: 50,
        totalDamagedQty: 5,
        totalMissingQty: 5,
        totalPendingQty: 10,
      },
    },
    {
      id: "rcp-2",
      batchNumber: 2,
      receiptNumber: "RCV-2026-0002",
      receivedAt: "2026-12-19T14:30:00.000Z",
      receivedByName: "Bilal Staff",
      receivedByRole: "INVENTORY",
      receivingLocation: "Central (All Stores)",
      verifiedByName: null,
      notes: "Batch 2 clean",
      items: [
        {
          srNo: 1,
          transferItemId: "ti-1",
          articleCode: "AD1920",
          productName: "Embroidered Lawn",
          unitName: "Pcs",
          dispatchedQty: 100,
          receiptReceivedQty: 30,
          receiptDamagedQty: 0,
          receiptMissingQty: 0,
          cumulativeReceivedQty: 80,
          pendingQty: 10,
          remarks: "",
        },
      ],
      summary: {
        totalArticles: 1,
        totalDispatchedQty: 100,
        totalReceivedQty: 30,
        totalDamagedQty: 0,
        totalMissingQty: 0,
        totalPendingQty: 10,
      },
    },
  ],
};

describe("StockReceivingSlipModal — A4 Branding, Authentic Receiver & Multi-Receipt Support", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders STOCK RECEIVING SLIP with company branding, receiver details, required columns, signatures, footer, and switches between multiple receipts", async () => {
    await act(async () => {
      root.render(
        <StockReceivingSlipModal
          slipData={SAMPLE_SLIP}
          businessSettings={{
            shopName: "M. BILAL COLLECTIONS",
            address: "Azam Cloth Market, Lahore",
            phone: "0300-1234567",
            email: "info@bilalofficial.com",
            website: "www.bilalofficial.com",
          }}
          onClose={() => {}}
        />
      );
    });

    const text = container.textContent || "";
    expect(text).toContain("STOCK RECEIVING SLIP");
    expect(text).toContain("M. BILAL COLLECTIONS");
    expect(text).toContain("RCV-2026-0002");
    expect(text).toContain("TRF-2026-0100");
    expect(text).toContain("Saqib Mughal");
    expect(text).toContain("Bilal Staff");
    expect(text).toContain("AD1920");
    expect(text).toContain("Dispatched Qty");
    expect(text).toContain("Received Qty");
    expect(text).toContain("Damaged Qty");
    expect(text).toContain("Confirmed Missing Qty");
    expect(text).toContain("Pending Qty");
    expect(text).toContain("Dispatched By");
    expect(text).toContain("Received By");
    expect(text).toContain("Verified By");
    expect(text).toContain("This is a system-generated stock receiving document.");
    expect(text).toContain("Powered by Blank Slate Technology Pvt. Ltd.");
    // No price/cost columns
    expect(text).not.toContain("Unit Price");
    expect(text).not.toContain("Cost Price");

    // Switch to Batch #1 receipt and confirm original receiver M. Zeeshan is displayed
    const selector = container.querySelector('select[aria-label="Select receiving receipt batch"]');
    expect(selector).not.toBeNull();
    await act(async () => {
      selector.value = "rcp-1";
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const updatedText = container.textContent || "";
    expect(updatedText).toContain("RCV-2026-0001");
    expect(updatedText).toContain("M. Zeeshan");
    expect(updatedText).toContain("Cashier");
    expect(updatedText).toContain("Azam Market");
  });
});
