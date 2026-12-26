import React, { useEffect, useState, useCallback } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { formatDateTimeSafe } from "./ReleaseDetailsModal";
import UploadBackupModal from "./UploadBackupModal";
import RestoreBackupModal from "./RestoreBackupModal";

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return "0 B";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBackupType(type) {
  const map = {
    MANUAL: "Manual Backup",
    PRE_FACTORY_RESET: "Pre-Factory-Reset",
    PRE_SETTINGS_RESET: "Pre-Settings-Reset",
    PRE_RESTORE: "Pre-Restore",
    EXTERNAL_SQL: "External SQL",
    EXTERNAL_COMPRESSED: "External .sql.gz",
    EXTERNAL_NATIVE: "External Native",
  };
  return map[type] || type;
}

function getStatusBadge(status) {
  const map = {
    UPLOADED: { label: "Uploaded", cls: "bg-info text-dark" },
    PENDING: { label: "Verification Pending", cls: "bg-warning text-dark" },
    CHECKSUM_VERIFIED: { label: "Checksum Verified", cls: "bg-primary" },
    CHECKSUM_MISMATCH: { label: "Checksum Mismatch", cls: "bg-danger" },
    VERIFIED: { label: "Verified", cls: "bg-success" },
    RESTORE_TEST_PASSED: { label: "Restore Test Passed", cls: "bg-success" },
    RESTORE_TEST_FAILED: { label: "Restore Test Failed", cls: "bg-danger" },
    INCOMPATIBLE: { label: "Incompatible", cls: "bg-danger" },
    READY_TO_RESTORE: { label: "Ready to Restore", cls: "bg-success" },
    RESTORED: { label: "Restored", cls: "bg-dark" },
    FAILED: { label: "Failed", cls: "bg-danger" },
  };
  return map[status] || { label: status || "Unknown", cls: "bg-secondary" };
}

