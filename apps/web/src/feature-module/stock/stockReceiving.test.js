import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { canUserReceiveTransfer } from "./stockReceiving";
import {
  CASHIER_ALLOWED_PATHS,
  canEditOperationalRecords,
  canDeleteOperationalRecords,
} from "../../core/utils/rbac";

describe("Stock Receiving Page UI, Date Filters & Destination-Based Cashier Permissions", () => {
  const filePath = path.resolve(__dirname, "stockReceiving.jsx");
  const source = fs.readFileSync(filePath, "utf-8");

  it("grants every CASHIER access to all Stock pages including Missing Stock while blocking edit and delete", () => {
    const requiredStockPaths = [
      "/manage-stocks",
      "/stock-transfer",
      "/stock-receiving",
      "/stock-count",
      "/in-transit-stock",
      "/damaged-stock",
      "/missing-stock",
      "/stock-movement-history",
    ];
    for (const p of requiredStockPaths) {
      expect(CASHIER_ALLOWED_PATHS.has(p)).toBe(true);
    }
    expect(CASHIER_ALLOWED_PATHS.has("/stock-adjustment")).toBe(false);
    const newCashier = { id: "new-cashier-99", role: "CASHIER", storeId: "store-azam", isActive: true };
    expect(canEditOperationalRecords(newCashier)).toBe(false);
    expect(canDeleteOperationalRecords(newCashier)).toBe(false);
  });

  it("removes Resolve Missing button from Stock Receiving, keeps Receive button, and adds Search icon + Date Range filters + explicit missing confirmation", () => {
    expect(source).not.toContain("Resolve Missing");
    expect(source).not.toContain("New Dispatch / Draft Transfer");

    const tableStart = source.indexOf('<table className="table table-hover align-middle mb-0">');
    const tableEnd = source.indexOf("</table>", tableStart);
    const tableHtml = source.slice(tableStart, tableEnd);

    expect(tableHtml).not.toContain('<th className="text-end">Dispatched</th>');
    expect(tableHtml).not.toContain("{tr.dispatchedQty}");
    expect(tableHtml).toContain("colSpan={9}");
    expect(tableHtml).toContain("btn btn-sm btn-success");
    expect(tableHtml).toContain("canUserReceiveTransfer(tr, currentUser)");

    // Search icon & Date Range filters
    expect(source).toContain("ti ti-search stock-receiving-search-icon");
    expect(source).toContain("ti ti-calendar");
    expect(source).toContain("Today");
    expect(source).toContain("Yesterday");
    expect(source).toContain("Last 7 Days");
    expect(source).toContain("Last 30 Days");
    expect(source).toContain("Custom Date Range");
    expect(source).toContain("Clear Date Filter");

    // Explicit missing reporting confirmation in Receive modal
    expect(source).toContain("Confirm Missing");
    expect(source).toContain("confirm-missing-stock-chk");
  });

  it("dynamically enforces destination-based Receive permissions in both directions and across roles", () => {
    const canalToAzam = {
      id: "t1",
      status: "IN_TRANSIT",
      pendingQty: 100,
      fromStoreId: "store-canal",
      toStoreId: "store-azam",
    };
    const azamToCanal = {
      id: "t2",
      status: "PARTIALLY_RECEIVED",
      pendingQty: 40,
      fromStoreId: "store-azam",
      toStoreId: "store-canal",
    };
    const completedTransfer = {
      id: "t3",
      status: "COMPLETED",
      pendingQty: 0,
      fromStoreId: "store-canal",
      toStoreId: "store-azam",
    };

    const canalCashier = { id: "c1", role: "CASHIER", storeId: "store-canal", isActive: true };
    const azamCashier = { id: "c2", role: "CASHIER", storeId: "store-azam", isActive: true };
    const thirdStoreCashier = { id: "c3", role: "CASHIER", storeId: "store-gulberg", isActive: true };
    const superAdmin = { id: "a1", role: "SUPER_ADMIN", storeId: null, isActive: true };
    const accountant = { id: "ac1", role: "ACCOUNTANT", storeId: null, isActive: true };

    expect(canUserReceiveTransfer(canalToAzam, canalCashier)).toBe(false);
    expect(canUserReceiveTransfer(canalToAzam, azamCashier)).toBe(true);
    expect(canUserReceiveTransfer(azamToCanal, azamCashier)).toBe(false);
    expect(canUserReceiveTransfer(azamToCanal, canalCashier)).toBe(true);
    expect(canUserReceiveTransfer(canalToAzam, thirdStoreCashier)).toBe(false);
    expect(canUserReceiveTransfer(completedTransfer, azamCashier)).toBe(false);
    expect(canUserReceiveTransfer(canalToAzam, superAdmin)).toBe(true);
    expect(canUserReceiveTransfer(canalToAzam, accountant)).toBe(false);

    // INVENTORY role (branch-assigned and Central All Stores) is strictly view-only across all 4 transfer types
    const branchInventory = { id: "inv1", role: "INVENTORY", storeId: "store-azam", branchScope: "SINGLE_STORE", isActive: true };
    const centralInventory = { id: "inv2", role: "INVENTORY", storeId: null, branchScope: "CENTRAL", isActive: true };
    const whToWh = { id: "t4", status: "IN_TRANSIT", pendingQty: 50, fromStoreId: null, toStoreId: null };
    const whToStore = { id: "t5", status: "IN_TRANSIT", pendingQty: 50, fromStoreId: null, toStoreId: "store-azam" };
    const storeToWh = { id: "t6", status: "PARTIALLY_RECEIVED", pendingQty: 20, fromStoreId: "store-azam", toStoreId: null };

    for (const tr of [canalToAzam, azamToCanal, whToWh, whToStore, storeToWh]) {
      expect(canUserReceiveTransfer(tr, branchInventory)).toBe(false);
      expect(canUserReceiveTransfer(tr, centralInventory)).toBe(false);
      expect(canUserReceiveTransfer(tr, superAdmin)).toBe(true);
    }
  });

  it("includes Receiver Details section inside Receive Stock modal directly below product table and above Receiving Notes", () => {
    const productTableIdx = source.indexOf("Confirm Missing");
    const receiverDetailsIdx = source.indexOf("Receiver Details");
    const receivingNotesIdx = source.indexOf("Receiving Notes");
    expect(productTableIdx).toBeGreaterThan(-1);
    expect(receiverDetailsIdx).toBeGreaterThan(productTableIdx);
    expect(receivingNotesIdx).toBeGreaterThan(receiverDetailsIdx);

    expect(source).toContain("Stock Received By");
    expect(source).toContain("receiver-type-self");
    expect(source).toContain("receiver-type-other");
    expect(source).toContain("physical-receiver-name");
    expect(source).toContain("physical-receiver-designation");
    expect(source).toContain("Recorded By:");
    expect(source).toContain("Receiver Full Name is required when Other Person is selected.");
  });
});
