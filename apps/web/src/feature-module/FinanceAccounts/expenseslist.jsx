import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../core/apiClient";
import { canDeleteOperationalRecords, canEditOperationalRecords } from "../../core/utils/rbac";
import {
  exportExpensesToPdf,
  exportExpensesToExcel,
} from "../../core/utils/productExport";

const STATUS_OPTIONS = [
  { key: "ALL", label: "All Statuses" },
  { key: "Recorded", label: "Recorded" },
  { key: "Posted", label: "Posted" },
];

const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK_TRANSFER", label: "Bank Transfer" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "CARD", label: "Card" },
];

function formatPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function mapExpenseRow(e, idx) {
  const amountNum = Number(e.amount ?? 0);
  const taxAmountNum = Number(e.taxAmount ?? 0);
  const totalAmountNum = Number(e.totalAmount ?? amountNum + taxAmountNum);
  return {
    id: e.id,
    key: e.id || idx,
    reference: e.expenseNumber,
    expenseNumber: e.expenseNumber,
    categoryId: e.categoryId,
    categoryName: e.categoryName || "",
    description: e.notes || "—",
    notes: e.notes || "",
    rawDate: e.date,
    date: e.date ? new Date(e.date).toLocaleDateString("en-PK") : "",
    amountNum,
    taxAmountNum,
    totalAmountNum,
    amount: formatPkr(totalAmountNum),
    paymentMethod: e.paymentMethod || "CASH",
    referenceNumber: e.referenceNumber || "",
    isPosted: Boolean(e.isPosted),
    status: e.status || (e.isPosted ? "Posted" : "Recorded"),
  };
}

const EMPTY_FORM = {
  categoryId: "",
  date: new Date().toISOString().slice(0, 10),
  amount: "",
  taxAmount: "0",
  paymentMethod: "CASH",
  referenceNumber: "",
  notes: "",
};

