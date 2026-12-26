import React, { useState, useRef } from "react";
import { apiClient } from "../../core/apiClient";

const ACCEPTED_EXTS = [".sql", ".gz", ".alfabkp"];

const UploadBackupModal = ({ onClose, onUploaded }) => {
  const [backupType, setBackupType] = useState("EXTERNAL_SQL");
  const [originalEnvironment, setOriginalEnvironment] = useState("");
  const [backupName, setBackupName] = useState("");
  const [remarks, setRemarks] = useState("");
  const [backupFile, setBackupFile] = useState(null);
  const [checksumFile, setChecksumFile] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  const fileInputRef = useRef(null);
  const checksumInputRef = useRef(null);

  const selectBackupFile = (file) => {
    setError("");
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz") || lower.endsWith(".zip") || lower.endsWith(".exe")) {
      setError("Application archives (.tar.gz/.zip) and executables are not permitted. Select a .sql, .sql.gz, or .alfabkp file.");
      return;
    }
    const valid = ACCEPTED_EXTS.some((ext) => lower.endsWith(ext));
    if (!valid) {
      setError("Unsupported file format. Allowed formats: MySQL .sql, compressed .sql.gz, or native .alfabkp.");
      return;
    }
    setBackupFile(file);
    if (lower.endsWith(".sql.gz")) setBackupType("EXTERNAL_COMPRESSED");
    else if (lower.endsWith(".alfabkp")) setBackupType("EXTERNAL_NATIVE");
    else setBackupType("EXTERNAL_SQL");
    if (!backupName) {
      setBackupName(file.name.replace(/\.(sql\.gz|sql|alfabkp)$/i, ""));
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) selectBackupFile(f);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!backupFile) {
      setError("Please select a MySQL backup file (.sql, .sql.gz, or .alfabkp).");
      return;
    }

    const formData = new FormData();
    formData.append("backupFile", backupFile);
    if (checksumFile) formData.append("checksumFile", checksumFile);
    formData.append("backupType", backupType);
    if (backupName.trim()) formData.append("backupName", backupName.trim());
    if (remarks.trim()) formData.append("remarks", remarks.trim());
    if (originalEnvironment) formData.append("originalEnvironment", originalEnvironment);

    setUploading(true);
    setProgress(0);
    try {
      const res = await apiClient.post("/version-control/backups/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" },
        onUploadProgress: (evt) => {
          if (evt.total) {
            setProgress(Math.min(100, Math.round((evt.loaded * 100) / evt.total)));
          }
        },
      });
      onUploaded(res.data?.data, res.data?.message);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to upload and verify external backup.");
      setUploading(false);
    }
  };

  return (
    <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1070 }}>
      <div className="modal-dialog modal-lg modal-dialog-centered">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title fw-bold">
              <i className="ti ti-upload me-2 text-primary" />
              Upload External Database Backup
            </h5>
            <button type="button" className="btn-close" disabled={uploading} onClick={onClose} />
          </div>
          <form onSubmit={handleSubmit}>
            <div className="modal-body fs-13">
              <div className="alert alert-info py-2 fs-12 mb-3">
                <i className="ti ti-shield-lock me-1" />
                Uploaded backups are verified for SQL safety and SHA-256 integrity, encrypted at rest (AES-256-GCM) outside webroot, and <strong>never</strong> restored automatically.
              </div>

              {error && <div className="alert alert-danger py-2 fs-12">{error}</div>}

              <div className="row g-3 mb-3">
                <div className="col-md-6">
                  <label className="form-label fw-medium">Backup Type</label>
                  <select
                    className="form-select form-select-sm"
                    value={backupType}
                    onChange={(e) => setBackupType(e.target.value)}
                    disabled={uploading}
                  >
                    <option value="EXTERNAL_SQL">MySQL SQL Dump (.sql)</option>
                    <option value="EXTERNAL_COMPRESSED">Compressed MySQL Dump (.sql.gz)</option>
                    <option value="EXTERNAL_NATIVE">Native ALFAPOS Encrypted Backup (.alfabkp)</option>
                  </select>
                </div>
                <div className="col-md-6">
                  <label className="form-label fw-medium">Original Environment (Optional)</label>
                  <select
                    className="form-select form-select-sm"
                    value={originalEnvironment}
                    onChange={(e) => setOriginalEnvironment(e.target.value)}
                    disabled={uploading}
                  >
                    <option value="">Auto-detect from SQL metadata</option>
                    <option value="production">Production (e.g. AWS Lightsail)</option>
                    <option value="development">Development (Local)</option>
                    <option value="staging">Staging</option>
                  </select>
                </div>
              </div>

              {/* Drag and Drop Backup File */}
              <div className="mb-3">
                <label className="form-label fw-medium">
                  Backup File <span className="text-danger">*</span>
                </label>
                <div
                  className={`border rounded p-3 text-center ${
                    dragActive ? "border-primary bg-primary-subtle" : "border-dashed bg-light"
                  }`}
                  style={{ cursor: uploading ? "not-allowed" : "pointer" }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  onClick={() => !uploading && fileInputRef.current?.click()}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="d-none"
                    accept=".sql,.gz,.alfabkp"
                    disabled={uploading}
                    onChange={(e) => selectBackupFile(e.target.files?.[0])}
                  />
                  <i className="ti ti-cloud-upload fs-28 text-primary d-block mb-1" />
                  {backupFile ? (
                    <div>
                      <div className="fw-bold text-dark">{backupFile.name}</div>
                      <div className="text-muted fs-12">
                        {(backupFile.size / (1024 * 1024)).toFixed(2)} MB — Click or drop to replace
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="fw-medium">Drag &amp; drop a backup file here, or click to browse</div>
                      <div className="text-muted fs-11">
                        Supported: MySQL <code>.sql</code>, compressed <code>.sql.gz</code>, or native <code>.alfabkp</code>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional SHA256 Checksum File */}
              <div className="mb-3">
                <label className="form-label fw-medium">Optional SHA-256 Verification File (.sha256)</label>
                <div className="input-group input-group-sm">
                  <input
                    ref={checksumInputRef}
                    type="file"
                    className="form-control"
                    accept=".sha256,.txt,.sum"
                    disabled={uploading}
                    onChange={(e) => setChecksumFile(e.target.files?.[0] || null)}
                  />
                  {checksumFile && (
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      disabled={uploading}
                      onClick={() => {
                        setChecksumFile(null);
                        if (checksumInputRef.current) checksumInputRef.current.value = "";
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="form-text fs-11">
                  Supports standard Linux <code>sha256sum</code> files (e.g. <code>mrbilal_pos_...sql.sha256</code>). Only the 64-character hash is extracted.
                </div>
              </div>

              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label fw-medium">Backup Name / Reference</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="e.g. AWS Production Pre-Deployment Backup"
                    value={backupName}
                    onChange={(e) => setBackupName(e.target.value)}
                    disabled={uploading}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label fw-medium">Remarks</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Optional notes about source or purpose"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    disabled={uploading}
                  />
                </div>
              </div>

              {uploading && (
                <div className="mt-3">
                  <div className="d-flex justify-content-between fs-12 mb-1">
                    <span>{progress < 100 ? "Uploading backup file..." : "Verifying SHA-256, inspecting SQL & encrypting..."}</span>
                    <strong>{progress}%</strong>
                  </div>
                  <div className="progress" style={{ height: 8 }}>
                    <div
                      className="progress-bar progress-bar-striped progress-bar-animated bg-primary"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary btn-sm" disabled={uploading} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm fw-semibold" disabled={uploading || !backupFile}>
                <i className="ti ti-shield-check me-1" />
                {uploading ? "Uploading & Verifying..." : "Upload & Verify"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default UploadBackupModal;
