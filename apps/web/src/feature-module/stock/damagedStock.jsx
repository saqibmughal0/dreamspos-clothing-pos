import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { isSuperAdminUser } from "../../core/utils/rbac";

const DAMAGE_REASONS = [
  "Fabric Damage",
  "Torn Product",
  "Stain / Marks",
  "Transport Damage",
  "Manufacturing Defect",
  "Water Damage",
  "Handling Damage",
  "Other",
];

const DAMAGE_STATUS_OPTIONS = [
  { value: "OPEN", label: "Open" },
  { value: "HOLD", label: "Hold for Inspection" },
  { value: "REPAIRED", label: "Repaired" },
  { value: "RESTORED", label: "Restored" },
  { value: "RETURNED_TO_SUPPLIER", label: "Returned to Supplier" },
  { value: "WRITTEN_OFF", label: "Written Off" },
];

const FINALIZED_STATUSES = new Set(["RETURNED_TO_SUPPLIER", "WRITTEN_OFF", "RESTORED", "REVERSED"]);

const DamagedStock = () => {
  const isSuperAdmin = isSuperAdminUser();
  const [summary, setSummary] = useState({ totalRecords: 0, openDamagedQty: 0 });
  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [whFilter, setWhFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Report Damage Modal
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportForm, setReportForm] = useState({
    warehouseId: "",
    productId: "",
    quantity: 1,
    source: "WAREHOUSE",
    reason: "Fabric Damage",
    description: "",
  });
  const [submitting, setSubmitting] = useState(false);

  // Resolve Damage Modal
  const [resolving, setResolving] = useState(null);
  const [resolveForm, setResolveForm] = useState({ action: "RESTORE_TO_SELLABLE", quantity: 1, remarks: "" });

  // View Details Modal
  const [viewing, setViewing] = useState(null);

  // Super Admin Edit Modal
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({
    reason: "Fabric Damage",
    resolutionStatus: "OPEN",
    description: "",
    correctionReason: "",
  });

  // Super Admin Delete / Reverse Modal
  const [deleting, setDeleting] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (whFilter) params.warehouseId = whFilter;
      if (statusFilter !== "ALL") params.status = statusFilter;

      const [dRes, wRes, pRes] = await Promise.all([
        apiClient.get("/inventory/damaged", { params }),
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/products", { params: { limit: 100 } }),
      ]);
      setSummary(dRes.data?.data?.summary || { totalRecords: 0, openDamagedQty: 0 });
      setItems(dRes.data?.data?.items || []);
      setWarehouses(wRes.data?.data?.items || []);
      setProducts(pRes.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load damaged stock records.");
    } finally {
      setLoading(false);
    }
  }, [whFilter, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleReport = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiClient.post("/inventory/damaged", {
        ...reportForm,
        quantity: Number(reportForm.quantity || 0),
      });
      setShowReportModal(false);
      setNotice("Damaged stock recorded and excluded from sellable inventory.");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to report damaged stock.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (e) => {
    e.preventDefault();
    if (!resolving || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiClient.post(`/inventory/damaged/${resolving.id}/resolve`, {
        action: resolveForm.action,
        quantity: Number(resolveForm.quantity || 0),
        remarks: resolveForm.remarks.trim() || undefined,
      });
      setResolving(null);
      setNotice("Damaged stock resolution recorded.");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to resolve damaged stock.");
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (d) => {
    setEditing(d);
    setEditForm({
      reason: d.reason || "Fabric Damage",
      resolutionStatus: String(d.resolutionStatus || "OPEN").toUpperCase(),
      description: d.description || "",
      correctionReason: "",
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing || submitting) return;
    const isFinalized = FINALIZED_STATUSES.has(String(editing.resolutionStatus || "").toUpperCase());
    if (isFinalized && editForm.correctionReason.trim().length < 3) {
      setError("Please enter a correction reason (at least 3 characters) to modify a finalized record.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await apiClient.put(`/inventory/damaged/${editing.id}`, {
        reason: editForm.reason,
        resolutionStatus: editForm.resolutionStatus,
        description: editForm.description,
        correctionReason: editForm.correctionReason.trim() || undefined,
      });
      setEditing(null);
      setNotice(res.data?.message || `Damaged stock ${editing.damageNumber} updated.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update damaged stock.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (e) => {
    e.preventDefault();
    if (!deleting || submitting) return;
    const isFinalized = FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase());
    if (isFinalized && deleteReason.trim().length < 3) {
      setError("A mandatory reversal reason (at least 3 characters) is required for finalized records.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await apiClient.delete(`/inventory/damaged/${deleting.id}`, {
        data: { reason: deleteReason.trim() || undefined },
      });
      setDeleting(null);
      setDeleteReason("");
      setNotice(res.data?.message || `Damaged stock ${deleting.damageNumber} reversed.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to reverse damaged stock.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Damaged Stock</h4>
            <h6>Track damaged articles separately from sellable stock and process repairs, restorations, or write-offs</h6>
          </div>
          <div className="page-btn">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setReportForm({
                  warehouseId: warehouses[0]?.id || "",
                  productId: "",
                  quantity: 1,
                  source: "WAREHOUSE",
                  reason: "Fabric Damage",
                  description: "",
                });
                setShowReportModal(true);
              }}
            >
              <i className="ti ti-alert-triangle me-1" /> Report Damaged Stock
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {notice && <div className="alert alert-success py-2 fs-13">{notice}</div>}

        <div className="row g-3 mb-3">
          <div className="col-md-3 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Total Damage Records</div>
              <h4 className="fw-bold mb-0">{summary.totalRecords || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-3 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Open Damaged Qty</div>
              <h4 className="fw-bold text-danger mb-0">{summary.openDamagedQty || 0}</h4>
            </div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 justify-content-between align-items-center">
            <div className="d-flex gap-2">
              <select className="form-select form-select-sm" style={{ width: 190 }} value={whFilter} onChange={(e) => setWhFilter(e.target.value)}>
                <option value="">All Warehouses</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 185 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">All Statuses</option>
                <option value="OPEN">Open</option>
                <option value="HOLD">Hold for Inspection</option>
                <option value="REPAIRED">Repaired</option>
                <option value="RESTORED">Restored</option>
                <option value="RETURNED_TO_SUPPLIER">Returned to Supplier</option>
                <option value="WRITTEN_OFF">Written Off</option>
                <option value="REVERSED">Reversed</option>
              </select>
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadData}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Damage Ref</th>
                    <th>Warehouse</th>
                    <th>Article Code</th>
                    <th>Product</th>
                    <th>Source</th>
                    <th>Reason</th>
                    <th className="text-end">Total</th>
                    <th className="text-end">Remaining</th>
                    <th>Status</th>
                    <th className="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">Loading damaged stock...</td></tr>
                  ) : items.length === 0 ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">No damaged stock records found.</td></tr>
                  ) : (
                    items.map((d) => (
                      <tr key={d.id}>
                        <td className="fw-semibold">{d.damageNumber}</td>
                        <td>{d.warehouseName}</td>
                        <td>{d.articleCode || "—"}</td>
                        <td>{d.productName}</td>
                        <td>{String(d.source).replace(/_/g, " ")}</td>
                        <td>{d.reason}</td>
                        <td className="text-end">{d.quantity}</td>
                        <td className="text-end fw-bold text-danger">{d.remainingQty}</td>
                        <td>
                          <span className={`badge ${d.resolutionStatus === "RESTORED" ? "bg-success" : d.resolutionStatus === "WRITTEN_OFF" || d.resolutionStatus === "REVERSED" ? "bg-dark" : d.resolutionStatus === "RETURNED_TO_SUPPLIER" ? "bg-warning text-dark" : "bg-danger"}`}>
                            {String(d.resolutionStatus).replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end text-nowrap">
                          <div className="d-inline-flex align-items-center gap-1">
                            {d.remainingQty > 0 && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                title="Resolve Damaged Stock"
                                onClick={() => {
                                  setResolving(d);
                                  setResolveForm({ action: "RESTORE_TO_SELLABLE", quantity: d.remainingQty, remarks: "" });
                                }}
                              >
                                Resolve
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              title="View Details"
                              onClick={() => setViewing(d)}
                            >
                              <i className="ti ti-eye" />
                            </button>
                            {isSuperAdmin && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary"
                                  title="Edit / Correct Damaged Stock (Super Admin)"
                                  onClick={() => openEditModal(d)}
                                >
                                  <i className="ti ti-edit" />
                                </button>
                                {String(d.resolutionStatus || "").toUpperCase() !== "REVERSED" && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    title="Delete / Reverse Damaged Stock (Super Admin)"
                                    onClick={() => {
                                      setDeleteReason("");
                                      setDeleting(d);
                                    }}
                                  >
                                    <i className="ti ti-trash" />
                                  </button>
                                )}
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
      </div>
      <CommonFooter />

      {/* Report Damage Modal */}
      {showReportModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Report Damaged Stock</h5>
                <button type="button" className="btn-close" onClick={() => setShowReportModal(false)} />
              </div>
              <form onSubmit={handleReport}>
                <div className="modal-body">
                  <div className="mb-3">
                    <label className="form-label fw-medium">Warehouse *</label>
                    <select className="form-select" value={reportForm.warehouseId} onChange={(e) => setReportForm({ ...reportForm, warehouseId: e.target.value })} required>
                      <option value="">Select Warehouse</option>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-medium">Article / Product *</label>
                    <select className="form-select" value={reportForm.productId} onChange={(e) => setReportForm({ ...reportForm, productId: e.target.value })} required>
                      <option value="">Select Article</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.articleCode ? `${p.articleCode} — ` : ""}{p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="row g-2 mb-3">
                    <div className="col-6">
                      <label className="form-label fw-medium">Damaged Qty *</label>
                      <input type="number" min="1" className="form-control" value={reportForm.quantity} onChange={(e) => setReportForm({ ...reportForm, quantity: e.target.value })} required />
                    </div>
                    <div className="col-6">
                      <label className="form-label fw-medium">Reason *</label>
                      <select className="form-select" value={reportForm.reason} onChange={(e) => setReportForm({ ...reportForm, reason: e.target.value })}>
                        {DAMAGE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="mb-0">
                    <label className="form-label fw-medium">Description</label>
                    <textarea rows={2} className="form-control" value={reportForm.description} onChange={(e) => setReportForm({ ...reportForm, description: e.target.value })} />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowReportModal(false)}>Cancel</button>
                  <button type="submit" className="btn btn-danger" disabled={submitting}>
                    {submitting ? "Saving..." : "Record Damaged Stock"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Damage Modal */}
      {resolving && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Resolve Damaged Stock — {resolving.damageNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setResolving(null)} />
              </div>
              <form onSubmit={handleResolve}>
                <div className="modal-body">
                  <div className="mb-3">
                    <label className="form-label fw-medium">Resolution Action</label>
                    <select className="form-select" value={resolveForm.action} onChange={(e) => setResolveForm({ ...resolveForm, action: e.target.value })}>
                      <option value="HOLD_FOR_INSPECTION">Hold for Inspection</option>
                      <option value="REPAIR">Mark Repaired</option>
                      <option value="RESTORE_TO_SELLABLE">Restore to Sellable Stock</option>
                      <option value="RETURN_TO_SUPPLIER">Return to Supplier</option>
                      <option value="WRITE_OFF">Authorized Write-Off</option>
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-medium">Quantity (Max {resolving.remainingQty})</label>
                    <input type="number" min="1" max={resolving.remainingQty} className="form-control" value={resolveForm.quantity} onChange={(e) => setResolveForm({ ...resolveForm, quantity: e.target.value })} required />
                  </div>
                  <div className="mb-0">
                    <label className="form-label fw-medium">Remarks</label>
                    <textarea rows={2} className="form-control" value={resolveForm.remarks} onChange={(e) => setResolveForm({ ...resolveForm, remarks: e.target.value })} />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setResolving(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? "Processing..." : "Confirm Resolution"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* View Damaged Stock Details Modal */}
      {viewing && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Damaged Stock Details — {viewing.damageNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setViewing(null)} />
              </div>
              <div className="modal-body fs-13">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th style={{ width: "40%" }}>Damage Reference</th><td className="fw-semibold">{viewing.damageNumber}</td></tr>
                    <tr><th>Warehouse</th><td>{viewing.warehouseName || "—"}</td></tr>
                    <tr><th>Article Code</th><td>{viewing.articleCode || "—"}</td></tr>
                    <tr><th>Product</th><td>{viewing.productName || "—"}</td></tr>
                    <tr><th>Source</th><td>{String(viewing.source || "").replace(/_/g, " ")}</td></tr>
                    <tr><th>Damage Reason</th><td>{viewing.reason || "—"}</td></tr>
                    <tr><th>Total Damaged Qty</th><td className="fw-bold">{viewing.quantity}</td></tr>
                    <tr><th>Remaining Damaged Qty</th><td className="fw-bold text-danger">{viewing.remainingQty}</td></tr>
                    <tr><th>Current Status</th><td><span className="badge bg-secondary">{String(viewing.resolutionStatus || "").replace(/_/g, " ")}</span></td></tr>
                    <tr><th>Notes / Description</th><td>{viewing.description || "—"}</td></tr>
                    <tr><th>Recorded On</th><td>{viewing.createdAt ? new Date(viewing.createdAt).toLocaleString("en-PK") : "—"}</td></tr>
                    {viewing.resolvedAt && (
                      <tr><th>Resolved On</th><td>{new Date(viewing.resolvedAt).toLocaleString("en-PK")}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewing(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Edit / Correct Damaged Stock Modal */}
      {isSuperAdmin && editing && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  <i className="ti ti-edit me-2 text-primary" />
                  Edit / Correct Damaged Stock — {editing.damageNumber}
                </h5>
                <button type="button" className="btn-close" onClick={() => setEditing(null)} />
              </div>
              <form onSubmit={handleSaveEdit}>
                <div className="modal-body fs-13">
                  <div className="row g-2 mb-3 p-2 bg-light border rounded">
                    <div className="col-md-4"><small className="text-muted d-block">Warehouse</small><strong>{editing.warehouseName}</strong></div>
                    <div className="col-md-4"><small className="text-muted d-block">Product / Article</small><strong>{editing.articleCode ? `${editing.articleCode} — ` : ""}{editing.productName}</strong></div>
                    <div className="col-md-4"><small className="text-muted d-block">Total / Remaining Qty</small><strong>{editing.quantity} Total / <span className="text-danger">{editing.remainingQty} Remaining</span></strong></div>
                  </div>

                  {FINALIZED_STATUSES.has(String(editing.resolutionStatus || "").toUpperCase()) &&
                    ["OPEN", "HOLD", "REPAIRED"].includes(editForm.resolutionStatus) && (
                      <div className="alert alert-warning py-2 fs-12 mb-3">
                        <strong>Safe Resolution Reversal:</strong> Changing status from{" "}
                        <strong>{String(editing.resolutionStatus).replace(/_/g, " ")}</strong> to{" "}
                        <strong>{editForm.resolutionStatus.replace(/_/g, " ")}</strong> will restore{" "}
                        <strong>{editing.quantity}</strong> unit(s) back to Remaining Damaged Qty
                        {String(editing.resolutionStatus).toUpperCase() === "RESTORED"
                          ? " and deduct them from sellable inventory."
                          : " without adding them to sellable inventory."}
                      </div>
                    )}

                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Damage Reason *</label>
                      <select
                        className="form-select"
                        value={editForm.reason}
                        onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })}
                      >
                        {!DAMAGE_REASONS.includes(editForm.reason) && (
                          <option value={editForm.reason}>{editForm.reason}</option>
                        )}
                        {DAMAGE_REASONS.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Resolution Status *</label>
                      <select
                        className="form-select"
                        value={editForm.resolutionStatus}
                        onChange={(e) => setEditForm({ ...editForm, resolutionStatus: e.target.value })}
                      >
                        {DAMAGE_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-medium">Notes / Resolution Details</label>
                    <textarea
                      rows={2}
                      className="form-control"
                      value={editForm.description}
                      onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    />
                  </div>

                  <div className="mb-0">
                    <label className="form-label fw-medium">
                      Correction Reason {FINALIZED_STATUSES.has(String(editing.resolutionStatus || "").toUpperCase()) ? "*" : "(Optional)"}
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. Accidentally marked Returned to Supplier — stock is still in store"
                      value={editForm.correctionReason}
                      onChange={(e) => setEditForm({ ...editForm, correctionReason: e.target.value })}
                      required={FINALIZED_STATUSES.has(String(editing.resolutionStatus || "").toUpperCase())}
                      minLength={FINALIZED_STATUSES.has(String(editing.resolutionStatus || "").toUpperCase()) ? 3 : undefined}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(null)} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                    {submitting ? "Saving Correction..." : "Save Correction"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Delete / Reverse Confirmation Modal */}
      {isSuperAdmin && deleting && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">
                  <i className="ti ti-trash me-2" />
                  {FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase())
                    ? `Reverse Resolution — ${deleting.damageNumber}`
                    : `Reverse Damaged Stock — ${deleting.damageNumber}`}
                </h5>
                <button type="button" className="btn-close" onClick={() => setDeleting(null)} />
              </div>
              <form onSubmit={handleConfirmDelete}>
                <div className="modal-body fs-13">
                  <div className="p-2 bg-light border rounded mb-3">
                    <div><strong>Damage Ref:</strong> {deleting.damageNumber}</div>
                    <div><strong>Product:</strong> {deleting.articleCode ? `${deleting.articleCode} — ` : ""}{deleting.productName}</div>
                    <div><strong>Warehouse:</strong> {deleting.warehouseName}</div>
                    <div><strong>Damaged Qty:</strong> {deleting.quantity} (Remaining: {deleting.remainingQty})</div>
                    <div><strong>Current Status:</strong> {String(deleting.resolutionStatus).replace(/_/g, " ")}</div>
                  </div>

                  {FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase()) ? (
                    <div className="alert alert-warning py-2 fs-12 mb-3">
                      <strong>Controlled Resolution Reversal:</strong> This will reverse{" "}
                      <strong>{String(deleting.resolutionStatus).replace(/_/g, " ")}</strong> and restore{" "}
                      <strong>{deleting.quantity}</strong> unit(s) back to <strong>OPEN</strong> damaged stock
                      {String(deleting.resolutionStatus).toUpperCase() === "RESTORED"
                        ? " (deducting them from sellable stock)."
                        : " without adding them to sellable stock."}{" "}
                      Historical inventory movements are preserved for audit integrity.
                    </div>
                  ) : (
                    <div className="alert alert-info py-2 fs-12 mb-3">
                      <strong>Safe Damage Reversal:</strong> This will reverse the open damage entry, restore{" "}
                      <strong>{deleting.remainingQty}</strong> unit(s) back to sellable stock, and mark this record as{" "}
                      <strong>REVERSED</strong> while preserving movement audit history.
                    </div>
                  )}

                  <label className="form-label fw-medium">
                    Reversal Reason {FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase()) ? "*" : "(Optional)"}
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter reason (min 3 characters)"
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    required={FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase())}
                    minLength={FINALIZED_STATUSES.has(String(deleting.resolutionStatus || "").toUpperCase()) ? 3 : undefined}
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleting(null)} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={submitting}>
                    {submitting ? "Reversing..." : "Confirm Reversal"}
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

export default DamagedStock;
