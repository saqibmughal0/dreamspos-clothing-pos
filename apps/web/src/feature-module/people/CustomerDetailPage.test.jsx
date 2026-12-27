import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { canManageCustomerCreditSettings } from "../../core/utils/rbac";
import CustomerDetailPage from "./CustomerDetailPage";

describe("CustomerDetailPage — Cashier Credit Settings & Adjustments Restriction", () => {
  const mockLocalStorage = (role) => {
    vi.stubGlobal("localStorage", {
      getItem: (k) => (k === "user" ? JSON.stringify({ id: "u-1", role, name: role }) : null),
      setItem: () => {},
      removeItem: () => {},
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. canManageCustomerCreditSettings denies CASHIER and allows ADMIN & SUPER_ADMIN", () => {
    expect(canManageCustomerCreditSettings({ role: "CASHIER" })).toBe(false);
    expect(canManageCustomerCreditSettings({ role: "INVENTORY" })).toBe(false);
    expect(canManageCustomerCreditSettings({ role: "SUPERVISOR" })).toBe(false);
    expect(canManageCustomerCreditSettings({ role: "ADMIN" })).toBe(true);
    expect(canManageCustomerCreditSettings({ role: "SUPER_ADMIN" })).toBe(true);
  });

  it("2. Completely hides Credit Settings & Adjustments tab and controls for CASHIER even when ?tab=SETTINGS is in URL", () => {
    mockLocalStorage("CASHIER");
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/customers/cust-1?tab=SETTINGS"] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: "/customers/:id", element: React.createElement(CustomerDetailPage) })
        )
      )
    );
    expect(html).not.toContain("Credit Settings &amp; Adjustments");
    expect(html).not.toContain("Save Credit Settings");
    expect(html).not.toContain("Authorized Debit / Credit Adjustment");
    expect(html).not.toContain("Refund Customer Advance");
  });
});