const ExpensesList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Add modal state
  const [addForm, setAddForm] = useState(EMPTY_FORM);
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);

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

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiClient.get("/finance/expense-categories");
      const list = res.data?.data || [];
      setCategories(Array.isArray(list) ? list : []);
    } catch {
      setCategories([]);
    }
  }, []);

  const fetchExpenses = useCallback(
    async ({
      isRefresh = false,
      search = searchQuery,
      categoryId = categoryFilter,
      status = statusFilter,
    } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = { limit: 200 };
        if (categoryId && categoryId !== "ALL") params.categoryId = categoryId;
        if (status && status !== "ALL") params.status = status;
        if (search && search.trim()) params.search = search.trim();

        const res = await apiClient.get("/finance/expenses", { params });
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapExpenseRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load expenses",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, categoryFilter, statusFilter]
  );

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchExpenses({
        search: searchQuery,
        categoryId: categoryFilter,
        status: statusFilter,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, categoryFilter, statusFilter, fetchExpenses]);

  const handleRefresh = useCallback(() => {
    loadCategories();
    fetchExpenses({
      isRefresh: true,
      search: searchQuery,
      categoryId: categoryFilter,
      status: statusFilter,
    });
  }, [loadCategories, fetchExpenses, searchQuery, categoryFilter, statusFilter]);

  const fetchAllMatchingForExport = async () => {
    const params = { limit: 500 };
    if (categoryFilter && categoryFilter !== "ALL") params.categoryId = categoryFilter;
    if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/finance/expenses", { params });
    return (res.data?.data?.items || []).map(mapExpenseRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No expense records match the current filters to export." });
        return;
      }
      const catName =
        categoryFilter === "ALL"
          ? "ALL"
          : categories.find((c) => c.id === categoryFilter)?.name || "ALL";
      exportExpensesToPdf(rows, {
        categoryName: catName,
        status: statusFilter,
        search: searchQuery,
      });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, categoryFilter, statusFilter, searchQuery, categories]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No expense records match the current filters to export." });
        return;
      }
      exportExpensesToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, categoryFilter, statusFilter, searchQuery]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (adding) return;
    setAddError(null);

    if (!addForm.categoryId) {
      setAddError("Please select an expense category.");
      return;
    }
    const amt = Number(addForm.amount);
    const tax = Number(addForm.taxAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0) {
      setAddError("Expense amount must be greater than 0.");
      return;
    }
    if (!Number.isFinite(tax) || tax < 0) {
      setAddError("Tax amount cannot be negative.");
      return;
    }

    setAdding(true);
    try {
      await apiClient.post("/finance/expenses", {
        categoryId: addForm.categoryId,
        amount: amt,
        taxAmount: tax,
        paymentMethod: addForm.paymentMethod || "CASH",
        referenceNumber: addForm.referenceNumber.trim() || undefined,
        date: addForm.date ? new Date(addForm.date).toISOString() : undefined,
        notes: addForm.notes.trim() || undefined,
      });
      setAddForm(EMPTY_FORM);
      document.querySelector("#add-units .btn-close, #add-units .close")?.click();
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: "Expense recorded successfully." });
    } catch (err) {
      setAddError(err?.response?.data?.message || err?.message || "Failed to create expense");
    } finally {
      setAdding(false);
    }
  };

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/finance/expenses/${record.id}`);
      if (res.data?.data) {
        setViewTarget(mapExpenseRow(res.data.data));
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || "Expense record could not be loaded",
      });
    }
  };

  const openEditModal = async (record) => {
    setEditError(null);
    let target = record;
    try {
      const res = await apiClient.get(`/finance/expenses/${record.id}`);
      if (res.data?.data) {
        target = mapExpenseRow(res.data.data);
      }
    } catch {
      // Fall back to row if needed
    }
    setEditTarget(target);
    setEditForm({
      categoryId: target.categoryId || "",
      date: target.rawDate ? new Date(target.rawDate).toISOString().slice(0, 10) : "",
      amount: String(target.amountNum ?? ""),
      taxAmount: String(target.taxAmountNum ?? 0),
      paymentMethod: target.paymentMethod || "CASH",
      referenceNumber: target.referenceNumber || "",
      notes: target.notes || "",
    });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    setEditError(null);

    if (editTarget.isPosted) {
      setEditError("Cannot edit an expense that has already been posted to a journal entry.");
      return;
    }
    const amt = Number(editForm.amount);
    const tax = Number(editForm.taxAmount || 0);
    if (!editForm.categoryId) {
      setEditError("Expense category is required.");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setEditError("Expense amount must be greater than 0.");
      return;
    }
    if (!Number.isFinite(tax) || tax < 0) {
      setEditError("Tax amount cannot be negative.");
      return;
    }

    setEditing(true);
    try {
      await apiClient.put(`/finance/expenses/${editTarget.id}`, {
        categoryId: editForm.categoryId,
        amount: amt,
        taxAmount: tax,
        paymentMethod: editForm.paymentMethod || "CASH",
        referenceNumber: editForm.referenceNumber.trim() || null,
        date: editForm.date ? new Date(editForm.date).toISOString() : undefined,
        notes: editForm.notes.trim() || null,
      });
      const ref = editTarget.reference;
      setEditTarget(null);
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: `Expense ${ref} updated successfully.` });
    } catch (err) {
      setEditError(err?.response?.data?.message || err?.message || "Failed to update expense");
    } finally {
      setEditing(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/finance/expenses/${deleteTarget.id}`);
      const ref = deleteTarget.reference;
      setDeleteTarget(null);
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: `Expense ${ref} deleted successfully.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to delete expense",
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Reference",
      dataIndex: "reference",
      sorter: (a, b) => (a.reference || "").localeCompare(b.reference || ""),
    },
    {
      title: "Category Name",
      dataIndex: "categoryName",
      sorter: (a, b) => (a.categoryName || "").localeCompare(b.categoryName || ""),
    },
    {
      title: "Description",
      dataIndex: "description",
      sorter: (a, b) => (a.description || "").localeCompare(b.description || ""),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) => new Date(a.rawDate || 0) - new Date(b.rawDate || 0),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      sorter: (a, b) => (a.totalAmountNum || 0) - (b.totalAmountNum || 0),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`badge badge-xs ${
            text === "Posted" ? "bg-primary" : "bg-success"
          }`}
        >
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2 mb-0"
              to="#"
              title="View Expense"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            {canEditOperationalRecords() && (
              <Link
                className="me-2 p-2 mb-0"
                to="#"
                title="Edit Expense"
                onClick={(e) => {
                  e.preventDefault();
                  openEditModal(record);
                }}
              >
                <i className="ti ti-edit" />
              </Link>
            )}
            {canDeleteOperationalRecords() && (
              <Link
                className="p-2 mb-0 text-danger"
                to="#"
                title="Delete Expense"
                onClick={(e) => {
                  e.preventDefault();
                  setDeleteTarget(record);
                }}
              >
                <i className="ti ti-trash" />
              </Link>
            )}
          </div>
        </div>
      ),
    },
  ];

  const selectedCatLabel =
    categoryFilter === "ALL"
      ? "Category"
      : categories.find((c) => c.id === categoryFilter)?.name || "Category";

  const selectedStatusLabel =
    statusFilter === "ALL"
      ? "Status"
      : STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label || "Status";

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Expenses</h4>
                <h6>Manage your Expenses</h6>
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
                data-bs-toggle="modal"
                data-bs-target="#add-units"
                className="btn btn-primary"
                onClick={() => {
                  setAddForm(EMPTY_FORM);
                  setAddError(null);
                }}
              >
                <PlusCircle className="me-2" />
                Add Expenses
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
                    placeholder="Search reference, category, description, or amount..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                <div className="dropdown me-2">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedCatLabel}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${categoryFilter === "ALL" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          setCategoryFilter("ALL");
                        }}
                      >
                        All Categories
                      </Link>
                    </li>
                    {categories.map((cat) => (
                      <li key={cat.id}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${categoryFilter === cat.id ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setCategoryFilter(cat.id);
                          }}
                        >
                          {cat.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="dropdown me-2">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedStatusLabel}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    {STATUS_OPTIONS.map((opt) => (
                      <li key={opt.key}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${statusFilter === opt.key ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setStatusFilter(opt.key);
                          }}
                        >
                          {opt.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
            <div className="card-body pb-0">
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
      </div>

      {/* ── Add Expense Modal ── */}
      <div className="modal fade" id="add-units" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-lg modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Expense</h4>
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
            <form onSubmit={handleAddSubmit}>
              <div className="modal-body">
                {addError && <div className="alert alert-danger py-2">{addError}</div>}
                {categories.length === 0 && (
                  <div className="alert alert-warning py-2">
                    No expense categories found. Please create a category first under{" "}
                    <Link to="/expense-category">Expenses → Expense Category</Link>.
                  </div>
                )}
                <div className="row g-3">
                  <div className="col-md-6">
                    <label className="form-label">
                      Expense Category <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={addForm.categoryId}
                      onChange={(e) => setAddForm({ ...addForm, categoryId: e.target.value })}
                      required
                    >
                      <option value="">Select Category</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">
                      Expense Date <span className="text-danger">*</span>
                    </label>
                    <input
                      type="date"
                      className="form-control"
                      value={addForm.date}
                      onChange={(e) => setAddForm({ ...addForm, date: e.target.value })}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">
                      Amount (Rs) <span className="text-danger">*</span>
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      className="form-control"
                      value={addForm.amount}
                      onChange={(e) => setAddForm({ ...addForm, amount: e.target.value })}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Tax Amount (Rs)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control"
                      value={addForm.taxAmount}
                      onChange={(e) => setAddForm({ ...addForm, taxAmount: e.target.value })}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Payment Method</label>
                    <select
                      className="form-select"
                      value={addForm.paymentMethod}
                      onChange={(e) => setAddForm({ ...addForm, paymentMethod: e.target.value })}
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>
                          {pm.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">Reference Number (Optional)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Receipt / Bill No."
                      value={addForm.referenceNumber}
                      onChange={(e) => setAddForm({ ...addForm, referenceNumber: e.target.value })}
                    />
                  </div>
                  <div className="col-md-12">
                    <label className="form-label">Description / Notes</label>
                    <textarea
                      className="form-control"
                      rows={3}
                      placeholder="Enter expense details..."
                      value={addForm.notes}
                      onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={adding || categories.length === 0}
                >
                  {adding ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" />
                      Saving…
                    </>
                  ) : (
                    "Save Expense"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── View Expense Modal ── */}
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
                <h5 className="modal-title">Expense Details — {viewTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th>Reference</th><td>{viewTarget.reference}</td></tr>
                    <tr><th>Category Name</th><td>{viewTarget.categoryName}</td></tr>
                    <tr><th>Date</th><td>{viewTarget.date}</td></tr>
                    <tr><th>Payment Method</th><td>{viewTarget.paymentMethod}</td></tr>
                    <tr><th>External Ref</th><td>{viewTarget.referenceNumber || "—"}</td></tr>
                    <tr><th>Amount</th><td>{formatPkr(viewTarget.amountNum)}</td></tr>
                    <tr><th>Tax</th><td>{formatPkr(viewTarget.taxAmountNum)}</td></tr>
                    <tr><th>Total</th><td className="fw-bold text-primary">{formatPkr(viewTarget.totalAmountNum)}</td></tr>
                    <tr><th>Status</th><td>{viewTarget.status}</td></tr>
                    <tr><th>Description</th><td>{viewTarget.description}</td></tr>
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

      {/* ── Edit Expense Modal ── */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Edit Expense — {editTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  {editTarget.isPosted && (
                    <div className="alert alert-warning py-2">
                      This expense is linked to a posted journal entry. Financial edits are blocked to preserve ledger integrity.
                    </div>
                  )}
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label">Category Name</label>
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
                    <div className="col-md-6">
                      <label className="form-label">Expense Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={editForm.date}
                        onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                        disabled={editTarget.isPosted}
                        required
                      />
                    </div>
                    <div className="col-md-4">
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
                    <div className="col-md-4">
                      <label className="form-label">Tax (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={editForm.taxAmount}
                        onChange={(e) => setEditForm({ ...editForm, taxAmount: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
                    <div className="col-md-4">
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
                      <label className="form-label">Reference Number</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.referenceNumber}
                        onChange={(e) => setEditForm({ ...editForm, referenceNumber: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
                    <div className="col-md-12">
                      <label className="form-label">Description / Notes</label>
                      <textarea
                        className="form-control"
                        rows={3}
                        value={editForm.notes}
                        onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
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
                  Delete Expense
                </h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete expense <strong>{deleteTarget.reference}</strong> ({deleteTarget.amount})?
                </p>
                <p className="text-muted small mb-0">
                  Only unposted expenses without linked journal entries can be deleted. Posted ledger entries are protected.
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

export default ExpensesList;
