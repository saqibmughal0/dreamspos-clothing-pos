import React, { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { formatDateTimeSafe } from "./ReleaseDetailsModal";

const FactoryReset = () => {
  const navigate = useNavigate();
  const [preview, setPreview] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dryRunError, setDryRunError] = useState("");
  const [operationError, setOperationError] = useState("");

  // Two-step prepare & execute state
  const [password, setPassword] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [preparedOp, setPreparedOp] = useState(null);
  const [confirmToken, setConfirmToken] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [executing, setExecuting] = useState(false);

  const refreshHistory = useCallback(async () => {
    try {
      const histRes = await apiClient.get("/version-control/factory-reset/history");
      setHistory(histRes.data?.data?.items || []);
    } catch {
      // Preserve existing history on transient error
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setDryRunError("");
    setOperationError("");
    setPreview(null);
    setPreparedOp(null);
    setConfirmToken("");
    setConfirmPhrase("");
    try {
      const [prevRes, histRes] = await Promise.all([
        apiClient.get("/version-control/factory-reset/preview"),
        apiClient.get("/version-control/factory-reset/history").catch(() => ({ data: { data: { items: [] } } })),
      ]);
      if (!prevRes.data?.success || !prevRes.data?.data) {
        throw new Error(prevRes.data?.message || "Live dry-run preview returned an invalid response.");
      }
      setPreview(prevRes.data.data);
      setHistory(histRes.data?.data?.items || []);
    } catch (err) {
      setPreview(null);
      setDryRunError(
        err?.response?.data?.message ||
          err?.message ||
          "Unable to complete Factory Reset dry-run inspection. Reset actions are disabled."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePrepare = async (e) => {
    e.preventDefault();
    setOperationError("");
    if (!password) {
      setOperationError("Super Admin password is required.");
      return;
    }
    setPreparing(true);
    try {
      const res = await apiClient.post("/version-control/factory-reset/prepare", { password });
      const op = res.data?.data?.operation || null;
      const newBackup = res.data?.data?.backup || null;
      setPreparedOp(op);
      setConfirmToken(res.data?.data?.confirmationToken || "");
      setConfirmPhrase("");
      setPassword("");
      if (newBackup) {
        setPreview((prev) => (prev ? { ...prev, lastVerifiedBackup: newBackup } : prev));
      }
      await refreshHistory();
    } catch (err) {
      setOperationError(err?.response?.data?.message || "Failed to prepare Factory Reset.");
      await refreshHistory();
    } finally {
      setPreparing(false);
    }
  };

  const handleExecute = async (e) => {
    e.preventDefault();
    if (!preparedOp) return;
    setExecuting(true);
    setOperationError("");
    try {
      const res = await apiClient.post("/version-control/factory-reset/execute", {
        operationId: preparedOp.id,
        confirmationToken: confirmToken,
        confirmationPhrase: confirmPhrase.trim(),
      });
      setPreparedOp(res.data?.data?.operation || null);
      // Clear stale browser caches, held orders, and auth session; redirect to login
      try {
        localStorage.removeItem("token");
        localStorage.removeItem("refreshToken");
        localStorage.removeItem("user");
        localStorage.removeItem("pos-storage");
        sessionStorage.clear();
      } catch {
        // Ignore storage error
      }
      setTimeout(() => {
        navigate("/signin", { replace: true });
      }, 1500);
    } catch (err) {
      const msg = err?.response?.data?.message || "Factory Reset execution failed and was rolled back.";
      setOperationError(msg);
      setPreparedOp((prev) => (prev ? { ...prev, status: "FAILED", failureDetails: msg } : prev));
      setConfirmToken("");
      setConfirmPhrase("");
      setExecuting(false);
      await refreshHistory();
    }
  };

  const dry = preview?.dryRunSummary || null;
  const confirmPhraseRequired = preview?.confirmationPhrase || "FACTORY RESET";
  const hasBlockers = Boolean(
    Boolean(dryRunError) ||
      !preview ||
      !dry ||
      !preview.productionFactoryResetAllowed ||
      preview.multiCompanyBlocked ||
      (dry.unclassifiedTables?.length || 0) > 0 ||
      (dry.blockers?.length || 0) > 0
  );

  const getLifecycleBadge = () => {
    if (loading) return { label: "Checking Database", cls: "bg-secondary" };
    if (dryRunError || !preview || !dry) return { label: "Dry Run Failed", cls: "bg-danger" };
    if (preparing) return { label: "Creating Backup", cls: "bg-info text-dark" };
    if (executing) return { label: "Reset In Progress", cls: "bg-warning text-dark" };
    if (preparedOp?.status === "COMPLETED") return { label: "Reset Completed", cls: "bg-success" };
    if (preparedOp?.status === "FAILED") return { label: "Reset Failed", cls: "bg-danger" };
    if (preparedOp?.status === "AWAITING_CONFIRMATION") return { label: "Awaiting Confirmation", cls: "bg-warning text-dark" };
    if (hasBlockers) return { label: "Not Ready", cls: "bg-warning text-dark" };
    return { label: "Ready For Reset", cls: "bg-success" };
  };
  const lifecycleBadge = getLifecycleBadge();

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4 className="text-danger">
              <i className="ti ti-alert-octagon me-2" />
              Factory Reset POS
            </h4>
            <h6>Return ALFAPOS to a fresh business installation state while preserving Super Admin, branding, schema, and version history</h6>
          </div>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadData} disabled={loading}>
            <i className="ti ti-refresh me-1" /> Refresh Dry Run
          </button>
        </div>

        {dryRunError && (
          <div className="alert alert-danger d-flex align-items-center justify-content-between flex-wrap gap-2 py-2 fs-13">
            <div>
              <i className="ti ti-alert-circle me-2" />
              <strong>Dry Run Failed:</strong> {dryRunError}
            </div>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={loadData}>
              Retry Dry Run
            </button>
          </div>
        )}

        {!dryRunError && operationError && (
          <div className="alert alert-danger d-flex align-items-center justify-content-between flex-wrap gap-2 py-2 fs-13">
            <div>
              <i className="ti ti-alert-triangle me-2" />
              <strong>Reset Failed:</strong> {operationError}
            </div>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={loadData}>
              Refresh Dry Run
            </button>
          </div>
        )}

        {loading ? (
          <div className="card">
            <div className="card-body text-center py-5">
              <div className="spinner-border text-danger" />
              <div className="text-muted fs-13 mt-2">Inspecting database tables and running live dry-run manifest...</div>
            </div>
          </div>
        ) : !preview || !dry ? (
          <div className="card border-danger">
            <div className="card-body text-center py-5">
              <i className="ti ti-database-off text-danger fs-36 mb-2 d-block" />
              <h5 className="fw-bold text-danger">Factory Reset Dry Run Unavailable</h5>
              <p className="text-muted fs-13 mb-3">
                Factory Reset preparation and execution are disabled because the live database dry run did not succeed.
              </p>
              <button type="button" className="btn btn-danger btn-sm" onClick={loadData}>
                <i className="ti ti-refresh me-1" /> Retry Live Dry Run
              </button>
            </div>
          </div>
        ) : (
          <>
            {!preview.productionFactoryResetAllowed && (
              <div className="alert alert-danger fs-13">
                <strong>Production Safeguard Active:</strong> Production Factory Reset is disabled by default. Explicit server-side enablement is required.
              </div>
            )}

            {dry.blockers?.length > 0 && (
              <div className="alert alert-warning fs-13">
                <strong>Reset Readiness Blockers:</strong>
                <ul className="mb-0 mt-1 ps-3">
                  {dry.blockers.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* System Identity & Last Backup Cards */}
            <div className="row g-3 mb-4">
              <div className="col-md-3">
                <div className="card h-100 mb-0">
                  <div className="card-body py-3">
                    <div className="text-muted fs-12">Installed Version</div>
                    <div className="fw-bold fs-16">ALFAPOS v{preview.softwareVersion}</div>
                    <span className={`badge mt-1 ${lifecycleBadge.cls}`}>
                      {lifecycleBadge.label}
                    </span>
                  </div>
                </div>
              </div>
              <div className="col-md-3">
                <div className="card h-100 mb-0">
                  <div className="card-body py-3">
                    <div className="text-muted fs-12">Environment &amp; Database</div>
                    <div className="fw-bold fs-15">
                      <span className="text-uppercase">{preview.environment}</span> · <code>{preview.databaseName}</code>
                    </div>
                  </div>
                </div>
              </div>
              <div className="col-md-3">
                <div className="card h-100 mb-0 border-danger">
                  <div className="card-body py-3">
                    <div className="text-muted fs-12">Business Records to Remove</div>
                    <div className="fw-bold fs-16 text-danger">{dry.totalRecordsProposedForDeletion}</div>
                  </div>
                </div>
              </div>
              <div className="col-md-3">
                <div className="card h-100 mb-0 border-success">
                  <div className="card-body py-3">
                    <div className="text-muted fs-12">Last Verified Backup</div>
                    {preview.lastVerifiedBackup ? (
                      <>
                        <div className="fw-bold fs-14 text-success">{preview.lastVerifiedBackup.backupReference}</div>
                        <span className="badge bg-success-subtle text-success mt-1">
                          {preview.lastVerifiedBackup.verificationStatus}
                          {preview.lastVerifiedBackup.restoreVerified ? " · Restore Tested" : ""}
                        </span>
                      </>
                    ) : (
                      <div className="fw-semibold fs-13 text-muted">Auto-created &amp; verified before reset</div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="row g-3 mb-4">
              {/* Impact Summary */}
              <div className="col-lg-7">
                <div className="card h-100">
                  <div className="card-header bg-white">
                    <h5 className="card-title mb-0">Factory Reset Impact Summary (Live Dry Run)</h5>
                  </div>
                  <div className="card-body fs-13">
                    <div className="row g-3 mb-3">
                      <div className="col-md-6">
                        <div className="p-3 border border-danger rounded bg-danger-subtle">
                          <h6 className="fw-bold text-danger mb-2">Will Be Removed</h6>
                          <ul className="mb-0 ps-3 fs-12">
                            <li>All products, categories, brands, units, stock balances &amp; movements</li>
                            <li>All sales, invoices, orders, quotations, returns, exchanges &amp; credit ledgers</li>
                            <li>All purchases, expenses, income, journal entries &amp; bank transactions</li>
                            <li>All customers, suppliers, stores, warehouses, registers &amp; HRM records</li>
                            <li>All testing users except primary Super Admin</li>
                          </ul>
                        </div>
                      </div>
                      <div className="col-md-6">
                        <div className="p-3 border border-success rounded bg-success-subtle">
                          <h6 className="fw-bold text-success mb-2">Will Be Preserved</h6>
                          <ul className="mb-0 ps-3 fs-12">
                            <li>Primary Super Admin account, email &amp; password hash</li>
                            <li>Built-in system roles &amp; permissions</li>
                            <li>Company profile, logo &amp; branding</li>
                            <li>System Chart of Accounts (balances reset to 0)</li>
                            <li>Software version, release history, backup &amp; reset history, schema &amp; migrations</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="text-muted fs-12">
                      Tables inspected: <strong>{dry.totalTables}</strong> · Unclassified tables:{" "}
                      <strong className={(dry.unclassifiedTables?.length || 0) > 0 ? "text-danger" : "text-success"}>
                        {dry.unclassifiedTables?.length || 0}
                      </strong>{" "}
                      · Accounts to zero: <strong>{dry.accountsProposedForReset ?? 0}</strong> · System records preserved:{" "}
                      <strong>{dry.totalRecordsPreserved ?? 0}</strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Destructive Execution Panel */}
              <div className="col-lg-5">
                <div className="card border-danger h-100">
                  <div className="card-header bg-danger text-white">
                    <h5 className="card-title text-white mb-0">
                      <i className="ti ti-shield-exclamation me-2" />
                      Authorize &amp; Execute Factory Reset
                    </h5>
                  </div>
                  <div className="card-body fs-13">
                    <form onSubmit={handlePrepare}>
                      <p className="text-muted fs-12">
                        Step 1: Re-enter your Super Admin password to generate a dry-run manifest and create a verified complete backup before confirmation.
                      </p>
                      <div className="mb-3">
                        <label className="form-label fw-medium">Super Admin Password</label>
                        <input
                          type="password"
                          className="form-control form-control-sm"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          disabled={hasBlockers}
                          required
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-outline-danger btn-sm w-100 fw-bold"
                        disabled={preparing || executing || hasBlockers}
                      >
                        {preparing ? "Creating & Verifying Backup..." : "Prepare Factory Reset & Create Backup"}
                      </button>
                    </form>

                    {preparedOp && (
                      <div className="mt-3 pt-3 border-top">
                        <div className="fw-bold text-danger mb-2">
                          {preparedOp.operationReference} — {preparedOp.status}
                        </div>
                        {preparedOp.backupReference && (
                          <div className="fs-12 text-success mb-2">
                            Verified Backup: <strong>{preparedOp.backupReference}</strong>
                          </div>
                        )}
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
                          <form onSubmit={handleExecute} className="mt-2">
                            <label className="form-label fs-12 fw-bold text-danger">
                              Step 2: Type <code>{confirmPhraseRequired}</code> to permanently wipe business data:
                            </label>
                            <input
                              type="text"
                              className="form-control form-control-sm border-danger mb-2"
                              value={confirmPhrase}
                              onChange={(e) => setConfirmPhrase(e.target.value)}
                              required
                            />
                            <button
                              type="submit"
                              className="btn btn-danger btn-sm w-100 fw-bold"
                              disabled={executing || confirmPhrase.trim() !== confirmPhraseRequired}
                            >
                              {executing ? "Executing Factory Reset..." : "Factory Reset POS"}
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Factory Reset History */}
            <div className="card">
              <div className="card-header bg-white">
                <h5 className="card-title mb-0">Factory Reset History</h5>
              </div>
              <div className="card-body p-0">
                <div className="table-responsive">
                  <table className="table table-hover align-middle mb-0 fs-13">
                    <thead className="table-light">
                      <tr>
                        <th>Operation Ref</th>
                        <th>Date &amp; Time</th>
                        <th>Authorized By</th>
                        <th>Environment / DB</th>
                        <th>Backup Ref</th>
                        <th>Records Removed</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="text-center py-3 text-muted">
                            No Factory Reset operations recorded yet.
                          </td>
                        </tr>
                      ) : (
                        history.map((h) => (
                          <tr key={h.id}>
                            <td className="fw-bold">{h.operationReference}</td>
                            <td>{formatDateTimeSafe(h.createdAt)}</td>
                            <td>{h.authorizedByName || h.requestedByName}</td>
                            <td>
                              {h.environment} / <code>{h.databaseName}</code>
                            </td>
                            <td>{h.backupReference || "—"}</td>
                            <td>{h.recordsRemovedCount}</td>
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

export default FactoryReset;
