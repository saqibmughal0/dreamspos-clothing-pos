import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import {
  exportGiftCardsToPdf,
  exportGiftCardsToExcel,
} from "../../core/utils/productExport";

const mapGiftCardRow = (g) => {
  const initialBal = Number(g.initialBalance || 0);
  const currentBal = Number(g.currentBalance || 0);
  return {
    id: g.id,
    key: g.id,
    GiftCard: g.cardNumber,
    Customer: g.customerName || "Walk-in Customer",
    issuedDateMs: g.issuedDate ? new Date(g.issuedDate).getTime() : 0,
    IssuedDate: g.issuedDate ? new Date(g.issuedDate).toLocaleDateString("en-PK") : "—",
    expiryDateMs: g.expiryDate ? new Date(g.expiryDate).getTime() : Number.MAX_SAFE_INTEGER,
    ExpiryDate: g.expiryDate ? new Date(g.expiryDate).toLocaleDateString("en-PK") : "No Expiry",
    initialBalanceNum: initialBal,
    currentBalanceNum: currentBal,
    Amount: `Rs ${initialBal.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
    Balance: `Rs ${currentBal.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
    Status: g.effectiveStatus || g.status || "ACTIVE",
  };
};

const STATUS_BADGE_MAP = {
  ACTIVE: "bg-success",
  EXPIRED: "bg-danger",
  REVOKED: "bg-secondary",
  EXHAUSTED: "bg-warning text-dark",
  INACTIVE: "bg-secondary",
};

const GiftCards = () => {
  const [dataSource, setDataSource] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState({ cardNumber: "", customerId: "", initialBalance: "", expiryDate: "" });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const isFetchingRef = useRef(false);
  const submittingRef = useRef(false);

  const fetchData = useCallback(async ({ isRefresh = false } = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    setNotice(null);
    try {
      const [gcRes, custRes] = await Promise.all([
        apiClient.get("/promotions/gift-cards"),
        apiClient.get("/customers"),
      ]);
      const items = gcRes.data?.data?.items || [];
      setCustomers(custRes.data?.data?.items || []);
      setDataSource(items.map(mapGiftCardRow));
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load gift cards");
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = () => {
    fetchData({ isRefresh: true });
  };

  const fetchAllForExport = async () => {
    const res = await apiClient.get("/promotions/gift-cards");
    const items = res.data?.data?.items || [];
    return items.map(mapGiftCardRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchAllForExport();
      if (rows.length === 0) {
        setNotice("No gift cards available to export.");
        return;
      }
      exportGiftCardsToPdf(rows);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to export gift cards to PDF");
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchAllForExport();
      if (rows.length === 0) {
        setNotice("No gift cards available to export.");
        return;
      }
      exportGiftCardsToExcel(rows);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to export gift cards to Excel");
    } finally {
      setExporting(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!form.cardNumber.trim() || Number(form.initialBalance) <= 0) {
      setFormError("Card number and positive initial balance are required.");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      await apiClient.post("/promotions/gift-cards", {
        cardNumber: form.cardNumber,
        customerId: form.customerId || null,
        initialBalance: Number(form.initialBalance),
        expiryDate: form.expiryDate || null,
      });
      setForm({ cardNumber: "", customerId: "", initialBalance: "", expiryDate: "" });
      document.querySelector("#add-gift-card .btn-close")?.click();
      fetchData({ isRefresh: true });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to create gift card");
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.delete(`/promotions/gift-cards/${deleteTarget.id}`, {
        data: revokeReason.trim() ? { reason: revokeReason.trim() } : undefined,
      });
      if (res.data?.archived) {
        setNotice(res.data?.message || `Gift card ${deleteTarget.GiftCard} was revoked to preserve accounting history.`);
      }
      setDeleteTarget(null);
      setRevokeReason("");
      fetchData({ isRefresh: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to delete gift card");
      setDeleteTarget(null);
      setRevokeReason("");
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    { title: "Gift Card", dataIndex: "GiftCard", sorter: (a, b) => a.GiftCard.localeCompare(b.GiftCard) },
    { title: "Customer", dataIndex: "Customer", sorter: (a, b) => a.Customer.localeCompare(b.Customer) },
    { title: "Issued Date", dataIndex: "IssuedDate", sorter: (a, b) => a.issuedDateMs - b.issuedDateMs },
    { title: "Expiry Date", dataIndex: "ExpiryDate", sorter: (a, b) => a.expiryDateMs - b.expiryDateMs },
    { title: "Amount", dataIndex: "Amount", sorter: (a, b) => a.initialBalanceNum - b.initialBalanceNum },
    { title: "Balance", dataIndex: "Balance", sorter: (a, b) => a.currentBalanceNum - b.currentBalanceNum },
    {
      title: "Status",
      dataIndex: "Status",
      sorter: (a, b) => a.Status.localeCompare(b.Status),
      render: (text) => (
        <span className={`badge ${STATUS_BADGE_MAP[text] || "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "",
      key: "actions",
      render: (_, record) => (
        <Link
          className="p-2 text-danger"
          to="#"
          title={record.Status === "REVOKED" ? "Already revoked" : "Revoke / Delete gift card"}
          onClick={(e) => {
            e.preventDefault();
            if (record.Status === "REVOKED") return;
            setRevokeReason("");
            setDeleteTarget(record);
          }}
        >
          <i data-feather="trash-2" className="feather-trash-2" />
        </Link>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Gift Cards</h4>
              <h6>Issue and track customer gift cards</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-gift-card">
              <i className="ti ti-circle-plus me-1"></i> Add Gift Card
            </Link>
          </div>
        </div>

        <div className="card table-list-card">
          <div className="card-body">
            {(refreshing || exporting) && (
              <div className="text-muted small d-flex align-items-center gap-2 mb-2">
                <span className="spinner-border spinner-border-sm text-primary" role="status" />
                <span>{exporting ? "Exporting..." : "Refreshing..."}</span>
              </div>
            )}
            {error && <div className="alert alert-danger">{error}</div>}
            {notice && <div className="alert alert-warning">{notice}</div>}
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && !error && dataSource.length === 0 && <div className="text-center py-5 text-muted">No gift cards issued yet.</div>}
              {!loading && dataSource.length > 0 && <Table columns={columns} dataSource={dataSource} />}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {deleteTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)" }} tabIndex="-1" role="dialog">
          <div className="modal-dialog modal-dialog-centered" role="document">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">
                  {deleteTarget.currentBalanceNum < deleteTarget.initialBalanceNum
                    ? "Revoke Gift Card"
                    : "Delete / Revoke Gift Card"}
                </h5>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={() => setDeleteTarget(null)}
                  aria-label="Close"
                  disabled={deleting}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                <p className="mb-2">
                  Confirm action for Gift Card <strong>{deleteTarget.GiftCard}</strong> ({deleteTarget.Customer}, Remaining Balance: <strong>{deleteTarget.Balance}</strong>).
                </p>
                {deleteTarget.currentBalanceNum < deleteTarget.initialBalanceNum && (
                  <div className="alert alert-warning py-2 small">
                    This gift card has redemption history. To preserve accounting audit records, it will be <strong>revoked</strong> rather than permanently deleted.
                  </div>
                )}
                <div className="mb-0">
                  <label className="form-label">Revocation Reason (optional — entering a reason revokes instead of deleting)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Lost card or customer request"
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger" onClick={handleConfirmDelete} disabled={deleting}>
                  {deleting
                    ? "Processing..."
                    : deleteTarget.currentBalanceNum < deleteTarget.initialBalanceNum || revokeReason.trim()
                      ? "Revoke Gift Card"
                      : "Delete Gift Card"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="modal fade" id="add-gift-card">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Gift Card</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Card Number<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" placeholder="GC-2026-001" value={form.cardNumber} onChange={(e) => setForm({ ...form, cardNumber: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Customer</label>
                  <select className="form-select" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
                    <option value="">Unassigned / Any Customer</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">Initial Balance (Rs)<span className="text-danger ms-1">*</span></label>
                  <input type="number" min="1" step="0.01" className="form-control" value={form.initialBalance} onChange={(e) => setForm({ ...form, initialBalance: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Expiry Date</label>
                  <input type="date" className="form-control" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Issue Gift Card"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default GiftCards;
