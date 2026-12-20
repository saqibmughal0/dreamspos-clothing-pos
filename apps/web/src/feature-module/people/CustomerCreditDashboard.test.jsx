// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import CustomerCreditDashboard from "./CustomerCreditDashboard";

const mockGet = vi.fn();

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: (...args) => mockGet(...args),
    post: vi.fn(),
  },
}));

vi.mock("../../core/modals/CustomerPaymentModal", () => ({
  CustomerPaymentModal: () => null,
}));

vi.mock("../../core/utils/reportPdfTemplate", () => ({
  generateBrandedReportPdf: vi.fn(),
}));

const LocationDisplay = () => {
  const loc = useLocation();
  return <div id="location-display">{`${loc.pathname}${loc.search}`}</div>;
};

describe("CustomerCreditDashboard — Removed Customer Payments Module", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    mockGet.mockReset();
    mockGet.mockResolvedValue({
      data: {
        success: true,
        data: {
          kpis: {
            totalOutstandingReceivables: 15000,
            totalOverdueReceivables: 5000,
            todayPaymentCollections: 2000,
            customersWithOutstanding: 1,
            customersExceedingCreditLimit: 0,
            totalAvailableAdvances: 500,
          },
          items: [
            {
              id: "cust-1",
              code: "CUST-001",
              name: "Ali Fabrics",
              phone: "03001234567",
              totalPurchases: 20000,
              totalReceivedPayments: 5000,
              outstandingBalance: 15000,
              overdueBalance: 5000,
              advanceBalance: 500,
              creditLimit: 50000,
              isOverLimit: false,
              accountStatus: "ACTIVE",
            },
          ],
          meta: { total: 1, page: 1, totalPages: 1 },
        },
      },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("redirects /customer-credit?tab=payments to /customer-credit and renders Customer Credit Accounts without a standalone Payments tab", async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/customer-credit?tab=payments"]}>
          <LocationDisplay />
          <Routes>
            <Route path="/customer-credit" element={<CustomerCreditDashboard />} />
          </Routes>
        </MemoryRouter>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const locText = container.querySelector("#location-display")?.textContent;
    const bodyText = container.textContent || "";

    expect(locText).toBe("/customer-credit");
    expect(bodyText).toContain("Ali Fabrics");
    expect(bodyText).toContain("Customer Credit Accounts");
    expect(bodyText).toContain("Receivables & Aging Reports");
    expect(bodyText).toContain("Receive Customer Payment");
    expect(bodyText).not.toContain("Payment Receipts History");
    expect(bodyText).not.toContain("Customer Payments");
  });
});
