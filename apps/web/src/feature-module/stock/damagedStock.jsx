import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";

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

const DamagedStock = () => {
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
              <select className="form-select form-select-sm" style={{ width: 180 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">All Statuses</option>
                <option value="OPEN">Open</option>
                <option value="HOLD">Hold for Inspection</option>
                <option value="REPAIRED">Repaired</option>
                <option value="RESTORED">Restored</option>
                <option value="WRITTEN_OFF">Written Off</option>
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
                          <span className={`badge ${d.resolutionStatus === "RESTORED" ? "bg-success" : d.resolutionStatus === "WRITTEN_OFF" ? "bg-dark" : "bg-danger"}`}>
                            {String(d.resolutionStatus).replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end">
                          {d.remainingQty > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary"
                              onClick={() => {
                                setResolving(d);
                                setResolveForm({ action: "RESTORE_TO_SELLABLE", quantity: d.remainingQty, remarks: "" });
                              }}
                            >
                              Resolve
                            </button>
                          )}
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
    </div>
  );
};

export default DamagedStock;
