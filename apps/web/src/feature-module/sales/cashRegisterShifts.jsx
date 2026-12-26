import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { CashRegisterModal } from "../../core/modals/pos-modal/CashRegisterModal";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const CashRegisterShifts = () => {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [storeId, setStoreId] = useState("");
  const [registerId, setRegisterId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedShift, setSelectedShift] = useState(null);
  const [showRegisterModal, setShowRegisterModal] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (storeId) params.storeId = storeId;
      if (registerId) params.registerId = registerId;
      if (cashierId) params.cashierId = cashierId;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const res = await apiClient.get("/pos/register/history", { params });
      if (res.data?.success) {
        setOverview(res.data.data);
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load cash register shift history.");
    } finally {
      setLoading(false);
    }
  }, [storeId, registerId, cashierId, startDate, endDate]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const handleFinancialUpdated = () => {
      loadOverview();
    };
    window.addEventListener("pos:financial-updated", handleFinancialUpdated);
    return () => window.removeEventListener("pos:financial-updated", handleFinancialUpdated);
  }, [loadOverview]);

  const summary = overview?.summary || {};
  const sessions = overview?.sessions || [];
  const filterOptions = overview?.filterOptions || { stores: [], registers: [], cashiers: [] };

  const handleExportCsv = () => {
    if (!sessions.length) return;
    const headers = [
      "Branch",
      "Register",
      "Cashier",
      "Opened At",
      "Closed At",
      "Opening Float",
      "Cash Sales",
      "Cash Customer Receipts",
      "Card Sales",
      "Bank Sales",
      "Cash Refunds",
      "Cash In",
      "Total Cash Out",
      "Manual Cash Out",
      "Cash Expenses (Automatic)",
      "Expected Cash",
      "Actual Closing Cash",
      "Difference",
      "Status",
    ];
    const rows = sessions.map((s) => [
      s.storeName || "",
      s.registerReference || s.registerName || "",
      s.cashierName || "",
      s.openedAt ? new Date(s.openedAt).toLocaleString() : "",
      s.closedAt ? new Date(s.closedAt).toLocaleString() : "Open",
      s.openingFloat ?? 0,
      s.cashSalesTotal ?? 0,
      s.cashCustomerPaymentsTotal ?? 0,
      s.cardSalesTotal ?? 0,
      s.bankSalesTotal ?? 0,
      s.cashRefundsTotal ?? 0,
      s.cashIn ?? 0,
      s.totalCashOut ?? s.cashOut ?? 0,
      s.manualCashOut ?? 0,
      s.cashExpensesTotal ?? 0,
      s.expectedCash ?? 0,
      s.closingCash ?? "",
      s.difference ?? "",
      s.status || "",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.map((v) => `"${v}"`).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cash-register-shifts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Cash Register &amp; Shift Closing</h4>
            <h6>Monitor branch-wise open/closed register shifts, drawer reconciliation, and variance reports</h6>
          </div>
          <div className="page-btn d-flex gap-2">
            <button type="button" className="btn btn-outline-primary" onClick={handleExportCsv} disabled={sessions.length === 0}>
              <i className="ti ti-download me-1" /> Export CSV
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setShowRegisterModal(true)}>
              <i className="ti ti-cash-register me-1" /> Open / Close My Shift
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        {/* Live Summary Strip */}
        <div className="row g-3 mb-3">
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Shift Status</div>
              <h5 className="fw-bold mb-0">{summary.status || "NOT_STARTED"}</h5>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Opening Cash</div>
              <h5 className="fw-bold mb-0">{fmtRs(summary.openingCash)}</h5>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Cash Sales</div>
              <h5 className="fw-bold text-success mb-0">{fmtRs(summary.totalCashSales)}</h5>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Expected Cash</div>
              <h5 className="fw-bold text-primary mb-0">{fmtRs(summary.expectedClosingCash)}</h5>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Card + Bank</div>
              <h5 className="fw-bold mb-0">{fmtRs((summary.cardSalesTotal || 0) + (summary.bankSalesTotal || 0))}</h5>
            </div></div>
          </div>
          <div className="col-md-2 col-6">
            <div className="card mb-0"><div className="card-body p-3">
              <div className="text-muted fs-12">Shifts Shown</div>
              <h5 className="fw-bold mb-0">{sessions.length}</h5>
            </div></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 justify-content-between align-items-center">
            <div className="d-flex flex-wrap gap-2">
              <select className="form-select form-select-sm" style={{ width: 170 }} value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                <option value="">All Branches</option>
                {(filterOptions.stores || []).map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 170 }} value={registerId} onChange={(e) => setRegisterId(e.target.value)}>
                <option value="">All Registers</option>
                {(filterOptions.registers || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 170 }} value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
                <option value="">All Cashiers</option>
                {(filterOptions.cashiers || []).map((c) => <option key={c.id} value={c.id}>{c.name || c.email}</option>)}
              </select>
              <input type="date" className="form-control form-control-sm" style={{ width: 145 }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              <input type="date" className="form-control form-control-sm" style={{ width: 145 }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadOverview}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
          </div>

          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 fs-13">
                <thead className="table-light">
                  <tr>
                    <th>Branch</th>
                    <th>Register</th>
                    <th>Cashier</th>
                    <th>Opened</th>
                    <th className="text-end">Opening</th>
                    <th className="text-end">Cash Sales</th>
                    <th className="text-end">Cash Dues Recv</th>
                    <th className="text-end">Expected Cash</th>
                    <th className="text-end">Counted Cash</th>
                    <th className="text-end">Variance</th>
                    <th>Status</th>
                    <th className="text-end">Report</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">Loading register shifts...</td></tr>
                  ) : sessions.length === 0 ? (
                    <tr><td colSpan={12} className="text-center py-4 text-muted">No cash register shifts found for the selected filters.</td></tr>
                  ) : (
                    sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="fw-medium">{s.storeName || "—"}</td>
                        <td><span className="badge badge-dark fs-11">{s.registerReference || s.registerName}</span></td>
                        <td>{s.cashierName}</td>
                        <td className="text-nowrap">{new Date(s.openedAt).toLocaleString()}</td>
                        <td className="text-end">{fmtRs(s.openingFloat)}</td>
                        <td className="text-end">{fmtRs(s.cashSalesTotal)}</td>
                        <td className="text-end">{fmtRs(s.cashCustomerPaymentsTotal || 0)}</td>
                        <td className="text-end fw-semibold">{fmtRs(s.expectedCash)}</td>
                        <td className="text-end">{s.closingCash !== null && s.closingCash !== undefined ? fmtRs(s.closingCash) : "—"}</td>
                        <td className={`text-end fw-bold ${Number(s.difference || 0) < 0 ? "text-danger" : Number(s.difference || 0) > 0 ? "text-success" : ""}`}>
                          {s.difference !== null && s.difference !== undefined ? fmtRs(s.difference) : "—"}
                        </td>
                        <td>
                          <span className={`badge ${s.status === "OPEN" ? "bg-success" : "bg-secondary"}`}>{s.status}</span>
                        </td>
                        <td className="text-end">
                          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setSelectedShift(s)}>
                            Details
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

      {/* Shift Closing Report Detail Modal */}
      {selectedShift && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  Shift Closing Report — {selectedShift.registerReference} ({selectedShift.storeName})
                </h5>
                <button type="button" className="btn-close" onClick={() => setSelectedShift(null)} />
              </div>
              <div className="modal-body fs-13">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th>Branch</th><td>{selectedShift.storeName || "—"}</td></tr>
                    <tr><th>Cash Register</th><td>{selectedShift.registerReference} ({selectedShift.registerName})</td></tr>
                    <tr><th>Cashier</th><td>{selectedShift.cashierName}</td></tr>
                    <tr><th>Opened At</th><td>{new Date(selectedShift.openedAt).toLocaleString()}</td></tr>
                    <tr><th>Closed At</th><td>{selectedShift.closedAt ? new Date(selectedShift.closedAt).toLocaleString() : "Still Open"}</td></tr>
                    <tr><th>Opening Cash Float</th><td className="text-end">{fmtRs(selectedShift.openingFloat)}</td></tr>
                    <tr><th>Cash Sales (Net)</th><td className="text-end">{fmtRs(selectedShift.cashSalesTotal)}</td></tr>
                    <tr><th>Cash Customer Dues Received</th><td className="text-end">{fmtRs(selectedShift.cashCustomerPaymentsTotal || 0)}</td></tr>
                    <tr><th>Cash In</th><td className="text-end text-success">+{fmtRs(selectedShift.cashIn)}</td></tr>
                    <tr>
                      <th>Total Cash Out</th>
                      <td className="text-end fw-bold text-danger">-{fmtRs(selectedShift.totalCashOut ?? selectedShift.cashOut ?? 0)}</td>
                    </tr>
                    <tr>
                      <th className="ps-4 fw-normal text-muted">↳ Manual Cash Out</th>
                      <td className="text-end text-danger">-{fmtRs(selectedShift.manualCashOut ?? 0)}</td>
                    </tr>
                    <tr>
                      <th className="ps-4 fw-normal text-muted">↳ Cash Expenses (Automatic)</th>
                      <td className="text-end text-danger">-{fmtRs(selectedShift.cashExpensesTotal ?? 0)}</td>
                    </tr>
                    <tr><th>Cash Refunds</th><td className="text-end text-danger">-{fmtRs(selectedShift.cashRefundsTotal)}</td></tr>
                    <tr className="table-light"><th>Expected Closing Cash</th><td className="text-end fw-bold">{fmtRs(selectedShift.expectedCash)}</td></tr>
                    <tr><th>Actual Counted Cash</th><td className="text-end fw-bold">{selectedShift.closingCash !== null ? fmtRs(selectedShift.closingCash) : "Pending"}</td></tr>
                    <tr><th>Cash Difference / Variance</th><td className="text-end fw-bold">{selectedShift.difference !== null ? fmtRs(selectedShift.difference) : "Pending"}</td></tr>
                    <tr><th>Card Sales (Non-Cash)</th><td className="text-end">{fmtRs(selectedShift.cardSalesTotal)}</td></tr>
                    <tr><th>Bank Transfer Sales (Non-Cash)</th><td className="text-end">{fmtRs(selectedShift.bankSalesTotal)}</td></tr>
                    <tr><th>Closing Notes</th><td>{selectedShift.closingNotes || "—"}</td></tr>
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}>
                  <i className="ti ti-printer me-1" /> Print Report
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setSelectedShift(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <CashRegisterModal
        isOpen={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
        onSessionChanged={() => loadOverview()}
      />
    </div>
  );
};

export default CashRegisterShifts;
