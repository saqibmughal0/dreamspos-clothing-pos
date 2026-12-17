import React, { useState, useEffect, useCallback } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, getEffectiveRole } from "../../core/utils/rbac";
import ReportFilterBar from "./components/ReportFilterBar";
import ReportSummaryCards from "./components/ReportSummaryCards";
import {
  formatPkr,
  formatDateTimePkt,
  getPakistanPeriodDateRange,
  validateCustomDateRange,
  exportReportToExcel,
  exportReportToPdf,
  printStructuredReport,
} from "../../core/utils/muazzamReportExport";

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR"]);

const METHOD_BADGE = {
  CASH: "bg-success-transparent text-success",
  CARD: "bg-info-transparent text-info",
  BANK_TRANSFER: "bg-primary-transparent text-primary",
  MOBILE_WALLET: "bg-warning-transparent text-warning",
  GIFT_CARD: "bg-secondary-transparent text-secondary",
};

const STATUS_BADGE = {
  PAID: "bg-success text-white",
  PARTIAL: "bg-warning text-dark",
  DUE: "bg-danger text-white",
  UNPAID: "bg-danger text-white",
};

const PaymentReport = () => {
  const user = getCurrentUser();
  const role = getEffectiveRole(user);
  const canSelectAllStores = MULTI_BRANCH_ROLES.has(role);

  const initialRange = getPakistanPeriodDateRange("MONTHLY");
  const [period, setPeriod] = useState("MONTHLY");
  const [storeId, setStoreId] = useState(canSelectAllStores ? "" : user?.storeId || "");
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [registerId, setRegisterId] = useState("");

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
      const pm = overrides.paymentMethod ?? paymentMethod;
      const ps = overrides.paymentStatus ?? paymentStatus;
      const cid = overrides.customerId ?? customerId;
      const uid = overrides.cashierId ?? cashierId;
      const rid = overrides.registerId ?? registerId;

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
      if (pm) params.paymentMethod = pm;
      if (ps) params.paymentStatus = ps;
      if (cid) params.customerId = cid;
      if (uid) params.cashierId = uid;
      if (rid) params.registerId = rid;

      const res = await apiClient.get("/reports/payments", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load payment report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, paymentMethod, paymentStatus, customerId, cashierId, registerId]);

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
    setPaymentMethod("");
    setPaymentStatus("");
    setCustomerId("");
    setCashierId("");
    setRegisterId("");
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      paymentMethod: "",
      paymentStatus: "",
      customerId: "",
      cashierId: "",
      registerId: "",
    });
  };

  const summary = report?.summary || {};
  const rows = report?.rows || [];
  const methodBreakdown = report?.paymentMethodBreakdown || [];
  const statusBreakdown = report?.paymentStatusBreakdown || {};
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Payments Received", value: formatPkr(summary.totalPaymentsReceived), color: "#10B981" },
    { label: "Total Refunds", value: formatPkr(summary.totalRefunds), color: "#EF4444" },
    { label: "Net Payments Received", value: formatPkr(summary.netPaymentsReceived), color: "#0E1B42" },
    { label: "Total Credit Sales", value: formatPkr(summary.totalCreditSales), color: "#F59E0B" },
    { label: "Partially Paid Sales", value: formatPkr(summary.totalPartiallyPaidSales), color: "#3B82F6" },
    { label: "Total Outstanding Balance", value: formatPkr(summary.totalOutstandingBalance), color: "#DC2626" },
  ];

  const exportColumns = [
    { key: "paymentReference", header: "Payment Ref", wch: 18 },
    { key: "invoiceNumber", header: "Invoice #", wch: 20 },
    { key: "customerName", header: "Customer", wch: 20 },
    { key: "storeName", header: "Store", wch: 16 },
    { key: "registerName", header: "Register", wch: 14 },
    { key: "cashierName", header: "Cashier", wch: 16 },
    { key: "paymentDate", header: "Payment Date (PKT)", wch: 20, value: (r) => formatDateTimePkt(r.paymentDate) },
    { key: "paymentMethod", header: "Payment Method", wch: 16 },
    { key: "invoiceAmount", header: "Invoice Amount", wch: 15, align: "right", value: (r) => formatPkr(r.invoiceAmount), excelValue: (r) => Number(r.invoiceAmount || 0) },
    { key: "receivedAmount", header: "Received Amount", wch: 15, align: "right", value: (r) => formatPkr(r.receivedAmount), excelValue: (r) => Number(r.receivedAmount || 0) },
    { key: "outstandingAmount", header: "Outstanding", wch: 15, align: "right", value: (r) => formatPkr(r.outstandingAmount), excelValue: (r) => Number(r.outstandingAmount || 0) },
    { key: "paymentStatus", header: "Status", wch: 12 },
  ];

  const totals = rows.reduce(
    (acc, r) => ({
      invoiceAmount: acc.invoiceAmount + Number(r.invoiceAmount || 0),
      receivedAmount: acc.receivedAmount + Number(r.receivedAmount || 0),
      outstandingAmount: acc.outstandingAmount + Number(r.outstandingAmount || 0),
    }),
    { invoiceAmount: 0, receivedAmount: 0, outstandingAmount: 0 }
  );

  const footerRow = {
    paymentReference: "GRAND TOTAL",
    invoiceAmount: formatPkr(totals.invoiceAmount),
    receivedAmount: formatPkr(totals.receivedAmount),
    outstandingAmount: formatPkr(totals.outstandingAmount),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    paymentMethod ? `Method: ${paymentMethod}` : null,
    paymentStatus ? `Status: ${paymentStatus}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex flex-wrap align-items-center justify-content-between mb-3">
          <div>
            <h4 className="fw-bold mb-1">Payment Report</h4>
            <p className="text-muted mb-0 small">
              Payment methods (Cash, Card, Bank Transfer), split payments, credit collections, and payment status reconciliation
            </p>
          </div>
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
              fileName: "Payment_Report",
              sheetName: "Payment Report",
              reportTitle: "Payment Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                paymentReference: "GRAND TOTAL",
                invoiceAmount: totals.invoiceAmount,
                receivedAmount: totals.receivedAmount,
                outstandingAmount: totals.outstandingAmount,
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Payment_Report",
              reportTitle: "Payment Report",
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
              reportTitle: "Payment Report",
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
                <label className="form-label small fw-semibold mb-1 text-muted">Register</label>
                <select className="form-select form-select-sm" value={registerId} onChange={(e) => setRegisterId(e.target.value)}>
                  <option value="">All Registers</option>
                  {(filterOptions.registers || []).map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </div>
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* 6 Summary Cards */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* Payment Method & Status Breakdown Panels */}
        <div className="row g-3 mb-3">
          <div className="col-lg-6">
            <div className="card h-100 border shadow-sm mb-0">
              <div className="card-header py-2 bg-light">
                <h6 className="mb-0 fw-bold">Payment Method Breakdown (Actual Receipts)</h6>
              </div>
              <div className="card-body p-0">
                <div className="table-responsive">
                  <table className="table table-sm table-hover mb-0">
                    <thead>
                      <tr>
                        <th>Method</th>
                        <th className="text-end">Transactions</th>
                        <th className="text-end">Amount Received</th>
                      </tr>
                    </thead>
                    <tbody>
                      {methodBreakdown.length === 0 ? (
                        <tr><td colSpan={3} className="text-center text-muted py-3">No payments in selected period</td></tr>
                      ) : (
                        methodBreakdown.map((m) => (
                          <tr key={m.method}>
                            <td><span className={`badge ${METHOD_BADGE[m.method] || "bg-light text-dark"}`}>{m.method.replace(/_/g, " ")}</span></td>
                            <td className="text-end">{m.count}</td>
                            <td className="text-end fw-semibold">{formatPkr(m.amount)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card h-100 border shadow-sm mb-0">
              <div className="card-header py-2 bg-light">
                <h6 className="mb-0 fw-bold">Invoice Payment Status Breakdown</h6>
              </div>
              <div className="card-body p-0">
                <div className="table-responsive">
                  <table className="table table-sm table-hover mb-0">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th className="text-end">Invoices</th>
                        <th className="text-end">Invoice Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td><span className="badge bg-success">Fully Paid</span></td>
                        <td className="text-end">{statusBreakdown.fullyPaid?.count || 0}</td>
                        <td className="text-end fw-semibold">{formatPkr(statusBreakdown.fullyPaid?.amount || 0)}</td>
                      </tr>
                      <tr>
                        <td><span className="badge bg-warning text-dark">Partially Paid</span></td>
                        <td className="text-end">{statusBreakdown.partiallyPaid?.count || 0}</td>
                        <td className="text-end fw-semibold">{formatPkr(statusBreakdown.partiallyPaid?.amount || 0)}</td>
                      </tr>
                      <tr>
                        <td><span className="badge bg-danger">Credit / Unpaid</span></td>
                        <td className="text-end">{statusBreakdown.creditUnpaid?.count || 0}</td>
                        <td className="text-end fw-semibold">{formatPkr(statusBreakdown.creditUnpaid?.amount || 0)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 12-Column Detail Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2 d-flex justify-content-between align-items-center">
            <h6 className="mb-0 fw-bold">Payment Transactions ({rows.length})</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Payment Ref</th>
                    <th>Invoice #</th>
                    <th>Customer</th>
                    <th>Store</th>
                    <th>Register</th>
                    <th>Cashier</th>
                    <th>Payment Date</th>
                    <th>Method</th>
                    <th className="text-end">Invoice Amt</th>
                    <th className="text-end">Received Amt</th>
                    <th className="text-end">Outstanding</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">Loading payment report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">No payment records found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td className="fw-semibold">{r.paymentReference}</td>
                        <td>
                          {r.invoiceNumber}
                          {r.sourceType === "CREDIT_COLLECTION" && (
                            <span className="badge bg-info-transparent text-info ms-1">Credit Collection</span>
                          )}
                        </td>
                        <td>{r.customerName}</td>
                        <td>{r.storeName}</td>
                        <td>{r.registerName}</td>
                        <td>{r.cashierName}</td>
                        <td className="text-nowrap">{formatDateTimePkt(r.paymentDate)}</td>
                        <td>
                          <span className={`badge ${METHOD_BADGE[r.paymentMethod] || "bg-secondary-transparent text-secondary"}`}>
                            {String(r.paymentMethod || "").replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end">{formatPkr(r.invoiceAmount)}</td>
                        <td className="text-end fw-semibold text-success">{formatPkr(r.receivedAmount)}</td>
                        <td className="text-end text-danger">{formatPkr(r.outstandingAmount)}</td>
                        <td>
                          <span className={`badge ${STATUS_BADGE[r.paymentStatus] || "bg-secondary"}`}>
                            {r.paymentStatus}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={8}>GRAND TOTAL ({rows.length} payments)</td>
                      <td className="text-end">{formatPkr(totals.invoiceAmount)}</td>
                      <td className="text-end text-success">{formatPkr(totals.receivedAmount)}</td>
                      <td className="text-end text-danger">{formatPkr(totals.outstandingAmount)}</td>
                      <td />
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

export default PaymentReport;
