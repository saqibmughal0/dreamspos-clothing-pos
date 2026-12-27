import React, { useState, useEffect, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import { CustomerPaymentModal } from "../../core/modals/CustomerPaymentModal";
import { generateBrandedReportPdf } from "../../core/utils/reportPdfTemplate";
import { getCurrentUser, isSuperAdminUser } from "../../core/utils/rbac";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CustomerCreditDashboard = () => {
  const isSuperAdmin = isSuperAdminUser(getCurrentUser());
  const [searchParams, setSearchParams] = useSearchParams();
  const resolveTabFromQuery = (raw) => {
    const t = String(raw || "").toLowerCase();
    if (t === "reports") return "REPORTS";
    return "ACCOUNTS";
  };
  const [activeTab, setActiveTab] = useState(() => resolveTabFromQuery(searchParams.get("tab")));
  useEffect(() => {
    const qTab = searchParams.get("tab");
    if (!qTab) return;
    if (String(qTab).toLowerCase() === "payments") {
      // Redirect deprecated ?tab=payments URL to default Customer Credit Ledger view
      setActiveTab("ACCOUNTS");
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("tab");
      setSearchParams(nextParams, { replace: true });
      return;
    }
    setActiveTab(resolveTabFromQuery(qTab));
  }, [searchParams, setSearchParams]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dashboard, setDashboard] = useState({ kpis: {}, items: [], meta: { total: 0, page: 1, totalPages: 1 } });
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState("ALL");
  const [reportType, setReportType] = useState("AGING");
  const [reportData, setReportData] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  // Super Admin Exclusive Edit & Delete/Archive Credit Account Modals
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    creditLimit: 0,
    creditAccountStatus: "ACTIVE",
    paymentTerms: "",
    defaultDueDays: 30,
    creditNotes: "",
    correctionReason: "",
  });
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);

  const openEditAccount = (c) => {
    setEditError("");
    setEditTarget(c);
    setEditForm({
      creditLimit: Number(c.creditLimit || 0),
      creditAccountStatus: c.accountStatus || "ACTIVE",
      paymentTerms: c.paymentTerms || "",
      defaultDueDays: Number(c.defaultDueDays ?? 30),
      creditNotes: c.creditNotes || "",
      correctionReason: "",
    });
  };

  const handleSaveEditAccount = async (e) => {
    e.preventDefault();
    if (!editTarget || savingEdit) return;
    if (editForm.correctionReason.trim().length < 3) {
      setEditError("Please enter a mandatory correction reason (at least 3 characters).");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    try {
      const res = await apiClient.put(`/customer-credit/customers/${editTarget.id}/account`, {
        creditLimit: Number(editForm.creditLimit || 0),
        creditAccountStatus: editForm.creditAccountStatus,
        paymentTerms: editForm.paymentTerms,
        defaultDueDays: Number(editForm.defaultDueDays || 0),
        creditNotes: editForm.creditNotes,
        correctionReason: editForm.correctionReason.trim(),
      });
      setEditTarget(null);
      setStatusMessage(res.data?.message || `Credit account for ${editTarget.name} updated.`);
      await fetchDashboard();
      if (activeTab === "REPORTS") await fetchReport(reportType);
    } catch (err) {
      setEditError(err?.response?.data?.message || "Failed to update customer credit account.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteAccount = async (e) => {
    e.preventDefault();
    if (!deleteTarget || deletingAccount) return;
    if (deleteReason.trim().length < 3) {
      setDeleteError("A mandatory reason (at least 3 characters) is required.");
      return;
    }
    setDeletingAccount(true);
    setDeleteError("");
    try {
      const res = await apiClient.delete(`/customer-credit/customers/${deleteTarget.id}/account`, {
        data: { reason: deleteReason.trim() },
      });
      setDeleteTarget(null);
      setDeleteReason("");
      setStatusMessage(res.data?.message || `Credit account for ${deleteTarget.name} updated.`);
      await fetchDashboard();
      if (activeTab === "REPORTS") await fetchReport(reportType);
    } catch (err) {
      setDeleteError(err?.response?.data?.message || "Failed to deactivate/archive credit account.");
    } finally {
      setDeletingAccount(false);
    }
  };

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
    if (activeTab === "REPORTS") fetchReport(reportType);
  }, [activeTab, reportType, fetchReport]);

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
                            <div className="d-inline-flex gap-1 flex-nowrap">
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
                              {isSuperAdmin && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-primary"
                                    title="Edit Credit Account (Super Admin)"
                                    aria-label="Edit Credit Account"
                                    onClick={() => openEditAccount(c)}
                                  >
                                    <i className="ti ti-edit" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    title="Delete / Archive Credit Account (Super Admin)"
                                    aria-label="Delete Credit Account"
                                    onClick={() => {
                                      setDeleteError("");
                                      setDeleteReason("");
                                      setDeleteTarget(c);
                                    }}
                                  >
                                    <i className="ti ti-trash" aria-hidden="true" />
                                  </button>
                                </>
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
                          {isSuperAdmin && <th className="text-end">Action</th>}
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
                            {isSuperAdmin && (
                              <td className="text-end">
                                {r.customerId && (
                                  <Link
                                    to={`/customers/${r.customerId}?tab=LEDGER`}
                                    className="btn btn-sm btn-outline-primary py-0 px-2"
                                    title="Open Customer Ledger & Corrections"
                                  >
                                    <i className="ti ti-edit" />
                                  </Link>
                                )}
                              </td>
                            )}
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
        }}
      />

      {/* Super Admin Exclusive Edit Customer Credit Account Modal */}
      {isSuperAdmin && editTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold mb-0">Edit Customer Credit Account — {editTarget.name}</h5>
                  <small className="text-muted">Super Admin credit settings &amp; ledger correction gateway</small>
                </div>
                <button type="button" className="btn-close" disabled={savingEdit} onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleSaveEditAccount}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2 small">{editError}</div>}

                  <div className="row g-2 small border rounded p-3 bg-light mb-3">
                    <div className="col-md-4"><strong>Customer Code:</strong><div>{editTarget.code || "—"}</div></div>
                    <div className="col-md-4"><strong>Customer Name:</strong><div>{editTarget.name}</div></div>
                    <div className="col-md-4"><strong>Phone Number:</strong><div>{editTarget.phone || "—"}</div></div>
                    <div className="col-md-3"><strong>Total Purchases:</strong><div>{fmtRs(editTarget.totalPurchases)}</div></div>
                    <div className="col-md-3"><strong>Total Received:</strong><div className="text-success fw-semibold">{fmtRs(editTarget.totalReceivedPayments)}</div></div>
                    <div className="col-md-3"><strong>Outstanding:</strong><div className="text-danger fw-bold">{fmtRs(editTarget.outstandingBalance)}</div></div>
                    <div className="col-md-3"><strong>Available Advance:</strong><div className="text-primary fw-bold">{fmtRs(editTarget.advanceBalance)}</div></div>
                  </div>

                  <div className="alert alert-info py-2 small d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                    <span>
                      Calculated balances are derived from authoritative transactions. To correct an incorrect payment, advance, or ledger entry:
                    </span>
                    <Link
                      to={`/customers/${editTarget.id}?tab=PAYMENTS`}
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => setEditTarget(null)}
                    >
                      Correct Payments / Advances &rarr;
                    </Link>
                  </div>

                  <div className="row g-3 mb-3">
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Credit Limit (Rs, 0 = Unlimited)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control form-control-sm"
                        value={editForm.creditLimit}
                        onChange={(e) => setEditForm((p) => ({ ...p, creditLimit: e.target.value }))}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Credit Account Status</label>
                      <select
                        className="form-select form-select-sm"
                        value={editForm.creditAccountStatus}
                        onChange={(e) => setEditForm((p) => ({ ...p, creditAccountStatus: e.target.value }))}
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="ON_HOLD">ON_HOLD</option>
                        <option value="BLOCKED">BLOCKED</option>
                      </select>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Payment Terms</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="e.g. Net 30 Days"
                        value={editForm.paymentTerms}
                        onChange={(e) => setEditForm((p) => ({ ...p, paymentTerms: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Notes / Remarks</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      value={editForm.creditNotes}
                      onChange={(e) => setEditForm((p) => ({ ...p, creditNotes: e.target.value }))}
                    />
                  </div>

                  <div className="mb-0">
                    <label className="form-label small fw-semibold">
                      Correction Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required
                      minLength={3}
                      placeholder="Enter mandatory audit reason..."
                      value={editForm.correctionReason}
                      onChange={(e) => setEditForm((p) => ({ ...p, correctionReason: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={savingEdit} onClick={() => setEditTarget(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Exclusive Delete / Archive Customer Credit Account Modal */}
      {isSuperAdmin && deleteTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold text-danger mb-0">Delete / Archive Credit Account</h5>
                  <small className="text-muted">Super Admin controlled credit account management</small>
                </div>
                <button type="button" className="btn-close" disabled={deletingAccount} onClick={() => setDeleteTarget(null)} />
              </div>
              <form onSubmit={handleConfirmDeleteAccount}>
                <div className="modal-body">
                  {deleteError && <div className="alert alert-danger py-2 small">{deleteError}</div>}

                  <div className="small bg-light border rounded p-2 mb-3">
                    <div><span className="text-muted">Customer Code:</span> <strong>{deleteTarget.code || "—"}</strong></div>
                    <div><span className="text-muted">Customer Name:</span> <strong>{deleteTarget.name}</strong></div>
                    <div><span className="text-muted">Outstanding Balance:</span> <strong className="text-danger">{fmtRs(deleteTarget.outstandingBalance)}</strong></div>
                    <div><span className="text-muted">Available Advance:</span> <strong className="text-primary">{fmtRs(deleteTarget.advanceBalance)}</strong></div>
                  </div>

                  {Number(deleteTarget.outstandingBalance || 0) > 0 || Number(deleteTarget.advanceBalance || 0) > 0 ? (
                    <div className="alert alert-warning py-2 small mb-3">
                      <strong>Reconciliation Required:</strong> This account has a non-zero Outstanding Balance or Available Advance. Reconcile or reverse payments/advances in the customer ledger before archiving.
                      <div className="mt-2">
                        <Link
                          to={`/customers/${deleteTarget.id}?tab=PAYMENTS`}
                          className="btn btn-sm btn-outline-primary"
                          onClick={() => setDeleteTarget(null)}
                        >
                          Open Customer Payments &amp; Advances &rarr;
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <div className="alert alert-info py-2 small mb-3">
                      <strong>Impact:</strong> This will safely deactivate or archive the credit account configuration while preserving the customer master record in <strong>People &rarr; Customers</strong> and all historical invoices, payments, and ledger entries.
                    </div>
                  )}

                  <div className="mb-0">
                    <label className="form-label small fw-semibold">
                      Mandatory Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required
                      minLength={3}
                      placeholder="Enter reason for deactivating or archiving this credit account..."
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={deletingAccount} onClick={() => setDeleteTarget(null)}>Cancel</button>
                  <button
                    type="submit"
                    className="btn btn-danger btn-sm"
                    disabled={
                      deletingAccount ||
                      Number(deleteTarget.outstandingBalance || 0) > 0 ||
                      Number(deleteTarget.advanceBalance || 0) > 0
                    }
                  >
                    {deletingAccount ? "Processing..." : "Confirm"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerCreditDashboard;
