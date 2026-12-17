import React, { useState, useEffect, useCallback } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, getEffectiveRole } from "../../core/utils/rbac";
import ReportFilterBar from "./components/ReportFilterBar";
import ReportSummaryCards from "./components/ReportSummaryCards";
import {
  formatPkr,
  formatQty,
  formatDateTimePkt,
  getPakistanPeriodDateRange,
  validateCustomDateRange,
  exportReportToExcel,
  exportReportToPdf,
  printStructuredReport,
} from "../../core/utils/muazzamReportExport";

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR", "INVENTORY"]);

const AUDIT_STATUS_BADGE = {
  DRAFT: "bg-secondary text-white",
  IN_PROGRESS: "bg-info text-white",
  SUBMITTED: "bg-warning text-dark",
  APPROVED: "bg-success text-white",
  REJECTED: "bg-danger text-white",
};

const StockAuditReport = () => {
  const user = getCurrentUser();
  const role = getEffectiveRole(user);
  const canSelectAllStores = MULTI_BRANCH_ROLES.has(role);

  const initialRange = getPakistanPeriodDateRange("MONTHLY");
  const [period, setPeriod] = useState("MONTHLY");
  const [storeId, setStoreId] = useState(canSelectAllStores ? "" : user?.storeId || "");
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [status, setStatus] = useState("");
  const [articleCode, setArticleCode] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [report, setReport] = useState(null);

  const fetchReport = useCallback(async (overrides = {}) => {
    setLoading(true);
    setError("");
    try {
      const p = overrides.period ?? period;
      const st = overrides.storeId ?? storeId;
      const fd = overrides.fromDate ?? fromDate;
      const td = overrides.toDate ?? toDate;
      const au = overrides.status ?? status;
      const art = overrides.articleCode ?? articleCode;

      const dateErr = validateCustomDateRange(p, fd, td);
      if (dateErr) {
        setError(dateErr);
        setLoading(false);
        return;
      }

      const params = { period: p };
      if (st) params.storeId = st;
      if (p === "CUSTOM" && fd) params.startDate = fd;
      if (p === "CUSTOM" && td) params.endDate = td;
      if (au) params.status = au;
      if (art.trim()) params.articleCode = art.trim();

      const res = await apiClient.get("/reports/stock-audit", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load stock audit report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, status, articleCode]);

  useEffect(() => {
    fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReset = () => {
    const defaultStore = canSelectAllStores ? "" : user?.storeId || "";
    const defRange = getPakistanPeriodDateRange("MONTHLY");
    setPeriod("MONTHLY");
    setStoreId(defaultStore);
    setFromDate(defRange.fromDate);
    setToDate(defRange.toDate);
    setStatus("");
    setArticleCode("");
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      status: "",
      articleCode: "",
    });
  };

  const summary = report?.summary || {};
  const rows = report?.rows || [];
  const showCost = report?.showCost !== false;
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Products Audited", value: formatQty(summary.totalProductsAudited, { showDashOnNull: false }), color: "#0E1B42" },
    { label: "Total System Stock", value: formatQty(summary.totalSystemStock, { showDashOnNull: false }), color: "#3B82F6" },
    { label: "Total Physical Stock", value: formatQty(summary.totalPhysicalStock, { showDashOnNull: false }), color: "#10B981" },
    { label: "Matched Products", value: formatQty(summary.matchedProducts, { showDashOnNull: false }), color: "#059669" },
    { label: "Total Shortage Qty", value: formatQty(summary.totalShortage, { showDashOnNull: false }), color: "#DC2626" },
    { label: "Total Excess Qty", value: formatQty(summary.totalExcess, { showDashOnNull: false }), color: "#F59E0B" },
    ...(showCost
      ? [
          { label: "Shortage Value (Cost)", value: formatPkr(summary.shortageValue), color: "#B91C1C" },
          { label: "Excess Value (Cost)", value: formatPkr(summary.excessValue), color: "#D97706" },
        ]
      : []),
  ];

  const exportColumns = [
    { key: "auditReference", header: "Audit Ref", wch: 18 },
    { key: "auditDate", header: "Audit Date", wch: 18, value: (r) => formatDateTimePkt(r.auditDate) },
    { key: "storeName", header: "Store / Warehouse", wch: 18 },
    { key: "articleCode", header: "Article Code", wch: 15 },
    { key: "sku", header: "SKU", wch: 14 },
    { key: "productName", header: "Product Name", wch: 22 },
    { key: "systemStockAtCount", header: "System Stock", wch: 12, align: "right", value: (r) => formatQty(r.systemStockAtCount), excelValue: (r) => Number(r.systemStockAtCount || 0) },
    { key: "physicalCount", header: "Physical Count", wch: 12, align: "right", value: (r) => formatQty(r.physicalCount), excelValue: (r) => Number(r.physicalCount || 0) },
    { key: "difference", header: "Difference", wch: 11, align: "right", value: (r) => formatQty(r.difference), excelValue: (r) => Number(r.difference || 0) },
    ...(showCost
      ? [
          {
            key: "differenceValueAtCost",
            header: "Variance Value (Cost)",
            wch: 16,
            align: "right",
            value: (r) => formatPkr(r.differenceValueAtCost),
            excelValue: (r) => Number(r.differenceValueAtCost || 0),
          },
        ]
      : []),
    { key: "auditStatus", header: "Audit Status", wch: 13 },
    { key: "countedBy", header: "Counted By", wch: 16 },
    { key: "approvedBy", header: "Approved By", wch: 16 },
    { key: "adjustmentReference", header: "Adjustment Ref", wch: 16 },
  ];

  const totals = rows.reduce(
    (acc, r) => ({
      systemStockAtCount: acc.systemStockAtCount + Number(r.systemStockAtCount || 0),
      physicalCount: acc.physicalCount + Number(r.physicalCount || 0),
      difference: acc.difference + Number(r.difference || 0),
      differenceValueAtCost: acc.differenceValueAtCost + Number(r.differenceValueAtCost || 0),
    }),
    { systemStockAtCount: 0, physicalCount: 0, difference: 0, differenceValueAtCost: 0 }
  );

  const footerRow = {
    auditReference: "GRAND TOTAL",
    systemStockAtCount: formatQty(totals.systemStockAtCount),
    physicalCount: formatQty(totals.physicalCount),
    difference: formatQty(totals.difference),
    ...(showCost ? { differenceValueAtCost: formatPkr(totals.differenceValueAtCost) } : {}),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    status ? `Status: ${status}` : null,
    articleCode ? `Article: ${articleCode}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header mb-3">
          <h4 className="fw-bold mb-1">Stock Audit Report</h4>
          <p className="text-muted mb-0 small">
            Physical Stock Count vs. System Stock reconciliation, shortages, excesses, and approval audit trail
          </p>
        </div>

        <ReportFilterBar
          stores={filterOptions.stores || []}
          canSelectAllStores={canSelectAllStores}
          storeId={storeId}
          onStoreChange={setStoreId}
          period={period}
          onPeriodChange={(p) => {
            setPeriod(p);
            if (p !== "CUSTOM") {
              const range = getPakistanPeriodDateRange(p);
              setFromDate(range.fromDate);
              setToDate(range.toDate);
              fetchReport({ period: p, fromDate: range.fromDate, toDate: range.toDate });
            }
          }}
          fromDate={fromDate}
          onFromDateChange={setFromDate}
          toDate={toDate}
          onToDateChange={setToDate}
          onApply={() => fetchReport()}
          onReset={handleReset}
          onRefresh={() => fetchReport()}
          loading={loading}
          exportDisabled={!report}
          onExportExcel={() =>
            exportReportToExcel({
              fileName: "Stock_Audit_Report",
              sheetName: "Stock Audit Report",
              reportTitle: "Stock Audit Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                auditReference: "GRAND TOTAL",
                systemStockAtCount: totals.systemStockAtCount,
                physicalCount: totals.physicalCount,
                difference: totals.difference,
                ...(showCost ? { differenceValueAtCost: totals.differenceValueAtCost } : {}),
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Stock_Audit_Report",
              reportTitle: "Stock Audit Report",
              branding: report?.reportBranding,
              filterSummary,
              summaryCards,
              columns: exportColumns,
              rows,
              footerRow,
            })
          }
          onPrint={() =>
            printStructuredReport({
              reportTitle: "Stock Audit Report",
              branding: report?.reportBranding,
              filterSummary,
              summaryCards,
              columns: exportColumns,
              rows,
              footerRow,
            })
          }
          extraFilters={
            <>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Audit Status</label>
                <select className="form-select form-select-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All Statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="SUBMITTED">Submitted</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Article Code</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search article code"
                  value={articleCode}
                  onChange={(e) => setArticleCode(e.target.value)}
                />
              </div>
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* Summary Cards */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* 14-Column Detail Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2">
            <h6 className="mb-0 fw-bold">Stock Audit Items ({rows.length})</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Audit Ref</th>
                    <th>Audit Date</th>
                    <th>Store / Warehouse</th>
                    <th>Article Code</th>
                    <th>SKU</th>
                    <th>Product Name</th>
                    <th className="text-end">System Stock</th>
                    <th className="text-end">Physical Count</th>
                    <th className="text-end">Difference</th>
                    {showCost && <th className="text-end">Variance Value</th>}
                    <th>Status</th>
                    <th>Counted By</th>
                    <th>Approved By</th>
                    <th>Adjustment Ref</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={showCost ? 14 : 13} className="text-center py-4 text-muted">Loading stock audit report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={showCost ? 14 : 13} className="text-center py-4 text-muted">No stock audit records found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td className="fw-semibold">{r.auditReference}</td>
                        <td className="text-nowrap">{formatDateTimePkt(r.auditDate)}</td>
                        <td>{r.storeName}</td>
                        <td><span className="badge bg-light text-dark border">{r.articleCode}</span></td>
                        <td>{r.sku}</td>
                        <td>{r.productName}</td>
                        <td className="text-end">{formatQty(r.systemStockAtCount)}</td>
                        <td className="text-end">{formatQty(r.physicalCount)}</td>
                        <td className={`text-end fw-bold ${r.difference < 0 ? "text-danger" : r.difference > 0 ? "text-warning" : "text-success"}`}>
                          {r.difference > 0 ? `+${formatQty(r.difference)}` : formatQty(r.difference)}
                        </td>
                        {showCost && (
                          <td className={`text-end fw-semibold ${(r.differenceValueAtCost || 0) < 0 ? "text-danger" : ""}`}>
                            {formatPkr(r.differenceValueAtCost)}
                          </td>
                        )}
                        <td>
                          <span className={`badge ${AUDIT_STATUS_BADGE[r.auditStatus] || "bg-secondary"}`}>
                            {r.auditStatus}
                          </span>
                        </td>
                        <td>{r.countedBy}</td>
                        <td>{r.approvedBy}</td>
                        <td>{r.adjustmentReference}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={6}>GRAND TOTAL</td>
                      <td className="text-end">{formatQty(totals.systemStockAtCount)}</td>
                      <td className="text-end">{formatQty(totals.physicalCount)}</td>
                      <td className="text-end">{formatQty(totals.difference)}</td>
                      {showCost && <td className="text-end">{formatPkr(totals.differenceValueAtCost)}</td>}
                      <td colSpan={4} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default StockAuditReport;
