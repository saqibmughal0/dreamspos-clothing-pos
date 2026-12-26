import React, { useRef } from "react";
import { APP_VERSION_INFO } from "@dreamspos/shared";

export function formatReleaseTypeLabel(type) {
  const t = String(type || "").toUpperCase();
  if (t === "MAJOR") return "Major Release";
  if (t === "PATCH") return "Patch / Bug Fix";
  return "Minor Release";
}

export function formatReleaseChannelLabel(channel) {
  const c = String(channel || "").toUpperCase();
  if (c === "BETA") return "Beta";
  if (c === "DEVELOPMENT") return "Development";
  return "Stable";
}

export function getStatusBadgeClass(status) {
  const s = String(status || "").toUpperCase();
  if (s === "PUBLISHED") return "bg-success";
  if (s === "ARCHIVED") return "bg-secondary";
  return "bg-warning text-dark";
}

export function formatDateSafe(iso) {
  if (!iso) return "Not Available";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Karachi",
  });
}

export function formatDateTimeSafe(iso) {
  if (!iso) return "Not Available";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Karachi",
  });
}

export function splitBulletLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
}

const ReleaseDetailsModal = ({ release, onClose }) => {
  const printRef = useRef(null);
  if (!release) return null;

  const features = splitBulletLines(release.newFeatures);
  const improvements = splitBulletLines(release.improvements);
  const bugFixes = splitBulletLines(release.bugFixes);

  const handlePrint = () => {
    if (!printRef.current || typeof document === "undefined") return;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      return;
    }
    doc.open();
    doc.write(`<!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>ALFAPOS v${release.versionNumber} — Release Notes</title>
          <style>
            @page { size: A4 portrait; margin: 14mm; }
            body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; font-size: 13px; line-height: 1.5; }
            h2 { margin: 0 0 4px; color: #0f172a; }
            h5 { margin: 14px 0 6px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
            ul { margin: 0; padding-left: 18px; }
            li { margin-bottom: 4px; }
            .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; background: #f8fafc; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 6px; margin: 12px 0; }
            .footer { margin-top: 24px; border-top: 1px solid #cbd5e1; padding-top: 8px; font-size: 11px; color: #64748b; text-align: center; }
          </style>
        </head>
        <body>${printRef.current.innerHTML}</body>
      </html>`);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => iframe.remove(), 1000);
      }
    }, 150);
  };

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1070 }}
      role="dialog"
      aria-modal="true"
    >
      <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title fw-bold mb-0">
              Release Details — {APP_VERSION_INFO.softwareName} v{release.versionNumber}
            </h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
          </div>
          <div className="modal-body" ref={printRef}>
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <div>
                <h2 className="fs-18 fw-bold mb-1">
                  v{release.versionNumber} — {release.title}
                </h2>
                <div className="d-flex flex-wrap gap-2">
                  <span className={`badge ${getStatusBadgeClass(release.status)}`}>{release.status}</span>
                  <span className="badge bg-primary-subtle text-primary">
                    {formatReleaseTypeLabel(release.releaseType)}
                  </span>
                  <span className="badge bg-info-subtle text-info">
                    {formatReleaseChannelLabel(release.releaseChannel)}
                  </span>
                </div>
              </div>
            </div>

            <div className="meta row g-2 bg-light border rounded p-3 mb-3 fs-13">
              <div className="col-sm-6">
                <strong>Release Date:</strong> {formatDateSafe(release.releaseDate)}
              </div>
              <div className="col-sm-6">
                <strong>Created By:</strong> {release.createdByName || "Not Available"}
              </div>
              <div className="col-sm-6">
                <strong>Published By:</strong> {release.publishedByName || "Not Published"}
              </div>
              <div className="col-sm-6">
                <strong>Published At:</strong> {formatDateTimeSafe(release.publishedAt)}
              </div>
            </div>

            {features.length > 0 && (
              <div className="mb-3">
                <h5 className="fs-14 fw-bold text-dark">New Features</h5>
                <ul className="mb-0 ps-3 fs-13">
                  {features.map((f, i) => (
                    <li key={i} className="mb-1">{f}</li>
                  ))}
                </ul>
              </div>
            )}

            {improvements.length > 0 && (
              <div className="mb-3">
                <h5 className="fs-14 fw-bold text-dark">Improvements</h5>
                <ul className="mb-0 ps-3 fs-13">
                  {improvements.map((imp, i) => (
                    <li key={i} className="mb-1">{imp}</li>
                  ))}
                </ul>
              </div>
            )}

            {bugFixes.length > 0 && (
              <div className="mb-3">
                <h5 className="fs-14 fw-bold text-dark">Bug Fixes</h5>
                <ul className="mb-0 ps-3 fs-13">
                  {bugFixes.map((fix, i) => (
                    <li key={i} className="mb-1">{fix}</li>
                  ))}
                </ul>
              </div>
            )}

            {release.additionalNotes && (
              <div className="mb-2">
                <h5 className="fs-14 fw-bold text-dark">Additional Notes</h5>
                <p className="fs-13 text-muted mb-0" style={{ whiteSpace: "pre-wrap" }}>
                  {release.additionalNotes}
                </p>
              </div>
            )}

            <div className="footer mt-4 pt-2 border-top text-center fs-12 text-muted">
              {APP_VERSION_INFO.developerBranding}
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>
              <i className="ti ti-printer me-1" /> Print
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReleaseDetailsModal;
