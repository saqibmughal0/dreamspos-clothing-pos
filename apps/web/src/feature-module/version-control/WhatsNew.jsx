import React, { useEffect, useState, useCallback } from "react";
import { APP_VERSION_INFO } from "@dreamspos/shared";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { getEffectiveRole } from "../../core/utils/rbac";
import ReleaseDetailsModal, {
  formatDateSafe,
  formatReleaseChannelLabel,
  formatReleaseTypeLabel,
  splitBulletLines,
} from "./ReleaseDetailsModal";

const WhatsNew = () => {
  const isSuperAdmin = getEffectiveRole() === "SUPER_ADMIN";
  const [releases, setReleases] = useState([]);
  const [installedVersion, setInstalledVersion] = useState(APP_VERSION_INFO.version);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedRelease, setSelectedRelease] = useState(null);

  const loadWhatsNew = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/version-control/releases/whats-new");
      setReleases(res.data?.data?.items || []);
      if (res.data?.data?.installedVersion) {
        setInstalledVersion(res.data.data.installedVersion);
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load What's New.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWhatsNew();
  }, [loadWhatsNew]);

  if (!isSuperAdmin) {
    return (
      <div className="page-wrapper">
        <div className="content">
          <div className="card">
            <div className="card-body text-center py-5">
              <i className="ti ti-shield-lock fs-40 text-danger d-block mb-2" />
              <h5 className="fw-bold text-danger">Access Denied</h5>
              <p className="text-muted mb-0">Version Control is strictly restricted to the Super Admin.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4>What&apos;s New</h4>
            <h6>Published ALFAPOS release notes in descending Semantic Versioning order</h6>
          </div>
          <span className="badge bg-dark fs-12 px-3 py-2">
            Installed Software: ALFAPOS v{installedVersion}
          </span>
        </div>

        <div className="alert alert-info py-2 fs-12 mb-3">
          <i className="ti ti-info-circle me-1" />
          Published release notes document software updates and features. Publishing release notes does not automatically install software updates.
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        {loading ? (
          <div className="card">
            <div className="card-body text-center py-5">
              <div className="spinner-border text-primary" />
            </div>
          </div>
        ) : releases.length === 0 ? (
          <div className="card">
            <div className="card-body text-center py-5 text-muted">
              No published release notes are available yet.
            </div>
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            {releases.map((rel) => {
              const features = splitBulletLines(rel.newFeatures);
              const improvements = splitBulletLines(rel.improvements);
              const bugFixes = splitBulletLines(rel.bugFixes);
              return (
                <div key={rel.id} className="card mb-0">
                  <div className="card-header d-flex flex-wrap align-items-center justify-content-between gap-2 bg-white">
                    <div className="d-flex flex-wrap align-items-center gap-2">
                      <span className="badge bg-primary fs-12">v{rel.versionNumber}</span>
                      <h5 className="mb-0 fw-bold">{rel.title}</h5>
                      {rel.versionNumber === installedVersion && (
                        <span className="badge bg-success-subtle text-success border border-success-subtle">
                          Currently Installed
                        </span>
                      )}
                    </div>
                    <div className="d-flex align-items-center gap-2">
                      <span className="text-muted fs-12">
                        {formatReleaseTypeLabel(rel.releaseType)} · {formatReleaseChannelLabel(rel.releaseChannel)} · {formatDateSafe(rel.releaseDate)}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => setSelectedRelease(rel)}
                      >
                        <i className="ti ti-printer me-1" /> Details / Print
                      </button>
                    </div>
                  </div>
                  <div className="card-body">
                    <div className="row g-3">
                      {features.length > 0 && (
                        <div className="col-md-6">
                          <h6 className="fw-bold text-dark fs-13 mb-2">
                            <i className="ti ti-sparkles text-primary me-1" /> New Features
                          </h6>
                          <ul className="mb-0 ps-3 fs-13">
                            {features.map((f, idx) => (
                              <li key={idx} className="mb-1">{f}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {improvements.length > 0 && (
                        <div className="col-md-6">
                          <h6 className="fw-bold text-dark fs-13 mb-2">
                            <i className="ti ti-trending-up text-success me-1" /> Improvements
                          </h6>
                          <ul className="mb-0 ps-3 fs-13">
                            {improvements.map((imp, idx) => (
                              <li key={idx} className="mb-1">{imp}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {bugFixes.length > 0 && (
                        <div className="col-12">
                          <h6 className="fw-bold text-dark fs-13 mb-2">
                            <i className="ti ti-bug text-warning me-1" /> Bug Fixes
                          </h6>
                          <ul className="mb-0 ps-3 fs-13">
                            {bugFixes.map((fix, idx) => (
                              <li key={idx} className="mb-1">{fix}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <CommonFooter />
      <ReleaseDetailsModal release={selectedRelease} onClose={() => setSelectedRelease(null)} />
    </div>
  );
};

export default WhatsNew;
