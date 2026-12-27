import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import { CustomerPaymentModal } from "../../core/modals/CustomerPaymentModal";
import CustomerPaymentReceiptModal, { downloadPaymentReceiptPdf } from "../../core/modals/CustomerPaymentReceiptModal";
import { generateBrandedReportPdf } from "../../core/utils/reportPdfTemplate";
import { canManageCustomerCreditSettings, getCurrentUser, isSuperAdminUser } from "../../core/utils/rbac";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const LEDGER_PRESETS = [
  { value: "ALL_TIME", label: "All Time" },
  { value: "TODAY", label: "Today" },
  { value: "YESTERDAY", label: "Yesterday" },
  { value: "THIS_WEEK", label: "This Week" },
  { value: "THIS_MONTH", label: "This Month" },
  { value: "LAST_MONTH", label: "Last Month" },
  { value: "THIS_YEAR", label: "This Year" },
  { value: "CUSTOM", label: "Custom Range" },
];

const ALLOWED_BASE_TABS = new Set(["OVERVIEW", "SALES", "OUTSTANDING", "PAYMENTS", "LEDGER"]);

const CustomerDetailPage = () => {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentUser = useMemo(() => getCurrentUser(), []);
  const canManageCredit = canManageCustomerCreditSettings(currentUser);
  const isSuperAdmin = isSuperAdminUser(currentUser);

  const resolveInitialTab = () => {
    const raw = String(searchParams.get("tab") || "").trim().toUpperCase();
    if (raw === "SETTINGS") {
      return canManageCredit ? "SETTINGS" : "OVERVIEW";
    }
    if (ALLOWED_BASE_TABS.has(raw)) return raw;
    return "LEDGER";
  };

  const [activeTab, setActiveTab] = useState(resolveInitialTab);
  const [loading, setLoading] = useState(true);

  // Enforce navigation protection if URL/query parameter or state targets restricted SETTINGS tab
  useEffect(() => {
    const raw = String(searchParams.get("tab") || "").trim().toUpperCase();
    if (!canManageCredit && (raw === "SETTINGS" || activeTab === "SETTINGS")) {
      setActiveTab("OVERVIEW");
      if (raw === "SETTINGS") {
        const next = new URLSearchParams(searchParams);
        next.set("tab", "OVERVIEW");
        setSearchParams(next, { replace: true });
      }
    }
  }, [canManageCredit, searchParams, activeTab, setSearchParams]);
  const [profile, setProfile] = useState(null);
  const [salesHistory, setSalesHistory] = useState([]);
  const [outstandingInvoices, setOutstandingInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [ledger, setLedger] = useState(null);

  // Ledger filters
  const [preset, setPreset] = useState("ALL_TIME");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [entryType, setEntryType] = useState("ALL");
  const [refSearch, setRefSearch] = useState("");

  // Credit Settings form
  const [settingsForm, setSettingsForm] = useState({});
  const [adjForm, setAdjForm] = useState({ type: "DEBIT", amount: "", reason: "" });
  const [refundForm, setRefundForm] = useState({ amount: "", paymentMethod: "CASH", reason: "" });

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [receiptTarget, setReceiptTarget] = useState(null);
  const [reversePayTarget, setReversePayTarget] = useState(null);
  const [reversePayReason, setReversePayReason] = useState("");
  const [correctPayTarget, setCorrectPayTarget] = useState(null);
  const [correctPayForm, setCorrectPayForm] = useState({
    correctedAmount: "",
    paymentMethod: "CASH",
    referenceNumber: "",
    correctionReason: "",
  });
  const [reverseLedgerTarget, setReverseLedgerTarget] = useState(null);
  const [reverseLedgerReason, setReverseLedgerReason] = useState("");
  const [businessSettings, setBusinessSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const fetchAll = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [sumRes, custRes, invRes, payRes] = await Promise.all([
        apiClient.get(`/customer-credit/customers/${id}/summary`),
        apiClient.get(`/customers/${id}`),
        apiClient.get(`/customer-credit/customers/${id}/outstanding-invoices`),
        apiClient.get(`/customer-credit/payments`, { params: { customerId: id } }),
      ]);
      if (sumRes.data?.success) {
        setProfile(sumRes.data.data);
        setSettingsForm(sumRes.data.data.creditSettings || {});
      }
      if (custRes.data?.success) {
        setSalesHistory(custRes.data.data?.sales || []);
      }
      if (invRes.data?.success) {
        setOutstandingInvoices(invRes.data.data || []);
      }
      if (payRes.data?.success) {
        setPayments(payRes.data.data || []);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to load customer financial profile.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const fetchLedger = useCallback(async () => {
    if (!id) return;
    try {
      const res = await apiClient.get(`/customer-credit/customers/${id}/ledger`, {
        params: {
          preset,
          startDate: preset === "CUSTOM" && startDate ? startDate : undefined,
          endDate: preset === "CUSTOM" && endDate ? endDate : undefined,
          entryType: entryType !== "ALL" ? entryType : undefined,
          invoiceNumber: refSearch.trim() || undefined,
        },
      });
      if (res.data?.success) {
        setLedger(res.data.data);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to load customer ledger.");
    }
  }, [id, preset, startDate, endDate, entryType, refSearch]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    apiClient
      .get("/settings")
      .then((res) => {
        if (res.data?.success && res.data?.data) setBusinessSettings(res.data.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchLedger();
  }, [fetchLedger]);

  const handleSaveCreditSettings = async (e) => {
    e.preventDefault();
    if (!canManageCredit) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await apiClient.put(`/customer-credit/customers/${id}/credit-settings`, {
        allowCredit: settingsForm.allowCredit,
        creditLimit: Number(settingsForm.creditLimit || 0),
        paymentTerms: settingsForm.paymentTerms || null,
        defaultDueDays: Number(settingsForm.defaultDueDays ?? 30),
        blockCreditIfOverdue: Boolean(settingsForm.blockCreditIfOverdue),
        allowCreditOverride: settingsForm.allowCreditOverride !== false,
        defaultAllocationMethod: settingsForm.defaultAllocationMethod || "FIFO",
        creditAccountStatus: settingsForm.creditAccountStatus || "ACTIVE",
        openingBalance: Number(settingsForm.openingBalance || 0),
        creditNotes: settingsForm.creditNotes || "",
      });
      setStatusMsg("Customer credit settings saved.");
      fetchAll();
      fetchLedger();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to save credit settings.");
    } finally {
      setSaving(false);
    }
  };

  const handlePostAdjustment = async (e) => {
    e.preventDefault();
    if (!canManageCredit) return;
    if (!adjForm.amount || !adjForm.reason.trim()) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await apiClient.post(`/customer-credit/customers/${id}/adjustments`, {
        type: adjForm.type,
        amount: Number(adjForm.amount),
        reason: adjForm.reason.trim(),
      });
      setAdjForm({ type: "DEBIT", amount: "", reason: "" });
      setStatusMsg("Authorized ledger adjustment posted.");
      fetchAll();
      fetchLedger();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to post ledger adjustment.");
    } finally {
      setSaving(false);
    }
  };

  const handleRefundAdvance = async (e) => {
    e.preventDefault();
    if (!canManageCredit) return;
    if (!refundForm.amount || !refundForm.reason.trim()) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await apiClient.post(`/customer-credit/customers/${id}/advance-refund`, {
        amount: Number(refundForm.amount),
        paymentMethod: refundForm.paymentMethod,
        reason: refundForm.reason.trim(),
      });
      setRefundForm({ amount: "", paymentMethod: "CASH", reason: "" });
      setStatusMsg("Customer advance refunded.");
      fetchAll();
      fetchLedger();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to refund customer advance.");
    } finally {
      setSaving(false);
    }
  };

  const handleReversePayment = async (e) => {
    e.preventDefault();
    if (!isSuperAdmin || !reversePayTarget || reversePayReason.trim().length < 3) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await apiClient.post(`/customer-credit/payments/${reversePayTarget.id}/reverse`, {
        reason: reversePayReason.trim(),
      });
      setStatusMsg(`Payment receipt ${reversePayTarget.receiptNumber} reversed safely.`);
      setReversePayTarget(null);
      setReversePayReason("");
      fetchAll();
      fetchLedger();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || "Failed to reverse customer payment.");
    } finally {
      setSaving(false);
    }
  };

  const handleExportStatementPdf = async () => {
    if (!ledger || !profile) return;
    const rows = [
      ["-", "OPENING_BALANCE", "-", "Opening Balance for Period", fmtRs(0), fmtRs(0), fmtRs(ledger.openingBalance)],
      ...(ledger.entries || []).map((e) => [
        new Date(e.effectiveDate).toLocaleDateString("en-PK"),
        e.entryType,
        e.referenceNumber,
        e.description,
        e.debit > 0 ? fmtRs(e.debit) : "-",
        e.credit > 0 ? fmtRs(e.credit) : "-",
        fmtRs(e.runningBalance),
      ]),
    ];

    await generateBrandedReportPdf({
      reportTitle: `Customer Lifetime Statement — ${profile.customer.name}`,
      filename: `Customer_Statement_${profile.customer.name.replace(/\s+/g, "_")}.pdf`,
      metadataParts: [
        `Customer: ${profile.customer.name}`,
        `Phone: ${profile.customer.phone || "-"}`,
        `Period: ${preset}`,
        `From: ${new Date(ledger.period.startDate).toLocaleDateString("en-PK")}`,
        `To: ${new Date(ledger.period.endDate).toLocaleDateString("en-PK")}`,
      ],
      summaryMetrics: [
        { label: "Opening Balance", value: fmtRs(ledger.openingBalance) },
        { label: "Total Debit", value: fmtRs(ledger.totalDebit) },
        { label: "Total Credit", value: fmtRs(ledger.totalCredit) },
        { label: "Closing Balance", value: fmtRs(ledger.closingBalance) },
        { label: "Available Advance", value: fmtRs(ledger.advanceBalance) },
      ],
      head: [["Date", "Type", "Reference", "Description", "Debit", "Credit", "Balance"]],
      body: rows,
    });
  };

  const handleExportLedgerCsv = () => {
    if (!ledger) return;
    const header = "Date,Type,Reference,Description,PaymentMethod,Debit,Credit,RunningBalance,AdvanceDelta";
    const lines = (ledger.entries || []).map((e) =>
      [
        new Date(e.effectiveDate).toISOString().slice(0, 10),
        e.entryType,
        e.referenceNumber,
        `"${String(e.description || "").replace(/"/g, '""')}"`,
        e.paymentMethod || "",
        e.debit,
        e.credit,
        e.runningBalance,
        e.advanceDelta,
      ].join(",")
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ledger_${profile?.customer?.name || id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !profile) {
    return (
      <div className="page-wrapper">
        <div className="content text-center py-5 text-muted">Loading customer financial ledger...</div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="page-wrapper">
        <div className="content">
          <div className="alert alert-danger">{errorMsg || "Customer not found."}</div>
          <Link to="/customer-credit" className="btn btn-secondary btn-sm">Back to Customer Credit</Link>
        </div>
      </div>
    );
  }

  const { customer, summary } = profile;

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex justify-content-between align-items-center flex-wrap gap-2">
          <div className="page-title">
            <h4>
              {customer.name}{" "}
              <span className={`badge fs-12 ms-2 ${summary.accountStatus === "BLOCKED" ? "bg-danger" : summary.accountStatus === "ON_HOLD" ? "bg-warning" : "bg-success"}`}>
                {summary.accountStatus}
              </span>
            </h4>
            <h6>
              {customer.phone || "No Phone"} {customer.email ? `• ${customer.email}` : ""} • Customer since{" "}
              {new Date(customer.createdAt).toLocaleDateString()}
            </h6>
          </div>
          <div className="d-flex gap-2 flex-wrap">
            <Link to="/customer-credit" className="btn btn-outline-secondary btn-sm">
              <i className="ti ti-arrow-left me-1" /> Credit Dashboard
            </Link>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPaymentModalOpen(true)}>
              <i className="ti ti-cash me-1" /> Receive Payment
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={handleExportStatementPdf}>
              <i className="ti ti-file-type-pdf me-1" /> Statement PDF
            </button>
            <button type="button" className="btn btn-outline-success btn-sm" onClick={handleExportLedgerCsv}>
              <i className="ti ti-file-spreadsheet me-1" /> Excel/CSV
            </button>
            <button type="button" className="btn btn-outline-dark btn-sm" onClick={() => window.print()}>
              <i className="ti ti-printer me-1" /> Print
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="alert alert-success alert-dismissible py-2 fs-13">
            {statusMsg}
            <button type="button" className="btn-close" onClick={() => setStatusMsg("")} />
          </div>
        )}
        {errorMsg && (
          <div className="alert alert-danger alert-dismissible py-2 fs-13">
            {errorMsg}
            <button type="button" className="btn-close" onClick={() => setErrorMsg("")} />
          </div>
        )}

        {/* Financial Summary Strip */}
        <div className="row g-3 mb-4">
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Net Purchases</div>
              <div className="fw-bold fs-15">{fmtRs(summary.netPurchases)}</div>
              <small className="text-muted">Returns: {fmtRs(summary.totalSalesReturns)}</small>
            </div></div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Total Paid</div>
              <div className="fw-bold fs-15 text-success">{fmtRs(summary.totalPaymentsReceived)}</div>
              <small className="text-muted">Receipts: {summary.customerPaymentReceiptsCount}</small>
            </div></div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Total Outstanding</div>
              <div className="fw-bold fs-15 text-danger">{fmtRs(summary.totalOutstanding)}</div>
              <small className="text-muted">Open Invoices: {summary.openInvoicesCount}</small>
            </div></div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Total Overdue</div>
              <div className="fw-bold fs-15 text-warning">{fmtRs(summary.totalOverdue)}</div>
              <small className="text-muted">Overdue Invoices: {summary.overdueInvoicesCount}</small>
            </div></div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Available Advance</div>
              <div className="fw-bold fs-15 text-primary">{fmtRs(summary.availableAdvance)}</div>
              <small className="text-muted">Usable at POS</small>
            </div></div>
          </div>
          <div className="col-xl-2 col-md-4 col-sm-6">
            <div className="card border-0 shadow-sm h-100"><div className="card-body p-3">
              <div className="text-muted fs-12">Credit Limit</div>
              <div className="fw-bold fs-15">{summary.creditLimit > 0 ? fmtRs(summary.creditLimit) : "Unlimited"}</div>
              <small className="text-muted">
                Avail: {summary.availableCredit !== null ? fmtRs(summary.availableCredit) : "Unlimited"}
              </small>
            </div></div>
          </div>
        </div>

        {/* Profile Tabs (Credit Settings & Adjustments strictly hidden for Cashiers) */}
        <ul className="nav nav-tabs mb-3">
          {[
            { key: "OVERVIEW", label: "Overview" },
            { key: "SALES", label: `Sales History (${salesHistory.length})` },
            { key: "OUTSTANDING", label: `Outstanding Invoices (${outstandingInvoices.length})` },
            { key: "PAYMENTS", label: `Payment History (${payments.length})` },
            { key: "LEDGER", label: "Customer Lifetime Ledger" },
            ...(canManageCredit
              ? [{ key: "SETTINGS", label: "Credit Settings & Adjustments" }]
              : []),
          ].map((t) => (
            <li className="nav-item" key={t.key}>
              <button
                className={`nav-link ${activeTab === t.key ? "active fw-bold" : ""}`}
                onClick={() => setActiveTab(t.key)}
              >
                {t.label}
              </button>
            </li>
          ))}
        </ul>

        {activeTab === "OVERVIEW" && (
          <div className="card">
            <div className="card-body">
              <div className="row g-3 fs-13">
                <div className="col-md-4"><strong>Customer Name:</strong> {customer.name}</div>
                <div className="col-md-4"><strong>Type:</strong> {customer.customerType || "Standard"}</div>
                <div className="col-md-4"><strong>Saved Discount:</strong> {customer.discountType === "FIXED" ? `Rs ${customer.discountPercent}` : `${customer.discountPercent}%`}</div>
                <div className="col-md-4"><strong>Phone:</strong> {customer.phone || "-"}</div>
                <div className="col-md-4"><strong>Email:</strong> {customer.email || "-"}</div>
                <div className="col-md-4"><strong>Address:</strong> {customer.address || "-"}</div>
                <div className="col-md-4"><strong>Last Purchase:</strong> {summary.lastPurchaseDate ? new Date(summary.lastPurchaseDate).toLocaleString() : "Never"}</div>
                <div className="col-md-4"><strong>Last Payment:</strong> {summary.lastPaymentDate ? new Date(summary.lastPaymentDate).toLocaleString() : "Never"}</div>
                <div className="col-md-4"><strong>Opening Balance:</strong> {fmtRs(summary.openingBalance)}</div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "SALES" && (
          <div className="card">
            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Invoice #</th>
                      <th>Date</th>
                      <th className="text-end">Total</th>
                      <th className="text-end">Paid</th>
                      <th className="text-end">Due</th>
                      <th>Payment Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {salesHistory.length === 0 ? (
                      <tr><td colSpan={6} className="text-center py-4 text-muted">No sales recorded for this customer.</td></tr>
                    ) : (
                      salesHistory.map((s) => (
                        <tr key={s.id}>
                          <td className="fw-semibold">{s.invoiceNumber}</td>
                          <td>{new Date(s.saleDate || s.createdAt).toLocaleDateString()}</td>
                          <td className="text-end">{fmtRs(s.totalAmount)}</td>
                          <td className="text-end text-success">{fmtRs(s.paidAmount)}</td>
                          <td className="text-end text-danger fw-semibold">{fmtRs(s.dueAmount)}</td>
                          <td><span className={`badge ${s.paymentStatus === "PAID" ? "bg-success" : s.paymentStatus === "PARTIAL" ? "bg-warning" : "bg-danger"}`}>{s.paymentStatus}</span></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "OUTSTANDING" && (
          <div className="card">
            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Invoice #</th>
                      <th>Invoice Date</th>
                      <th>Due Date</th>
                      <th className="text-end">Total</th>
                      <th className="text-end">Paid</th>
                      <th className="text-end">Due Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outstandingInvoices.length === 0 ? (
                      <tr><td colSpan={7} className="text-center py-4 text-success fw-semibold">All invoices are fully settled!</td></tr>
                    ) : (
                      outstandingInvoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="fw-semibold">{inv.invoiceNumber}</td>
                          <td>{new Date(inv.saleDate || inv.createdAt).toLocaleDateString()}</td>
                          <td>{inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : "No Due Date"}</td>
                          <td className="text-end">{fmtRs(inv.totalAmount)}</td>
                          <td className="text-end text-success">{fmtRs(inv.paidAmount)}</td>
                          <td className="text-end text-danger fw-bold">{fmtRs(inv.dueAmount)}</td>
                          <td>
                            <span className={`badge ${inv.paymentStatus === "PARTIAL" ? "bg-warning" : "bg-danger"}`}>{inv.paymentStatus}</span>
                            {inv.isOverdue && <span className="badge bg-dark ms-1">Overdue {inv.daysOverdue}d</span>}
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
                <table className="table table-hover mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Receipt #</th>
                      <th>Date</th>
                      <th>Method</th>
                      <th className="text-end">Amount</th>
                      <th className="text-end">New Balance</th>
                      <th>Status</th>
                      <th className="text-end">Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length === 0 ? (
                      <tr><td colSpan={7} className="text-center py-4 text-muted">No payment receipts recorded yet.</td></tr>
                    ) : (
                      payments.map((p) => (
                        <tr key={p.id}>
                          <td className="fw-semibold">{p.receiptNumber}</td>
                          <td>{new Date(p.paymentDate).toLocaleDateString()}</td>
                          <td>{p.paymentMethod}</td>
                          <td className="text-end text-success fw-bold">{fmtRs(p.amount)}</td>
                          <td className="text-end">{fmtRs(p.newBalance)}</td>
                          <td><span className={`badge ${p.status === "POSTED" ? "bg-success" : p.status === "PENDING" ? "bg-warning" : "bg-danger"}`}>{p.status}</span></td>
                          <td className="text-end">
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-dark"
                                title="View / Print A4 Receipt"
                                onClick={() => setReceiptTarget(p)}
                              >
                                <i className="ti ti-printer me-1" /> Print
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                title="Download A4 PDF Receipt"
                                onClick={() => downloadPaymentReceiptPdf(p, businessSettings, customer)}
                              >
                                <i className="ti ti-file-type-pdf me-1" /> PDF
                              </button>
                              {isSuperAdmin && p.status === "POSTED" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-primary"
                                    title="Correct Payment / Advance Amount (Super Admin)"
                                    aria-label="Correct Payment"
                                    onClick={() => {
                                      setCorrectPayTarget(p);
                                      setCorrectPayForm({
                                        correctedAmount: String(Number(p.amount || 0)),
                                        paymentMethod: p.paymentMethod || "CASH",
                                        referenceNumber: p.referenceNumber || "",
                                        correctionReason: "",
                                      });
                                    }}
                                  >
                                    <i className="ti ti-edit" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    title="Reverse Payment (Super Admin)"
                                    aria-label="Reverse Payment"
                                    onClick={() => {
                                      setReversePayReason("");
                                      setReversePayTarget(p);
                                    }}
                                  >
                                    <i className="ti ti-rotate-clockwise me-1" /> Reverse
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

        {activeTab === "LEDGER" && (
          <div className="card">
            <div className="card-header d-flex flex-wrap gap-2 align-items-center justify-content-between">
              <div className="d-flex flex-wrap gap-2 align-items-center">
                <select className="form-select form-select-sm" style={{ width: "150px" }} value={preset} onChange={(e) => setPreset(e.target.value)}>
                  {LEDGER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
                {preset === "CUSTOM" && (
                  <>
                    <input type="date" className="form-control form-control-sm" style={{ width: "145px" }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    <input type="date" className="form-control form-control-sm" style={{ width: "145px" }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </>
                )}
                <select className="form-select form-select-sm" style={{ width: "170px" }} value={entryType} onChange={(e) => setEntryType(e.target.value)}>
                  <option value="ALL">All Transaction Types</option>
                  <option value="OPENING_BALANCE">Opening Balance</option>
                  <option value="SALE_INVOICE">Sales Invoices</option>
                  <option value="CHECKOUT_PAYMENT">Checkout Payments</option>
                  <option value="PAYMENT_RECEIPT">Payment Receipts</option>
                  <option value="ADVANCE_DEPOSIT">Advance Deposits</option>
                  <option value="ADVANCE_UTILIZATION">Advance Utilizations</option>
                  <option value="ADVANCE_REFUND">Advance Refunds</option>
                  <option value="SALES_RETURN_CREDIT">Sales Return Credits</option>
                  <option value="DEBIT_ADJUSTMENT">Debit Adjustments</option>
                  <option value="CREDIT_ADJUSTMENT">Credit Adjustments</option>
                  <option value="PAYMENT_REVERSAL">Payment Reversals</option>
                </select>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  style={{ width: "180px" }}
                  placeholder="Invoice / Receipt #"
                  value={refSearch}
                  onChange={(e) => setRefSearch(e.target.value)}
                />
              </div>
              {ledger && (
                <div className="fs-12 text-muted">
                  Opening: <strong>{fmtRs(ledger.openingBalance)}</strong> | Closing: <strong className="text-danger">{fmtRs(ledger.closingBalance)}</strong>
                </div>
              )}
            </div>

            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover table-sm align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Reference #</th>
                      <th>Description</th>
                      <th>Method</th>
                      <th className="text-end">Debit (Rs)</th>
                      <th className="text-end">Credit (Rs)</th>
                      <th className="text-end">Running Balance</th>
                      {isSuperAdmin && <th className="text-end">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="table-secondary fw-semibold">
                      <td colSpan={5}>Opening Balance ({preset})</td>
                      <td className="text-end">-</td>
                      <td className="text-end">-</td>
                      <td className="text-end">{fmtRs(ledger?.openingBalance || 0)}</td>
                      {isSuperAdmin && <td />}
                    </tr>
                    {(ledger?.entries || []).length === 0 ? (
                      <tr><td colSpan={isSuperAdmin ? 9 : 8} className="text-center py-4 text-muted">No ledger transactions found for the selected filter.</td></tr>
                    ) : (
                      ledger.entries.map((e) => {
                        const reversibleType = [
                          "PAYMENT_RECEIPT",
                          "ADVANCE_DEPOSIT",
                          "DEBIT_ADJUSTMENT",
                          "CREDIT_ADJUSTMENT",
                          "OPENING_BALANCE",
                        ].includes(String(e.entryType || "").toUpperCase());
                        return (
                          <tr key={e.id}>
                            <td>{new Date(e.effectiveDate).toLocaleDateString()}</td>
                            <td><span className="badge bg-light text-dark border">{e.entryType}</span></td>
                            <td className="fw-semibold">{e.referenceNumber}</td>
                            <td>{e.description}</td>
                            <td>{e.paymentMethod || "-"}</td>
                            <td className="text-end text-danger">{e.debit > 0 ? fmtRs(e.debit) : "-"}</td>
                            <td className="text-end text-success">{e.credit > 0 ? fmtRs(e.credit) : "-"}</td>
                            <td className="text-end fw-bold">{fmtRs(e.runningBalance)}</td>
                            {isSuperAdmin && (
                              <td className="text-end">
                                {reversibleType && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger py-0 px-2"
                                    title="Reverse Ledger Transaction (Super Admin)"
                                    aria-label="Reverse Ledger Entry"
                                    onClick={() => {
                                      setReverseLedgerReason("");
                                      setReverseLedgerTarget(e);
                                    }}
                                  >
                                    <i className="ti ti-rotate-clockwise" aria-hidden="true" />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                    {ledger && (
                      <tr className="table-light fw-bold">
                        <td colSpan={5}>Period Totals & Closing Balance</td>
                        <td className="text-end text-danger">{fmtRs(ledger.totalDebit)}</td>
                        <td className="text-end text-success">{fmtRs(ledger.totalCredit)}</td>
                        <td className="text-end text-primary">{fmtRs(ledger.closingBalance)}</td>
                        {isSuperAdmin && <td />}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {canManageCredit && activeTab === "SETTINGS" && (
          <div className="row g-4">
            <div className="col-lg-7">
              <div className="card">
                <div className="card-header fw-bold">Customer Credit Policy & Limits</div>
                <div className="card-body">
                  <form onSubmit={handleSaveCreditSettings}>
                    <div className="row g-3">
                      <div className="col-md-6">
                        <label className="form-label">Credit Limit (Rs, 0 = Unlimited)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className="form-control"
                          value={settingsForm.creditLimit ?? 0}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, creditLimit: e.target.value }))}
                        />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Default Due Days</label>
                        <input
                          type="number"
                          min="0"
                          className="form-control"
                          value={settingsForm.defaultDueDays ?? 30}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, defaultDueDays: e.target.value }))}
                        />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Account Status</label>
                        <select
                          className="form-select"
                          value={settingsForm.creditAccountStatus || "ACTIVE"}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, creditAccountStatus: e.target.value }))}
                        >
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="ON_HOLD">ON_HOLD</option>
                          <option value="BLOCKED">BLOCKED</option>
                        </select>
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Default Payment Allocation</label>
                        <select
                          className="form-select"
                          value={settingsForm.defaultAllocationMethod || "FIFO"}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, defaultAllocationMethod: e.target.value }))}
                        >
                          <option value="FIFO">Automatic FIFO</option>
                          <option value="MANUAL">Manual</option>
                        </select>
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Payment Terms</label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. Net 30 Days"
                          value={settingsForm.paymentTerms || ""}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, paymentTerms: e.target.value }))}
                        />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Opening Balance (Rs)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className="form-control"
                          value={settingsForm.openingBalance ?? 0}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, openingBalance: e.target.value }))}
                        />
                      </div>
                      <div className="col-12 d-flex flex-wrap gap-4">
                        <div className="form-check">
                          <input
                            id="allowCreditChk"
                            type="checkbox"
                            className="form-check-input"
                            checked={settingsForm.allowCredit !== false}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, allowCredit: e.target.checked }))}
                          />
                          <label className="form-check-label" htmlFor="allowCreditChk">Allow Credit Sales</label>
                        </div>
                        <div className="form-check">
                          <input
                            id="blockOverdueChk"
                            type="checkbox"
                            className="form-check-input"
                            checked={Boolean(settingsForm.blockCreditIfOverdue)}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, blockCreditIfOverdue: e.target.checked }))}
                          />
                          <label className="form-check-label" htmlFor="blockOverdueChk">Block Credit If Overdue</label>
                        </div>
                        <div className="form-check">
                          <input
                            id="allowOverrideChk"
                            type="checkbox"
                            className="form-check-input"
                            checked={settingsForm.allowCreditOverride !== false}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, allowCreditOverride: e.target.checked }))}
                          />
                          <label className="form-check-label" htmlFor="allowOverrideChk">Allow Authorized Override</label>
                        </div>
                      </div>
                      <div className="col-12">
                        <label className="form-label">Credit Notes</label>
                        <textarea
                          className="form-control"
                          rows={2}
                          value={settingsForm.creditNotes || ""}
                          onChange={(e) => setSettingsForm((p) => ({ ...p, creditNotes: e.target.value }))}
                        />
                      </div>
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm mt-3" disabled={saving}>
                      {saving ? "Saving..." : "Save Credit Settings"}
                    </button>
                  </form>
                </div>
              </div>
            </div>

            <div className="col-lg-5 d-flex flex-column gap-3">
              <div className="card">
                <div className="card-header fw-bold">Authorized Debit / Credit Adjustment</div>
                <div className="card-body">
                  <form onSubmit={handlePostAdjustment}>
                    <div className="row g-2 mb-2">
                      <div className="col-5">
                        <select className="form-select form-select-sm" value={adjForm.type} onChange={(e) => setAdjForm((p) => ({ ...p, type: e.target.value }))}>
                          <option value="DEBIT">Debit (+ Due)</option>
                          <option value="CREDIT">Credit (- Due)</option>
                        </select>
                      </div>
                      <div className="col-7">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          className="form-control form-control-sm"
                          placeholder="Amount (Rs)"
                          value={adjForm.amount}
                          onChange={(e) => setAdjForm((p) => ({ ...p, amount: e.target.value }))}
                          required
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      className="form-control form-control-sm mb-2"
                      placeholder="Mandatory adjustment reason"
                      value={adjForm.reason}
                      onChange={(e) => setAdjForm((p) => ({ ...p, reason: e.target.value }))}
                      required
                    />
                    <button type="submit" className="btn btn-outline-primary btn-sm" disabled={saving}>
                      Post Adjustment
                    </button>
                  </form>
                </div>
              </div>

              <div className="card">
                <div className="card-header fw-bold">Refund Customer Advance ({fmtRs(summary.availableAdvance)})</div>
                <div className="card-body">
                  <form onSubmit={handleRefundAdvance}>
                    <div className="row g-2 mb-2">
                      <div className="col-6">
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={summary.availableAdvance}
                          className="form-control form-control-sm"
                          placeholder="Refund Amount (Rs)"
                          value={refundForm.amount}
                          onChange={(e) => setRefundForm((p) => ({ ...p, amount: e.target.value }))}
                          required
                        />
                      </div>
                      <div className="col-6">
                        <select
                          className="form-select form-select-sm"
                          value={refundForm.paymentMethod}
                          onChange={(e) => setRefundForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                        >
                          <option value="CASH">Cash</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="JAZZCASH">JazzCash</option>
                          <option value="EASYPAISA">Easypaisa</option>
                        </select>
                      </div>
                    </div>
                    <input
                      type="text"
                      className="form-control form-control-sm mb-2"
                      placeholder="Refund reason"
                      value={refundForm.reason}
                      onChange={(e) => setRefundForm((p) => ({ ...p, reason: e.target.value }))}
                      required
                    />
                    <button
                      type="submit"
                      className="btn btn-outline-danger btn-sm"
                      disabled={saving || summary.availableAdvance <= 0}
                    >
                      Refund Advance
                    </button>
                  </form>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <CustomerPaymentModal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        preselectedCustomer={customer}
        onSuccess={() => {
          fetchAll();
          fetchLedger();
        }}
      />

      {receiptTarget && (
        <CustomerPaymentReceiptModal
          payment={receiptTarget}
          fallbackCustomer={customer}
          businessSettings={businessSettings}
          onClose={() => setReceiptTarget(null)}
        />
      )}

      {isSuperAdmin && correctPayTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold mb-0">Correct Payment / Advance — {correctPayTarget.receiptNumber}</h5>
                  <small className="text-muted">Super Admin audited reverse-and-replace workflow</small>
                </div>
                <button type="button" className="btn-close" onClick={() => setCorrectPayTarget(null)} />
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSaving(true);
                  setErrorMsg("");
                  try {
                    const res = await apiClient.put(`/customer-credit/payments/${correctPayTarget.id}/correct`, {
                      correctedAmount: Number(correctPayForm.correctedAmount),
                      paymentMethod: correctPayForm.paymentMethod,
                      referenceNumber: correctPayForm.referenceNumber,
                      correctionReason: correctPayForm.correctionReason.trim(),
                    });
                    setCorrectPayTarget(null);
                    setStatusMsg(res.data?.message || "Payment corrected safely.");
                    await fetchAll();
                    await fetchLedger();
                  } catch (err) {
                    setErrorMsg(err?.response?.data?.message || "Failed to correct payment.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                <div className="modal-body fs-13">
                  <div className="bg-light border rounded p-2 mb-3">
                    <div>Original Amount: <strong>{fmtRs(correctPayTarget.amount)}</strong></div>
                    {Number(correctPayTarget.advanceAmount || 0) > 0 && (
                      <div>Advance Portion: <strong className="text-primary">{fmtRs(correctPayTarget.advanceAmount)}</strong></div>
                    )}
                    <div>
                      Difference:{" "}
                      <strong className={Number(correctPayForm.correctedAmount || 0) - Number(correctPayTarget.amount || 0) < 0 ? "text-danger" : "text-success"}>
                        {fmtRs(Number(correctPayForm.correctedAmount || 0) - Number(correctPayTarget.amount || 0))}
                      </strong>
                    </div>
                  </div>
                  <div className="mb-2">
                    <label className="form-label fw-medium">Corrected Amount (Rs, 0 = Full Reversal) *</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control form-control-sm"
                      value={correctPayForm.correctedAmount}
                      onChange={(e) => setCorrectPayForm((p) => ({ ...p, correctedAmount: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="mb-2">
                    <label className="form-label fw-medium">Reference #</label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={correctPayForm.referenceNumber}
                      onChange={(e) => setCorrectPayForm((p) => ({ ...p, referenceNumber: e.target.value }))}
                    />
                  </div>
                  <div className="mb-0">
                    <label className="form-label fw-medium">Mandatory Correction Reason *</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      minLength={3}
                      placeholder="e.g. Entered 133,000 instead of 13,300"
                      value={correctPayForm.correctionReason}
                      onChange={(e) => setCorrectPayForm((p) => ({ ...p, correctionReason: e.target.value }))}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCorrectPayTarget(null)} disabled={saving}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving || correctPayForm.correctionReason.trim().length < 3}>
                    {saving ? "Applying..." : "Apply Audited Correction"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {isSuperAdmin && reverseLedgerTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">
                  Reverse Ledger Entry — {reverseLedgerTarget.referenceNumber}
                </h5>
                <button type="button" className="btn-close" onClick={() => setReverseLedgerTarget(null)} />
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSaving(true);
                  setErrorMsg("");
                  try {
                    const res = await apiClient.post(`/customer-credit/ledger/${reverseLedgerTarget.id}/reverse`, {
                      reason: reverseLedgerReason.trim(),
                    });
                    setReverseLedgerTarget(null);
                    setStatusMsg(res.data?.message || "Ledger transaction reversed safely.");
                    await fetchAll();
                    await fetchLedger();
                  } catch (err) {
                    setErrorMsg(err?.response?.data?.message || "Failed to reverse ledger entry.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                <div className="modal-body fs-13">
                  <p>
                    This will post an audited offsetting reversal for <strong>{reverseLedgerTarget.entryType}</strong> ({reverseLedgerTarget.referenceNumber}) without deleting historical ledger records.
                  </p>
                  <label className="form-label fw-medium">Mandatory Reversal Reason *</label>
                  <input
                    type="text"
                    className="form-control"
                    minLength={3}
                    placeholder="Enter reason (min 3 characters)"
                    value={reverseLedgerReason}
                    onChange={(e) => setReverseLedgerReason(e.target.value)}
                    required
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReverseLedgerTarget(null)} disabled={saving}>Cancel</button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={saving || reverseLedgerReason.trim().length < 3}>
                    {saving ? "Reversing..." : "Confirm Reversal"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {isSuperAdmin && reversePayTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">
                  Reverse Payment — {reversePayTarget.receiptNumber}
                </h5>
                <button type="button" className="btn-close" onClick={() => setReversePayTarget(null)} />
              </div>
              <form onSubmit={handleReversePayment}>
                <div className="modal-body fs-13">
                  <p>
                    This will safely reverse payment <strong>{reversePayTarget.receiptNumber}</strong> ({fmtRs(reversePayTarget.amount)}), restore affected invoice dues and customer balance, and log an audit reversal entry.
                  </p>
                  <label className="form-label fw-medium">Mandatory Reversal Reason *</label>
                  <input
                    type="text"
                    className="form-control"
                    minLength={3}
                    placeholder="Enter reason (min 3 characters)"
                    value={reversePayReason}
                    onChange={(e) => setReversePayReason(e.target.value)}
                    required
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReversePayTarget(null)} disabled={saving}>Cancel</button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={saving || reversePayReason.trim().length < 3}>
                    {saving ? "Reversing..." : "Confirm Reversal"}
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

export default CustomerDetailPage;
