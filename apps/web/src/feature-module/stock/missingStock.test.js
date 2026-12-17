import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import {
  canUserResolveMissingRecord,
  canUserApproveMissingWriteOff,
} from "./missingStock";

describe("Dedicated Missing Stock Module UI, Navigation & RBAC", () => {
  const missingSource = fs.readFileSync(path.resolve(__dirname, "missingStock.jsx"), "utf-8");
  const sidebarSource = fs.readFileSync(path.resolve(__dirname, "../../core/json/siderbar_data.jsx"), "utf-8");
  const rbacSource = fs.readFileSync(path.resolve(__dirname, "../../core/utils/rbac.js"), "utf-8");

  it("places Missing Stock in the Stock sidebar immediately after Damaged Stock and before Stock Movement History", () => {
    const damagedIdx = sidebarSource.indexOf('label: "Damaged Stock"');
    const missingIdx = sidebarSource.indexOf('label: "Missing Stock"');
    const historyIdx = sidebarSource.indexOf('label: "Stock Movement History"');
    expect(damagedIdx).toBeGreaterThan(0);
    expect(missingIdx).toBeGreaterThan(damagedIdx);
    expect(historyIdx).toBeGreaterThan(missingIdx);
    expect(sidebarSource).toContain('link: "/missing-stock"');
    expect(rbacSource).toContain('"/missing-stock"');
  });

  it("renders all 4 summary KPI cards, exact 13 table columns (no Product Name/variants), statuses, filters, exports, and resolution modal", () => {
    // 4 Summary Cards
    expect(missingSource).toContain("Total Missing Quantity");
    expect(missingSource).toContain("Unresolved Missing Quantity");
    expect(missingSource).toContain("Resolved Missing Quantity");
    expect(missingSource).toContain("Total Missing Stock Records");

    // Exact 13 Table Columns
    for (const col of [
      "Transfer Ref",
      "Date & Time",
      "From Location",
      "To Location",
      "Article Code",
      "Transferred Qty",
      "Received Qty",
      "Missing Qty",
      "Resolved Qty",
      "Pending Missing Qty",
      "Reported By",
      "Status",
      "Action",
    ]) {
      expect(missingSource).toContain(`title: "${col}"`);
    }
    expect(missingSource).not.toContain('title: "Product Name"');
    expect(missingSource).not.toContain('title: "Variant"');

    // Statuses, Date filters (including Last 30 Days), Search icon, Exports
    expect(missingSource).toContain("UNRESOLVED");
    expect(missingSource).toContain("PARTIALLY_RESOLVED");
    expect(missingSource).toContain("RESOLVED");
    expect(missingSource).toContain("Last 30 Days");
    expect(missingSource).toContain("ti ti-search missing-stock-search-icon");
    expect(missingSource).toContain("exportMissingStockToPdf");
    expect(missingSource).toContain("exportMissingStockToExcel");
  });

  it("enforces destination-based resolution RBAC and restricts write-offs to privileged roles", () => {
    const canalToAzamMissing = {
      id: "m1",
      status: "UNRESOLVED",
      pendingMissingQty: 50,
      fromStoreId: "store-canal",
      toStoreId: "store-azam",
    };
    const resolvedMissing = { ...canalToAzamMissing, status: "RESOLVED", pendingMissingQty: 0 };

    const canalCashier = { role: "CASHIER", storeId: "store-canal", isActive: true };
    const azamCashier = { role: "CASHIER", storeId: "store-azam", isActive: true };
    const superAdmin = { role: "SUPER_ADMIN", storeId: null, isActive: true };
    const inventoryUser = { role: "INVENTORY", storeId: null, isActive: true };

    // Sending cashier cannot resolve; destination cashier can resolve (non-write-off only)
    expect(canUserResolveMissingRecord(canalToAzamMissing, canalCashier)).toBe(false);
    expect(canUserResolveMissingRecord(canalToAzamMissing, azamCashier)).toBe(true);
    expect(canUserApproveMissingWriteOff(azamCashier)).toBe(false);

    // SUPER_ADMIN can resolve and approve write-offs
    expect(canUserResolveMissingRecord(canalToAzamMissing, superAdmin)).toBe(true);
    expect(canUserApproveMissingWriteOff(superAdmin)).toBe(true);

    // INVENTORY is view-only; RESOLVED records cannot be resolved again
    expect(canUserResolveMissingRecord(canalToAzamMissing, inventoryUser)).toBe(false);
    expect(canUserResolveMissingRecord(resolvedMissing, superAdmin)).toBe(false);
  });
});
