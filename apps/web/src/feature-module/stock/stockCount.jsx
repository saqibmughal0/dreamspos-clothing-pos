import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";

const StockCount = () => {
  const [counts, setCounts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    warehouseId: "",
    countType: "SELECTED",
    notes: "",
    items: [{ productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [cRes, wRes, pRes] = await Promise.all([
        apiClient.get("/inventory/counts"),
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/products", { params: { limit: 100 } }),
      ]);
      setCounts(cRes.data?.data?.items || []);
      setWarehouses(wRes.data?.data?.items || []);
      setProducts(pRes.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load stock audits.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateCount = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiClient.post("/inventory/counts", {
        warehouseId: form.warehouseId,
        countType: form.countType,
        notes: form.notes.trim() || undefined,
        items: form.items
          .filter((i) => i.productId)
          .map((i) => ({
            productId: i.productId,
            physicalQty: Number(i.physicalQty || 0),
            remarks: i.remarks || undefined,
          })),
      });
      setShowModal(false);
      setNotice("Physical stock count saved as Draft (no inventory modified yet).");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create stock count.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAction = async (id, action) => {
    setError("");
    try {
      await apiClient.post(`/inventory/counts/${id}/${action}`, {});
      setNotice(
        action === "approve"
          ? "Stock audit approved and variance posted through Stock Adjustment."
          : action === "submit"
            ? "Stock audit submitted for manager approval."
            : "Stock audit rejected."
      );
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || `Failed to ${action} stock audit.`);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Stock Count / Audit</h4>
            <h6>Perform physical counts, track shortages/excesses, and post approved adjustments cleanly</h6>
          </div>
          <div className="page-btn">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setForm({
                  warehouseId: warehouses[0]?.id || "",
                  countType: "SELECTED",
                  notes: "",
                  items: [{ productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
                });
                setShowModal(true);
              }}
            >
              <i className="ti ti-clipboard-check me-1" /> New Stock Count
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {notice && <div className="alert alert-success py-2 fs-13">{notice}</div>}

        <div className="card">
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Audit Ref</th>
                    <th>Date</th>
                    <th>Warehouse</th>
                    <th>Count Type</th>
                    <th className="text-end">Articles</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={7} className="text-center py-4 text-muted">Loading stock counts...</td></tr>
                  ) : counts.length === 0 ? (
                    <tr><td colSpan={7} className="text-center py-4 text-muted">No physical stock counts recorded yet.</td></tr>
                  ) : (
                    counts.map((c) => (
                      <tr key={c.id}>
                        <td className="fw-semibold">{c.auditNumber}</td>
                        <td>{c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "—"}</td>
                        <td>{c.warehouseName}</td>
                        <td>{c.countType}</td>
                        <td className="text-end">{c.items?.length || 0}</td>
                        <td>
                          <span className={`badge ${c.status === "ADJUSTMENT_POSTED" || c.status === "COMPLETED" ? "bg-success" : c.status === "REJECTED" ? "bg-danger" : c.status === "SUBMITTED" ? "bg-warning text-dark" : "bg-secondary"}`}>
                            {String(c.status).replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end">
                          <div className="d-inline-flex gap-1">
                            {c.status === "DRAFT" && (
                              <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => handleAction(c.id, "submit")}>
                                Submit
                              </button>
                            )}
                            {["DRAFT", "SUBMITTED"].includes(c.status) && (
                              <>
                                <button type="button" className="btn btn-sm btn-success" onClick={() => handleAction(c.id, "approve")}>
                                  Approve &amp; Post
                                </button>
                                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleAction(c.id, "reject")}>
                                  Reject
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
      </div>
      <CommonFooter />

      {showModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">New Physical Stock Count / Audit</h5>
                <button type="button" className="btn-close" onClick={() => setShowModal(false)} />
              </div>
              <form onSubmit={handleCreateCount}>
                <div className="modal-body">
                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Warehouse *</label>
                      <select
                        className="form-select"
                        value={form.warehouseId}
                        onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}
                        required
                      >
                        <option value="">Select Warehouse</option>
                        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Count Type</label>
                      <select
                        className="form-select"
                        value={form.countType}
                        onChange={(e) => setForm({ ...form, countType: e.target.value })}
                      >
                        <option value="SELECTED">Selected Articles</option>
                        <option value="FULL">Full Warehouse Count</option>
                        <option value="BRANCH">Branch Stock Count</option>
                        <option value="CYCLE">Cycle Count</option>
                      </select>
                    </div>
                  </div>
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <label className="form-label fw-medium mb-0">Counted Articles</label>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      onClick={() =>
                        setForm({
                          ...form,
                          items: [...form.items, { productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
                        })
                      }
                    >
                      + Add Row
                    </button>
                  </div>
                  {form.items.map((it, idx) => (
                    <div key={idx} className="row g-2 mb-2 align-items-center">
                      <div className="col-5">
                        <select
                          className="form-select form-select-sm"
                          value={it.productId}
                          onChange={(e) => {
                            const prod = products.find((p) => p.id === e.target.value);
                            const next = [...form.items];
                            next[idx] = {
                              ...next[idx],
                              productId: e.target.value,
                              systemQty: prod ? Number(prod.stockQuantity || 0) : 0,
                              physicalQty: prod ? Number(prod.stockQuantity || 0) : 0,
                            };
                            setForm({ ...form, items: next });
                          }}
                          required
                        >
                          <option value="">Select Article</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.articleCode ? `${p.articleCode} — ` : ""}{p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-2">
                        <input
                          type="number"
                          min="0"
                          className="form-control form-control-sm"
                          placeholder="Physical"
                          value={it.physicalQty}
                          onChange={(e) => {
                            const next = [...form.items];
                            next[idx] = { ...next[idx], physicalQty: e.target.value };
                            setForm({ ...form, items: next });
                          }}
                          required
                        />
                      </div>
                      <div className="col-4">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Remarks"
                          value={it.remarks}
                          onChange={(e) => {
                            const next = [...form.items];
                            next[idx] = { ...next[idx], remarks: e.target.value };
                            setForm({ ...form, items: next });
                          }}
                        />
                      </div>
                      <div className="col-1">
                        {form.items.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <textarea
                    rows={2}
                    className="form-control mt-2"
                    placeholder="Audit notes"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? "Saving..." : "Save Draft Count"}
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

export default StockCount;
