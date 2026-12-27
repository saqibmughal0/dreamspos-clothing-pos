import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import {
  DATE_RANGE_PRESETS,
  resolveDateRangePreset,
  validateCustomDateRange,
  formatDateToDDMMYYYY,
} from "./dateRangePresets";
import AdvancedDateRangeFilter from "../common/AdvancedDateRangeFilter";

describe("Advanced Date Range Presets & Component", () => {
  // Sunday 2026-12-27 22:00:00 PKT (+05:00)
  const FIXED_NOW = new Date("2026-12-27T17:00:00.000Z");

  it("exposes all 12 required date filter options in exact order", () => {
    expect(DATE_RANGE_PRESETS.map((p) => p.label)).toEqual([
      "All Dates",
      "Today",
      "Yesterday",
      "Last 7 Days",
      "Last 30 Days",
      "This Week",
      "Last Week",
      "This Month",
      "Last Month",
      "This Year",
      "Last Year",
      "Custom Date Range",
    ]);
  });

  it("resolves every predefined date preset accurately in Asia/Karachi", () => {
    expect(resolveDateRangePreset("ALL", { now: FIXED_NOW })).toMatchObject({
      fromDate: "",
      toDate: "",
      label: "All Dates",
    });
    expect(resolveDateRangePreset("TODAY", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-27",
      toDate: "2026-12-27",
    });
    expect(resolveDateRangePreset("YESTERDAY", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-26",
      toDate: "2026-12-26",
    });
    expect(resolveDateRangePreset("LAST_7_DAYS", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-21",
      toDate: "2026-12-27",
    });
    expect(resolveDateRangePreset("LAST_30_DAYS", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-11-28",
      toDate: "2026-12-27",
    });
    // 2026-12-27 is Sunday -> Monday of This Week is 2026-12-21
    expect(resolveDateRangePreset("THIS_WEEK", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-21",
      toDate: "2026-12-27",
    });
    expect(resolveDateRangePreset("LAST_WEEK", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-14",
      toDate: "2026-12-20",
    });
    expect(resolveDateRangePreset("THIS_MONTH", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-12-01",
      toDate: "2026-12-27",
    });
    expect(resolveDateRangePreset("LAST_MONTH", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
    });
    expect(resolveDateRangePreset("THIS_YEAR", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2026-01-01",
      toDate: "2026-12-27",
    });
    expect(resolveDateRangePreset("LAST_YEAR", { now: FIXED_NOW })).toMatchObject({
      fromDate: "2025-01-01",
      toDate: "2025-12-31",
    });
  });

  it("validates custom date ranges and formats DD/MM/YYYY", () => {
    expect(validateCustomDateRange("2026-12-20", "2026-12-10").valid).toBe(false);
    expect(validateCustomDateRange("", "").valid).toBe(false);
    expect(validateCustomDateRange("2026-12-10", "2026-12-20").valid).toBe(true);
    expect(formatDateToDDMMYYYY("2026-12-20T07:00:00.000Z")).toBe("20/12/2026");

    const custom = resolveDateRangePreset("CUSTOM", {
      customFrom: "2026-12-10",
      customTo: "2026-12-20",
    });
    expect(custom.label).toBe("10/12/2026 – 20/12/2026");
  });

  it("renders Custom Date Range inputs, Apply Filter, and Reset Filter only when CUSTOM is selected", () => {
    const defaultHtml = renderToStaticMarkup(
      <AdvancedDateRangeFilter preset="ALL" onPresetChange={vi.fn()} />
    );
    expect(defaultHtml).toContain("Date: All Dates");
    expect(defaultHtml).toContain("Custom Date Range");
    expect(defaultHtml).not.toContain("Apply Filter");

    const customHtml = renderToStaticMarkup(
      <AdvancedDateRangeFilter
        preset="CUSTOM"
        customFrom="2026-12-01"
        customTo="2026-12-27"
        onPresetChange={vi.fn()}
        onApplyCustomRange={vi.fn()}
        onResetDateRange={vi.fn()}
      />
    );
    expect(customHtml).toContain("Apply Filter");
    expect(customHtml).toContain("Reset Filter");
    expect(customHtml).toContain("From Date");
    expect(customHtml).toContain("To Date");
  });
});