const BackupRestore = () => {
  const [backups, setBackups] = useState([]);
  const [restoreHistory, setRestoreHistory] = useState([]);
  const [targetContext, setTargetContext] = useState({
    currentEnvironment: "development",
    currentDatabase: "dreamspos",
    currentSoftwareVersion: "1.0.0",
    liveRestoreEnabled: true,
    confirmationPhrase: "RESTORE DATABASE",
  });
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [testingId, setTestingId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Modals
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [detailTarget, setDetailTarget] = useState(null);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteConfirmRef, setDeleteConfirmRef] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [bkpRes, histRes] = await Promise.all([
        apiClient.get("/version-control/backups"),
        apiClient.get("/version-control/backups/restore/history").catch(() => ({ data: { data: { items: [] } } })),
      ]);
      const d = bkpRes.data?.data || {};
      setBackups(d.items || []);
      setRestoreHistory(histRes.data?.data?.items || []);
      setTargetContext({
        currentEnvironment: d.environment || "development",
        currentDatabase: d.currentDatabase || "dreamspos",
        currentSoftwareVersion: d.currentSoftwareVersion || "1.0.0",
        liveRestoreEnabled: Boolean(d.liveRestoreEnabled),
        confirmationPhrase: d.confirmationPhrase || "RESTORE DATABASE",
      });
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load backup and restore records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateBackup = async () => {
    setCreating(true);
    setError("");
    setSuccess("");
    try {
      const res = await apiClient.post("/version-control/backups");
      const b = res.data?.data;
      setSuccess(`Complete backup ${b?.backupReference} created and verified (${formatBytes(b?.fileSizeBytes)}).`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Backup creation failed.");
    } finally {
      setCreating(false);
    }
  };

  const handleVerify = async (bkp) => {
    setError("");
    setSuccess("");
    try {
      const res = await apiClient.post(`/version-control/backups/${bkp.id}/verify`);
      setSuccess(res.data?.message || `Backup ${bkp.backupReference} verified.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Backup verification failed.");
    }
  };

  const handleTestRestore = async (bkp) => {
    setTestingId(bkp.id);
    setError("");
    setSuccess("");
    try {
      const res = await apiClient.post(`/version-control/backups/${bkp.id}/test-restore`);
      setSuccess(res.data?.message || `Isolated test restore completed for ${bkp.backupReference}.`);
      const updated = res.data?.data?.backup;
      if (updated) setDetailTarget(updated);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Isolated test restore failed.");
      await loadData();
    } finally {
      setTestingId(null);
    }
  };

  const handleDownload = async (bkp) => {
    setError("");
    try {
      const res = await apiClient.get(`/version-control/backups/${bkp.id}/download`, {
        responseType: "blob",
      });
      const ext = bkp.isEncrypted ? ".alfabkp" : ".sql";
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${bkp.backupReference}-${bkp.originalDatabase || bkp.databaseName}${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to download backup.");
    }
  };

  const handleDeleteBackup = async (e) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setError("");
    setSuccess("");
    try {
      await apiClient.delete(`/version-control/backups/${deleteTarget.id}`, {
        data: { confirmReference: deleteConfirmRef.trim() },
      });
      setSuccess(`Backup ${deleteTarget.backupReference} permanently deleted.`);
      setDeleteTarget(null);
      setDeleteConfirmRef("");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete backup.");
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4>Backup &amp; Restore</h4>
            <h6>
              Create, upload, verify, test-restore, and manage encrypted ALFAPOS backups ({targetContext.currentEnvironment.toUpperCase()} ·{" "}
              <code>{targetContext.currentDatabase}</code> · v{targetContext.currentSoftwareVersion})
            </h6>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadData} disabled={loading}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
            <button
              type="button"
              className="btn btn-outline-primary btn-sm fw-semibold"
              onClick={() => setShowUploadModal(true)}
            >
              <i className="ti ti-upload me-1" /> Upload Backup
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm fw-semibold"
              disabled={creating}
              onClick={handleCreateBackup}
            >
              <i className="ti ti-database-export me-1" />
              {creating ? "Creating & Verifying..." : "Create Complete Backup"}
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {success && <div className="alert alert-success py-2 fs-13">{success}</div>}

        {/* Backups Listing */}
        <div className="card mb-4">
          <div className="card-header bg-white d-flex justify-content-between align-items-center">
            <h5 className="card-title mb-0">Backup Vault ({backups.length})</h5>
            <span className="text-muted fs-12">
              Isolated Test Restore is required before live database restore.
            </span>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 fs-12">
                <thead className="table-light">
                  <tr>
                    <th>Backup Ref &amp; Name</th>
                    <th>Date &amp; Time</th>
                    <th>Type &amp; Source</th>
                    <th>Original DB / Env</th>
                    <th>Version</th>
                    <th>Size</th>
                    <th>Verification</th>
                    <th>By</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="text-center py-4">
                        <div className="spinner-border spinner-border-sm text-primary" />
                      </td>
                    </tr>
                  ) : backups.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-4 text-muted">
                        No backups in vault yet. Click Create Complete Backup or Upload Backup.
                      </td>
                    </tr>
                  ) : (
                    backups.map((b) => {
                      const badge = getStatusBadge(b.verificationStatus);
                      const isExternal = b.backupSource === "EXTERNAL_UPLOAD";
                      return (
                        <tr key={b.id}>
                          <td>
                            <div className="fw-bold text-primary">{b.backupReference}</div>
                            {b.backupName && b.backupName !== b.backupReference && (
                              <div className="text-muted text-truncate" style={{ maxWidth: 190 }} title={b.backupName}>
                                {b.backupName}
                              </div>
                            )}
                          </td>
                          <td className="text-nowrap">{formatDateTimeSafe(b.createdAt)}</td>
                          <td>
                            <div>{formatBackupType(b.backupType)}</div>
                            <span className={`badge ${isExternal ? "bg-info-subtle text-info" : "bg-light text-dark border"}`}>
                              {isExternal ? "External Upload" : "System Generated"}
                            </span>
                            {b.isEncrypted && (
                              <span className="badge bg-dark-subtle text-dark ms-1" title="AES-256-GCM Encrypted">
                                <i className="ti ti-lock" />
                              </span>
                            )}
                          </td>
                          <td>
                            <code>{b.originalDatabase || b.databaseName}</code>
                            <div className="text-muted text-uppercase fs-11">{b.originalEnvironment || b.environment}</div>
                          </td>
                          <td className="text-nowrap">{b.softwareVersion}</td>
                          <td className="text-nowrap">{formatBytes(b.fileSizeBytes)}</td>
                          <td>
                            <span className={`badge ${badge.cls}`} title={b.verificationNotes}>
                              {badge.label}
                            </span>
                            {b.restoreVerified && (
                              <div className="text-success fs-11 mt-1">
                                <i className="ti ti-circle-check me-1" />
                                Restore Tested
                              </div>
                            )}
                          </td>
                          <td className="text-truncate" style={{ maxWidth: 120 }} title={b.createdByName}>
                            {b.createdByName}
                          </td>
                          <td className="text-end text-nowrap">
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-secondary px-2 py-1"
                                title="View Details & Preview"
                                onClick={() => setDetailTarget(b)}
                              >
                                <i className="ti ti-eye" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-primary px-2 py-1"
                                title="Verify Backup Checksum"
                                onClick={() => handleVerify(b)}
                              >
                                <i className="ti ti-shield-check" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-info px-2 py-1"
                                title="Run Isolated Test Restore"
                                disabled={testingId === b.id}
                                onClick={() => handleTestRestore(b)}
                              >
                                <i className={`ti ${testingId === b.id ? "ti-loader" : "ti-test-pipe"}`} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-success px-2 py-1"
                                title="Download Backup"
                                disabled={b.backupStatus !== "COMPLETED"}
                                onClick={() => handleDownload(b)}
                              >
                                <i className="ti ti-download" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-warning px-2 py-1"
                                title={
                                  b.restoreVerified
                                    ? "Controlled Database Restore"
                                    : "Run Isolated Test Restore first"
                                }
                                disabled={!b.restoreVerified}
                                onClick={() => setRestoreTarget(b)}
                              >
                                <i className="ti ti-history" />
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-danger px-2 py-1"
                                title="Delete Backup"
                                onClick={() => {
                                  setDeleteTarget(b);
                                  setDeleteConfirmRef("");
                                }}
                              >
                                <i className="ti ti-trash" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Restore History */}
        <div className="card">
          <div className="card-header bg-white">
            <h5 className="card-title mb-0">Restore History</h5>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 fs-12">
                <thead className="table-light">
                  <tr>
                    <th>Operation Ref</th>
                    <th>Backup Ref</th>
                    <th>Source</th>
                    <th>Source → Destination DB</th>
                    <th>Pre-Restore Backup</th>
                    <th>Authorized By</th>
                    <th>Started / Completed</th>
                    <th>Status &amp; Recovery</th>
                  </tr>
                </thead>
                <tbody>
                  {restoreHistory.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-3 text-muted">
                        No database restore operations recorded yet.
                      </td>
                    </tr>
                  ) : (
                    restoreHistory.map((h) => (
                      <tr key={h.operationReference}>
                        <td className="fw-bold">{h.operationReference}</td>
                        <td>{h.backupReference || "—"}</td>
                        <td>{h.backupSource === "EXTERNAL_UPLOAD" ? "External Upload" : "System Generated"}</td>
                        <td>
                          <code>{h.sourceDatabase}</code> → <code>{h.destinationDatabase}</code>
                          <div className="text-muted text-uppercase fs-11">{h.environment}</div>
                        </td>
                        <td>{h.preRestoreBackupReference || "—"}</td>
                        <td>{h.authorizedByName}</td>
                        <td className="text-nowrap">
                          <div>{formatDateTimeSafe(h.startedAt)}</div>
                          {h.completedAt && <div className="text-muted fs-11">{formatDateTimeSafe(h.completedAt)}</div>}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              h.status === "COMPLETED"
                                ? "bg-success"
                                : h.status === "ROLLED_BACK"
                                  ? "bg-warning text-dark"
                                  : h.status === "FAILED"
                                    ? "bg-danger"
                                    : "bg-secondary"
                            }`}
                          >
                            {h.status}
                          </span>
                          {h.recoveryStatus && h.recoveryStatus !== "NOT_NEEDED" && (
                            <div className="fs-11 text-muted mt-1">{h.recoveryStatus}</div>
                          )}
                          {h.failureDetails && (
                            <div className="fs-11 text-danger mt-1">{h.failureDetails}</div>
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

      {/* Upload External Backup Modal */}
      {showUploadModal && (
        <UploadBackupModal
          onClose={() => setShowUploadModal(false)}
          onUploaded={async (uploadedBkp, msg) => {
            setShowUploadModal(false);
            setSuccess(msg || `External backup ${uploadedBkp?.backupReference} uploaded and verified.`);
            await loadData();
          }}
        />
      )}

      {/* Backup Details & Isolated Restore Preview Modal */}
      {detailTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1070 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  Backup Details — {detailTarget.backupReference}
                </h5>
                <button type="button" className="btn-close" onClick={() => setDetailTarget(null)} />
              </div>
              <div className="modal-body fs-13">
                <div className="row g-2 mb-3 fs-12">
                  <div className="col-md-6"><strong>Name:</strong> {detailTarget.backupName}</div>
                  <div className="col-md-6"><strong>Source:</strong> {detailTarget.backupSource} ({detailTarget.scopeType})</div>
                  <div className="col-md-6"><strong>Original DB:</strong> <code>{detailTarget.originalDatabase}</code> ({detailTarget.originalEnvironment})</div>
                  <div className="col-md-6"><strong>Format:</strong> {detailTarget.backupFormat} {detailTarget.isEncrypted ? "· AES-256-GCM Encrypted" : ""}</div>
                  <div className="col-md-6"><strong>Checksum Source:</strong> {detailTarget.checksumSource}</div>
                  <div className="col-md-6"><strong>Migrations:</strong> {detailTarget.schemaMigrationCount}</div>
                  {detailTarget.remarks && <div className="col-12"><strong>Remarks:</strong> {detailTarget.remarks}</div>}
                  <div className="col-12 text-muted"><strong>Verification Notes:</strong> {detailTarget.verificationNotes}</div>
                </div>

                {detailTarget.restorePreview ? (
                  <div className="border rounded p-3 bg-light fs-12">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <h6 className="fw-bold mb-0">Isolated Test Restore Preview</h6>
                      <span className={`badge ${detailTarget.restorePreview.compatible ? "bg-success" : "bg-danger"}`}>
                        {detailTarget.restorePreview.compatibilityStatus}
                      </span>
                    </div>
                    <div className="row g-2 mb-2">
                      <div className="col-sm-4">Tables: <strong>{detailTarget.restorePreview.tablesCount}</strong></div>
                      <div className="col-sm-4">Products: <strong>{detailTarget.restorePreview.records?.products ?? 0}</strong></div>
                      <div className="col-sm-4">Stock Balances: <strong>{detailTarget.restorePreview.records?.stockBalances ?? 0}</strong></div>
                      <div className="col-sm-4">Sales / Invoices: <strong>{detailTarget.restorePreview.records?.sales ?? 0} / {detailTarget.restorePreview.records?.invoices ?? 0}</strong></div>
                      <div className="col-sm-4">Purchases: <strong>{detailTarget.restorePreview.records?.purchases ?? 0}</strong></div>
                      <div className="col-sm-4">Customers / Suppliers: <strong>{detailTarget.restorePreview.records?.customers ?? 0} / {detailTarget.restorePreview.records?.suppliers ?? 0}</strong></div>
                      <div className="col-sm-4">Credit Ledgers: <strong>{detailTarget.restorePreview.records?.customerLedgerEntries ?? 0}</strong></div>
                      <div className="col-sm-4">Accounts / Total Bal: <strong>{detailTarget.restorePreview.records?.accounts ?? 0} / Rs {detailTarget.restorePreview.records?.totalAccountBalance ?? 0}</strong></div>
                      <div className="col-sm-4">Users / Roles: <strong>{detailTarget.restorePreview.records?.users ?? 0} / {detailTarget.restorePreview.records?.roles ?? 0}</strong></div>
                      <div className="col-sm-4">Stores / Warehouses: <strong>{detailTarget.restorePreview.records?.stores ?? 0} / {detailTarget.restorePreview.records?.warehouses ?? 0}</strong></div>
                      <div className="col-sm-4">HRM Employees: <strong>{detailTarget.restorePreview.records?.employees ?? 0}</strong></div>
                      <div className="col-sm-4">Missing Assets: <strong>{detailTarget.restorePreview.missingAssetsCount ?? 0}</strong></div>
                    </div>
                    {(detailTarget.restorePreview.warnings || []).length > 0 && (
                      <div className="alert alert-warning py-2 mb-0 fs-11">
                        <strong>Compatibility &amp; Scope Warnings:</strong>
                        <ul className="mb-0 ps-3 mt-1">
                          {detailTarget.restorePreview.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="alert alert-secondary fs-12 mb-0">
                    No isolated test restore has been run for this backup yet. Click <strong>Run Test Restore</strong> to inspect schema compatibility and record counts safely in a scratch database.
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline-info btn-sm"
                  disabled={testingId === detailTarget.id}
                  onClick={() => handleTestRestore(detailTarget)}
                >
                  {testingId === detailTarget.id ? "Testing in Scratch DB..." : "Run Isolated Test Restore"}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetailTarget(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Controlled Restore Modal */}
      {restoreTarget && (
        <RestoreBackupModal
          backup={restoreTarget}
          targetContext={targetContext}
          onClose={() => setRestoreTarget(null)}
          onCompleted={async (msg) => {
            if (msg) setSuccess(msg);
            await loadData();
          }}
        />
      )}

      {/* Delete Backup Confirmation Modal */}
      {deleteTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1070 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">Delete Backup?</h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <form onSubmit={handleDeleteBackup}>
                <div className="modal-body fs-13">
                  <p>
                    Type <strong>{deleteTarget.backupReference}</strong> to permanently delete this backup from the vault.
                  </p>
                  <input
                    type="text"
                    className="form-control"
                    placeholder={deleteTarget.backupReference}
                    value={deleteConfirmRef}
                    onChange={(e) => setDeleteConfirmRef(e.target.value)}
                    required
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteTarget(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-danger btn-sm"
                    disabled={deleteConfirmRef.trim() !== deleteTarget.backupReference}
                  >
                    Delete Backup
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <CommonFooter />
    </div>
  );
};

export default BackupRestore;
