import React, { useState, useEffect, useCallback, useRef } from "react";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { Link } from "react-router-dom";
import TooltipIcons from "../../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../../core/common/tooltip-content/collapes";
import Table from "../../../core/pagination/datatable.jsx";
import CommonFooter from "../../../core/common/footer/commonFooter";
import { apiClient } from "../../../core/apiClient";
import {
  exportIncomesToPdf,
  exportIncomesToExcel,
} from "../../../core/utils/productExport";

const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK_TRANSFER", label: "Bank Transfer" },
  { value: "CARD", label: "Card" },
  { value: "CHEQUE", label: "Cheque" },
];

function formatPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function mapIncomeRow(i) {
  const amountNum = Number(i.amount ?? 0);
  return {
    id: i.id,
    key: i.id,
    rawDate: i.date,
    Date: i.date ? new Date(i.date).toLocaleDateString("en-PK") : "",
    Reference: i.incomeNumber,
    incomeNumber: i.incomeNumber,
    categoryId: i.categoryId,
    Category: i.categoryName || "—",
    categoryName: i.categoryName || "—",
    Notes: i.notes || "—",
    rawNotes: i.notes || "",
    amountNum,
    Amount: formatPkr(amountNum),
    Method: i.paymentMethod || "CASH",
    paymentMethod: i.paymentMethod || "CASH",
    referenceNumber: i.referenceNumber || "",
    isPosted: Boolean(i.isPosted),
    createdAt: i.createdAt,
  };
}

const EMPTY_FORM = {
  categoryId: "",
  date: new Date().toISOString().slice(0, 10),
  amount: "",
  paymentMethod: "CASH",
  referenceNumber: "",
  notes: "",
};

