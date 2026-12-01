import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Manage Stock Component Regression", () => {
  const filePath = path.resolve(__dirname, "managestock.jsx");
  const source = fs.readFileSync(filePath, "utf-8");

  it("does not reference undefined Store identifier (fixes ReferenceError: Store is not defined)", () => {
    expect(source).not.toMatch(/options=\{Store\}/);
    expect(source).not.toMatch(/\{Store\}/);
  });

  it("does not contain hardcoded demo inventory fallbacks or broken sorters", () => {
    expect(source).not.toMatch(/Inventory Manager/);
    expect(source).not.toMatch(/user-08\.jpg/);
    expect(source).not.toMatch(/a\.Email\.length/);
    expect(source).not.toMatch(/a\.createdby\.length/);
    expect(source).not.toMatch(/selectOption/);
  });

  it("wires PDF/Excel export, RefreshIcon, hideSearch, and real inventory/warehouse APIs", () => {
    expect(source).toContain('apiClient.get("/inventory/valuation")');
    expect(source).toContain('apiClient.get("/catalog/warehouses")');
    expect(source).toContain("onPdf={handleExportPdf}");
    expect(source).toContain("onExcel={handleExportExcel}");
    expect(source).toContain("onClick={handleRefresh}");
    expect(source).toContain("hideSearch");
  });
});
