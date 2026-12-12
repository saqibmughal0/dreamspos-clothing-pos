import React, { useState, useEffect, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import { CustomerPaymentModal, exportPaymentReceiptPdf } from "../../core/modals/CustomerPaymentModal";
import { generateBrandedReportPdf } from "../../core/utils/reportPdfTemplate";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CustomerCreditDashboard = () => {
  const [searchParams] = useSearchParams();
  const resolveTabFromQuery = (raw) => {
    const t = String(raw || "").toLowerCase();
    if (t === "payments") return "PAYMENTS";
    if (t === "reports") return "REPORTS";
    return "ACCOUNTS";
  };
  const [activeTab, setActiveTab] = useState(() => resolveTabFromQuery(searchParams.get("tab")));
  useEffect(() => {
    const qTab = searchParams.get("tab");
    if (qTab) {
      setActiveTab(resolveTabFromQuery(qTab));
    }
  }, [searchParams]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dashboard, setDashboard] = useState({ kpis: {}, items: [], meta: { total: 0, page: 1, totalPages: 1 } });
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState("ALL");
  const [payments, setPayments] = useState([]);
  const [reportType, setReportType] = useState("AGING");
  const [reportData, setReportData] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setErrorMessage("");
    try {
      const params = {
        search: search || undefined,
        onlyWithDue: filterMode === "DUE" ? "true" : undefined,
        onlyOverdue: filterMode === "OVERDUE" ? "true" : undefined,
        onlyOverLimit: filterMode === "OVER_LIMIT" ? "true" : undefined,
        limit: 100,
      };
      const res = await apiClient.get("/customer-credit/dashboard", { params });
      if (res.data?.success) {
        setDashboard(res.data.data);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
        setErrorMessage(res.data?.message || "Failed to load customer credit dashboard.");
      }
    } catch (err) {
      setLoadFailed(true);
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.message;
      setErrorMessage(
        serverMsg ||
          (status === 404
            ? "Customer Credit API endpoint not found (404). Please ensure the backend API server is updated and restarted."
            : "Failed to load customer credit dashboard.")
      );
    } finally {
      setLoading(false);
    }
  }, [search, filterMode]);

  const fetchPayments = useCallback(async () => {
    try {
      const res = await apiClient.get("/customer-credit/payments");
      if (res.data?.success) setPayments(res.data.data || []);
    } catch {
      // ignore
    }
  }, []);

  const fetchReport = useCallback(async (type) => {
    setReportLoading(true);
    try {
      const res = await apiClient.get(`/customer-credit/reports/${type}`);
      if (res.data?.success) setReportData(res.data.data);
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || "Failed to load receivables report.");
    } finally {
      setReportLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  useEffect(() => {
    if (activeTab === "PAYMENTS") fetchPayments();
    if (activeTab === "REPORTS") fetchReport(reportType);
  }, [activeTab, reportType, fetchPayments, fetchReport]);

  const handleChequeAction = async (paymentId, status) => {
    try {
      setErrorMessage("");
      await apiClient.post(`/customer-credit/payments/${paymentId}/cheque-status`, {
        status,
        reason: status === "BOUNCED" ? "Marked bounced from Customer Credit Dashboard" : undefined,
      });
      setStatusMessage(`Cheque marked as ${status}.`);
      fetchPayments();
      fetchDashboard();
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || "Failed to update cheque status.");
    }
  };

  const handleReversePayment = async (payment) => {
    const reason = window.prompt(`Enter reversal reason for Receipt ${payment.receiptNumber}:`);
    if (!reason || !reason.trim()) return;
    try {
      setErrorMessage("");
      await apiClient.post(`/customer-credit/payments/${payment.id}/reverse`, { reason: reason.trim() });
      setStatusMessage(`Payment ${payment.receiptNumber} reversed.`);
      fetchPayments();
      fetchDashboard();
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || "Failed to reverse payment.");
    }
  };

  const handleExportReportPdf = async () => {
    if (!reportData) return;
    const rows = (reportData.rows || []).map((r) => {
      if (reportType === "AGING") {
        return [r.invoiceNumber, r.customerName, r.dueDate ? new Date(r.dueDate).toLocaleDateString() : "N/A", fmtRs(r.dueAmount), `${r.daysOverdue}d`, r.bucket];
      }
      if (reportType === "COLLECTION") {
        return [r.receiptNumber, new Date(r.paymentDate).toLocaleDateString(), r.customerName, r.paymentMethod, fmtRs(r.amount), fmtRs(r.advanceAmount)];
      }
      if (reportType === "RECONCILIATION") {
        return [r.customerName, fmtRs(r.cachedBalance), fmtRs(r.ledgerBalance), fmtRs(r.invoiceDueSum), fmtRs(r.variance), r.isReconciled ? "OK" : "CHECK"];
      }
      return [r.code || "-", r.name || r.customerName, r.phone || "-", fmtRs(r.outstandingBalance), fmtRs(r.overdueBalance), fmtRs(r.advanceBalance)];
    });

    const columns =
      reportType === "AGING"
        ? ["Invoice #", "Customer", "Due Date", "Due Amount", "Overdue", "Bucket"]
        : reportType === "COLLECTION"
          ? ["Receipt #", "Date", "Customer", "Method", "Amount", "Advance"]
          : reportType === "RECONCILIATION"
            ? ["Customer", "Cached Bal", "Ledger Bal", "Invoice Dues", "Variance", "Status"]
            : ["Code", "Customer", "Phone", "Outstanding", "Overdue", "Advance"];

    await generateBrandedReportPdf({
      reportTitle: `Customer Receivables — ${reportType} Report`,
      filename: `Customer_${reportType}_Report.pdf`,
      metadataParts: [
        `Report: ${reportType}`,
        `Generated: ${new Date().toLocaleDateString("en-PK")}`,
        `Records: ${rows.length}`,
      ],
      summaryMetrics: [
        { label: "Total Outstanding", value: fmtRs(dashboard.kpis?.totalOutstandingReceivables) },
        { label: "Total Overdue", value: fmtRs(dashboard.kpis?.totalOverdueReceivables) },
        { label: "Available Advances", value: fmtRs(dashboard.kpis?.totalAvailableAdvances) },
      ],
      head: [columns],
      body: rows,
    });
  };

  const handleExportCsv = () => {
    const items = activeTab === "REPORTS" && reportData?.rows ? reportData.rows : dashboard.items || [];
    if (!items.length) return;
    const keys = Object.keys(items[0]).filter((k) => typeof items[0][k] !== "object" || items[0][k] === null);
    const csv = [
      keys.join(","),
      ...items.map((row) => keys.map((k) => `"${String(row[k] ?? "").replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `customer_credit_${activeTab.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpis = dashboard.kpis || {};

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex justify-content-between align-items-center flex-wrap gap-2">
          <div className="page-title">
            <h4>Customer Credit & Accounts Receivable</h4>
            <h6>Track customer dues, receive installments, manage advances & lifetime ledgers</h6>
          </div>
          <div className="d-flex gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setSelectedCustomer(null);
                setPaymentModalOpen(true);
              }}
            >
              <i className="ti ti-cash me-1" /> Receive Customer Payment
            </button>
            <button type="button" className="btn btn-outline-secondary" onClick={handleExportCsv}>
              <i className="ti ti-file-spreadsheet me-1" /> Export Excel/CSV
            </button>
          </div>
        </div>

        {statusMessage && (
          <div className="alert alert-success alert-dismissible py-2 fs-13">
            {statusMessage}
            <button type="button" className="btn-close" onClick={() => setStatusMessage("")} />
          </div>
        )}
        {errorMessage && (
          <div className="alert alert-danger d-flex align-items-center justify-content-between flex-wrap gap-2 py-2 fs-13">
            <div>
              <strong>Error:</strong> {errorMessage}
            </div>
            <div className="d-flex gap-2">
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={fetchDashboard}>
                <i className="ti ti-refresh me-1" /> Retry
              </button>
              <button type="button" className="btn-close" onClick={() => setErrorMessage("")} />
            </div>
          </div>
        )}

        {/* 6 KPI Summary Cards (hidden when initial load fails so misleading zeros are never shown) */}
        {!loadFailed ? (
        <div className="row g-3 mb-4">
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Total Outstanding</div>
                <h5 className="fw-bold text-danger mb-0">{fmtRs(kpis.totalOutstandingReceivables)}</h5>
              </div>
            </div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Total Overdue</div>
                <h5 className="fw-bold text-warning mb-0">{fmtRs(kpis.totalOverdueReceivables)}</h5>
              </div>
            </div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Today&apos;s Collections</div>
                <h5 className="fw-bold text-success mb-0">{fmtRs(kpis.todayPaymentCollections)}</h5>
              </div>
            </div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Customers With Due</div>
                <h5 className="fw-bold text-dark mb-0">{kpis.customersWithOutstanding || 0}</h5>
              </div>
            </div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Over Credit Limit</div>
                <h5 className="fw-bold text-danger mb-0">{kpis.customersExceedingCreditLimit || 0}</h5>
              </div>
            </div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-body p-3">
                <div className="text-muted fs-12 mb-1">Available Advances</div>
                <h5 className="fw-bold text-primary mb-0">{fmtRs(kpis.totalAvailableAdvances)}</h5>
              </div>
            </div>
          </div>
        </div>
        ) : (
          <div className="card border-danger-subtle mb-4">
            <div className="card-body text-center py-4">
              <i className="ti ti-alert-triangle fs-32 text-danger d-block mb-2" />
              <h6 className="fw-bold mb-1">Unable to Load Customer Credit Summary</h6>
              <p className="text-muted fs-13 mb-3">
                Balances are hidden while the server connection is unavailable to avoid displaying misleading zero values.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={fetchDashboard}>
                <i className="ti ti-refresh me-1" /> Retry Loading Dashboard
              </button>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <ul className="nav nav-tabs mb-3">
          <li className="nav-item">
            <button
              className={`nav-link ${activeTab === "ACCOUNTS" ? "active fw-bold" : ""}`}
              onClick={() => setActiveTab("ACCOUNTS")}
            >
              Customer Credit Accounts
            </button>
          </li>
          <li className="nav-item">
            <button
              className={`nav-link ${activeTab === "PAYMENTS" ? "active fw-bold" : ""}`}
              onClick={() => setActiveTab("PAYMENTS")}
            >
              Payment Receipts History
            </button>
          </li>
          <li className="nav-item">
            <button
              className={`nav-link ${activeTab === "REPORTS" ? "active fw-bold" : ""}`}
              onClick={() => setActiveTab("REPORTS")}
            >
              Receivables & Aging Reports
            </button>
          </li>
        </ul>

        {activeTab === "ACCOUNTS" && (
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center flex-wrap gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ maxWidth: "280px" }}
                placeholder="Search customer name, code, phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="btn-group btn-group-sm">
                {[
                  { key: "ALL", label: "All Customers" },
                  { key: "DUE", label: "With Outstanding" },
                  { key: "OVERDUE", label: "Overdue Only" },
                  { key: "OVER_LIMIT", label: "Over Credit Limit" },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    className={`btn ${filterMode === f.key ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => setFilterMode(f.key)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Code</th>
                      <th>Customer</th>
                      <th>Phone</th>
                      <th className="text-end">Total Purchases</th>
                      <th className="text-end">Received</th>
                      <th className="text-end">Outstanding</th>
                      <th className="text-end">Overdue</th>
                      <th className="text-end">Advance</th>
                      <th className="text-end">Credit Limit</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr>
                        <td colSpan={11} className="text-center py-4 text-muted">Loading customer credit accounts...</td>
                      </tr>
                    ) : dashboard.items.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="text-center py-4 text-muted">No matching customer accounts found.</td>
                      </tr>
                    ) : (
                      dashboard.items.map((c) => (
                        <tr key={c.id}>
                          <td><span className="badge bg-light text-dark">{c.code}</span></td>
                          <td>
                            <Link to={`/customers/${c.id}`} className="fw-semibold text-primary">
                              {c.name}
                            </Link>
                          </td>
                          <td>{c.phone || "-"}</td>
                          <td className="text-end">{fmtRs(c.totalPurchases)}</td>
                          <td className="text-end text-success">{fmtRs(c.totalReceivedPayments)}</td>
                          <td className="text-end fw-bold text-danger">{fmtRs(c.outstandingBalance)}</td>
                          <td className="text-end text-warning fw-semibold">{fmtRs(c.overdueBalance)}</td>
                          <td className="text-end text-primary">{fmtRs(c.advanceBalance)}</td>
                          <td className="text-end">
                            {c.creditLimit > 0 ? fmtRs(c.creditLimit) : <span className="text-muted">Unlimited</span>}
                            {c.isOverLimit && <span className="badge bg-danger ms-1">Over</span>}
                          </td>
                          <td>
                            <span className={`badge ${c.accountStatus === "BLOCKED" ? "bg-danger" : c.accountStatus === "ON_HOLD" ? "bg-warning" : "bg-success"}`}>
                              {c.accountStatus}
                            </span>
                          </td>
                          <td className="text-end">
                            <div className="d-inline-flex gap-1">
                              <Link to={`/customers/${c.id}`} className="btn btn-sm btn-outline-primary" title="View Ledger & Profile">
                                <i className="ti ti-book" />
                              </Link>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-success"
                                title="Receive Payment"
                                onClick={() => {
                                  setSelectedCustomer(c);
                                  setPaymentModalOpen(true);
                                }}
                              >
                                <i className="ti ti-cash" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "PAYMENTS" && (
          <div className="card">
            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Receipt #</th>
                      <th>Date</th>
                      <th>Customer</th>
                      <th>Method</th>
                      <th className="text-end">Amount</th>
                      <th className="text-end">Prev Bal</th>
                      <th className="text-end">New Bal</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="text-center py-4 text-muted">No customer payment receipts posted yet.</td>
                      </tr>
                    ) : (
                      payments.map((p) => (
                        <tr key={p.id}>
                          <td className="fw-semibold">{p.receiptNumber}</td>
                          <td>{new Date(p.paymentDate).toLocaleDateString()}</td>
                          <td>
                            <Link to={`/customers/${p.customerId}`} className="text-primary fw-semibold">
                              {p.customerName}
                            </Link>
                          </td>
                          <td>
                            {p.paymentMethod}
                            {p.chequeNumber ? <div className="small text-muted">Chq: {p.chequeNumber}</div> : null}
                          </td>
                          <td className="text-end fw-bold text-success">{fmtRs(p.amount)}</td>
                          <td className="text-end">{fmtRs(p.previousBalance)}</td>
                          <td className="text-end fw-semibold">{fmtRs(p.newBalance)}</td>
                          <td>
                            <span
                              className={`badge ${
                                p.status === "POSTED"
                                  ? "bg-success"
                                  : p.status === "PENDING"
                                    ? "bg-warning"
                                    : "bg-danger"
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="text-end">
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                title="Download PDF Receipt"
                                onClick={() => exportPaymentReceiptPdf(p)}
                              >
                                <i className="ti ti-file-type-pdf" />
                              </button>
                              {p.status === "PENDING" && p.paymentMethod === "CHEQUE" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-success"
                                    onClick={() => handleChequeAction(p.id, "CLEARED")}
                                  >
                                    Clear
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    onClick={() => handleChequeAction(p.id, "BOUNCED")}
                                  >
                                    Bounce
                                  </button>
                                </>
                              )}
                              {p.status === "POSTED" && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-danger"
                                  title="Reverse Payment"
                                  onClick={() => handleReversePayment(p)}
                                >
                                  Reverse
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "REPORTS" && (
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div className="btn-group btn-group-sm flex-wrap">
                {["AGING", "OUTSTANDING", "OVERDUE", "COLLECTION", "ADVANCE", "CREDIT_LIMIT", "RECONCILIATION"].map((rt) => (
                  <button
                    key={rt}
                    type="button"
                    className={`btn ${reportType === rt ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => setReportType(rt)}
                  >
                    {rt.replace("_", " ")}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-sm btn-danger" onClick={handleExportReportPdf} disabled={!reportData}>
                <i className="ti ti-file-type-pdf me-1" /> Export Branded PDF
              </button>
            </div>
            <div className="card-body">
              {reportLoading ? (
                <div className="text-center py-4 text-muted">Generating report...</div>
              ) : reportType === "AGING" && reportData?.buckets ? (
                <div>
                  <div className="row g-2 mb-3">
                    <div className="col"><div className="p-2 border rounded bg-light"><small className="text-muted">Not Yet Due</small><div className="fw-bold">{fmtRs(reportData.buckets.notDue)}</div></div></div>
                    <div className="col"><div className="p-2 border rounded bg-light"><small className="text-muted">1–30 Days</small><div className="fw-bold text-warning">{fmtRs(reportData.buckets.days1To30)}</div></div></div>
                    <div className="col"><div className="p-2 border rounded bg-light"><small className="text-muted">31–60 Days</small><div className="fw-bold text-warning">{fmtRs(reportData.buckets.days31To60)}</div></div></div>
                    <div className="col"><div className="p-2 border rounded bg-light"><small className="text-muted">61–90 Days</small><div className="fw-bold text-danger">{fmtRs(reportData.buckets.days61To90)}</div></div></div>
                    <div className="col"><div className="p-2 border rounded bg-light"><small className="text-muted">Over 90 Days</small><div className="fw-bold text-danger">{fmtRs(reportData.buckets.over90Days)}</div></div></div>
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm table-bordered">
                      <thead className="table-light">
                        <tr>
                          <th>Invoice #</th>
                          <th>Customer</th>
                          <th>Due Date</th>
                          <th className="text-end">Due Amount</th>
                          <th>Days Overdue</th>
                          <th>Bucket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(reportData.rows || []).map((r) => (
                          <tr key={r.saleId}>
                            <td>{r.invoiceNumber}</td>
                            <td>{r.customerName}</td>
                            <td>{r.dueDate ? new Date(r.dueDate).toLocaleDateString() : "No Due Date"}</td>
                            <td className="text-end fw-bold">{fmtRs(r.dueAmount)}</td>
                            <td>{r.daysOverdue}</td>
                            <td><span className="badge bg-secondary">{r.bucket}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm table-bordered">
                    <thead className="table-light">
                      <tr>
                        <th>Customer / Ref</th>
                        <th className="text-end">Amount / Balance</th>
                        <th className="text-end">Secondary</th>
                        <th>Status / Info</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(reportData?.rows || []).map((r, i) => (
                        <tr key={r.id || r.customerId || i}>
                          <td>{r.receiptNumber || r.name || r.customerName}</td>
                          <td className="text-end fw-bold">
                            {fmtRs(r.amount ?? r.outstandingBalance ?? r.cachedBalance ?? 0)}
                          </td>
                          <td className="text-end">
                            {fmtRs(r.advanceAmount ?? r.overdueBalance ?? r.ledgerBalance ?? 0)}
                          </td>
                          <td>{r.paymentMethod || r.accountStatus || (r.isReconciled ? "Reconciled" : "Check Variance")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <CustomerPaymentModal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        preselectedCustomer={selectedCustomer}
        customers={dashboard.items || []}
        onSuccess={() => {
          fetchDashboard();
          fetchPayments();
        }}
      />
    </div>
  );
};

export default CustomerCreditDashboard;
