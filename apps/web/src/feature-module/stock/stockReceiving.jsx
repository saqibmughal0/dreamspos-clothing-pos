import React, { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";

const STATUS_BADGE = {
  DRAFT: "bg-secondary",
  DISPATCHED: "bg-info",
  IN_TRANSIT: "bg-primary",
  PARTIALLY_RECEIVED: "bg-warning text-dark",
  RECEIVING_DISCREPANCY: "bg-danger",
  COMPLETED: "bg-success",
  CANCELLED: "bg-dark",
};

const StockReceiving = () => {
  const [searchParams] = useSearchParams();
  const [transfers, setTransfers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [fromWhFilter, setFromWhFilter] = useState("");
  const [toWhFilter, setToWhFilter] = useState("");
  const [search, setSearch] = useState("");

  // Receiving modal state
  const [receivingTransfer, setReceivingTransfer] = useState(null);
  const [receiveLines, setReceiveLines] = useState([]);
  const [receiveNotes, setReceiveNotes] = useState("");
  const [submittingReceive, setSubmittingReceive] = useState(false);

  // Discrepancy resolution modal state
  const [resolvingTransfer, setResolvingTransfer] = useState(null);
  const [resolutionType, setResolutionType] = useState("RETURNED_TO_SOURCE");
  const [resolutionRemarks, setResolutionRemarks] = useState("");
  const [submittingResolve, setSubmittingResolve] = useState(false);

  // New Dispatch / Draft Transfer modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newForm, setNewForm] = useState({
    fromWarehouseId: "",
    toWarehouseId: "",
    notes: "",
    dispatchImmediately: true,
    items: [{ productId: "", quantity: 1 }],
  });
  const [submittingNew, setSubmittingNew] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
      if (fromWhFilter) params.fromWarehouseId = fromWhFilter;
      if (toWhFilter) params.toWarehouseId = toWhFilter;
      if (search.trim()) params.search = search.trim();

      const [rcvRes, whRes, prodRes] = await Promise.all([
        apiClient.get("/inventory/receiving", { params }),
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/products", { params: { limit: 100 } }),
      ]);
      const list = rcvRes.data?.data?.items || [];
      setTransfers(list);
      setWarehouses(whRes.data?.data?.items || []);
      setProducts(prodRes.data?.data?.items || []);

      const targetId = searchParams.get("transferId");
      if (targetId) {
        const match = list.find((t) => t.id === targetId && t.pendingQty > 0);
        if (match) openReceiveModal(match);
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load stock receiving records.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, fromWhFilter, toWhFilter, search, searchParams]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openReceiveModal = (tr) => {
    setReceivingTransfer(tr);
    setReceiveNotes("");
    setError("");
    setReceiveLines(
      (tr.items || [])
        .filter((it) => it.pendingQty > 0)
        .map((it) => ({
          transferItemId: it.id,
          articleCode: it.articleCode,
          productName: it.productName,
          sku: it.sku,
          dispatchedQty: it.dispatchedQty,
          prevReceivedQty: it.receivedTotalQty,
          pendingQty: it.pendingQty,
          actualReceivedQty: it.pendingQty,
          damagedQty: 0,
          damageReason: "Transport Damage",
          remarks: "",
        }))
    );
  };

  const handleConfirmReceive = async (e) => {
    e.preventDefault();
    if (!receivingTransfer || submittingReceive) return;
    setSubmittingReceive(true);
    setError("");
    try {
      await apiClient.post(`/inventory/transfers/${receivingTransfer.id}/receive`, {
        notes: receiveNotes.trim() || undefined,
        items: receiveLines.map((l) => ({
          transferItemId: l.transferItemId,
          actualReceivedQty: Number(l.actualReceivedQty || 0),
          damagedQty: Number(l.damagedQty || 0),
          damageReason: l.damageReason,
          remarks: l.remarks || undefined,
        })),
      });
      setNotice(`Stock receipt recorded for transfer ${receivingTransfer.transferNumber}.`);
      setReceivingTransfer(null);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to record stock receipt.");
    } finally {
      setSubmittingReceive(false);
    }
  };

  const handleDispatchDraft = async (tr) => {
    setError("");
    try {
      await apiClient.post(`/inventory/transfers/${tr.id}/dispatch`);
      setNotice(`Transfer ${tr.transferNumber} dispatched and is now In Transit.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to dispatch draft transfer.");
    }
  };

  const handleResolveDiscrepancy = async (e) => {
    e.preventDefault();
    if (!resolvingTransfer || submittingResolve) return;
    setSubmittingResolve(true);
    setError("");
    try {
      await apiClient.post(`/inventory/transfers/${resolvingTransfer.id}/resolve-discrepancy`, {
        resolutionType,
        remarks: resolutionRemarks.trim(),
      });
      setNotice(`Discrepancy resolved for ${resolvingTransfer.transferNumber}.`);
      setResolvingTransfer(null);
      setResolutionRemarks("");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to resolve discrepancy.");
    } finally {
      setSubmittingResolve(false);
    }
  };

  const handleCreateTransfer = async (e) => {
    e.preventDefault();
    if (submittingNew) return;
    setSubmittingNew(true);
    setError("");
    try {
      const endpoint = newForm.dispatchImmediately
        ? "/inventory/transfers/dispatch-new"
        : "/inventory/transfers/draft";
      await apiClient.post(endpoint, {
        fromWarehouseId: newForm.fromWarehouseId,
        toWarehouseId: newForm.toWarehouseId,
        notes: newForm.notes.trim() || undefined,
        items: newForm.items
          .filter((i) => i.productId && Number(i.quantity) > 0)
          .map((i) => ({ productId: i.productId, quantity: Number(i.quantity) })),
      });
      setShowNewModal(false);
      setNotice(
        newForm.dispatchImmediately
          ? "Transfer dispatched into In-Transit stock and destination notified."
          : "Draft transfer saved (no inventory deducted)."
      );
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create transfer.");
    } finally {
      setSubmittingNew(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Stock Receiving</h4>
              <h6>Verify incoming branch shipments, record partial or damaged deliveries, and resolve discrepancies</h6>
            </div>
          </div>
          <div className="page-btn">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setNewForm({
                  fromWarehouseId: warehouses[0]?.id || "",
                  toWarehouseId: warehouses[1]?.id || "",
                  notes: "",
                  dispatchImmediately: true,
                  items: [{ productId: "", quantity: 1 }],
                });
                setShowNewModal(true);
              }}
            >
              <i className="ti ti-truck-delivery me-1" /> New Dispatch / Draft Transfer
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger py-2 fs-13">
            <i className="ti ti-alert-circle me-1" /> {error}
          </div>
        )}
        {notice && (
          <div className="alert alert-success py-2 fs-13">
            <i className="ti ti-circle-check me-1" /> {notice}
          </div>
        )}

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 align-items-center justify-content-between">
            <div className="d-flex flex-wrap gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ width: 220 }}
                placeholder="Search Transfer # / Article Code"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="form-select form-select-sm"
                style={{ width: 170 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="IN_TRANSIT">In Transit</option>
                <option value="PARTIALLY_RECEIVED">Partially Received</option>
                <option value="RECEIVING_DISCREPANCY">Receiving Discrepancy</option>
                <option value="COMPLETED">Completed</option>
              </select>
              <select
                className="form-select form-select-sm"
                style={{ width: 170 }}
                value={fromWhFilter}
                onChange={(e) => setFromWhFilter(e.target.value)}
              >
                <option value="">All Source Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <select
                className="form-select form-select-sm"
                style={{ width: 170 }}
                value={toWhFilter}
                onChange={(e) => setToWhFilter(e.target.value)}
              >
                <option value="">All Destination Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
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
                    <th>Transfer Ref</th>
                    <th>Dispatch Date</th>
                    <th>From Warehouse</th>
                    <th>To Warehouse</th>
                    <th className="text-end">Articles</th>
                    <th className="text-end">Dispatched</th>
                    <th className="text-end">Received</th>
                    <th className="text-end">Pending</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">Loading transfers...</td></tr>
                  ) : transfers.length === 0 ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">No stock receiving transfers found.</td></tr>
                  ) : (
                    transfers.map((tr) => (
                      <tr key={tr.id}>
                        <td className="fw-semibold">{tr.transferNumber}</td>
                        <td>{tr.dispatchedAt ? new Date(tr.dispatchedAt).toLocaleString() : "Draft"}</td>
                        <td>{tr.fromLocationLabel || tr.fromWarehouseName}</td>
                        <td>{tr.toLocationLabel || tr.toWarehouseName}</td>
                        <td className="text-end">{tr.totalArticles}</td>
                        <td className="text-end">{tr.dispatchedQty}</td>
                        <td className="text-end">{tr.receivedQty}</td>
                        <td className="text-end fw-bold">{tr.pendingQty}</td>
                        <td>
                          <span className={`badge ${STATUS_BADGE[tr.status] || "bg-secondary"}`}>
                            {String(tr.status).replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end">
                          <div className="d-inline-flex gap-1">
                            {tr.status === "DRAFT" && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => handleDispatchDraft(tr)}
                              >
                                Dispatch
                              </button>
                            )}
                            {["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"].includes(tr.status) && tr.pendingQty > 0 && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  onClick={() => openReceiveModal(tr)}
                                >
                                  Receive
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-danger"
                                  onClick={() => setResolvingTransfer(tr)}
                                >
                                  Resolve Missing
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

      {/* Receive Transfer Modal */}
      {receivingTransfer && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  Receive Stock — {receivingTransfer.transferNumber} ({receivingTransfer.fromWarehouseName} → {receivingTransfer.toWarehouseName})
                </h5>
                <button type="button" className="btn-close" onClick={() => setReceivingTransfer(null)} />
              </div>
              <form onSubmit={handleConfirmReceive}>
                <div className="modal-body">
                  <div className="table-responsive">
                    <table className="table table-bordered align-middle fs-13">
                      <thead className="table-light">
                        <tr>
                          <th>Sr #</th>
                          <th>Article Code</th>
                          <th>Product Name</th>
                          <th className="text-end">Dispatched</th>
                          <th className="text-end">Prev. Recv</th>
                          <th className="text-end">Pending</th>
                          <th style={{ width: 115 }}>Actual Recv</th>
                          <th style={{ width: 105 }}>Damaged</th>
                          <th className="text-end">Sellable</th>
                          <th className="text-end">Missing</th>
                          <th>Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receiveLines.map((line, idx) => {
                          const actual = Number(line.actualReceivedQty || 0);
                          const dmg = Number(line.damagedQty || 0);
                          const sellable = Math.max(0, actual - dmg);
                          const missing = Math.max(0, line.pendingQty - actual);
                          return (
                            <tr key={line.transferItemId}>
                              <td>{idx + 1}</td>
                              <td className="fw-semibold">{line.articleCode || "—"}</td>
                              <td>{line.productName}</td>
                              <td className="text-end">{line.dispatchedQty}</td>
                              <td className="text-end">{line.prevReceivedQty}</td>
                              <td className="text-end fw-bold">{line.pendingQty}</td>
                              <td>
                                <input
                                  type="number"
                                  min="0"
                                  max={line.pendingQty}
                                  className="form-control form-control-sm"
                                  value={line.actualReceivedQty}
                                  onChange={(e) => {
                                    const next = [...receiveLines];
                                    next[idx] = { ...next[idx], actualReceivedQty: e.target.value };
                                    setReceiveLines(next);
                                  }}
                                />
                              </td>
                              <td>
                                <input
                                  type="number"
                                  min="0"
                                  max={actual}
                                  className="form-control form-control-sm"
                                  value={line.damagedQty}
                                  onChange={(e) => {
                                    const next = [...receiveLines];
                                    next[idx] = { ...next[idx], damagedQty: e.target.value };
                                    setReceiveLines(next);
                                  }}
                                />
                              </td>
                              <td className="text-end text-success fw-bold">{sellable}</td>
                              <td className={`text-end fw-bold ${missing > 0 ? "text-danger" : "text-muted"}`}>{missing}</td>
                              <td>
                                <input
                                  type="text"
                                  className="form-control form-control-sm"
                                  placeholder="Optional remarks"
                                  value={line.remarks}
                                  onChange={(e) => {
                                    const next = [...receiveLines];
                                    next[idx] = { ...next[idx], remarks: e.target.value };
                                    setReceiveLines(next);
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-2">
                    <label className="form-label fs-13 fw-medium">Receiving Notes</label>
                    <textarea
                      rows={2}
                      className="form-control"
                      value={receiveNotes}
                      onChange={(e) => setReceiveNotes(e.target.value)}
                      placeholder="Optional delivery verification notes"
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setReceivingTransfer(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submittingReceive}>
                    {submittingReceive ? "Recording Receipt..." : "Confirm Stock Receipt"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Discrepancy Modal */}
      {resolvingTransfer && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Resolve Missing Stock — {resolvingTransfer.transferNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setResolvingTransfer(null)} />
              </div>
              <form onSubmit={handleResolveDiscrepancy}>
                <div className="modal-body">
                  <p className="fs-13 text-muted">
                    Pending unresolved quantity: <strong>{resolvingTransfer.pendingQty}</strong>. Choose an authorized reconciliation action:
                  </p>
                  <div className="mb-3">
                    <label className="form-label fw-medium">Resolution Action</label>
                    <select className="form-select" value={resolutionType} onChange={(e) => setResolutionType(e.target.value)}>
                      <option value="RETURNED_TO_SOURCE">Stock Returned to Source Warehouse</option>
                      <option value="APPROVED_LOSS_WRITEOFF">Approve Confirmed Transit Loss (Write-Off)</option>
                    </select>
                  </div>
                  <div className="mb-0">
                    <label className="form-label fw-medium">Audit Remarks <span className="text-danger">*</span></label>
                    <textarea
                      rows={3}
                      className="form-control"
                      value={resolutionRemarks}
                      onChange={(e) => setResolutionRemarks(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setResolvingTransfer(null)}>Cancel</button>
                  <button type="submit" className="btn btn-danger" disabled={submittingResolve}>
                    {submittingResolve ? "Resolving..." : "Confirm Resolution"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* New Dispatch / Draft Transfer Modal */}
      {showNewModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Create Multi-Branch Dispatch / Draft Transfer</h5>
                <button type="button" className="btn-close" onClick={() => setShowNewModal(false)} />
              </div>
              <form onSubmit={handleCreateTransfer}>
                <div className="modal-body">
                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label fw-medium">From Warehouse *</label>
                      <select
                        className="form-select"
                        value={newForm.fromWarehouseId}
                        onChange={(e) => setNewForm({ ...newForm, fromWarehouseId: e.target.value })}
                        required
                      >
                        <option value="">Select Source</option>
                        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-medium">To Warehouse *</label>
                      <select
                        className="form-select"
                        value={newForm.toWarehouseId}
                        onChange={(e) => setNewForm({ ...newForm, toWarehouseId: e.target.value })}
                        required
                      >
                        <option value="">Select Destination</option>
                        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="mb-3">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <label className="form-label fw-medium mb-0">Articles *</label>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => setNewForm({ ...newForm, items: [...newForm.items, { productId: "", quantity: 1 }] })}
                      >
                        + Add Article
                      </button>
                    </div>
                    {newForm.items.map((it, idx) => (
                      <div key={idx} className="row g-2 mb-2">
                        <div className="col-8">
                          <select
                            className="form-select form-select-sm"
                            value={it.productId}
                            onChange={(e) => {
                              const next = [...newForm.items];
                              next[idx] = { ...next[idx], productId: e.target.value };
                              setNewForm({ ...newForm, items: next });
                            }}
                            required
                          >
                            <option value="">Select Article / Product</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.articleCode ? `${p.articleCode} — ` : ""}{p.name} ({p.sku})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-3">
                          <input
                            type="number"
                            min="1"
                            className="form-control form-control-sm"
                            value={it.quantity}
                            onChange={(e) => {
                              const next = [...newForm.items];
                              next[idx] = { ...next[idx], quantity: e.target.value };
                              setNewForm({ ...newForm, items: next });
                            }}
                            required
                          />
                        </div>
                        <div className="col-1">
                          {newForm.items.length > 1 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={() => setNewForm({ ...newForm, items: newForm.items.filter((_, i) => i !== idx) })}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="form-check mb-2">
                    <input
                      id="dispatch-now-chk"
                      type="checkbox"
                      className="form-check-input"
                      checked={newForm.dispatchImmediately}
                      onChange={(e) => setNewForm({ ...newForm, dispatchImmediately: e.target.checked })}
                    />
                    <label htmlFor="dispatch-now-chk" className="form-check-label fs-13">
                      Dispatch immediately (deducts source stock &amp; places into In-Transit; uncheck to save Draft)
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    className="form-control"
                    placeholder="Optional transfer notes"
                    value={newForm.notes}
                    onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })}
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowNewModal(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submittingNew}>
                    {submittingNew ? "Processing..." : newForm.dispatchImmediately ? "Dispatch Now" : "Save Draft"}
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

export default StockReceiving;
