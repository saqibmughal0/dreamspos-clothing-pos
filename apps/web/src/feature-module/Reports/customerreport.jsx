import React, { useState, useEffect, useCallback } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, getEffectiveRole } from "../../core/utils/rbac";
import ReportFilterBar from "./components/ReportFilterBar";
import ReportSummaryCards from "./components/ReportSummaryCards";
import {
  formatPkr,
  formatQty,
  getPakistanPeriodDateRange,
  validateCustomDateRange,
  exportReportToExcel,
  exportReportToPdf,
  printStructuredReport,
} from "../../core/utils/muazzamReportExport";

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR"]);

const CustomerReport = () => {
  const user = getCurrentUser();
  const role = getEffectiveRole(user);
  const canSelectAllStores = MULTI_BRANCH_ROLES.has(role);

  const initialRange = getPakistanPeriodDateRange("MONTHLY");
  const [period, setPeriod] = useState("MONTHLY");
  const [storeId, setStoreId] = useState(canSelectAllStores ? "" : user?.storeId || "");
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");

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
      const cid = overrides.customerId ?? customerId;
      const q = overrides.search ?? search;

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
      if (cid) params.customerId = cid;
      if (q.trim()) params.search = q.trim();

      const res = await apiClient.get("/reports/customers-detailed", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load customer report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, customerId, search]);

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
    setCustomerId("");
    setSearch("");
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      customerId: "",
      search: "",
    });
  };

  const rows = report?.rows || [];
  const gt = report?.grandTotals || {};
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Opening Balance", value: formatPkr(gt.openingBalance), color: "#64748B" },
    { label: "Total Period Sales", value: formatPkr(gt.totalSales), color: "#0E1B42" },
    { label: "Total Returns", value: formatPkr(gt.totalReturns), color: "#EF4444" },
    { label: "Total Discounts", value: formatPkr(gt.totalDiscounts), color: "#FE9F43" },
    { label: "Total Payments Received", value: formatPkr(gt.totalPaymentsReceived), color: "#10B981" },
    { label: "Total Outstanding Balance", value: formatPkr(gt.outstandingBalance), color: "#DC2626" },
    { label: "Total Closing Balance", value: formatPkr(gt.closingBalance), color: "#0E1B42" },
    { label: "Total Invoices", value: formatQty(gt.totalInvoices, { showDashOnNull: false }), color: "#3B82F6" },
  ];

  const exportColumns = [
    { key: "customerName", header: "Customer Name", wch: 22 },
    { key: "phone", header: "Phone", wch: 15 },
    { key: "openingBalance", header: "Opening Balance", wch: 15, align: "right", value: (r) => formatPkr(r.openingBalance), excelValue: (r) => Number(r.openingBalance || 0) },
    { key: "totalSales", header: "Total Sales", wch: 15, align: "right", value: (r) => formatPkr(r.totalSales), excelValue: (r) => Number(r.totalSales || 0) },
    { key: "totalReturns", header: "Total Returns", wch: 14, align: "right", value: (r) => formatPkr(r.totalReturns), excelValue: (r) => Number(r.totalReturns || 0) },
    { key: "totalDiscounts", header: "Total Discounts", wch: 14, align: "right", value: (r) => formatPkr(r.totalDiscounts), excelValue: (r) => Number(r.totalDiscounts || 0) },
    { key: "totalPaymentsReceived", header: "Payments Received", wch: 16, align: "right", value: (r) => formatPkr(r.totalPaymentsReceived), excelValue: (r) => Number(r.totalPaymentsReceived || 0) },
    { key: "outstandingBalance", header: "Outstanding", wch: 15, align: "right", value: (r) => formatPkr(r.outstandingBalance), excelValue: (r) => Number(r.outstandingBalance || 0) },
    { key: "closingBalance", header: "Closing Balance", wch: 15, align: "right", value: (r) => formatPkr(r.closingBalance), excelValue: (r) => Number(r.closingBalance || 0) },
    { key: "totalInvoices", header: "Invoices", wch: 10, align: "right", value: (r) => formatQty(r.totalInvoices), excelValue: (r) => Number(r.totalInvoices || 0) },
  ];

  const footerRow = {
    customerName: "GRAND TOTAL",
    openingBalance: formatPkr(gt.openingBalance),
    totalSales: formatPkr(gt.totalSales),
    totalReturns: formatPkr(gt.totalReturns),
    totalDiscounts: formatPkr(gt.totalDiscounts),
    totalPaymentsReceived: formatPkr(gt.totalPaymentsReceived),
    outstandingBalance: formatPkr(gt.outstandingBalance),
    closingBalance: formatPkr(gt.closingBalance),
    totalInvoices: formatQty(gt.totalInvoices, { showDashOnNull: false }),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    search ? `Search: ${search}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header mb-3">
          <h4 className="fw-bold mb-1">Customer Report</h4>
          <p className="text-muted mb-0 small">
            Authoritative ledger-based Opening/Closing balances, period sales, returns, discounts, payments, and Walk-in summary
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
              fileName: "Customer_Report",
              sheetName: "Customer Report",
              reportTitle: "Customer Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                customerName: "GRAND TOTAL",
                openingBalance: Number(gt.openingBalance || 0),
                totalSales: Number(gt.totalSales || 0),
                totalReturns: Number(gt.totalReturns || 0),
                totalDiscounts: Number(gt.totalDiscounts || 0),
                totalPaymentsReceived: Number(gt.totalPaymentsReceived || 0),
                outstandingBalance: Number(gt.outstandingBalance || 0),
                closingBalance: Number(gt.closingBalance || 0),
                totalInvoices: Number(gt.totalInvoices || 0),
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Customer_Report",
              reportTitle: "Customer Report",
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
              reportTitle: "Customer Report",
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
                <label className="form-label small fw-semibold mb-1 text-muted">Customer</label>
                <select className="form-select form-select-sm" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">All Customers</option>
                  <option value="WALK_IN">Walk-in Customer</option>
                  {(filterOptions.customers || []).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Search Name / Phone</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Name or phone..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* Summary Cards */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* 10-Column Customer Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2">
            <h6 className="mb-0 fw-bold">Customer Accounts & Balances ({rows.length})</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Customer Name</th>
                    <th>Phone</th>
                    <th className="text-end">Opening Balance</th>
                    <th className="text-end">Total Sales</th>
                    <th className="text-end">Total Returns</th>
                    <th className="text-end">Total Discounts</th>
                    <th className="text-end">Payments Received</th>
                    <th className="text-end">Outstanding</th>
                    <th className="text-end">Closing Balance</th>
                    <th className="text-end">Invoices</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">Loading customer report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">No customer records found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td className="fw-semibold">
                          {r.customerName}
                          {r.isWalkIn && <span className="badge bg-light text-muted border ms-1">Walk-in</span>}
                        </td>
                        <td>{r.phone || "—"}</td>
                        <td className="text-end">{formatPkr(r.openingBalance)}</td>
                        <td className="text-end fw-semibold">{formatPkr(r.totalSales)}</td>
                        <td className="text-end text-danger">{formatPkr(r.totalReturns)}</td>
                        <td className="text-end text-warning">{formatPkr(r.totalDiscounts)}</td>
                        <td className="text-end text-success">{formatPkr(r.totalPaymentsReceived)}</td>
                        <td className="text-end fw-semibold text-danger">{formatPkr(r.outstandingBalance)}</td>
                        <td className="text-end fw-bold">{formatPkr(r.closingBalance)}</td>
                        <td className="text-end">{formatQty(r.totalInvoices, { showDashOnNull: false })}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={2}>GRAND TOTAL ({rows.length} accounts)</td>
                      <td className="text-end">{formatPkr(gt.openingBalance)}</td>
                      <td className="text-end">{formatPkr(gt.totalSales)}</td>
                      <td className="text-end text-danger">{formatPkr(gt.totalReturns)}</td>
                      <td className="text-end">{formatPkr(gt.totalDiscounts)}</td>
                      <td className="text-end text-success">{formatPkr(gt.totalPaymentsReceived)}</td>
                      <td className="text-end text-danger">{formatPkr(gt.outstandingBalance)}</td>
                      <td className="text-end">{formatPkr(gt.closingBalance)}</td>
                      <td className="text-end">{formatQty(gt.totalInvoices, { showDashOnNull: false })}</td>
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

export default CustomerReport;
