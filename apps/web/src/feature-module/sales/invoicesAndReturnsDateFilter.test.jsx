import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import Invoice from "./invoicereport";
import SalesReturn from "./salesreturn";

vi.mock("../../core/apiClient", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: { success: true, data: [], meta: { total: 0 } } }),
    post: vi.fn(),
  },
}));

vi.mock("../../core/pagination/datatable", () => ({
  default: () => <div data-testid="table" />,
}));

vi.mock("../../core/common/tooltip-content/tooltipIcons", () => ({ default: () => null }));
vi.mock("../../core/common/tooltip-content/refresh", () => ({ default: () => null }));
vi.mock("../../core/common/tooltip-content/collapes", () => ({ default: () => null }));
vi.mock("../../core/common/footer/commonFooter", () => ({ default: () => null }));
vi.mock("../../core/modals/pos-modal/ThermalReceiptModal", () => ({
  ThermalReceiptModal: () => null,
}));
vi.mock("../../core/modals/sales/addsalesreturns", () => ({ default: () => null }));

describe("Direct From & To auto date filters on Invoices and Sales Return", () => {
  it("renders direct From and To date inputs on Invoices without Date: All Dates dropdown or Apply Filter button", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Invoice />
      </MemoryRouter>
    );

    expect(html).toContain('id="invoice-from-date"');
    expect(html).toContain('id="invoice-to-date"');
    expect(html).toContain('type="date"');
    expect(html).toContain(">From<");
    expect(html).toContain(">To<");
    expect(html).not.toContain("Date: All Dates");
    expect(html).not.toContain("Apply Filter");
    expect(html).not.toContain("Custom Date Range");
  });

  it("renders direct From and To date inputs on Sales Return without Date: All Dates dropdown or Apply Filter button", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SalesReturn />
      </MemoryRouter>
    );

    expect(html).toContain('id="returns-from-date"');
    expect(html).toContain('id="returns-to-date"');
    expect(html).toContain('type="date"');
    expect(html).toContain(">From<");
    expect(html).toContain(">To<");
    expect(html).not.toContain("Date: All Dates");
    expect(html).not.toContain("Apply Filter");
    expect(html).not.toContain("Custom Date Range");
  });
});
