// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../apiClient", () => ({
  apiClient: {
    get: vi.fn(),
  },
  fetchBusinessSettings: vi.fn().mockResolvedValue({
    companyName: "M. Bilal Collections",
    address: "Azam Market, Lahore",
    whatsapp: "03214040470",
  }),
  resolveMediaUrl: (u) => u,
}));

vi.mock("../../posStore", () => ({
  usePosStore: (selector) => selector({ lastCompletedSale: null }),
}));

import { apiClient } from "../../apiClient";
import TodaySaleModal from "./TodaySaleModal";
import TodayProfitModal from "./TodayProfitModal";
import {
  buildTodaySalePrintHtml,
  buildTodayProfitPrintHtml,
} from "../../utils/posSummaryPrint";

describe("Today's Sale & Today's Profit Modals + Branded A4 Print Reports", () => {
  let container;
  let root;

  const sampleSaleData = {
    businessDate: "2026-12-24",
    timezone: "Asia/Karachi",
    currency: { code: "PKR", symbol: "Rs", position: "PREFIX" },
    hasTransactions: true,
    reportMeta: {
      companyName: "M. Bilal Collections",
      storeName: "Azam Market",
      storeAddress: "Azam Market, Lahore",
      storePhone: "03214040470",
      scopeLabel: "Azam Market (Store Scope)",
      generatedBy: "Super Admin",
      registerReference: "REG: 01",
      generatedAt: "2026-12-24T10:30:00.000Z",
    },
    metrics: {
      totalSaleAmount: 5500,
      cashPayments: 400,
      cardPayments: 1000,
      bankTransferPayments: 1200,
      jazzCashPayments: 600,
      easypaisaPayments: 500,
      chequePayments: 800,
      pointsPayments: 0,
      giftCardPayments: 0,
      otherPayments: 0,
      payLaterAmount: 1000,
      totalPaymentsReceived: 4500,
      customerCreditCollections: 1000,
      cashCustomerCreditCollections: 700,
      nonCashCustomerCreditCollections: 300,
      totalSalesReturns: 300,
      cashRefunds: 100,
      nonCashRefunds: 200,
      totalExpenses: 1750,
      cashExpenses: 400,
      totalCash: 600,
    },
    supported: { chequePayments: true, jazzCashPayments: true, easypaisaPayments: true },
  };

  const sampleProfitLossData = {
    businessDate: "2026-12-24",
    timezone: "Asia/Karachi",
    currency: { code: "PKR", symbol: "Rs", position: "PREFIX" },
    hasTransactions: true,
    reportMeta: sampleSaleData.reportMeta,
    metrics: {
      totalSales: 4000,
      productRevenue: 4000,
      costOfGoodsSold: 2000,
      grossProfit: 2000,
      operatingExpenses: 2500,
      operatingProfit: -500,
      salesReturns: 0,
      discounts: 0,
      stockAdditionsValue: 900000,
      recognizedInventoryLoss: 0,
      stockAdjustments: 0,
      closingStockValue: 900000,
      netProfit: -500,
      totalCash: 1500,
    },
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    apiClient.get.mockImplementation(async (url) => {
      if (url === "/pos/today-sales-summary") return { data: { success: true, data: sampleSaleData } };
      if (url === "/pos/today-profit-summary") return { data: { success: true, data: sampleProfitLossData } };
      return { data: { success: false } };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("1. TodaySaleModal renders all payment methods, Customer Credit Collections, and footer order Refresh | Print Report | Cancel", async () => {
    await act(async () => {
      root.render(React.createElement(TodaySaleModal));
    });
    const modal = container.querySelector("#today-sale");
    await act(async () => {
      modal.dispatchEvent(new Event("show.bs.modal"));
    });

    const text = container.textContent || "";
    expect(text).toContain("JazzCash Payment");
    expect(text).toContain("Easypaisa Payment");
    expect(text).toContain("Cheque Payment");
    expect(text).toContain("Customer Credit Collections");
    expect(text).toContain("Rs 600");

    const footerButtons = Array.from(container.querySelectorAll(".modal-footer button")).map((b) =>
      (b.textContent || "").trim()
    );
    expect(footerButtons).toEqual(["Refresh", "Print Report", "Cancel"]);
  });

  it("2. TodayProfitModal displays Net Loss -Rs 500 in red, separates Rs 900,000 Stock Additions from profit, and footer order Refresh | Print Report | Cancel", async () => {
    await act(async () => {
      root.render(React.createElement(TodayProfitModal));
    });
    const modal = container.querySelector("#today-profit");
    await act(async () => {
      modal.dispatchEvent(new Event("show.bs.modal"));
    });

    const text = container.textContent || "";
    expect(text).toContain("Net Loss");
    expect(text).toContain("-Rs 500");
    expect(text).toContain("Stock Additions (Asset Movement)");
    expect(text).toContain("Rs 900,000");

    const footerButtons = Array.from(container.querySelectorAll(".modal-footer button")).map((b) =>
      (b.textContent || "").trim()
    );
    expect(footerButtons).toEqual(["Refresh", "Print Report", "Cancel"]);
  });

  it("3. Builds clean branded A4 HTML for Today's Sale and Today's Profit reports with company branding, metadata, and Blank Slate Technology footer", () => {
    const saleHtml = buildTodaySalePrintHtml(sampleSaleData, { companyName: "M. Bilal Collections" });
    expect(saleHtml).toContain("Today&#39;s Sale Report");
    expect(saleHtml).toContain("M. Bilal Collections");
    expect(saleHtml).toContain("Azam Market");
    expect(saleHtml).toContain("REG: 01");
    expect(saleHtml).toContain("JazzCash Payment");
    expect(saleHtml).toContain("Easypaisa Payment");
    expect(saleHtml).toContain("Customer Credit Collections");
    expect(saleHtml).toContain("Powered by Blank Slate Technology Pvt. Ltd.");

    const profitHtml = buildTodayProfitPrintHtml(sampleProfitLossData, { companyName: "M. Bilal Collections" });
    expect(profitHtml).toContain("Today&#39;s Profit Report");
    expect(profitHtml).toContain("Net Loss");
    expect(profitHtml).toContain("-Rs 500");
    expect(profitHtml).toContain("Stock Additions (Asset Movement)");
    expect(profitHtml).toContain("Powered by Blank Slate Technology Pvt. Ltd.");
  });
});
