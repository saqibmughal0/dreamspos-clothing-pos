import React, { useEffect, useState, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { formatDateTimeSafe } from "./ReleaseDetailsModal";

const SettingsReset = () => {
  const [preview, setPreview] = useState(null);
  const [history, setHistory] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Two-step prepare & confirm state
  const [resetMode, setResetMode] = useState("SELECTED");
  const [password, setPassword] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [preparedOp, setPreparedOp] = useState(null);
  const [confirmToken, setConfirmToken] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [executing, setExecuting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [prevRes, histRes] = await Promise.all([
        apiClient.get("/version-control/settings-reset/preview"),
        apiClient.get("/version-control/settings-reset/history"),
      ]);
      const data = prevRes.data?.data || null;
      setPreview(data);
      setHistory(histRes.data?.data?.items || []);
      if (data?.resettableCategories) {
        setSelectedKeys(
          data.resettableCategories.filter((c) => c.differsFromDefault).map((c) => c.key)
        );
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load Settings Reset preview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const toggleCategory = (key) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handlePrepare = async (mode) => {
    setError("");
    setSuccess("");
    if (!password) {
      setError("Enter your Super Admin password to prepare Settings Reset.");
      return;
    }
    if (mode === "SELECTED" && selectedKeys.length === 0) {
      setError("Select at least one settings category to reset.");
      return;
    }
    setResetMode(mode);
    setPreparing(true);
    try {
      const res = await apiClient.post("/version-control/settings-reset/prepare", {
        password,
        mode,
        selectedCategories: mode === "SELECTED" ? selectedKeys : undefined,
      });
      setPreparedOp(res.data?.data?.operation || null);
      setConfirmToken(res.data?.data?.confirmationToken || "");
      setConfirmPhrase("");
      setPassword("");
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to prepare Settings Reset.");
    } finally {
      setPreparing(false);
    }
  };

  const handleExecute = async (e) => {
    e.preventDefault();
    if (!preparedOp) return;
    setExecuting(true);
    setError("");
    setSuccess("");
    try {
      const res = await apiClient.post("/version-control/settings-reset/execute", {
        operationId: preparedOp.id,
        confirmationToken: confirmToken,
        confirmationPhrase: confirmPhrase.trim(),
      });
      setPreparedOp(res.data?.data?.operation || null);
      setConfirmToken("");
      setConfirmPhrase("");
      setSuccess("Settings Reset completed and verified. All business records remain intact.");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Settings Reset failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4 className="text-warning">Settings Reset</h4>
            <h6>Restore selected or all resettable application settings to verified defaults without deleting business data</h6>
          </div>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadData}>
            <i className="ti ti-refresh me-1" /> Refresh
          </button>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {success && <div className="alert alert-success py-2 fs-13">{success}</div>}

        {loading ? (
          <div className="card">
            <div className="card-body text-center py-5">
              <div className="spinner-border text-warning" />
            </div>
          </div>
        ) : (
          <>
            <div className="row g-3 mb-4">
              <div className="col-lg-8">
                <div className="card h-100">
                  <div className="card-header bg-white">
                    <h5 className="card-title mb-0">Resettable Settings Categories</h5>
                  </div>
                  <div className="card-body p-0">
                    <div className="table-responsive">
                      <table className="table table-hover align-middle mb-0 fs-13">
                        <thead className="table-light">
                          <tr>
                            <th style={{ width: 40 }} />
                            <th>Category</th>
                            <th>Current Values</th>
                            <th>Verified Default</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(preview?.resettableCategories || []).map((cat) => (
                            <tr key={cat.key}>
                              <td>
                                <input
                                  type="checkbox"
                                  className="form-check-input"
                                  checked={selectedKeys.includes(cat.key)}
                                  onChange={() => toggleCategory(cat.key)}
                                />
                              </td>
                              <td>
                                <div className="fw-semibold text-dark">{cat.label}</div>
                                <div className="text-muted fs-12">{cat.description}</div>
                              </td>
                              <td>
                                <code className="fs-11 d-block" style={{ maxWidth: 220, whiteSpace: "pre-wrap" }}>
                                  {JSON.stringify(cat.currentValues)}
                                </code>
                              </td>
                              <td>
                                <code className="fs-11 d-block text-success" style={{ maxWidth: 220, whiteSpace: "pre-wrap" }}>
                                  {JSON.stringify(cat.defaultValues)}
                                </code>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>

              <div className="col-lg-4">
                <div className="card mb-3 border-warning">
                  <div className="card-header bg-warning-subtle">
                    <h5 className="card-title mb-0 text-dark">Execute Settings Reset</h5>
                  </div>
                  <div className="card-body fs-13">
                    <div className="mb-2 text-muted fs-12">
                      Environment: <strong className="text-uppercase">{preview?.environment}</strong> · DB:{" "}
                      <code>{preview?.databaseName}</code>
                    </div>
                    <div className="mb-3">
                      <label className="form-label fw-medium">Super Admin Password</label>
                      <input
                        type="password"
                        className="form-control form-control-sm"
                        placeholder="Re-enter password to prepare"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>
                    <div className="d-flex flex-column gap-2">
                      <button
                        type="button"
                        className="btn btn-warning btn-sm fw-semibold"
                        disabled={preparing || selectedKeys.length === 0}
                        onClick={() => handlePrepare("SELECTED")}
                      >
                        {preparing && resetMode === "SELECTED"
                          ? "Creating Backup & Preparing..."
                          : `Reset Selected Settings (${selectedKeys.length})`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-warning btn-sm fw-semibold text-dark"
                        disabled={preparing}
                        onClick={() => handlePrepare("ALL")}
                      >
                        {preparing && resetMode === "ALL"
                          ? "Creating Backup & Preparing..."
                          : "Reset All Resettable Settings"}
                      </button>
                    </div>

                    {preparedOp && (
                      <div className="mt-3 pt-3 border-top">
                        <div className="fw-bold mb-2">
                          Operation {preparedOp.operationReference} — {preparedOp.status}
                        </div>
                        <ul className="list-unstyled fs-12 mb-2">
                          {(preparedOp.stages || []).map((s, i) => (
                            <li key={i} className="mb-1">
                              <span className={`badge me-1 ${s.status === "DONE" ? "bg-success" : s.status === "FAILED" ? "bg-danger" : "bg-warning text-dark"}`}>
                                {s.status}
                              </span>
                              {s.stage}
                            </li>
                          ))}
                        </ul>
                        {preparedOp.status === "AWAITING_CONFIRMATION" && (
                          <form onSubmit={handleExecute}>
                            <label className="form-label fs-12 fw-bold">
                              Type <code>RESET SETTINGS</code> to confirm:
                            </label>
                            <input
                              type="text"
                              className="form-control form-control-sm mb-2"
                              value={confirmPhrase}
                              onChange={(e) => setConfirmPhrase(e.target.value)}
                              required
                            />
                            <button
                              type="submit"
                              className="btn btn-warning btn-sm w-100 fw-bold"
                              disabled={executing || confirmPhrase.trim() !== "RESET SETTINGS"}
                            >
                              {executing ? "Restoring Defaults..." : "Confirm Settings Reset"}
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="card">
                  <div className="card-header bg-white">
                    <h6 className="card-title mb-0">Protected Settings (Never Reset)</h6>
                  </div>
                  <div className="card-body py-2">
                    <ul className="list-unstyled mb-0 fs-12">
                      {(preview?.protectedSettings || []).map((p) => (
                        <li key={p.key} className="mb-2">
                          <div className="fw-semibold text-dark">
                            <i className="ti ti-lock text-secondary me-1" /> {p.label}
                          </div>
                          <div className="text-muted">{p.reason}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>

            {/* Settings Reset History */}
            <div className="card">
              <div className="card-header bg-white">
                <h5 className="card-title mb-0">Settings Reset History</h5>
              </div>
              <div className="card-body p-0">
                <div className="table-responsive">
                  <table className="table table-hover align-middle mb-0 fs-13">
                    <thead className="table-light">
                      <tr>
                        <th>Operation Ref</th>
                        <th>Date &amp; Time</th>
                        <th>Requested By</th>
                        <th>Backup Ref</th>
                        <th>Categories Reset</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center py-3 text-muted">
                            No Settings Reset operations recorded yet.
                          </td>
                        </tr>
                      ) : (
                        history.map((h) => (
                          <tr key={h.id}>
                            <td className="fw-bold">{h.operationReference}</td>
                            <td>{formatDateTimeSafe(h.createdAt)}</td>
                            <td>{h.requestedByName}</td>
                            <td>{h.backupReference || "—"}</td>
                            <td>{Array.isArray(h.selectedCategories) ? h.selectedCategories.join(", ") : "—"}</td>
                            <td>
                              <span className={`badge ${h.status === "COMPLETED" ? "bg-success" : h.status === "FAILED" ? "bg-danger" : "bg-warning text-dark"}`}>
                                {h.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      <CommonFooter />
    </div>
  );
};

export default SettingsReset;
