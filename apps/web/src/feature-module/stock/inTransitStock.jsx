import React, { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";

const InTransitStock = () => {
  const navigate = useNavigate();
  const [summary, setSummary] = useState({
    activeTransfers: 0,
    totalInTransitArticles: 0,
    totalInTransitQty: 0,
    pendingReceivingCount: 0,
    partiallyReceivedCount: 0,
    discrepancyCount: 0,
  });
  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [toWhFilter, setToWhFilter] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { onlyInTransit: "true" };
      if (toWhFilter) params.toWarehouseId = toWhFilter;
      if (search.trim()) params.search = search.trim();

      const [res, whRes] = await Promise.all([
        apiClient.get("/inventory/receiving", { params }),
        apiClient.get("/catalog/warehouses"),
      ]);
      setSummary(res.data?.data?.summary || {});
      setItems(res.data?.data?.items || []);
      setWarehouses(whRes.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load in-transit inventory.");
    } finally {
      setLoading(false);
    }
  }, [toWhFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>In-Transit Stock</h4>
            <h6>Live inventory dispatched between warehouses and awaiting physical receipt (excluded from sellable stock)</h6>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        <div className="row g-3 mb-3">
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Active Transfers</div>
              <h4 className="fw-bold mb-0">{summary.activeTransfers || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">In-Transit Articles</div>
              <h4 className="fw-bold mb-0">{summary.totalInTransitArticles || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Total In-Transit Qty</div>
              <h4 className="fw-bold text-primary mb-0">{summary.totalInTransitQty || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Pending Receiving</div>
              <h4 className="fw-bold mb-0">{summary.pendingReceivingCount || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Partially Received</div>
              <h4 className="fw-bold text-warning mb-0">{summary.partiallyReceivedCount || 0}</h4>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Discrepancies</div>
              <h4 className="fw-bold text-danger mb-0">{summary.discrepancyCount || 0}</h4>
            </div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 justify-content-between align-items-center">
            <div className="d-flex gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ width: 220 }}
                placeholder="Search Transfer # / Article"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="form-select form-select-sm"
                style={{ width: 190 }}
                value={toWhFilter}
                onChange={(e) => setToWhFilter(e.target.value)}
              >
                <option value="">All Destination Locations</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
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
                    <th>Source Warehouse</th>
                    <th>Destination Warehouse</th>
                    <th>Dispatch Date</th>
                    <th className="text-end">Articles</th>
                    <th className="text-end">Dispatched</th>
                    <th className="text-end">Received</th>
                    <th className="text-end">In-Transit Qty</th>
                    <th>Status</th>
                    <th className="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">Loading in-transit stock...</td></tr>
                  ) : items.length === 0 ? (
                    <tr><td colSpan={10} className="text-center py-4 text-muted">No inventory currently in transit.</td></tr>
                  ) : (
                    items.map((tr) => (
                      <tr key={tr.id}>
                        <td className="fw-semibold">{tr.transferNumber}</td>
                        <td>{tr.fromLocationLabel || tr.fromWarehouseName}</td>
                        <td>{tr.toLocationLabel || tr.toWarehouseName}</td>
                        <td>{tr.dispatchedAt ? new Date(tr.dispatchedAt).toLocaleString() : "—"}</td>
                        <td className="text-end">{tr.totalArticles}</td>
                        <td className="text-end">{tr.dispatchedQty}</td>
                        <td className="text-end">{tr.receivedQty}</td>
                        <td className="text-end fw-bold text-primary">{tr.pendingQty}</td>
                        <td><span className="badge bg-primary">{String(tr.status).replace(/_/g, " ")}</span></td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => navigate(`/stock-receiving?transferId=${tr.id}`)}
                          >
                            Go to Receiving
                          </button>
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
    </div>
  );
};

export default InTransitStock;
