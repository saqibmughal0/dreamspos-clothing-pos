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
  exportExpenseCategoriesToPdf,
  exportExpenseCategoriesToExcel,
} from "../../core/utils/productExport";

const STATUS_OPTIONS = [
  { key: "ALL", label: "All Statuses" },
  { key: "Active", label: "Active" },
];

const SORT_OPTIONS = [
  { key: "last7days", label: "Last 7 Days", dateFilter: "last7days", sortBy: "newest" },
  { key: "lastMonth", label: "Last Month", dateFilter: "lastMonth", sortBy: "newest" },
  { key: "recentlyAdded", label: "Recently Added", dateFilter: "all", sortBy: "newest" },
  { key: "asc", label: "Ascending", dateFilter: "all", sortBy: "asc" },
  { key: "desc", label: "Descending", dateFilter: "all", sortBy: "desc" },
];

function mapCategoryRow(c, idx) {
  return {
    id: c.id,
    key: c.id || idx,
    categoryName: c.name,
    name: c.name,
    code: c.code || "",
    description: c.description || "—",
    rawDescription: c.description || "",
    expenseCount: Number(c.expenseCount ?? c._count?.expenses ?? 0),
    status: c.status || "Active",
    createdAt: c.createdAt,
  };
}

const EMPTY_FORM = { name: "", code: "", description: "" };

function extractApiError(err, fallback) {
  const data = err?.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.map((e) => e.message).filter(Boolean).join(" ");
  }
  return data?.message || err?.message || fallback;
}

