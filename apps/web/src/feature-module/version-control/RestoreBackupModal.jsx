import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../core/apiClient";

const RESTORE_STAGES = [
  "Verifying Super Admin",
  "Validating Backup",
  "Checking Database Compatibility",
  "Testing Restore",
  "Waiting for Final Confirmation",
  "Enabling Maintenance Mode",
  "Creating Pre-Restore Backup",
  "Verifying Recovery Backup",
  "Restoring Database",
  "Verifying Database Integrity",
  "Checking Application Health",
  "Completing Restore",
];

const RestoreBackupModal = ({ backup, targetContext, onClose, onCompleted }) => {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmDestination, setConfirmDestination] = useState(targetContext?.currentDatabase || "");
  const [preparing, setPreparing] = useState(false);
  const [prepared, setPrepared] = useState(null);

  const [acknowledgeReplacement, setAcknowledgeReplacement] = useState(false);
  const [confirmationPhrase, setConfirmationPhrase] = useState("");
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState("");

  const preview = backup?.restorePreview || null;
  const requiredPhrase = targetContext?.confirmationPhrase || "RESTORE DATABASE";
  const currentDb = targetContext?.currentDatabase || backup?.databaseName || "";
  const currentEnv = targetContext?.currentEnvironment || "development";
  const liveRestoreEnabled = Boolean(targetContext?.liveRestoreEnabled);

  const handlePrepare = async (e) => {
    e.preventDefault();
    setError("");
    setPreparing(true);
    try {
      const res = await apiClient.post(`/version-control/backups/${backup.id}/restore/prepare`, {
        password,
        confirmDestination: confirmDestination.trim(),
      });
      setPrepared(res.data?.data || null);
      setPassword("");
    } catch (err) {
      setError(err?.response?.data?.message || "Restore preparation failed.");
    } finally {
      setPreparing(false);
    }
  };

  const handleExecute = async (e) => {
    e.preventDefault();
    if (!prepared?.operation?.id) return;
    setError("");
    setExecuting(true);
    try {
      const res = await apiClient.post(`/version-control/backups/${backup.id}/restore/execute`, {
        operationId: prepared.operation.id,
        confirmationToken: prepared.confirmationToken,
        confirmationPhrase: confirmationPhrase.trim(),
        confirmDestination: confirmDestination.trim(),
        acknowledgeReplacement,
      });
      setPrepared((prev) => ({ ...prev, operation: res.data?.data?.operation || prev?.operation }));
      onCompleted && onCompleted(res.data?.message);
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
      }, 1800);
    } catch (err) {
      const msg = err?.response?.data?.message || "Database restore failed and was rolled back.";
      setError(msg);
      setExecuting(false);
      // Fetch authoritative terminal operation status (ROLLED_BACK / FAILED) from backend
      try {
        const opRes = await apiClient.get(`/version-control/operations/${prepared.operation.id}`);
        if (opRes.data?.data) {
          setPrepared((prev) => ({
            ...prev,
            confirmationToken: "",
            operation: opRes.data.data,
          }));
        } else {
          setPrepared((prev) => ({
            ...prev,
            confirmationToken: "",
            operation: { ...(prev?.operation || {}), status: "FAILED", failureDetails: msg },
          }));
        }
      } catch {
        setPrepared((prev) => ({
          ...prev,
          confirmationToken: "",
          operation: { ...(prev?.operation || {}), status: "FAILED", failureDetails: msg },
        }));
      }
      setConfirmationPhrase("");
      setAcknowledgeReplacement(false);
      onCompleted && onCompleted();
    }
  };

  const stageStatusMap = {};
  for (const s of prepared?.operation?.stages || []) {
    stageStatusMap[s.stage] = s.status;
  }

  return (
    <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.6)", zIndex: 1075 }}>
      <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content border-danger">
          <div className="modal-header bg-danger text-white">
            <h5 className="modal-title text-white fw-bold">
              <i className="ti ti-database-import me-2" />
              Controlled Database Restore — {backup.backupReference}
            </h5>
            <button type="button" className="btn-close btn-close-white" disabled={executing} onClick={onClose} />
          </div>
          <div className="modal-body fs-13">
            {/* Prominent Warning */}
            <div className="alert alert-danger py-2 fs-12 mb-3">
              <strong>Warning:</strong> Restoring this backup will replace the existing database records with records from the selected backup. Transactions created after the backup date may be lost.
            </div>

            {/* Destination Protection Comparison */}
            <div className="row g-2 mb-3">
              <div className="col-md-6">
                <div className="border rounded p-2 bg-light h-100">
                  <div className="fw-bold text-primary fs-12 mb-1">Source Backup</div>
                  <div className="fs-12">
                    Original Environment: <strong className="text-uppercase">{backup.originalEnvironment || backup.environment}</strong>
                  </div>
                  <div className="fs-12">
                    Original Database: <code>{backup.originalDatabase || backup.databaseName}</code>
                  </div>
                  <div className="fs-12">
                    Backup Version: <strong>{backup.softwareVersion}</strong>
                  </div>
                  <div className="fs-12">
                    Scope:{" "}
                    <span className="badge bg-secondary-subtle text-dark">
                      {backup.scopeType === "COMPLETE" ? "Complete Backup" : "Database-Only Backup"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="col-md-6">
                <div className="border border-danger rounded p-2 bg-danger-subtle h-100">
                  <div className="fw-bold text-danger fs-12 mb-1">Restore Destination (Locked)</div>
                  <div className="fs-12">
                    Current Environment: <strong className="text-uppercase">{currentEnv}</strong>
                  </div>
                  <div className="fs-12">
                    Current Database: <code>{currentDb}</code>
                  </div>
                  <div className="fs-12">
                    Installed Version: <strong>ALFAPOS v{targetContext?.currentSoftwareVersion || "1.0.0"}</strong>
                  </div>
                  <div className="fs-12">
                    Mode:{" "}
                    <span className={`badge ${liveRestoreEnabled ? "bg-success" : "bg-danger"}`}>
                      {liveRestoreEnabled ? "Authorized Dev Restore" : "Production Protected"}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {preview && (
              <div className="border rounded p-2 mb-3 bg-white fs-12">
                <div className="fw-bold mb-1">Isolated Test Restore Preview Summary</div>
                <div className="d-flex flex-wrap gap-3">
                  <span>Tables: <strong>{preview.tablesCount}</strong></span>
                  <span>Migrations: <strong>{preview.migrationCount}</strong></span>
                  <span>Products: <strong>{preview.records?.products ?? 0}</strong></span>
                  <span>Sales: <strong>{preview.records?.sales ?? 0}</strong></span>
                  <span>Customers: <strong>{preview.records?.customers ?? 0}</strong></span>
                  <span>Users: <strong>{preview.records?.users ?? 0}</strong></span>
                  <span>Missing Assets: <strong>{preview.missingAssetsCount ?? 0}</strong></span>
                </div>
              </div>
            )}

            {error && <div className="alert alert-danger py-2 fs-12">{error}</div>}

            {!prepared ? (
              <form onSubmit={handlePrepare}>
                <div className="row g-3 mb-3">
                  <div className="col-md-6">
                    <label className="form-label fw-medium">Confirm Restore Destination Database</label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={confirmDestination}
                      onChange={(e) => setConfirmDestination(e.target.value)}
                      placeholder={currentDb}
                      required
                    />
                    <div className="form-text fs-11">
                      Must match active database <code>{currentDb}</code>.
                    </div>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label fw-medium">Super Admin Password</label>
                    <input
                      type="password"
                      className="form-control form-control-sm"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="btn btn-warning btn-sm fw-bold"
                  disabled={preparing || confirmDestination.trim() !== currentDb || !password}
                >
                  {preparing ? "Verifying Super Admin & Preparing..." : "Step 1: Authorize & Prepare Restore"}
                </button>
              </form>
            ) : !prepared.liveRestoreAllowed ? (
              <div className="alert alert-warning fs-12 mb-0">
                <div className="fw-bold mb-1">Production Safeguard Active</div>
                <ul className="mb-0 ps-3">
                  {(prepared.recoveryProcedure || []).map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div>
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                  <div className="fw-bold">
                    Operation {prepared.operation?.operationReference}
                  </div>
                  <span
                    className={`badge ${
                      prepared.operation?.status === "COMPLETED"
                        ? "bg-success"
                        : prepared.operation?.status === "ROLLED_BACK"
                          ? "bg-warning text-dark"
                          : prepared.operation?.status === "FAILED"
                            ? "bg-danger"
                            : "bg-primary"
                    }`}
                  >
                    {prepared.operation?.status}
                  </span>
                </div>

                {["FAILED", "ROLLED_BACK", "CANCELLED"].includes(prepared.operation?.status) && (
                  <div className="alert alert-warning py-2 fs-12 mb-3">
                    <div className="fw-bold">
                      Operation ended with status: {prepared.operation?.status}
                    </div>
                    {prepared.operation?.preservedSummary?.recoveryStatus && (
                      <div>
                        Recovery Status: <strong>{prepared.operation.preservedSummary.recoveryStatus}</strong>
                      </div>
                    )}
                    <div className="mt-1">
                      This operation is closed and cannot be re-executed. Click below to start a fresh restore authorization.
                    </div>
                    <button
                      type="button"
                      className="btn btn-outline-dark btn-xs mt-2"
                      onClick={() => {
                        setPrepared(null);
                        setError("");
                        setConfirmationPhrase("");
                        setAcknowledgeReplacement(false);
                      }}
                    >
                      Start New Restore Authorization
                    </button>
                  </div>
                )}

                {/* 12-Stage Real Progress Checklist */}
                <div className="row g-1 mb-3 fs-11">
                  {RESTORE_STAGES.map((stage, idx) => {
                    const st = stageStatusMap[stage] || "PENDING";
                    return (
                      <div className="col-md-6" key={stage}>
                        <span
                          className={`badge me-1 ${
                            st === "DONE"
                              ? "bg-success"
                              : st === "FAILED"
                                ? "bg-danger"
                                : st === "IN_PROGRESS"
                                  ? "bg-warning text-dark"
                                  : "bg-light text-muted border"
                          }`}
                        >
                          {idx + 1}. {st}
                        </span>
                        <span>{stage}</span>
                      </div>
                    );
                  })}
                </div>

                {prepared.operation?.status === "AWAITING_CONFIRMATION" && (
                  <form onSubmit={handleExecute} className="border-top pt-3">
                    <div className="form-check mb-2">
                      <input
                        id="ackReplaceChk"
                        type="checkbox"
                        className="form-check-input"
                        checked={acknowledgeReplacement}
                        onChange={(e) => setAcknowledgeReplacement(e.target.checked)}
                      />
                      <label className="form-check-label fs-12 fw-medium" htmlFor="ackReplaceChk">
                        I acknowledge that existing database records in <code>{currentDb}</code> will be replaced and a verified Pre-Restore backup will be created automatically before cutover.
                      </label>
                    </div>
                    <div className="mb-3">
                      <label className="form-label fs-12 fw-bold text-danger">
                        Type <code>{requiredPhrase}</code> to execute controlled restore:
                      </label>
                      <input
                        type="text"
                        className="form-control form-control-sm border-danger"
                        value={confirmationPhrase}
                        onChange={(e) => setConfirmationPhrase(e.target.value)}
                        disabled={executing}
                        required
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-danger btn-sm fw-bold w-100"
                      disabled={
                        executing ||
                        !acknowledgeReplacement ||
                        confirmationPhrase.trim() !== requiredPhrase
                      }
                    >
                      {executing ? "Executing Controlled Restore (Maintenance Mode Active)..." : "Restore Database"}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary btn-sm" disabled={executing} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RestoreBackupModal;
