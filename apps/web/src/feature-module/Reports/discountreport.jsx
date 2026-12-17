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

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR"]);

const DiscountReport = () => {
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

      const res = await apiClient.get("/reports/discounts", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load discount report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, customerId, cashierId, productId, articleCode]);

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
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      customerId: "",
      cashierId: "",
      productId: "",
      articleCode: "",
    });
  };

  const summary = report?.summary || {};
  const rows = report?.rows || [];
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Product Discounts", value: formatPkr(summary.totalProductDiscounts), color: "#FE9F43" },
    { label: "Total Customer Discounts", value: formatPkr(summary.totalCustomerDiscounts), color: "#3B82F6" },
    { label: "Overall Invoice Discounts", value: formatPkr(summary.totalOverallInvoiceDiscounts), color: "#8B5CF6" },
    { label: "Total Discount Amount", value: formatPkr(summary.totalDiscountAmount), color: "#DC2626" },
    { label: "Gross Sales Before Discount", value: formatPkr(summary.grossSalesBeforeDiscount), color: "#0E1B42" },
    { label: "Net Sales After Discount", value: formatPkr(summary.netSalesAfterDiscount), color: "#10B981" },
    { label: "Effective Discount %", value: `${Number(summary.effectiveDiscountPercentage || 0).toFixed(2)}%`, color: "#F59E0B" },
  ];

  const exportColumns = [
    { key: "invoiceNumber", header: "Invoice #", wch: 20 },
    { key: "date", header: "Date (PKT)", wch: 20, value: (r) => formatDateTimePkt(r.date) },
    { key: "storeName", header: "Store", wch: 16 },
    { key: "cashierName", header: "Cashier", wch: 16 },
    { key: "customerName", header: "Customer", wch: 18 },
    { key: "articleCode", header: "Article Code", wch: 16 },
    { key: "originalSellingPrice", header: "Original Price", wch: 14, align: "right", value: (r) => formatPkr(r.originalSellingPrice), excelValue: (r) => Number(r.originalSellingPrice || 0) },
    { key: "quantity", header: "Qty", wch: 8, align: "right", value: (r) => formatQty(r.quantity), excelValue: (r) => Number(r.quantity || 0) },
    { key: "discountType", header: "Discount Type", wch: 22 },
    { key: "discountAmount", header: "Discount Amt", wch: 15, align: "right", value: (r) => formatPkr(r.discountAmount), excelValue: (r) => Number(r.discountAmount || 0) },
    { key: "finalSellingAmount", header: "Final Amount", wch: 15, align: "right", value: (r) => formatPkr(r.finalSellingAmount), excelValue: (r) => Number(r.finalSellingAmount || 0) },
  ];

  const totals = rows.reduce(
    (acc, r) => ({
      quantity: acc.quantity + Number(r.quantity || 0),
      discountAmount: acc.discountAmount + Number(r.discountAmount || 0),
      finalSellingAmount: acc.finalSellingAmount + Number(r.finalSellingAmount || 0),
    }),
    { quantity: 0, discountAmount: 0, finalSellingAmount: 0 }
  );

  const footerRow = {
    invoiceNumber: "GRAND TOTAL",
    quantity: formatQty(totals.quantity),
    discountAmount: formatPkr(totals.discountAmount),
    finalSellingAmount: formatPkr(totals.finalSellingAmount),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    articleCode ? `Article: ${articleCode}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header mb-3">
          <h4 className="fw-bold mb-1">Discount Report</h4>
          <p className="text-muted mb-0 small">
            Complete breakdown of Product Discounts, Customer Discounts, and Overall Invoice Discounts (adjusted cleanly for returns)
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
              fileName: "Discount_Report",
              sheetName: "Discount Report",
              reportTitle: "Discount Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                invoiceNumber: "GRAND TOTAL",
                quantity: totals.quantity,
                discountAmount: totals.discountAmount,
                finalSellingAmount: totals.finalSellingAmount,
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Discount_Report",
              reportTitle: "Discount Report",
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
              reportTitle: "Discount Report",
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
                  placeholder="e.g. ART-2026-01"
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
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* 7 Summary Cards */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* 11-Column Detail Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2">
            <h6 className="mb-0 fw-bold">Discount Line Details ({rows.length})</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Invoice #</th>
                    <th>Date (PKT)</th>
                    <th>Store</th>
                    <th>Cashier</th>
                    <th>Customer</th>
                    <th>Article Code</th>
                    <th className="text-end">Original Price</th>
                    <th className="text-end">Qty</th>
                    <th>Discount Type</th>
                    <th className="text-end">Discount Amt</th>
                    <th className="text-end">Final Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={11} className="text-center py-4 text-muted">Loading discount report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={11} className="text-center py-4 text-muted">No discounted items found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td className="fw-semibold">{r.invoiceNumber}</td>
                        <td className="text-nowrap">{formatDateTimePkt(r.date)}</td>
                        <td>{r.storeName}</td>
                        <td>{r.cashierName}</td>
                        <td>{r.customerName}</td>
                        <td><span className="badge bg-light text-dark border">{r.articleCode}</span></td>
                        <td className="text-end">{formatPkr(r.originalSellingPrice)}</td>
                        <td className="text-end">{formatQty(r.quantity)}</td>
                        <td>
                          <span className={`badge ${
                            r.discountType === "Product Discount"
                              ? "bg-warning-transparent text-warning"
                              : r.discountType === "Customer Discount"
                                ? "bg-info-transparent text-info"
                                : "bg-primary-transparent text-primary"
                          }`}>
                            {r.discountType}
                          </span>
                        </td>
                        <td className="text-end fw-semibold text-danger">{formatPkr(r.discountAmount)}</td>
                        <td className="text-end fw-semibold">{formatPkr(r.finalSellingAmount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={7}>GRAND TOTAL</td>
                      <td className="text-end">{formatQty(totals.quantity)}</td>
                      <td />
                      <td className="text-end text-danger">{formatPkr(totals.discountAmount)}</td>
                      <td className="text-end">{formatPkr(totals.finalSellingAmount)}</td>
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

export default DiscountReport;
