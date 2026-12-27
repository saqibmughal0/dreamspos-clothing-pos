import React, { useState, useEffect } from "react";
import { DatePicker } from "antd";
import dayjs from "dayjs";
import {
  DATE_RANGE_PRESETS,
  validateCustomDateRange,
} from "../utils/dateRangePresets";

/**
 * Compact, reusable Date Range Filter toolbar control.
 * Supports all 12 presets (All Dates through Custom Date Range) with DD/MM/YYYY
 * calendar pickers, Apply Filter, Reset Filter, and From <= To validation.
 */
const AdvancedDateRangeFilter = ({
  preset = "ALL",
  customFrom = "",
  customTo = "",
  onPresetChange,
  onApplyCustomRange,
  onResetDateRange,
  ariaLabel = "Filter by date range",
}) => {
  const [draftFrom, setDraftFrom] = useState(customFrom);
  const [draftTo, setDraftTo] = useState(customTo);
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    setDraftFrom(customFrom || "");
    setDraftTo(customTo || "");
    setValidationError("");
  }, [customFrom, customTo, preset]);

  const handleSelectChange = (e) => {
    const nextPreset = e.target.value;
    setValidationError("");
    if (onPresetChange) {
      onPresetChange(nextPreset);
    }
  };

  const handleApply = () => {
    const check = validateCustomDateRange(draftFrom, draftTo);
    if (!check.valid) {
      setValidationError(check.message);
      return;
    }
    setValidationError("");
    if (onApplyCustomRange) {
      onApplyCustomRange({ fromDate: draftFrom, toDate: draftTo });
    }
  };

  const handleReset = () => {
    setDraftFrom("");
    setDraftTo("");
    setValidationError("");
    if (onResetDateRange) {
      onResetDateRange();
    }
  };

  return (
    <div className="d-inline-flex align-items-center flex-wrap gap-2">
      <select
        className="form-select form-select-sm"
        style={{ width: "auto", minWidth: 155 }}
        value={preset}
        onChange={handleSelectChange}
        aria-label={ariaLabel}
      >
        {DATE_RANGE_PRESETS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.value === "ALL" ? "Date: All Dates" : opt.label}
          </option>
        ))}
      </select>

      {preset === "CUSTOM" && (
        <div className="d-inline-flex align-items-center flex-wrap gap-2">
          <DatePicker
            size="small"
            format="DD/MM/YYYY"
            placeholder="From Date"
            style={{ width: 132, height: 31 }}
            value={draftFrom ? dayjs(draftFrom, "YYYY-MM-DD") : null}
            onChange={(d) => {
              setValidationError("");
              setDraftFrom(d ? d.format("YYYY-MM-DD") : "");
            }}
            aria-label="From Date"
          />
          <DatePicker
            size="small"
            format="DD/MM/YYYY"
            placeholder="To Date"
            style={{ width: 132, height: 31 }}
            value={draftTo ? dayjs(draftTo, "YYYY-MM-DD") : null}
            onChange={(d) => {
              setValidationError("");
              setDraftTo(d ? d.format("YYYY-MM-DD") : "");
            }}
            aria-label="To Date"
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleApply}
          >
            Apply Filter
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            onClick={handleReset}
          >
            Reset Filter
          </button>
          {validationError && (
            <span className="text-danger small fw-medium">{validationError}</span>
          )}
        </div>
      )}
    </div>
  );
};

export default AdvancedDateRangeFilter;
