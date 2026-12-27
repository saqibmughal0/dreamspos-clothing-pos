import React, { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { APP_VERSION_INFO } from "@dreamspos/shared";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { getEffectiveRole } from "../../core/utils/rbac";
import ReleaseDetailsModal, {
  formatDateSafe,
  formatDateTimeSafe,
  formatReleaseChannelLabel,
  formatReleaseTypeLabel,
  splitBulletLines,
} from "./ReleaseDetailsModal";

const VersionOverview = () => {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedRelease, setSelectedRelease] = useState(null);

  const isSuperAdmin = getEffectiveRole() === "SUPER_ADMIN";
  const frontendVersion = APP_VERSION_INFO.version;

  const loadOverview = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/version-control/overview");
      setOverview(res.data?.data || null);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load version overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const backendVersion = overview?.backendVersion || null;
  const hasVersionMismatch = Boolean(backendVersion && backendVersion !== frontendVersion);
  const latest = overview?.latestPublishedRelease || null;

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
            <h4>Version Overview</h4>
            <h6>Installed ALFAPOS build metadata, release status, and recent updates</h6>
          </div>
          <div className="d-flex align-items-center gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadOverview} disabled={loading}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
            {isSuperAdmin && (
              <Link to="/version-control/manage" className="btn btn-primary btn-sm">
                <i className="ti ti-plus me-1" /> Manage Releases
              </Link>
            )}
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        {hasVersionMismatch && (
          <div className="alert alert-warning d-flex align-items-center gap-2 py-2 fs-13" role="alert">
            <i className="ti ti-alert-triangle fs-18" />
            <div>
              <strong>Frontend / Backend Version Mismatch Detected:</strong> Frontend is running{" "}
              <strong>v{frontendVersion}</strong> while Backend API reports{" "}
              <strong>v{backendVersion}</strong>. Deploy matching builds to prevent API compatibility issues.
            </div>
          </div>
        )}

        {loading ? (
          <div className="card">
            <div className="card-body text-center py-5">
              <div className="spinner-border text-primary" />
            </div>
          </div>
        ) : (
          <>
            {/* Top Summary Banner */}
            <div className="card mb-4 border-0 shadow-sm" style={{ background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)", color: "#fff" }}>
              <div className="card-body p-4 d-flex flex-wrap align-items-center justify-content-between gap-3">
                <div>
                  <span className="badge bg-warning text-dark mb-2">
                    {overview?.releaseChannel || APP_VERSION_INFO.releaseChannel} Channel
                  </span>
                  <h3 className="fw-bold text-white mb-1">
                    {overview?.softwareName || APP_VERSION_INFO.softwareName} v{overview?.installedVersion || frontendVersion}
                  </h3>
                  <p className="mb-0 text-white-50 fs-13">
                    {overview?.developerBranding || APP_VERSION_INFO.developerBranding}
                  </p>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <Link to="/version-control/releases" className="btn btn-light btn-sm">
                    <i className="ti ti-history me-1" /> Release History
                  </Link>
                  <Link to="/version-control/whats-new" className="btn btn-warning btn-sm text-dark fw-semibold">
                    <i className="ti ti-sparkles me-1" /> What&apos;s New
                  </Link>
                  {isSuperAdmin && (
                    <Link to="/version-control/backups" className="btn btn-outline-light btn-sm">
                      <i className="ti ti-database-export me-1" /> Backup &amp; Restore
                    </Link>
                  )}
                </div>
              </div>
            </div>

            {/* Metadata Cards */}
            <div className="row g-3 mb-4">
              {[
                { label: "Software Name", value: overview?.softwareName || "ALFAPOS", icon: "ti-apps" },
                { label: "Installed Version", value: `v${overview?.installedVersion || frontendVersion}`, icon: "ti-tag" },
                { label: "Frontend Build Version", value: `v${frontendVersion}`, icon: "ti-browser" },
                { label: "Backend Build Version", value: backendVersion ? `v${backendVersion}` : "Not Available", icon: "ti-server" },
                { label: "Release Channel", value: overview?.releaseChannel || "Not Available", icon: "ti-git-branch" },
                { label: "Release Type", value: overview?.releaseType || "Not Available", icon: "ti-layers-subtract" },
                { label: "Environment", value: overview?.environment ? String(overview.environment).toUpperCase() : "Not Available", icon: "ti-world" },
                { label: "Release Date", value: formatDateSafe(overview?.releaseDate), icon: "ti-calendar" },
                { label: "Backend Build Date", value: formatDateTimeSafe(overview?.buildDate), icon: "ti-clock" },
                { label: "Last Software Update", value: formatDateSafe(overview?.lastUpdateDate), icon: "ti-refresh" },
              ].map((card) => (
                <div key={card.label} className="col-xl-3 col-lg-4 col-sm-6">
                  <div className="card h-100 mb-0">
                    <div className="card-body py-3">
                      <div className="d-flex align-items-center gap-2 text-muted fs-12 mb-1">
                        <i className={`ti ${card.icon} text-primary`} />
                        <span>{card.label}</span>
                      </div>
                      <div className="fw-bold fs-15 text-dark">{card.value}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="row g-3">
              {/* Latest Published Release Notes */}
              <div className="col-lg-7">
                <div className="card h-100">
                  <div className="card-header d-flex align-items-center justify-content-between">
                    <h5 className="card-title mb-0">Latest Published Release Notes</h5>
                    {latest && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => setSelectedRelease(latest)}
                      >
                        View Full Notes
                      </button>
                    )}
                  </div>
                  <div className="card-body">
                    {!latest ? (
                      <div className="text-muted fs-13 py-3">
                        No published release notes yet.{" "}
                        {isSuperAdmin && (
                          <Link to="/version-control/manage" className="text-primary fw-semibold">
                            Review &amp; publish the initial v1.0.0 draft in Manage Releases.
                          </Link>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <span className="badge bg-primary">v{latest.versionNumber}</span>
                          <span className="fw-bold text-dark">{latest.title}</span>
                          <span className="text-muted fs-12 ms-auto">
                            {formatDateSafe(latest.releaseDate)}
                          </span>
                        </div>
                        {splitBulletLines(latest.newFeatures).length > 0 && (
                          <div className="mb-2">
                            <div className="fw-semibold fs-13 text-dark mb-1">New Features</div>
                            <ul className="mb-0 ps-3 fs-13 text-muted">
                              {splitBulletLines(latest.newFeatures).slice(0, 4).map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {splitBulletLines(latest.improvements).length > 0 && (
                          <div className="mt-2">
                            <div className="fw-semibold fs-13 text-dark mb-1">Improvements</div>
                            <ul className="mb-0 ps-3 fs-13 text-muted">
                              {splitBulletLines(latest.improvements).slice(0, 3).map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Recent Release History */}
              <div className="col-lg-5">
                <div className="card h-100">
                  <div className="card-header d-flex align-items-center justify-content-between">
                    <h5 className="card-title mb-0">Recent Release History</h5>
                    <Link to="/version-control/releases" className="fs-12 text-primary fw-semibold">
                      View All
                    </Link>
                  </div>
                  <div className="card-body p-0">
                    {!overview?.recentReleases || overview.recentReleases.length === 0 ? (
                      <div className="p-4 text-center text-muted fs-13">
                        No published releases recorded yet.
                      </div>
                    ) : (
                      <div className="list-group list-group-flush">
                        {overview.recentReleases.map((rel) => (
                          <button
                            key={rel.id}
                            type="button"
                            className="list-group-item list-group-item-action d-flex align-items-center justify-content-between gap-2"
                            onClick={() => setSelectedRelease(rel)}
                          >
                            <div className="text-start">
                              <div className="fw-semibold text-dark fs-13">
                                v{rel.versionNumber} — {rel.title}
                              </div>
                              <div className="text-muted fs-12">
                                {formatReleaseTypeLabel(rel.releaseType)} · {formatReleaseChannelLabel(rel.releaseChannel)}
                              </div>
                            </div>
                            <span className="text-muted fs-12 text-nowrap">
                              {formatDateSafe(rel.releaseDate)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      <CommonFooter />
      <ReleaseDetailsModal release={selectedRelease} onClose={() => setSelectedRelease(null)} />
    </div>
  );
};

export default VersionOverview;