const ExpenseCategory = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedSort, setSelectedSort] = useState(SORT_OPTIONS[0]); // Last 7 Days

  // Add modal
  const [addForm, setAddForm] = useState(EMPTY_FORM);
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);

  // View modal
  const [viewTarget, setViewTarget] = useState(null);

  // Edit modal
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [editError, setEditError] = useState(null);
  const [editing, setEditing] = useState(false);

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchCategories = useCallback(
    async ({
      isRefresh = false,
      search = searchQuery,
      status = statusFilter,
      sortOpt = selectedSort,
    } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = {
          dateFilter: sortOpt.dateFilter,
          sortBy: sortOpt.sortBy,
        };
        if (status && status !== "ALL") params.status = status;
        if (search && search.trim()) params.search = search.trim();

        const res = await apiClient.get("/finance/expense-categories", { params });
        const list = Array.isArray(res.data?.data) ? res.data.data : [];
        setDataSource(list.map(mapCategoryRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load expense categories",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, statusFilter, selectedSort]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCategories({
        search: searchQuery,
        status: statusFilter,
        sortOpt: selectedSort,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, statusFilter, selectedSort, fetchCategories]);

  const handleRefresh = useCallback(() => {
    fetchCategories({
      isRefresh: true,
      search: searchQuery,
      status: statusFilter,
      sortOpt: selectedSort,
    });
  }, [fetchCategories, searchQuery, statusFilter, selectedSort]);

  const fetchAllMatchingForExport = async () => {
    const params = {
      dateFilter: selectedSort.dateFilter,
      sortBy: selectedSort.sortBy,
    };
    if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/finance/expense-categories", { params });
    const list = Array.isArray(res.data?.data) ? res.data.data : [];
    return list.map(mapCategoryRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({
          type: "warning",
          text: "No expense categories match the current filters to export.",
        });
        return;
      }
      exportExpenseCategoriesToPdf(rows, {
        status: statusFilter,
        dateLabel: selectedSort.label,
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
  }, [exporting, statusFilter, selectedSort, searchQuery]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({
          type: "warning",
          text: "No expense categories match the current filters to export.",
        });
        return;
      }
      exportExpenseCategoriesToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, statusFilter, selectedSort, searchQuery]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (adding) return;
    setAddError(null);
    const trimmedName = addForm.name.trim();
    const trimmedCode = addForm.code.trim();
    if (!trimmedName) {
      setAddError("Category name is required.");
      return;
    }
    if (trimmedName.length < 2) {
      setAddError("Category name must be at least 2 characters.");
      return;
    }
    if (trimmedCode && trimmedCode.length < 2) {
      setAddError("Please enter a valid category code (at least 2 characters).");
      return;
    }

    setAdding(true);
    try {
      const payload = {
        name: trimmedName,
      };
      if (trimmedCode) payload.code = trimmedCode;
      if (addForm.description.trim()) payload.description = addForm.description.trim();

      await apiClient.post("/finance/expense-categories", payload);
      setAddForm(EMPTY_FORM);
      document.querySelector("#add-units .btn-close, #add-units .close")?.click();
      await fetchCategories({ isRefresh: true });
      setNotice({ type: "success", text: `Category "${trimmedName}" created successfully.` });
    } catch (err) {
      setAddError(extractApiError(err, "Failed to create category"));
    } finally {
      setAdding(false);
    }
  };

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/finance/expense-categories/${record.id}`);
      if (res.data?.data) {
        setViewTarget(mapCategoryRow(res.data.data));
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || "Could not load category details",
      });
    }
  };

  const openEditModal = async (record) => {
    setEditError(null);
    let target = record;
    try {
      const res = await apiClient.get(`/finance/expense-categories/${record.id}`);
      if (res.data?.data) {
        target = mapCategoryRow(res.data.data);
      }
    } catch {
      // Keep row fallback
    }
    setEditTarget(target);
    setEditForm({
      name: target.categoryName || "",
      code: target.code || "",
      description: target.rawDescription || "",
    });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    setEditError(null);
    const trimmedName = editForm.name.trim();
    const trimmedCode = editForm.code.trim();
    if (!trimmedName) {
      setEditError("Category name is required.");
      return;
    }
    if (trimmedName.length < 2) {
      setEditError("Category name must be at least 2 characters.");
      return;
    }
    if (trimmedCode && trimmedCode.length < 2) {
      setEditError("Please enter a valid category code (at least 2 characters).");
      return;
    }

    setEditing(true);
    try {
      await apiClient.put(`/finance/expense-categories/${editTarget.id}`, {
        name: trimmedName,
        code: trimmedCode || undefined,
        description: editForm.description.trim(),
      });
      setEditTarget(null);
      await fetchCategories({ isRefresh: true });
      setNotice({ type: "success", text: `Category "${trimmedName}" updated successfully.` });
    } catch (err) {
      setEditError(extractApiError(err, "Failed to update category"));
    } finally {
      setEditing(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/finance/expense-categories/${deleteTarget.id}`);
      const name = deleteTarget.categoryName;
      setDeleteTarget(null);
      await fetchCategories({ isRefresh: true });
      setNotice({ type: "success", text: `Category "${name}" deleted successfully.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to delete category",
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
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
      title: "Linked Expenses",
      dataIndex: "expenseCount",
      sorter: (a, b) => (a.expenseCount || 0) - (b.expenseCount || 0),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span className="badge badge-success d-inline-flex align-items-center badge-xs">
          <i className="ti ti-point-filled me-1" />
          {text || "Active"}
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
              title="View Category"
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
                title="Edit Category"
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
                title="Delete Category"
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

  const selectedStatusLabel =
    statusFilter === "ALL"
      ? "Select Status"
      : STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label || "Select Status";

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Expense Category</h4>
                <h6>Manage your expense categories</h6>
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
                Add Expense Category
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
                    placeholder="Search category name or description..."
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
                <div className="dropdown">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    Sort By : {selectedSort.label}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    {SORT_OPTIONS.map((opt) => (
                      <li key={opt.key}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${selectedSort.key === opt.key ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setSelectedSort(opt);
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

      {/* ── Add Expense Category Modal ── */}
      <div className="modal fade" id="add-units" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Expense Category</h4>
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
                <div className="mb-3">
                  <label className="form-label">
                    Category Name <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Store Utilities"
                    value={addForm.name}
                    onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Auto-generated if blank"
                    value={addForm.code}
                    onChange={(e) => setAddForm({ ...addForm, code: e.target.value })}
                  />
                </div>
                <div className="mb-0">
                  <label className="form-label">Description</label>
                  <textarea
                    className="form-control"
                    rows={3}
                    placeholder="Optional category description..."
                    value={addForm.description}
                    onChange={(e) => setAddForm({ ...addForm, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={adding}>
                  {adding ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" />
                      Saving…
                    </>
                  ) : (
                    "Add Expense Category"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── View Expense Category Modal ── */}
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
                <h5 className="modal-title">Category Details — {viewTarget.categoryName}</h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th>Category Name</th><td>{viewTarget.categoryName}</td></tr>
                    <tr><th>Code</th><td>{viewTarget.code || "—"}</td></tr>
                    <tr><th>Description</th><td>{viewTarget.description}</td></tr>
                    <tr><th>Linked Expenses</th><td>{viewTarget.expenseCount}</td></tr>
                    <tr><th>Status</th><td>{viewTarget.status}</td></tr>
                    <tr>
                      <th>Created Date</th>
                      <td>
                        {viewTarget.createdAt
                          ? new Date(viewTarget.createdAt).toLocaleDateString("en-PK")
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

      {/* ── Edit Expense Category Modal ── */}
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
                <h5 className="modal-title">Edit Expense Category</h5>
                <button type="button" className="btn-close" onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="mb-3">
                    <label className="form-label">
                      Category Name <span className="text-danger">*</span>
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Code</label>
                    <input
                      type="text"
                      className="form-control"
                      value={editForm.code}
                      onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
                    />
                  </div>
                  <div className="mb-0">
                    <label className="form-label">Description</label>
                    <textarea
                      className="form-control"
                      rows={3}
                      value={editForm.description}
                      onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditTarget(null)} disabled={editing}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={editing}>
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
                  Delete Expense Category
                </h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete expense category{" "}
                  <strong>&ldquo;{deleteTarget.categoryName}&rdquo;</strong>?
                </p>
                {deleteTarget.expenseCount > 0 ? (
                  <div className="alert alert-warning py-2 small mb-0">
                    This category has <strong>{deleteTarget.expenseCount}</strong> linked expense(s). Deletion will be blocked to preserve historical expense records.
                  </div>
                ) : (
                  <p className="text-muted small mb-0">
                    This category has no linked expenses and can be safely deleted.
                  </p>
                )}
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

export default ExpenseCategory;
