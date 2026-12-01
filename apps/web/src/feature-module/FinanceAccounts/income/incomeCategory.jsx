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
  exportIncomeCategoriesToPdf,
  exportIncomeCategoriesToExcel,
} from "../../../core/utils/productExport";

// ─── helpers ─────────────────────────────────────────────────────────────────
function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "An unexpected error occurred.";
}

function fmt(dateStr) {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString("en-PK");
}

// ─── component ───────────────────────────────────────────────────────────────
const IncomeCategory = () => {
  // list state
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [searchQuery, setSearchQuery] = useState("");
  const isFetchingRef = useRef(false);

  // add modal state
  const [addForm, setAddForm] = useState({ name: "", code: "", description: "" });
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);

  // view modal state
  const [viewModalOpen, setViewModalOpen] = useState(false);
  const [viewTarget, setViewTarget] = useState(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState("");

  // edit modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", code: "", description: "" });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState("");
  const [editing, setEditing] = useState(false);

  // delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // ── fetch ──────────────────────────────────────────────────────────────────
  const fetchCategories = useCallback(
    async (opts = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      const isRefresh = opts.refresh === true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice({ type: "", msg: "" });
      try {
        const params = searchQuery.trim() ? { search: searchQuery.trim() } : {};
        const res = await apiClient.get("/finance/income-categories", { params });
        const items = res.data?.data?.items || [];
        setDataSource(
          items.map((c) => ({
            id: c.id,
            key: c.id,
            Code: c.code || "—",
            Category: c.name,
            rawDescription: c.description || "",
            Added_Date: fmt(c.createdAt),
            rawCreatedAt: c.createdAt,
            incomeCount: c.incomeCount ?? c._count?.incomes ?? 0,
          }))
        );
      } catch (err) {
        setNotice({ type: "danger", msg: extractApiError(err) });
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
      fetchCategories();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchCategories]);

  const handleRefresh = () => fetchCategories({ refresh: true });

  // ── search ─────────────────────────────────────────────────────────────────
  const handleSearchChange = (e) => setSearchQuery(e.target.value);
  const handleSearchKeyDown = (e) => {
    if (e.key === "Enter") fetchCategories();
  };

  // ── exports ────────────────────────────────────────────────────────────────
  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const params = searchQuery.trim() ? { search: searchQuery.trim() } : {};
      const res = await apiClient.get("/finance/income-categories", { params });
      const rows = (res.data?.data?.items || []).map((c) => ({
        name: c.name,
        code: c.code || "—",
        description: c.description || "—",
        incomeCount: c.incomeCount ?? c._count?.incomes ?? 0,
        createdAt: c.createdAt,
      }));
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No income categories match the current search to export." });
        return;
      }
      exportIncomeCategoriesToPdf(rows, { search: searchQuery.trim() });
    } catch (err) {
      setNotice({ type: "danger", msg: "PDF export failed: " + extractApiError(err) });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const params = searchQuery.trim() ? { search: searchQuery.trim() } : {};
      const res = await apiClient.get("/finance/income-categories", { params });
      const rows = (res.data?.data?.items || []).map((c) => ({
        name: c.name,
        code: c.code || "—",
        description: c.description || "—",
        incomeCount: c.incomeCount ?? c._count?.incomes ?? 0,
        createdAt: c.createdAt,
      }));
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No income categories match the current search to export." });
        return;
      }
      exportIncomeCategoriesToExcel(rows);
    } catch (err) {
      setNotice({ type: "danger", msg: "Excel export failed: " + extractApiError(err) });
    } finally {
      setExporting(false);
    }
  };

  // ── view modal ─────────────────────────────────────────────────────────────
  const openViewModal = async (record) => {
    setViewTarget(null);
    setViewError("");
    setViewLoading(true);
    setViewModalOpen(true);
    try {
      const res = await apiClient.get(`/finance/income-categories/${record.id}`);
      setViewTarget(res.data?.data || null);
    } catch (err) {
      setViewError(extractApiError(err));
    } finally {
      setViewLoading(false);
    }
  };

  const closeViewModal = () => {
    setViewModalOpen(false);
    setViewTarget(null);
    setViewError("");
  };

  // ── edit modal ─────────────────────────────────────────────────────────────
  const openEditModal = async (record) => {
    setEditTarget(record);
    setEditError("");
    setEditLoading(true);
    setEditForm({
      name: record.Category || "",
      code: record.Code === "—" ? "" : (record.Code || ""),
      description: record.rawDescription || "",
    });
    try {
      const res = await apiClient.get(`/finance/income-categories/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setEditTarget(d);
        setEditForm({ name: d.name || "", code: d.code || "", description: d.description || "" });
      }
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditLoading(false);
    }
  };

  const closeEditModal = () => {
    if (editing) return;
    setEditTarget(null);
    setEditError("");
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    if (!editForm.name.trim() || editForm.name.trim().length < 2) {
      setEditError("Category name must be at least 2 characters.");
      return;
    }
    setEditing(true);
    setEditError("");
    try {
      const savedName = editForm.name.trim();
      await apiClient.put(`/finance/income-categories/${editTarget.id}`, {
        name: savedName,
        code: editForm.code.trim() || undefined,
        description: editForm.description.trim() || undefined,
      });
      setEditTarget(null);
      await fetchCategories({ refresh: true });
      setNotice({ type: "success", msg: `Income category "${savedName}" updated successfully.` });
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditing(false);
    }
  };

  // ── add modal ──────────────────────────────────────────────────────────────
  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!addForm.name.trim() || addForm.name.trim().length < 2) {
      setAddError("Category name must be at least 2 characters.");
      return;
    }
    setAdding(true);
    setAddError("");
    try {
      await apiClient.post("/finance/income-categories", {
        name: addForm.name.trim(),
        code: addForm.code.trim() || undefined,
        description: addForm.description.trim() || undefined,
      });
      setAddForm({ name: "", code: "", description: "" });
      document.getElementById("add-income-cat-close")?.click();
      setNotice({ type: "success", msg: `Income category "${addForm.name.trim()}" created successfully.` });
      fetchCategories({ refresh: true });
    } catch (err) {
      setAddError(extractApiError(err));
    } finally {
      setAdding(false);
    }
  };

  // ── delete modal ───────────────────────────────────────────────────────────
  const openDeleteModal = (record) => {
    setDeleteTarget(record);
    setDeleteError("");
  };

  const closeDeleteModal = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError("");
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleting) return;
    if ((deleteTarget.incomeCount || 0) > 0) {
      setDeleteError(
        `This category is linked to ${deleteTarget.incomeCount} income record${
          deleteTarget.incomeCount !== 1 ? "s" : ""
        } and cannot be permanently deleted.`
      );
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      const deletedName = deleteTarget.Category;
      await apiClient.delete(`/finance/income-categories/${deleteTarget.id}`);
      setDeleteTarget(null);
      await fetchCategories({ refresh: true });
      setNotice({ type: "success", msg: `Income category "${deletedName}" deleted.` });
    } catch (err) {
      setDeleteError(extractApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  // ── columns ────────────────────────────────────────────────────────────────
  const columns = [
    {
      title: "Code",
      dataIndex: "Code",
      sorter: (a, b) => (a.Code || "").localeCompare(b.Code || ""),
    },
    {
      title: "Category Name",
      dataIndex: "Category",
      sorter: (a, b) => (a.Category || "").localeCompare(b.Category || ""),
    },
    {
      title: "Linked Incomes",
      dataIndex: "incomeCount",
      render: (val) => <span>{val ?? 0}</span>,
      sorter: (a, b) => (a.incomeCount || 0) - (b.incomeCount || 0),
    },
    {
      title: "Added Date",
      dataIndex: "Added_Date",
      sorter: (a, b) => new Date(a.rawCreatedAt || 0) - new Date(b.rawCreatedAt || 0),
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
              title="View"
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
              title="Edit"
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
              title="Delete"
              onClick={(e) => {
                e.preventDefault();
                openDeleteModal(record);
              }}
            >
              <i className="ti ti-trash" />
            </Link>
          </div>
        </div>
      ),
    },
  ];

  // ── render ─────────────────────────────────────────────────────────────────
  return (
    <div className="page-wrapper">
      <div className="content">
        {/* ── Page Header ── */}
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Income Category</h4>
              <h6>Manage income categories</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons
              onPdf={handlePdfExport}
              onExcel={handleExcelExport}
              pdfLoading={exporting}
              excelLoading={exporting}
            />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link
              to="#"
              className="btn btn-primary"
              data-bs-toggle="modal"
              data-bs-target="#add-income-cat"
              onClick={() => { setAddForm({ name: "", code: "", description: "" }); setAddError(""); }}
            >
              <PlusCircle className="me-2" /> Add Category
            </Link>
          </div>
        </div>

        {/* ── Notices ── */}
        {notice.msg && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`}>
            {notice.msg}
            <button type="button" className="btn-close" onClick={() => setNotice({ type: "", msg: "" })} />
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
                  placeholder="Search by name or code..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  onKeyDown={handleSearchKeyDown}
                />
              </div>
            </div>
          </div>

          <div className="card-body">

            {/* ── Loading spinner ── */}
            {loading && (
              <div className="text-center py-5">
                <div className="spinner-border text-primary" role="status" />
              </div>
            )}

            {/* ── Table (always mounted to preserve pagination) ── */}
            <div className={`table-responsive${loading ? " d-none" : ""}`}>
              <Table
                columns={columns}
                dataSource={dataSource}
                hideSearch
              />
              {!loading && dataSource.length === 0 && (
                <div className="text-center py-4 text-muted">
                  {searchQuery ? `No income categories matched "${searchQuery}".` : "No income categories found."}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ══ ADD MODAL ══════════════════════════════════════════════════════════ */}
      <div className="modal fade" id="add-income-cat" tabIndex="-1" aria-labelledby="addIncomeCatLabel" aria-hidden="true">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4 id="addIncomeCatLabel">Add Income Category</h4></div>
              <button
                id="add-income-cat-close"
                type="button"
                className="close bg-danger text-white fs-16 btn-close"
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
                    Category Name <span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Rental Income"
                    value={addForm.name}
                    onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code <span className="text-muted">(optional — auto-generated if blank)</span></label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. RENT-01"
                    value={addForm.code}
                    onChange={(e) => setAddForm({ ...addForm, code: e.target.value })}
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Description <span className="text-muted">(optional)</span></label>
                  <textarea
                    className="form-control"
                    rows={3}
                    placeholder="Brief description…"
                    value={addForm.description}
                    onChange={(e) => setAddForm({ ...addForm, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={adding}>
                  {adding ? (
                    <><span className="spinner-border spinner-border-sm me-1" /> Saving…</>
                  ) : "Save Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ══ VIEW MODAL ═════════════════════════════════════════════════════════ */}
      {viewModalOpen && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
          aria-labelledby="viewIncomeCatLabel"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4 id="viewIncomeCatLabel">View Income Category</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeViewModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                {viewLoading ? (
                  <div className="text-center py-4"><div className="spinner-border text-primary" /></div>
                ) : viewError ? (
                  <div className="alert alert-danger py-2 mb-0">{viewError}</div>
                ) : viewTarget ? (
                  <table className="table table-borderless mb-0">
                    <tbody>
                      <tr>
                        <th className="text-muted" style={{ width: "38%" }}>Category Name</th>
                        <td><strong>{viewTarget.name || viewTarget.Category}</strong></td>
                      </tr>
                      <tr>
                        <th className="text-muted">Code</th>
                        <td>{viewTarget.code || viewTarget.Code || "—"}</td>
                      </tr>
                      <tr>
                        <th className="text-muted">Description</th>
                        <td>{viewTarget.description || viewTarget.rawDescription || "—"}</td>
                      </tr>
                      <tr>
                        <th className="text-muted">Linked Incomes</th>
                        <td>{viewTarget.incomeCount ?? 0}</td>
                      </tr>
                      <tr>
                        <th className="text-muted">Added Date</th>
                        <td>{fmt(viewTarget.createdAt || viewTarget.rawCreatedAt)}</td>
                      </tr>
                    </tbody>
                  </table>
                ) : (
                  <div className="text-muted text-center py-3">No data available.</div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeViewModal}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ EDIT MODAL ═════════════════════════════════════════════════════════ */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
          aria-labelledby="editIncomeCatLabel"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4 id="editIncomeCatLabel">Edit Income Category</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeEditModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editLoading && (
                    <div className="text-center py-2 mb-2">
                      <span className="spinner-border spinner-border-sm text-primary me-2" />
                      <span className="text-muted small">Loading latest details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="mb-3">
                    <label className="form-label">
                      Category Name <span className="text-danger ms-1">*</span>
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Code <span className="text-muted">(optional)</span></label>
                    <input
                      type="text"
                      className="form-control"
                      value={editForm.code}
                      onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Description <span className="text-muted">(optional)</span></label>
                    <textarea
                      className="form-control"
                      rows={3}
                      value={editForm.description}
                      onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary me-2" onClick={closeEditModal} disabled={editing}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={editing || editLoading}>
                    {editing ? (
                      <><span className="spinner-border spinner-border-sm me-1" /> Saving…</>
                    ) : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ══ DELETE CONFIRMATION MODAL ══════════════════════════════════════════ */}
      {deleteTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
          aria-labelledby="deleteIncomeCatLabel"
        >
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4 id="deleteIncomeCatLabel">Delete Category</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeDeleteModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body text-center">
                <i className="ti ti-trash text-danger mb-2 d-inline-block" style={{ fontSize: 36 }} />
                <p className="mb-1">
                  Are you sure you want to delete <strong>{deleteTarget.Category}</strong>{" "}
                  (Code: <strong>{deleteTarget.Code}</strong>)?
                </p>
                {(deleteTarget.incomeCount || 0) > 0 ? (
                  <div className="alert alert-warning py-2 text-start mt-2 mb-0">
                    This category is linked to <strong>{deleteTarget.incomeCount}</strong> income record
                    {deleteTarget.incomeCount !== 1 ? "s" : ""} and cannot be permanently deleted.
                  </div>
                ) : (
                  <p className="text-muted small mb-0">
                    This category has no linked income records and can be safely deleted.
                  </p>
                )}
                {deleteError && <div className="alert alert-danger py-2 mt-2 mb-0">{deleteError}</div>}
              </div>
              <div className="modal-footer justify-content-center">
                <button type="button" className="btn btn-secondary me-2" onClick={closeDeleteModal} disabled={deleting}>
                  Cancel
                </button>
                {(deleteTarget.incomeCount || 0) === 0 && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deleting}
                    onClick={handleDeleteConfirm}
                  >
                    {deleting ? (
                      <><span className="spinner-border spinner-border-sm me-1" /> Deleting…</>
                    ) : "Yes, Delete"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default IncomeCategory;
