import React from "react";

const PERIOD_OPTIONS = [
  { value: "DAILY", label: "Daily" },
  { value: "WEEKLY", label: "Weekly" },
  { value: "MONTHLY", label: "Monthly" },
  { value: "CUSTOM", label: "Custom" },
  { value: "ALL", label: "All Time" },
];

/**
 * Shared Common Filter Bar for all upgraded and newly added Muazzam SB Reports.
 * Supports:
 * - Store selector (All Stores / individual store, locked for single-store Cashier)
 * - Period presets (Daily / Weekly / Monthly / Custom / All Time)
 * - From Date / To Date
 * - Optional report-specific extra filters
 * - Apply Filters & Reset Filters
 * - Standardized Export Excel, Download PDF, Print Report, Refresh buttons
 */
const ReportFilterBar = ({
  stores = [],
  canSelectAllStores = true,
  storeId = "",
  onStoreChange,
  period = "MONTHLY",
  onPeriodChange,
  fromDate = "",
  onFromDateChange,
  toDate = "",
  onToDateChange,
  onApply,
  onReset,
  onRefresh,
  onExportExcel,
  onExportPdf,
  onPrint,
  loading = false,
  exportDisabled = false,
  extraFilters = null,
}) => {
  return (
    <div className="card mb-3 border shadow-sm">
      <div className="card-body py-3">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          {/* Quick Period Presets */}
          <div className="btn-group btn-group-sm" role="group" aria-label="Period selector">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`btn ${
                  period === opt.value
                    ? "btn-primary"
                    : "btn-outline-secondary"
                }`}
                onClick={() => onPeriodChange && onPeriodChange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Export & Print Action Toolbar */}
          <div className="d-flex flex-wrap align-items-center gap-2">
            {onExportExcel && (
              <button
                type="button"
                className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
                onClick={onExportExcel}
                disabled={loading || exportDisabled}
              >
                <i className="ti ti-file-spreadsheet" />
                <span>Export Excel</span>
              </button>
            )}
            {onExportPdf && (
              <button
                type="button"
                className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                onClick={onExportPdf}
                disabled={loading || exportDisabled}
              >
                <i className="ti ti-file-type-pdf" />
                <span>Download PDF</span>
              </button>
            )}
            {onPrint && (
              <button
                type="button"
                className="btn btn-sm d-inline-flex align-items-center gap-1"
                style={{
                  backgroundColor: "#ffffff",
                  color: "#101E40",
                  border: "1px solid #CBD5E1",
                }}
                onClick={onPrint}
                disabled={loading || exportDisabled}
              >
                <i className="ti ti-printer" />
                <span>Print Report</span>
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={onRefresh}
                disabled={loading}
                title="Refresh report"
              >
                <i className={`ti ti-refresh ${loading ? "spin" : ""}`} />
              </button>
            )}
          </div>
        </div>

        {/* Filter Inputs Grid */}
        <div className="row g-2 align-items-end">
          {/* Store Filter */}
          <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
            <label className="form-label small fw-semibold mb-1 text-muted">
              Store / Branch
            </label>
            <select
              className="form-select form-select-sm"
              value={storeId}
              disabled={!canSelectAllStores}
              onChange={(e) => onStoreChange && onStoreChange(e.target.value)}
            >
              {canSelectAllStores && <option value="">All Stores</option>}
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* From Date */}
          <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
            <label className="form-label small fw-semibold mb-1 text-muted">
              From Date
            </label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={fromDate}
              onChange={(e) => {
                if (onPeriodChange) onPeriodChange("CUSTOM");
                if (onFromDateChange) onFromDateChange(e.target.value);
              }}
            />
          </div>

          {/* To Date */}
          <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
            <label className="form-label small fw-semibold mb-1 text-muted">
              To Date
            </label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={toDate}
              onChange={(e) => {
                if (onPeriodChange) onPeriodChange("CUSTOM");
                if (onToDateChange) onToDateChange(e.target.value);
              }}
            />
          </div>

          {/* Report-specific extra filters */}
          {extraFilters}

          {/* Apply & Reset buttons */}
          <div className="col-auto d-flex gap-2 ms-auto">
            <button
              type="button"
              className="btn btn-sm btn-primary px-3"
              onClick={onApply}
              disabled={loading}
            >
              <i className="ti ti-filter me-1" />
              Apply Filters
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary px-3"
              onClick={onReset}
              disabled={loading}
            >
              <i className="ti ti-rotate-2 me-1" />
              Reset
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReportFilterBar;
