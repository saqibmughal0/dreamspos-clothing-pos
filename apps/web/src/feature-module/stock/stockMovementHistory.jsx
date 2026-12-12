import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";

const StockMovementHistory = () => {
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, limit: 25, totalPages: 1 });
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [whFilter, setWhFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 25 };
      if (search.trim()) params.search = search.trim();
      if (whFilter) params.warehouseId = whFilter;
      if (typeFilter !== "ALL") params.type = typeFilter;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const [mRes, wRes] = await Promise.all([
        apiClient.get("/inventory/movements/history", { params }),
        apiClient.get("/catalog/warehouses"),
      ]);
      setItems(mRes.data?.data?.items || []);
      setMeta(mRes.data?.data?.meta || { total: 0, page: 1, limit: 25, totalPages: 1 });
      setWarehouses(wRes.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load stock movement history.");
    } finally {
      setLoading(false);
    }
  }, [search, whFilter, typeFilter, startDate, endDate, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleExportCsv = () => {
    const headers = ["Date", "Type", "Article Code", "Product", "Warehouse", "Bucket", "Prev Qty", "Stock In", "Stock Out", "Resulting Qty", "Performed By", "Notes"];
    const rows = items.map((m) => [
      new Date(m.createdAt).toLocaleString(),
      m.type,
      m.articleCode || "",
      m.productName,
      m.warehouseName,
      m.stockBucket,
      m.previousQuantity ?? "",
      m.stockIn,
      m.stockOut,
      m.resultingQuantity ?? "",
      m.performedBy,
      (m.notes || "").replace(/,/g, ";"),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.map((v) => `"${v}"`).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-movement-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Stock Movement History</h4>
            <h6>Complete auditable ledger of every stock in, out, transfer dispatch, receipt, audit, and damage event</h6>
          </div>
          <div className="page-btn">
            <button type="button" className="btn btn-outline-primary" onClick={handleExportCsv} disabled={items.length === 0}>
              <i className="ti ti-download me-1" /> Export CSV
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 align-items-center justify-content-between">
            <div className="d-flex flex-wrap gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ width: 210 }}
                placeholder="Article Code / Product / Ref"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              />
              <select className="form-select form-select-sm" style={{ width: 170 }} value={whFilter} onChange={(e) => { setWhFilter(e.target.value); setPage(1); }}>
                <option value="">All Warehouses</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 185 }} value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}>
                <option value="ALL">All Movement Types</option>
                <option value="OPENING_STOCK">Opening Stock</option>
                <option value="SALE">POS Sale</option>
                <option value="SALE_RETURN">Sales Return</option>
                <option value="TRANSFER_DISPATCH">Transfer Dispatch</option>
                <option value="TRANSFER_RECEIVE">Transfer Receive</option>
                <option value="TRANSFER_PARTIAL_RECEIVE">Partial Receive</option>
                <option value="ADJUSTMENT_ADD">Adjustment (+)</option>
                <option value="ADJUSTMENT_SUB">Adjustment (-)</option>
                <option value="DAMAGED_TRANSFER">Damaged Transfer</option>
                <option value="DAMAGED_RESTORE">Damaged Restore</option>
                <option value="DAMAGED_WRITEOFF">Damaged Write-Off</option>
              </select>
              <input type="date" className="form-control form-control-sm" style={{ width: 145 }} value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} />
              <input type="date" className="form-control form-control-sm" style={{ width: 145 }} value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} />
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadData}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
          </div>

          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 fs-13">
                <thead className="table-light">
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Type</th>
                    <th>Article Code</th>
                    <th>Product</th>
                    <th>Warehouse</th>
                    <th>Bucket</th>
                    <th className="text-end">Prev Qty</th>
                    <th className="text-end">In</th>
                    <th className="text-end">Out</th>
                    <th className="text-end">Result Qty</th>
                    <th>By</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">Loading stock movements...</td></tr>
                  ) : items.length === 0 ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">No stock movement records found.</td></tr>
                  ) : (
                    items.map((m) => (
                      <tr key={m.id}>
                        <td className="text-nowrap">{new Date(m.createdAt).toLocaleString()}</td>
                        <td><span className="badge bg-light text-dark border">{String(m.type).replace(/_/g, " ")}</span></td>
                        <td className="fw-semibold">{m.articleCode || "—"}</td>
                        <td>{m.productName}</td>
                        <td>{m.warehouseName}</td>
                        <td><span className="badge bg-secondary-transparent text-dark">{m.stockBucket}</span></td>
                        <td className="text-end">{m.previousQuantity ?? "—"}</td>
                        <td className="text-end text-success fw-semibold">{m.stockIn > 0 ? `+${m.stockIn}` : "—"}</td>
                        <td className="text-end text-danger fw-semibold">{m.stockOut > 0 ? `-${m.stockOut}` : "—"}</td>
                        <td className="text-end fw-bold">{m.resultingQuantity ?? "—"}</td>
                        <td>{m.performedBy}</td>
                        <td className="text-muted" style={{ maxWidth: 260 }}>{m.notes}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {meta.totalPages > 1 && (
            <div className="card-footer d-flex justify-content-between align-items-center">
              <small className="text-muted">Page {meta.page} of {meta.totalPages} ({meta.total} movements)</small>
              <div className="btn-group btn-group-sm">
                <button type="button" className="btn btn-outline-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
                <button type="button" className="btn btn-outline-secondary" disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </div>
          )}
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default StockMovementHistory;