const IncomeList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Add modal state
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  // View modal state
  const [viewTarget, setViewTarget] = useState(null);

  // Edit modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [editError, setEditError] = useState(null);
  const [editing, setEditing] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchData = useCallback(
    async ({ isRefresh = false, search = searchQuery } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = {};
        if (search && search.trim()) params.search = search.trim();

        const [incRes, catRes] = await Promise.all([
          apiClient.get("/finance/incomes", { params }),
          apiClient.get("/finance/income-categories"),
        ]);
        const items = incRes.data?.data?.items || [];
        const cats = catRes.data?.data?.items || [];
        setCategories(cats);
        setDataSource(items.map(mapIncomeRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load income records",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchData({ search: searchQuery });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchData]);

  const handleRefresh = useCallback(() => {
    fetchData({ isRefresh: true, search: searchQuery });
  }, [fetchData, searchQuery]);

  const fetchAllMatchingForExport = async () => {
    const params = {};
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/finance/incomes", { params });
    return (res.data?.data?.items || []).map(mapIncomeRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No income records match the current search to export." });
        return;
      }
      exportIncomesToPdf(rows, { search: searchQuery });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, searchQuery]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No income records match the current search to export." });
        return;
      }
      exportIncomesToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, searchQuery]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!form.categoryId) {
      setFormError("Please select an income category.");
      return;
    }
    const amt = Number(form.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError("Amount must be greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.post("/finance/incomes", {
        categoryId: form.categoryId,
        amount: amt,
        paymentMethod: form.paymentMethod || "CASH",
        referenceNumber: form.referenceNumber.trim() || undefined,
        date: form.date ? new Date(form.date).toISOString() : undefined,
        notes: form.notes.trim() || undefined,
      });
      setForm(EMPTY_FORM);
      document.querySelector("#add-income .btn-close, #add-income .close")?.click();
      await fetchData({ isRefresh: true });
      setNotice({ type: "success", text: "Income recorded successfully." });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to save income");
    } finally {
      setSubmitting(false);
    }
  };

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/finance/incomes/${record.id}`);
      if (res.data?.data) {
        setViewTarget(mapIncomeRow(res.data.data));
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || "Could not load income details",
      });
    }
  };

  const openEditModal = async (record) => {
    setEditError(null);
    let target = record;
    try {
      const res = await apiClient.get(`/finance/incomes/${record.id}`);
      if (res.data?.data) {
        target = mapIncomeRow(res.data.data);
      }
    } catch {
      // Fall back to row
    }
    setEditTarget(target);
    setEditForm({
      categoryId: target.categoryId || "",
      date: target.rawDate ? new Date(target.rawDate).toISOString().slice(0, 10) : "",
      amount: String(target.amountNum ?? ""),
      paymentMethod: target.paymentMethod || "CASH",
      referenceNumber: target.referenceNumber || "",
      notes: target.rawNotes || "",
    });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    setEditError(null);
    if (editTarget.isPosted) {
      setEditError("Cannot edit an income record that has already been posted to a journal entry.");
      return;
    }
    if (!editForm.categoryId) {
      setEditError("Please select an income category.");
      return;
    }
    const amt = Number(editForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setEditError("Amount must be greater than 0.");
      return;
    }

    setEditing(true);
    try {
      await apiClient.put(`/finance/incomes/${editTarget.id}`, {
        categoryId: editForm.categoryId,
        amount: amt,
        paymentMethod: editForm.paymentMethod || "CASH",
        referenceNumber: editForm.referenceNumber.trim() || null,
        date: editForm.date ? new Date(editForm.date).toISOString() : undefined,
        notes: editForm.notes.trim() || null,
      });
      const ref = editTarget.Reference;
      setEditTarget(null);
      await fetchData({ isRefresh: true });
      setNotice({ type: "success", text: `Income ${ref} updated successfully.` });
    } catch (err) {
      setEditError(err?.response?.data?.message || err?.message || "Failed to update income");
    } finally {
      setEditing(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/finance/incomes/${deleteTarget.id}`);
      const ref = deleteTarget.Reference;
      setDeleteTarget(null);
      await fetchData({ isRefresh: true });
      setNotice({ type: "success", text: `Income ${ref} deleted successfully.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to delete income",
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Date",
      dataIndex: "Date",
      sorter: (a, b) => new Date(a.rawDate || 0) - new Date(b.rawDate || 0),
    },
    {
      title: "Reference",
      dataIndex: "Reference",
      sorter: (a, b) => (a.Reference || "").localeCompare(b.Reference || ""),
    },
    {
      title: "Category",
      dataIndex: "Category",
      sorter: (a, b) => (a.Category || "").localeCompare(b.Category || ""),
    },
    {
      title: "Notes",
      dataIndex: "Notes",
      sorter: (a, b) => (a.Notes || "").localeCompare(b.Notes || ""),
    },
    {
      title: "Amount",
      dataIndex: "Amount",
      sorter: (a, b) => (a.amountNum || 0) - (b.amountNum || 0),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to="#"
              title="View Income"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            <Link
              className="me-2 p-2"
              to="#"
              title="Edit Income"
              onClick={(e) => {
                e.preventDefault();
                openEditModal(record);
              }}
            >
              <i className="ti ti-edit" />
            </Link>
            <Link
              className="p-2 text-danger"
              to="#"
              title="Delete Income"
              onClick={(e) => {
                e.preventDefault();
                setDeleteTarget(record);
              }}
            >
              <i className="ti ti-trash" />
            </Link>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Income</h4>
              <h6>Manage other business income records</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link
              to="#"
              className="btn btn-primary"
              data-bs-toggle="modal"
              data-bs-target="#add-income"
              onClick={() => {
                setForm(EMPTY_FORM);
                setFormError(null);
              }}
            >
              <PlusCircle className="me-2" /> Add Income
            </Link>
          </div>
        </div>

        {notice && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show`} role="alert">
            {notice.text}
            <button
              type="button"
              className="btn-close"
              onClick={() => setNotice(null)}
              aria-label="Close"
            />
          </div>
        )}

        {exporting && (
          <div className="text-center py-2">
            <span className="spinner-border spinner-border-sm text-primary me-2" />
            <span className="text-muted">Preparing export…</span>
          </div>
        )}

        <div className="card table-list-card">
          <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
            <div className="search-set">
              <div className="search-input">
                <a href="#" className="btn btn-searchset" onClick={(e) => e.preventDefault()}>
                  <i className="ti ti-search fs-14 feather-search" />
                </a>
                <input
                  type="search"
                  className="form-control form-control-sm"
                  placeholder="Search reference, category, notes, or amount..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="card-body">
            <div className="table-responsive">
              {loading ? (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                </div>
              ) : (
                <Table columns={columns} dataSource={dataSource} hideSearch />
              )}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ── Add Income Modal ── */}
      <div className="modal fade" id="add-income" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Income</h4>
              </div>
              <button
                type="button"
                className="close btn-close"
                data-bs-dismiss="modal"
                aria-label="Close"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                {categories.length === 0 && (
                  <div className="alert alert-warning py-2">
                    No income categories found. Please create one under{" "}
                    <Link to="/income-category">Income → Income Category</Link>.
                  </div>
                )}
                <div className="mb-3">
                  <label className="form-label">
                    Category<span className="text-danger ms-1">*</span>
                  </label>
                  <select
                    className="form-select"
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                    required
                  >
                    <option value="">Select Income Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row g-3 mb-3">
                  <div className="col-md-6">
                    <label className="form-label">
                      Date<span className="text-danger ms-1">*</span>
                    </label>
                    <input
                      type="date"
                      className="form-control"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                      required
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">
                      Amount (Rs)<span className="text-danger ms-1">*</span>
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      className="form-control"
                      value={form.amount}
                      onChange={(e) => setForm({ ...form, amount: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="row g-3 mb-3">
                  <div className="col-md-6">
                    <label className="form-label">Payment Method</label>
                    <select
                      className="form-select"
                      value={form.paymentMethod}
                      onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>
                          {pm.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">External Reference</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Optional receipt ref"
                      value={form.referenceNumber}
                      onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })}
                    />
                  </div>
                </div>
                <div className="mb-0">
                  <label className="form-label">Notes</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || categories.length === 0}
                >
                  {submitting ? "Saving…" : "Save Income"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── View Income Modal ── */}
      {viewTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Income Details — {viewTarget.Reference}</h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th>Income Reference</th><td>{viewTarget.Reference}</td></tr>
                    <tr><th>Date</th><td>{viewTarget.Date}</td></tr>
                    <tr><th>Category</th><td>{viewTarget.Category}</td></tr>
                    <tr><th>Amount</th><td className="fw-bold text-primary">{viewTarget.Amount}</td></tr>
                    <tr><th>Payment Method</th><td>{viewTarget.paymentMethod}</td></tr>
                    <tr><th>External Reference</th><td>{viewTarget.referenceNumber || "—"}</td></tr>
                    <tr><th>Notes</th><td>{viewTarget.Notes}</td></tr>
                    <tr><th>Ledger Status</th><td>{viewTarget.isPosted ? "Posted" : "Recorded"}</td></tr>
                    <tr>
                      <th>Created At</th>
                      <td>
                        {viewTarget.createdAt
                          ? new Date(viewTarget.createdAt).toLocaleString("en-PK")
                          : "—"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewTarget(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Income Modal ── */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Edit Income — {editTarget.Reference}</h5>
                <button type="button" className="btn-close" onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  {editTarget.isPosted && (
                    <div className="alert alert-warning py-2">
                      This income record is linked to a posted journal entry. Financial edits are blocked to preserve ledger integrity.
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label">Category</label>
                    <select
                      className="form-select"
                      value={editForm.categoryId}
                      onChange={(e) => setEditForm({ ...editForm, categoryId: e.target.value })}
                      disabled={editTarget.isPosted}
                      required
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label">Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={editForm.date}
                        onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                        disabled={editTarget.isPosted}
                        required
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">Amount (Rs)</label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        className="form-control"
                        value={editForm.amount}
                        onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
                        disabled={editTarget.isPosted}
                        required
                      />
                    </div>
                  </div>
                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label">Payment Method</label>
                      <select
                        className="form-select"
                        value={editForm.paymentMethod}
                        onChange={(e) => setEditForm({ ...editForm, paymentMethod: e.target.value })}
                        disabled={editTarget.isPosted}
                      >
                        {PAYMENT_METHODS.map((pm) => (
                          <option key={pm.value} value={pm.value}>
                            {pm.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">External Reference</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.referenceNumber}
                        onChange={(e) => setEditForm({ ...editForm, referenceNumber: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
                  </div>
                  <div className="mb-0">
                    <label className="form-label">Notes</label>
                    <textarea
                      className="form-control"
                      rows={2}
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                      disabled={editTarget.isPosted}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditTarget(null)} disabled={editing}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={editing || editTarget.isPosted}>
                    {editing ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Safe Delete Confirmation Modal ── */}
      {deleteTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title text-danger">
                  <i className="ti ti-alert-triangle me-1" />
                  Delete Income
                </h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete income <strong>{deleteTarget.Reference}</strong> ({deleteTarget.Amount})?
                </p>
                <p className="text-muted small mb-0">
                  Only unposted income records without linked journal entries can be deleted.
                </p>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={confirmDelete} disabled={deleting}>
                  {deleting ? "Deleting…" : "Confirm Delete"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default IncomeList;
