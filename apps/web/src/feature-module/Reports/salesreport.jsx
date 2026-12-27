import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, getEffectiveRole, isSuperAdminUser } from "../../core/utils/rbac";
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

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR"]);

const PAYMENT_STATUS_BADGE = {
  PAID: "bg-success text-white",
  PARTIAL: "bg-warning text-dark",
  DUE: "bg-danger text-white",
};

const SalesReport = () => {
  const user = getCurrentUser();
  const role = getEffectiveRole(user);
  const canSelectAllStores = MULTI_BRANCH_ROLES.has(role);

  const initialRange = getPakistanPeriodDateRange("MONTHLY");
  const [period, setPeriod] = useState("MONTHLY");
  const [storeId, setStoreId] = useState(canSelectAllStores ? "" : user?.storeId || "");
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [customerId, setCustomerId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [productId, setProductId] = useState("");
  const [articleCode, setArticleCode] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");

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
      const uid = overrides.cashierId ?? cashierId;
      const pid = overrides.productId ?? productId;
      const art = overrides.articleCode ?? articleCode;
      const pm = overrides.paymentMethod ?? paymentMethod;
      const ps = overrides.paymentStatus ?? paymentStatus;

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
      if (uid) params.cashierId = uid;
      if (pid) params.productId = pid;
      if (art.trim()) params.articleCode = art.trim();
      if (pm) params.paymentMethod = pm;
      if (ps) params.paymentStatus = ps;

      const res = await apiClient.get("/reports/sales-detailed", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load sales report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, customerId, cashierId, productId, articleCode, paymentMethod, paymentStatus]);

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
    setCashierId("");
    setProductId("");
    setArticleCode("");
    setPaymentMethod("");
    setPaymentStatus("");
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      customerId: "",
      cashierId: "",
      productId: "",
      articleCode: "",
      paymentMethod: "",
      paymentStatus: "",
    });
  };

  const summary = report?.summary || {};
  const rows = report?.rows || [];
  const trend = report?.trend || [];
  const storeComparison = report?.storeComparison || [];
  const showFinancials = report?.showFinancials !== false;
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Invoices", value: formatQty(summary.totalInvoices, { showDashOnNull: false }), color: "#0E1B42" },
    { label: "Total Qty Sold", value: formatQty(summary.totalQuantitySold, { showDashOnNull: false }), color: "#3B82F6" },
    { label: "Gross Sales", value: formatPkr(summary.grossSales), color: "#0E1B42" },
    { label: "Product Discount", value: formatPkr(summary.productDiscount), color: "#FE9F43" },
    { label: "Customer Discount", value: formatPkr(summary.customerDiscount), color: "#8B5CF6" },
    { label: "Overall Discount", value: formatPkr(summary.overallDiscount), color: "#EC4899" },
    { label: "Total Discount", value: formatPkr(summary.totalDiscount), color: "#DC2626" },
    { label: "Sales Tax", value: formatPkr(summary.salesTax), color: "#64748B" },
    { label: "Sales Returns", value: formatPkr(summary.salesReturns), color: "#EF4444" },
    { label: "Net Sales", value: formatPkr(summary.netSales), color: "#10B981" },
    { label: "Received Amount", value: formatPkr(summary.receivedAmount), color: "#059669" },
    { label: "Outstanding Amount", value: formatPkr(summary.outstandingAmount), color: "#D97706" },
    ...(showFinancials
      ? [
          { label: "Cost of Goods Sold (COGS)", value: formatPkr(summary.cogs), color: "#475569" },
          { label: "Gross Profit", value: formatPkr(summary.grossProfit), color: "#15803D" },
        ]
      : []),
  ];

  const exportColumns = [
    { key: "invoiceNumber", header: "Invoice #", wch: 18 },
    { key: "dateTime", header: "Date & Time (PKT)", wch: 20, value: (r) => formatDateTimePkt(r.dateTime) },
    { key: "storeName", header: "Store", wch: 15 },
    { key: "customerName", header: "Customer", wch: 18 },
    { key: "cashierName", header: "Cashier", wch: 15 },
    { key: "totalQuantity", header: "Qty", wch: 8, align: "right", value: (r) => formatQty(r.totalQuantity), excelValue: (r) => Number(r.totalQuantity || 0) },
    { key: "grossAmount", header: "Gross Amt", wch: 14, align: "right", value: (r) => formatPkr(r.grossAmount), excelValue: (r) => Number(r.grossAmount || 0) },
    { key: "discount", header: "Discount", wch: 13, align: "right", value: (r) => formatPkr(r.discount), excelValue: (r) => Number(r.discount || 0) },
    { key: "tax", header: "Tax", wch: 12, align: "right", value: (r) => formatPkr(r.tax), excelValue: (r) => Number(r.tax || 0) },
    { key: "netTotal", header: "Net Total", wch: 14, align: "right", value: (r) => formatPkr(r.netTotal), excelValue: (r) => Number(r.netTotal || 0) },
    { key: "paidAmount", header: "Paid Amt", wch: 14, align: "right", value: (r) => formatPkr(r.paidAmount), excelValue: (r) => Number(r.paidAmount || 0) },
    { key: "dueAmount", header: "Due Amt", wch: 13, align: "right", value: (r) => formatPkr(r.dueAmount), excelValue: (r) => Number(r.dueAmount || 0) },
    { key: "paymentMethod", header: "Payment Method", wch: 16 },
    { key: "paymentStatus", header: "Status", wch: 11 },
  ];

  const totals = rows.reduce(
    (acc, r) => ({
      totalQuantity: acc.totalQuantity + Number(r.totalQuantity || 0),
      grossAmount: acc.grossAmount + Number(r.grossAmount || 0),
      discount: acc.discount + Number(r.discount || 0),
      tax: acc.tax + Number(r.tax || 0),
      netTotal: acc.netTotal + Number(r.netTotal || 0),
      paidAmount: acc.paidAmount + Number(r.paidAmount || 0),
      dueAmount: acc.dueAmount + Number(r.dueAmount || 0),
    }),
    { totalQuantity: 0, grossAmount: 0, discount: 0, tax: 0, netTotal: 0, paidAmount: 0, dueAmount: 0 }
  );

  const footerRow = {
    invoiceNumber: "GRAND TOTAL",
    totalQuantity: formatQty(totals.totalQuantity),
    grossAmount: formatPkr(totals.grossAmount),
    discount: formatPkr(totals.discount),
    tax: formatPkr(totals.tax),
    netTotal: formatPkr(totals.netTotal),
    paidAmount: formatPkr(totals.paidAmount),
    dueAmount: formatPkr(totals.dueAmount),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    paymentMethod ? `Method: ${paymentMethod}` : null,
    paymentStatus ? `Status: ${paymentStatus}` : null,
    articleCode ? `Article: ${articleCode}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const maxTrendNet = trend.reduce((m, t) => Math.max(m, Number(t.netSales || 0)), 1);

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header mb-3">
          <h4 className="fw-bold mb-1">Sales Report</h4>
          <p className="text-muted mb-0 small">
            Complete store-wise sales performance, discount breakdown, returns, collections, and profitability summary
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
              fileName: "Sales_Report",
              sheetName: "Sales Report",
              reportTitle: "Sales Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                invoiceNumber: "GRAND TOTAL",
                totalQuantity: totals.totalQuantity,
                grossAmount: totals.grossAmount,
                discount: totals.discount,
                tax: totals.tax,
                netTotal: totals.netTotal,
                paidAmount: totals.paidAmount,
                dueAmount: totals.dueAmount,
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Sales_Report",
              reportTitle: "Sales Report",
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
              reportTitle: "Sales Report",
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
                <label className="form-label small fw-semibold mb-1 text-muted">Article Code</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search article code"
                  value={articleCode}
                  onChange={(e) => setArticleCode(e.target.value)}
                />
              </div>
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
                <label className="form-label small fw-semibold mb-1 text-muted">Cashier</label>
                <select className="form-select form-select-sm" value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
                  <option value="">All Cashiers</option>
                  {(filterOptions.cashiers || []).map((u) => (
                    <option key={u.id} value={u.id}>{u.name || u.email}</option>
                  ))}
                </select>
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Product</label>
                <select className="form-select form-select-sm" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">All Products</option>
                  {(filterOptions.products || []).map((p) => (
                    <option key={p.id} value={p.id}>{p.articleCode || p.sku} — {p.name}</option>
                  ))}
                </select>
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Payment Method</label>
                <select className="form-select form-select-sm" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                  <option value="">All Methods</option>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="MOBILE_WALLET">Mobile Wallet</option>
                </select>
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Payment Status</label>
                <select className="form-select form-select-sm" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
                  <option value="">All Statuses</option>
                  <option value="PAID">Fully Paid</option>
                  <option value="PARTIAL">Partially Paid</option>
                  <option value="DUE">Credit / Unpaid</option>
                </select>
              </div>
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* 14 Summary Cards (12 for Cashier when financials redacted) */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* Sales Trend & Store-Wise Comparison */}
        <div className="row g-3 mb-3">
          <div className="col-lg-6">
            <div className="card h-100 border shadow-sm mb-0">
              <div className="card-header py-2 bg-light">
                <h6 className="mb-0 fw-bold">Sales Trend (Daily Net Sales)</h6>
              </div>
              <div className="card-body py-2">
                {trend.length === 0 ? (
                  <div className="text-muted text-center py-3 small">No sales trend data for selected period.</div>
                ) : (
                  <div className="d-flex flex-column gap-2" style={{ maxHeight: 220, overflowY: "auto" }}>
                    {trend.map((t) => {
                      const pct = Math.max(4, Math.min(100, Math.round((Number(t.netSales || 0) / maxTrendNet) * 100)));
                      return (
                        <div key={t.date} className="d-flex align-items-center gap-2 small">
                          <span className="text-muted text-nowrap" style={{ width: 82 }}>{t.date}</span>
                          <div className="flex-grow-1 bg-light rounded" style={{ height: 14, overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${pct}%`,
                                height: "100%",
                                backgroundColor: "#FE9F43",
                              }}
                            />
                          </div>
                          <span className="fw-semibold text-end text-nowrap" style={{ width: 115 }}>
                            {formatPkr(t.netSales)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card h-100 border shadow-sm mb-0">
              <div className="card-header py-2 bg-light">
                <h6 className="mb-0 fw-bold">Store-Wise Comparison</h6>
              </div>
              <div className="card-body p-0">
                <div className="table-responsive">
                  <table className="table table-sm table-hover mb-0">
                    <thead>
                      <tr>
                        <th>Store</th>
                        <th className="text-end">Invoices</th>
                        <th className="text-end">Qty</th>
                        <th className="text-end">Net Sales</th>
                        <th className="text-end">Received</th>
                        <th className="text-end">Outstanding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {storeComparison.length === 0 ? (
                        <tr><td colSpan={6} className="text-center text-muted py-3">No store activity in selected period</td></tr>
                      ) : (
                        storeComparison.map((st) => (
                          <tr key={st.storeId}>
                            <td className="fw-semibold">{st.storeName}</td>
                            <td className="text-end">{st.invoices}</td>
                            <td className="text-end">{formatQty(st.qty)}</td>
                            <td className="text-end fw-semibold">{formatPkr(st.netSales)}</td>
                            <td className="text-end text-success">{formatPkr(st.received)}</td>
                            <td className="text-end text-danger">{formatPkr(st.outstanding)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 14-Column Invoice Detail Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2">
            <h6 className="mb-0 fw-bold">Sales Invoices ({rows.length})</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Invoice #</th>
                    <th>Date & Time (PKT)</th>
                    <th>Store</th>
                    <th>Customer</th>
                    <th>Cashier</th>
                    <th className="text-end">Qty</th>
                    <th className="text-end">Gross Amt</th>
                    <th className="text-end">Discount</th>
                    <th className="text-end">Tax</th>
                    <th className="text-end">Net Total</th>
                    <th className="text-end">Paid Amt</th>
                    <th className="text-end">Due Amt</th>
                    <th>Payment Method</th>
                    <th>Status</th>
                    {isSuperAdminUser() && <th className="text-end">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={isSuperAdminUser() ? 15 : 14} className="text-center py-4 text-muted">Loading sales report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={isSuperAdminUser() ? 15 : 14} className="text-center py-4 text-muted">No sales invoices found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td className="fw-semibold">{r.invoiceNumber}</td>
                        <td className="text-nowrap">{formatDateTimePkt(r.dateTime)}</td>
                        <td>{r.storeName}</td>
                        <td>{r.customerName}</td>
                        <td>{r.cashierName}</td>
                        <td className="text-end">{formatQty(r.totalQuantity)}</td>
                        <td className="text-end">{formatPkr(r.grossAmount)}</td>
                        <td className="text-end text-danger">{formatPkr(r.discount)}</td>
                        <td className="text-end">{formatPkr(r.tax)}</td>
                        <td className="text-end fw-semibold">{formatPkr(r.netTotal)}</td>
                        <td className="text-end text-success">{formatPkr(r.paidAmount)}</td>
                        <td className="text-end text-danger">{formatPkr(r.dueAmount)}</td>
                        <td>{r.paymentMethod}</td>
                        <td>
                          <span className={`badge ${PAYMENT_STATUS_BADGE[r.paymentStatus] || "bg-secondary"}`}>
                            {r.paymentStatus}
                          </span>
                        </td>
                        {isSuperAdminUser() && (
                          <td className="text-end text-nowrap">
                            <Link
                              to={`/invoice-details?id=${encodeURIComponent(r.id)}`}
                              className="btn btn-sm btn-outline-primary me-1"
                              title="View Source Invoice"
                            >
                              <i className="ti ti-eye" />
                            </Link>
                            <Link
                              to="/sales-list"
                              className="btn btn-sm btn-outline-secondary"
                              title="Manage / Void Sale in Sales List"
                            >
                              <i className="ti ti-edit" />
                            </Link>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={5}>GRAND TOTAL ({rows.length} invoices)</td>
                      <td className="text-end">{formatQty(totals.totalQuantity)}</td>
                      <td className="text-end">{formatPkr(totals.grossAmount)}</td>
                      <td className="text-end text-danger">{formatPkr(totals.discount)}</td>
                      <td className="text-end">{formatPkr(totals.tax)}</td>
                      <td className="text-end">{formatPkr(totals.netTotal)}</td>
                      <td className="text-end text-success">{formatPkr(totals.paidAmount)}</td>
                      <td className="text-end text-danger">{formatPkr(totals.dueAmount)}</td>
                      <td colSpan={isSuperAdminUser() ? 3 : 2} />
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

export default SalesReport;
