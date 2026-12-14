import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import { checkRole } from "../../core/permissions";
import { UserRole } from "@dreamspos/shared";
import {
  exportDesignationsToPdf,
  exportDesignationsToExcel,
} from "../../core/utils/productExport";

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "An unexpected error occurred.";
}

function mapDesignationRow(d) {
  return {
    id: d.id,
    key: d.id,
    designation: d.name,
    description: d.description || "",
    members: String(d._count?.employees ?? 0),
    memberCount: Number(d._count?.employees ?? 0),
    createdon: d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-PK") : "—",
    createdAt: d.createdAt,
    isActive: d.isActive !== false,
    status: d.isActive !== false ? "Active" : "Inactive",
  };
}

const MODAL_CLOSE_BTN_STYLE = {
  width: 28,
  height: 28,
  padding: 0,
  borderRadius: "50%",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 18,
  lineHeight: 1,
  border: "none",
  backgroundImage: "none",
  flexShrink: 0,
};

const Designation = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ name: "", description: "" });
  const [submitting, setSubmitting] = useState(false);
  const isFetchingRef = useRef(false);

  // Edit Designation modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    description: "",
    isActive: true,
  });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState("");
  const [editing, setEditing] = useState(false);

  const canManageHr = checkRole([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.STORE_MANAGER,
  ]);

  const fetchDesignations = useCallback(async (opts = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const isRefresh = opts.refresh === true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    if (!opts.keepNotice) setNotice({ type: "", msg: "" });

    try {
      const res = await apiClient.get("/hrm/designations");
      const items = res.data?.data?.items || [];
      setDataSource(items.map(mapDesignationRow));
    } catch (err) {
      const msg = extractApiError(err);
      if (isRefresh) {
        setNotice({ type: "danger", msg });
      } else {
        setError(msg);
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchDesignations();
  }, [fetchDesignations]);

  const handleRefresh = () => fetchDesignations({ refresh: true });

  // ── exports ────────────────────────────────────────────────────────────────
  const fetchDesignationsForExport = async () => {
    const res = await apiClient.get("/hrm/designations");
    return (res.data?.data?.items || []).map(mapDesignationRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchDesignationsForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No designation records available to export." });
        return;
      }
      exportDesignationsToPdf(rows);
    } catch (err) {
      setNotice({ type: "danger", msg: `PDF export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchDesignationsForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No designation records available to export." });
        return;
      }
      exportDesignationsToExcel(rows);
    } catch (err) {
      setNotice({ type: "danger", msg: `Excel export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  // ── add designation ────────────────────────────────────────────────────────
  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await apiClient.post("/hrm/designations", {
        name: form.name.trim(),
        description: form.description.trim() || null,
      });
      setForm({ name: "", description: "" });
      document.querySelector("#add-designation .btn-close")?.click();
      await fetchDesignations({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Designation added successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  // ── edit designation ───────────────────────────────────────────────────────
  const openEditModal = async (record) => {
    setEditTarget(record);
    setEditError("");
    setEditLoading(true);
    setEditForm({
      name: record.designation || "",
      description: record.description || "",
      isActive: record.isActive !== false,
    });

    try {
      const res = await apiClient.get(`/hrm/designations/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setEditTarget(d);
        setEditForm({
          name: d.name || "",
          description: d.description || "",
          isActive: d.isActive !== false,
        });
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

    const trimmedName = editForm.name.trim();
    if (!trimmedName) {
      setEditError("Designation name is required.");
      return;
    }

    setEditing(true);
    setEditError("");
    try {
      await apiClient.put(`/hrm/designations/${editTarget.id}`, {
        name: trimmedName,
        description: editForm.description.trim() || null,
        isActive: Boolean(editForm.isActive),
      });
      setEditTarget(null);
      await fetchDesignations({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Designation "${trimmedName}" updated successfully.` });
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditing(false);
    }
  };

  // ── delete designation ─────────────────────────────────────────────────────
  const handleDelete = async (id) => {
    try {
      await apiClient.delete(`/hrm/designations/${id}`);
      await fetchDesignations({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Designation deleted successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    }
  };

  const columns = [
    {
      title: "Designation",
      dataIndex: "designation",
      sorter: (a, b) => (a.designation || "").localeCompare(b.designation || ""),
    },
    {
      title: "Total Members",
      dataIndex: "members",
      sorter: (a, b) => (a.memberCount ?? 0) - (b.memberCount ?? 0),
    },
    {
      title: "Created On",
      dataIndex: "createdon",
      sorter: (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span className={`badge ${text === "Active" ? "bg-success" : "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            {canManageHr && (
              <Link
                className="me-2 p-2"
                to="#"
                title="Edit Designation"
                onClick={(e) => {
                  e.preventDefault();
                  openEditModal(record);
                }}
              >
                <i className="ti ti-edit" />
              </Link>
            )}
            {canManageHr && (
              <Link
                className="p-2 text-danger"
                to="#"
                title="Delete Designation"
                onClick={(e) => {
                  e.preventDefault();
                  handleDelete(record.id);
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

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Designations</h4>
              <h6>Manage employee roles and job titles</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-designation">
              <i className="ti ti-circle-plus me-1"></i> Add Designation
            </Link>
          </div>
        </div>

        {notice.msg && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`} role="alert">
            {notice.msg}
            <button
              type="button"
              className="btn-close"
              onClick={() => setNotice({ type: "", msg: "" })}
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
          <div className="card-body">
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && dataSource.length === 0 && <div className="text-center py-5 text-muted">No designations found.</div>}
              <div className={loading || error || dataSource.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={dataSource} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ══ ADD DESIGNATION MODAL ═════════════════════════════════════════════ */}
      <div className="modal fade" id="add-designation">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Designation</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                <div className="mb-3">
                  <label className="form-label">Designation Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" placeholder="e.g., Salesman, Cashier, Tailor" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Designation"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ══ EDIT DESIGNATION MODAL ════════════════════════════════════════════ */}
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
                <div className="page-title"><h4>Edit Designation</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white"
                  style={MODAL_CLOSE_BTN_STYLE}
                  onClick={closeEditModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true" style={{ lineHeight: 1, display: "block", marginTop: -1 }}>×</span>
                </button>
              </div>
              <form onSubmit={handleEditSubmit} noValidate>
                <div className="modal-body">
                  {editLoading && (
                    <div className="text-center py-2 mb-2">
                      <span className="spinner-border spinner-border-sm text-primary me-2" />
                      <span className="text-muted small">Loading latest designation details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="mb-3">
                    <label className="form-label">
                      Designation Name <span className="text-danger ms-1">*</span>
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
                    <label className="form-label">Description <span className="text-muted">(optional)</span></label>
                    <textarea
                      className="form-control"
                      rows={2}
                      value={editForm.description}
                      onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    />
                  </div>
                  <div className="mb-1">
                    <label className="form-label">Status</label>
                    <select
                      className="form-select"
                      value={editForm.isActive ? "ACTIVE" : "INACTIVE"}
                      onChange={(e) => setEditForm({ ...editForm, isActive: e.target.value === "ACTIVE" })}
                    >
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                    </select>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn me-2 btn-secondary"
                    onClick={closeEditModal}
                    disabled={editing}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={editing || editLoading}
                  >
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
    </div>
  );
};

export default Designation;
