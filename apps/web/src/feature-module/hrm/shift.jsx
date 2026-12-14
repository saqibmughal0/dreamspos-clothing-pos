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
  exportShiftsToPdf,
  exportShiftsToExcel,
} from "../../core/utils/productExport";

const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "An unexpected error occurred.";
}

function mapShiftRow(s) {
  return {
    id: s.id,
    key: s.id,
    shiftname: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    time: `${s.startTime} - ${s.endTime}`,
    breakMinutes: Number(s.breakMinutes ?? 0),
    breakTime: `${Number(s.breakMinutes ?? 0)} mins`,
    createdon: s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK") : "—",
    createdAt: s.createdAt,
    isActive: s.isActive !== false,
    status: s.isActive !== false ? "Active" : "Inactive",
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

const Shift = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ name: "", startTime: "09:00", endTime: "18:00", breakMinutes: "30" });
  const [submitting, setSubmitting] = useState(false);
  const isFetchingRef = useRef(false);

  // Edit Shift modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    startTime: "09:00",
    endTime: "18:00",
    breakMinutes: "0",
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

  const fetchShifts = useCallback(async (opts = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const isRefresh = opts.refresh === true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    if (!opts.keepNotice) setNotice({ type: "", msg: "" });

    try {
      const res = await apiClient.get("/hrm/shifts");
      const items = res.data?.data?.items || [];
      setDataSource(items.map(mapShiftRow));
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
    fetchShifts();
  }, [fetchShifts]);

  const handleRefresh = () => fetchShifts({ refresh: true });

  // ── exports ────────────────────────────────────────────────────────────────
  const fetchShiftsForExport = async () => {
    const res = await apiClient.get("/hrm/shifts");
    return (res.data?.data?.items || []).map(mapShiftRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchShiftsForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No shift records available to export." });
        return;
      }
      exportShiftsToPdf(rows);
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
      const rows = await fetchShiftsForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No shift records available to export." });
        return;
      }
      exportShiftsToExcel(rows);
    } catch (err) {
      setNotice({ type: "danger", msg: `Excel export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  // ── add shift ──────────────────────────────────────────────────────────────
  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await apiClient.post("/hrm/shifts", {
        name: form.name.trim(),
        startTime: form.startTime,
        endTime: form.endTime,
        breakMinutes: Number(form.breakMinutes || 0),
      });
      setForm({ name: "", startTime: "09:00", endTime: "18:00", breakMinutes: "30" });
      document.querySelector("#add-shift .btn-close")?.click();
      await fetchShifts({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Shift added successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  // ── edit shift ─────────────────────────────────────────────────────────────
  const openEditModal = async (record) => {
    setEditTarget(record);
    setEditError("");
    setEditLoading(true);
    setEditForm({
      name: record.shiftname || "",
      startTime: record.startTime || "09:00",
      endTime: record.endTime || "18:00",
      breakMinutes: String(record.breakMinutes ?? 0),
      isActive: record.isActive !== false,
    });

    try {
      const res = await apiClient.get(`/hrm/shifts/${record.id}`);
      const s = res.data?.data;
      if (s) {
        setEditTarget(s);
        setEditForm({
          name: s.name || "",
          startTime: s.startTime || "09:00",
          endTime: s.endTime || "18:00",
          breakMinutes: String(s.breakMinutes ?? 0),
          isActive: s.isActive !== false,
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
      setEditError("Shift name is required.");
      return;
    }
    const sTime = editForm.startTime.trim();
    const eTime = editForm.endTime.trim();
    if (!TIME_24H_RE.test(sTime) || !TIME_24H_RE.test(eTime)) {
      setEditError("Start time and end time must be valid HH:mm values.");
      return;
    }
    if (sTime === eTime) {
      setEditError("Start time and end time cannot be identical.");
      return;
    }
    const brk = editForm.breakMinutes !== "" ? Number(editForm.breakMinutes) : 0;
    if (!Number.isFinite(brk) || !Number.isInteger(brk) || brk < 0 || brk > 720) {
      setEditError("Break duration must be a whole number between 0 and 720 minutes.");
      return;
    }

    setEditing(true);
    setEditError("");
    try {
      await apiClient.put(`/hrm/shifts/${editTarget.id}`, {
        name: trimmedName,
        startTime: sTime,
        endTime: eTime,
        breakMinutes: brk,
        isActive: Boolean(editForm.isActive),
      });
      setEditTarget(null);
      await fetchShifts({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Shift "${trimmedName}" updated successfully.` });
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditing(false);
    }
  };

  // ── delete shift ───────────────────────────────────────────────────────────
  const handleDelete = async (id) => {
    try {
      await apiClient.delete(`/hrm/shifts/${id}`);
      await fetchShifts({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Shift deleted successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    }
  };

  const columns = [
    {
      title: "Shift Name",
      dataIndex: "shiftname",
      sorter: (a, b) => (a.shiftname || "").localeCompare(b.shiftname || ""),
    },
    {
      title: "Timing",
      dataIndex: "time",
      sorter: (a, b) => (a.startTime || "").localeCompare(b.startTime || ""),
    },
    {
      title: "Break",
      dataIndex: "breakTime",
      sorter: (a, b) => (a.breakMinutes ?? 0) - (b.breakMinutes ?? 0),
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
                title="Edit Shift"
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
                title="Delete Shift"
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
              <h4>Shifts</h4>
              <h6>Manage employee work shifts</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-shift">
              <i className="ti ti-circle-plus me-1"></i> Add Shift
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
              {!loading && !error && dataSource.length === 0 && <div className="text-center py-5 text-muted">No shifts found.</div>}
              <div className={loading || error || dataSource.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={dataSource} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ══ ADD SHIFT MODAL ═══════════════════════════════════════════════════ */}
      <div className="modal fade" id="add-shift">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Shift</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                <div className="mb-3">
                  <label className="form-label">Shift Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" placeholder="e.g., Morning Shift" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Start Time</label>
                    <input type="time" className="form-control" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} required />
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">End Time</label>
                    <input type="time" className="form-control" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} required />
                  </div>
                </div>
                <div className="mb-3">
                  <label className="form-label">Break (minutes)</label>
                  <input type="number" min="0" className="form-control" value={form.breakMinutes} onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Shift"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ══ EDIT SHIFT MODAL ══════════════════════════════════════════════════ */}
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
                <div className="page-title"><h4>Edit Shift</h4></div>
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
                      <span className="text-muted small">Loading latest shift details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="mb-3">
                    <label className="form-label">
                      Shift Name <span className="text-danger ms-1">*</span>
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="row">
                    <div className="col-6 mb-3">
                      <label className="form-label">
                        Start Time <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="time"
                        className="form-control"
                        value={editForm.startTime}
                        onChange={(e) => setEditForm({ ...editForm, startTime: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-6 mb-3">
                      <label className="form-label">
                        End Time <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="time"
                        className="form-control"
                        value={editForm.endTime}
                        onChange={(e) => setEditForm({ ...editForm, endTime: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                  <div className="row">
                    <div className="col-6 mb-1">
                      <label className="form-label">Break Duration (minutes)</label>
                      <input
                        type="number"
                        min="0"
                        max="720"
                        step="1"
                        className="form-control"
                        value={editForm.breakMinutes}
                        onChange={(e) => setEditForm({ ...editForm, breakMinutes: e.target.value })}
                      />
                    </div>
                    <div className="col-6 mb-1">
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

export default Shift;
