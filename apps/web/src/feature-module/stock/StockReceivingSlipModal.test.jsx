// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import StockReceivingSlipModal, { buildStockReceivingPrintHtml } from "./StockReceivingSlipModal";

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
    expect(text).not.toContain("This is a system-generated stock receiving document.");
    expect(text).not.toContain("Powered by Blank Slate Technology Pvt. Ltd.");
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

  it("displays separate Physical Receiver vs Recorded By for Other Person, defaults blank designation to Not Specified, and handles legacy receipts without fabrication", async () => {
    const otherAndLegacySlip = {
      ...SAMPLE_SLIP,
      latestReceiptId: "rcp-other",
      receipts: [
        {
          ...SAMPLE_SLIP.receipts[0],
          id: "rcp-other",
          batchNumber: 1,
          receiptNumber: "RCV-2026-0010",
          receiverType: "OTHER",
          physicalReceiverSeparatelyRecorded: true,
          physicalReceiverName: "Muhammad Ali",
          physicalReceiverDesignation: "Store Helper",
          recordedByName: "Talha Mughal",
          recordedByRole: "CASHIER",
          receivedByName: "Muhammad Ali",
          receivedByRole: "CASHIER",
          receivingLocation: "Azam Market",
        },
        {
          ...SAMPLE_SLIP.receipts[0],
          id: "rcp-other-nodesig",
          batchNumber: 2,
          receiptNumber: "RCV-2026-0011",
          receiverType: "OTHER",
          physicalReceiverSeparatelyRecorded: true,
          physicalReceiverName: "Imran Driver",
          physicalReceiverDesignation: null,
          recordedByName: "Talha Mughal",
          recordedByRole: "CASHIER",
          receivedByName: "Imran Driver",
          receivedByRole: "CASHIER",
          receivingLocation: "Azam Market",
        },
        {
          ...SAMPLE_SLIP.receipts[0],
          id: "rcp-legacy",
          batchNumber: 3,
          receiptNumber: "RCV-2026-0000",
          receiverType: null,
          physicalReceiverSeparatelyRecorded: false,
          physicalReceiverName: null,
          physicalReceiverDesignation: null,
          recordedByName: "Talha Mughal",
          recordedByRole: "CASHIER",
          receivedByName: "Talha Mughal",
          receivedByRole: "CASHIER",
          receivingLocation: "Azam Market",
        },
      ],
    };

    await act(async () => {
      root.render(
        <StockReceivingSlipModal
          slipData={otherAndLegacySlip}
          businessSettings={{ shopName: "M. BILAL COLLECTIONS" }}
          onClose={() => {}}
        />
      );
    });

    // 1. Other Person with designation: physical receiver Muhammad Ali (Store Helper), recorded by Talha Mughal (Cashier)
    let text = container.textContent || "";
    expect(text).toContain("Received By:Muhammad Ali");
    expect(text).toContain("Receiver Designation:Store Helper");
    expect(text).toContain("Recorded By:Talha Mughal");
    expect(text).toContain("Recorded By Role:Cashier");
    const sigNames = Array.from(container.querySelectorAll(".srs-sig-name")).map((el) =>
      (el.textContent || "").trim()
    );
    expect(sigNames[1]).toBe("Muhammad Ali"); // Received By signature line
    expect(sigNames[2]).toBe(""); // Verified By remains blank

    // 2. Other Person with NO designation -> "Not Specified" (never Cashier)
    const selector = container.querySelector('select[aria-label="Select receiving receipt batch"]');
    await act(async () => {
      selector.value = "rcp-other-nodesig";
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });
    text = container.textContent || "";
    expect(text).toContain("Received By:Imran Driver");
    expect(text).toContain("Receiver Designation:Not Specified");
    expect(text).toContain("Recorded By:Talha Mughal");
    expect(text).toContain("Recorded By Role:Cashier");

    // 3. Legacy historical receipt -> "Not Separately Recorded", preserves Recorded By, leaves Received By signature blank
    await act(async () => {
      selector.value = "rcp-legacy";
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });
    text = container.textContent || "";
    expect(text).toContain("Received By:Not Separately Recorded");
    expect(text).toContain("Receiver Designation:Not Specified");
    expect(text).toContain("Recorded By:Talha Mughal");
    expect(text).toContain("Recorded By Role:Cashier");
    const legacySigs = Array.from(container.querySelectorAll(".srs-sig-name")).map((el) =>
      (el.textContent || "").trim()
    );
    expect(legacySigs[1]).toBe("");
  });

  it("permanently removes footer section from both on-screen View modal and print/PDF output", async () => {
    await act(async () => {
      root.render(
        <StockReceivingSlipModal
          slipData={SAMPLE_SLIP}
          businessSettings={{ shopName: "M. BILAL COLLECTIONS" }}
          onClose={() => {}}
        />
      );
    });

    // On-screen View modal has no footer container or text
    expect(container.querySelector(".srs-footer")).toBeNull();
    expect(container.textContent).not.toContain("This is a system-generated stock receiving document.");
    expect(container.textContent).not.toContain("Powered by Blank Slate Technology Pvt. Ltd.");

    // Print/PDF document has no footer container or text and ends right after signatures
    const sheetEl = container.querySelector(".srs-sheet");
    const printHtml = buildStockReceivingPrintHtml(sheetEl, "Stock Receiving Slip - RCV-2026-0002");
    expect(printHtml).toContain("STOCK RECEIVING SLIP");
    expect(printHtml).toContain("M. BILAL COLLECTIONS");
    expect(printHtml).toContain("Dispatched By");
    expect(printHtml).toContain("Received By");
    expect(printHtml).toContain("Verified By");
    expect(printHtml).not.toContain("srs-footer");
    expect(printHtml).not.toContain("This is a system-generated stock receiving document.");
    expect(printHtml).not.toContain("Powered by Blank Slate Technology Pvt. Ltd.");
  });
});
