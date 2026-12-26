import React, { useState, useEffect, useRef, useCallback } from "react";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { resolveReceiptBranding } from "../../core/utils/receiptHelpers";
import { formatKarachiDateTime } from "./stockTransferHelpers";

const DEFAULT_LOGO_PATH = "/assets/img/logo.png";

function formatLocationType(type) {
  return String(type || "WAREHOUSE").toUpperCase() === "STORE" ? "Store" : "Warehouse";
}

function formatRoleLabel(role) {
  if (!role) return "—";
  const clean = String(role).replace(/_/g, " ").toLowerCase();
  return clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatStatusLabel(status) {
  const raw = String(status || "COMPLETED").replace(/_/g, " ").toLowerCase();
  return raw.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatQty(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString("en-US");
}

function formatDateTime(iso) {
  if (!iso) return "—";
  const dt = formatKarachiDateTime(iso);
  if (!dt) return "—";
  return dt.time ? `${dt.date} — ${dt.time}` : dt.date;
}

const SLIP_PRINT_STYLES = `
  @page {
    size: A4 portrait;
    margin: 12mm;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #111827;
    font-family: 'Inter', 'Segoe UI', Arial, sans-serif;
    font-size: 12px;
    line-height: 1.45;
  }
  .srs-sheet {
    width: 100%;
    max-width: 186mm;
    margin: 0 auto;
    background: #ffffff;
    color: #111827;
  }
  .srs-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #1e293b;
    padding-bottom: 12px;
    margin-bottom: 14px;
    gap: 16px;
  }
  .srs-brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .srs-logo {
    max-height: 54px;
    max-width: 120px;
    object-fit: contain;
  }
  .srs-company-name {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: 0.4px;
    color: #0f172a;
    margin: 0 0 2px 0;
  }
  .srs-company-meta {
    font-size: 11px;
    color: #475569;
    margin: 0;
  }
  .srs-doc-badge {
    text-align: right;
  }
  .srs-doc-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.8px;
    color: #0f172a;
    margin: 0 0 4px 0;
  }
  .srs-doc-ref {
    font-size: 12px;
    font-weight: 700;
    color: #1d4ed8;
    margin: 0 0 2px 0;
  }
  .srs-status-pill {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    background: #dcfce7;
    color: #166534;
    border: 1px solid #86efac;
  }
  .srs-status-pill.partial {
    background: #fef9c3;
    color: #854d0e;
    border-color: #fde047;
  }
  .srs-status-pill.discrepancy {
    background: #fee2e2;
    color: #991b1b;
    border-color: #fca5a5;
  }
  .srs-meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 14px;
  }
  .srs-meta-box {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 10px 12px;
    background: #f8fafc;
  }
  .srs-meta-heading {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: #475569;
    border-bottom: 1px solid #e2e8f0;
    padding-bottom: 4px;
    margin-bottom: 6px;
  }
  .srs-meta-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    margin-bottom: 3px;
  }
  .srs-meta-label {
    color: #64748b;
    font-weight: 500;
  }
  .srs-meta-value {
    color: #0f172a;
    font-weight: 600;
    text-align: right;
  }
  .srs-batch-banner {
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 6px;
    padding: 6px 10px;
    margin-bottom: 12px;
    font-size: 11px;
    color: #1e40af;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .srs-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 11.5px;
  }
  .srs-table thead {
    display: table-header-group;
  }
  .srs-table tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .srs-table th {
    background: #1e293b;
    color: #ffffff;
    font-weight: 600;
    padding: 7px 6px;
    border: 1px solid #1e293b;
    text-align: left;
    font-size: 11px;
  }
  .srs-table th.num,
  .srs-table td.num {
    text-align: right;
    white-space: nowrap;
  }
  .srs-table th.center,
  .srs-table td.center {
    text-align: center;
  }
  .srs-table td {
    padding: 6px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
  }
  .srs-table tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  .srs-sub-item {
    font-size: 10px;
    color: #64748b;
    margin-top: 2px;
  }
  .srs-summary-grid {
    display: grid;
    grid-template-columns: 1.2fr 1fr;
    gap: 12px;
    margin-bottom: 22px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .srs-summary-box {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 10px 12px;
    background: #f8fafc;
  }
  .srs-summary-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }
  .srs-summary-table td {
    padding: 3px 0;
  }
  .srs-summary-table td:last-child {
    text-align: right;
    font-weight: 700;
  }
  .srs-signatures {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20px;
    margin-top: 28px;
    margin-bottom: 0;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .srs-sig-col {
    text-align: center;
  }
  .srs-sig-name {
    min-height: 22px;
    font-size: 11.5px;
    font-weight: 600;
    color: #0f172a;
    margin-bottom: 6px;
  }
  .srs-sig-line {
    border-top: 1px solid #334155;
    padding-top: 5px;
    font-size: 11px;
    font-weight: 700;
    color: #334155;
  }
`;

export function buildStockReceivingPrintHtml(sheetElement, title = "Stock Receiving Slip") {
  if (!sheetElement) return "";
  return `<!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${title}</title>
          <style>${SLIP_PRINT_STYLES}</style>
        </head>
        <body>${sheetElement.outerHTML}</body>
      </html>`;
}

/**
 * Read-only A4 Portrait Printable Stock Receiving Slip Modal.
 * Supports single and multiple partial receiving receipts, preserves authentic historical
 * receiver identity, omits financial prices/cost, and prints via an isolated A4 iframe.
 */
const StockReceivingSlipModal = ({
  slipData,
  businessSettings,
  autoPrint = false,
  onClose,
}) => {
  const receipts = Array.isArray(slipData?.receipts) ? slipData.receipts : [];
  const [selectedReceiptId, setSelectedReceiptId] = useState(
    () => slipData?.latestReceiptId || receipts[receipts.length - 1]?.id || ""
  );
  const sheetRef = useRef(null);
  const autoPrintedRef = useRef(false);

  useEffect(() => {
    setSelectedReceiptId(slipData?.latestReceiptId || receipts[receipts.length - 1]?.id || "");
    autoPrintedRef.current = false;
  }, [slipData?.transferId, slipData?.latestReceiptId]);

  const activeReceipt =
    receipts.find((r) => r.id === selectedReceiptId) || receipts[receipts.length - 1] || null;

  const handlePrint = useCallback(() => {
    if (typeof document === "undefined" || !sheetRef.current) return;
    const receiptTitle = activeReceipt?.receiptNumber
      ? `Stock Receiving Slip - ${activeReceipt.receiptNumber}`
      : "Stock Receiving Slip";
    const printDocumentHtml = buildStockReceivingPrintHtml(sheetRef.current, receiptTitle);

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      return;
    }

    doc.open();
    doc.write(printDocumentHtml);
    doc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          iframe.remove();
        }, 1200);
      }
    };

    const imgs = Array.from(doc.images || []);
    if (imgs.length === 0) {
      setTimeout(triggerPrint, 120);
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      setTimeout(triggerPrint, 120);
    };
    let remaining = imgs.length;
    const onImgDone = () => {
      remaining -= 1;
      if (remaining <= 0) done();
    };
    for (const img of imgs) {
      if (img.complete) {
        onImgDone();
      } else {
        img.addEventListener("load", onImgDone, { once: true });
        img.addEventListener("error", onImgDone, { once: true });
      }
    }
    setTimeout(done, 1500);
  }, [activeReceipt?.receiptNumber]);

  useEffect(() => {
    if (autoPrint && activeReceipt && !autoPrintedRef.current) {
      autoPrintedRef.current = true;
      const timer = setTimeout(() => {
        handlePrint();
      }, 180);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [autoPrint, activeReceipt, handlePrint]);

  if (!slipData || !activeReceipt) return null;

  const branding = resolveReceiptBranding(businessSettings);
  const companyHeading =
    businessSettings?.shopName && branding.heading
      ? branding.heading.toUpperCase()
      : "M. BILAL COLLECTIONS";
  const logoSrc = businessSettings?.logo
    ? resolveMediaUrl(businessSettings.logo, DEFAULT_LOGO_PATH)
    : DEFAULT_LOGO_PATH;

  const contactParts = [
    branding.phone ? `Phone: ${branding.phone}` : "",
    branding.whatsapp ? `WhatsApp: ${branding.whatsapp}` : "",
    branding.email ? `Email: ${branding.email}` : "",
    branding.website || "",
  ].filter(Boolean);

  const fromType = formatLocationType(slipData.fromLocationType);
  const toType = formatLocationType(slipData.toLocationType);
  const statusLabel = formatStatusLabel(slipData.status);
  const statusClass =
    slipData.status === "PARTIALLY_RECEIVED"
      ? "partial"
      : slipData.status === "RECEIVING_DISCREPANCY"
        ? "discrepancy"
        : "";

  const isMultiReceipt = receipts.length > 1;
  const items = Array.isArray(activeReceipt.items) ? activeReceipt.items : [];
  const summary = activeReceipt.summary || {};
  const cumulative = slipData.cumulativeSummary || {};

  // Resolve separate physical receiver vs authenticated recorder without fabricating legacy values
  const isSeparatelyRecorded =
    activeReceipt.physicalReceiverSeparatelyRecorded !== undefined
      ? Boolean(activeReceipt.physicalReceiverSeparatelyRecorded)
      : Boolean(activeReceipt.receiverType || activeReceipt.physicalReceiverName);
  const recordedByName =
    activeReceipt.recordedByName || activeReceipt.receivedByName || "Not Recorded";
  const recordedByRole =
    activeReceipt.recordedByRole !== undefined
      ? activeReceipt.recordedByRole
      : activeReceipt.receivedByRole;

  let physicalReceiverDisplay;
  let physicalReceiverDesignationDisplay;
  let signatureReceiverName;

  if (activeReceipt.physicalReceiverSeparatelyRecorded === false) {
    physicalReceiverDisplay = "Not Separately Recorded";
    physicalReceiverDesignationDisplay = "Not Specified";
    signatureReceiverName = "";
  } else if (isSeparatelyRecorded) {
    const physName = String(activeReceipt.physicalReceiverName || "").trim();
    physicalReceiverDisplay = physName || "Not Recorded";
    const physDesig = String(activeReceipt.physicalReceiverDesignation || "").trim();
    physicalReceiverDesignationDisplay = physDesig || "Not Specified";
    signatureReceiverName =
      physName && physName !== "Not Recorded" ? physName : "";
  } else {
    // Legacy mocked/pre-migration slip object without explicit flag
    physicalReceiverDisplay = recordedByName;
    physicalReceiverDesignationDisplay =
      activeReceipt.physicalReceiverDesignation
        ? String(activeReceipt.physicalReceiverDesignation).trim()
        : recordedByRole
          ? formatRoleLabel(recordedByRole)
          : "Not Specified";
    signatureReceiverName =
      recordedByName && recordedByName !== "Not Recorded" ? recordedByName : "";
  }

  return (
    <>
      <style>{SLIP_PRINT_STYLES}</style>
      <div
        className="modal fade show d-block"
        style={{ backgroundColor: "rgba(9, 13, 26, 0.6)", zIndex: 1070 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-receiving-slip-modal-title"
      >
        <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
          <div className="modal-content">
            <div className="modal-header d-flex align-items-center justify-content-between flex-wrap gap-2">
              <div>
                <h5 id="stock-receiving-slip-modal-title" className="modal-title fw-bold mb-0">
                  Stock Receiving Slip — {activeReceipt.receiptNumber}
                </h5>
                <small className="text-muted">
                  Transfer: {slipData.transferNumber}
                  {isMultiReceipt ? ` • Batch ${activeReceipt.batchNumber} of ${receipts.length}` : ""}
                </small>
              </div>
              <div className="d-flex align-items-center gap-2">
                {isMultiReceipt && (
                  <select
                    className="form-select form-select-sm"
                    style={{ width: "auto", minWidth: 230 }}
                    value={activeReceipt.id}
                    onChange={(e) => setSelectedReceiptId(e.target.value)}
                    aria-label="Select receiving receipt batch"
                  >
                    {receipts.map((r) => (
                      <option key={r.id} value={r.id}>
                        Batch #{r.batchNumber}: {r.receiptNumber} ({r.receivedByName})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handlePrint}
                >
                  <i className="ti ti-printer me-1" /> Print
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm"
                  onClick={onClose}
                >
                  Close
                </button>
              </div>
            </div>

            <div className="modal-body bg-light p-3 p-md-4">
              <div className="bg-white shadow-sm rounded p-4 mx-auto" style={{ maxWidth: "210mm" }}>
                <div ref={sheetRef} className="srs-sheet">
                  {/* Company Header */}
                  <div className="srs-header">
                    <div className="srs-brand">
                      <img src={logoSrc} alt={companyHeading} className="srs-logo" />
                      <div>
                        <h1 className="srs-company-name">{companyHeading}</h1>
                        {branding.address && (
                          <p className="srs-company-meta">{branding.address}</p>
                        )}
                        {contactParts.length > 0 && (
                          <p className="srs-company-meta">{contactParts.join("  |  ")}</p>
                        )}
                      </div>
                    </div>
                    <div className="srs-doc-badge">
                      <h2 className="srs-doc-title">STOCK RECEIVING SLIP</h2>
                      <p className="srs-doc-ref">{activeReceipt.receiptNumber}</p>
                      <span className={`srs-status-pill ${statusClass}`}>{statusLabel}</span>
                    </div>
                  </div>

                  {isMultiReceipt && (
                    <div className="srs-batch-banner">
                      <span>
                        <strong>Partial / Multi-Batch Receiving:</strong> Showing Receipt Batch #{activeReceipt.batchNumber} of {receipts.length}
                      </span>
                      <span>
                        Cumulative Received: <strong>{formatQty(cumulative.totalReceivedQty)}</strong> / {formatQty(cumulative.totalDispatchedQty)}
                      </span>
                    </div>
                  )}

                  {/* Document & Transfer Metadata */}
                  <div className="srs-meta-grid">
                    <div className="srs-meta-box">
                      <div className="srs-meta-heading">Document & Transfer Details</div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Receipt Ref:</span>
                        <span className="srs-meta-value">{activeReceipt.receiptNumber}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Original Transfer Ref:</span>
                        <span className="srs-meta-value">{slipData.transferNumber}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Dispatch Date & Time:</span>
                        <span className="srs-meta-value">{formatDateTime(slipData.dispatchedAt)}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Receiving Date & Time:</span>
                        <span className="srs-meta-value">{formatDateTime(activeReceipt.receivedAt)}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Transferred By:</span>
                        <span className="srs-meta-value">{slipData.transferredByName || "Not Recorded"}</span>
                      </div>
                      {slipData.dispatchedByName && (
                        <div className="srs-meta-row">
                          <span className="srs-meta-label">Dispatched By:</span>
                          <span className="srs-meta-value">{slipData.dispatchedByName}</span>
                        </div>
                      )}
                    </div>

                    <div className="srs-meta-box">
                      <div className="srs-meta-heading">Source, Destination & Receiver</div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">From Location ({fromType}):</span>
                        <span className="srs-meta-value">{slipData.fromLocationName || "—"}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">To Location ({toType}):</span>
                        <span className="srs-meta-value">{slipData.toLocationName || "—"}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Received By:</span>
                        <span className="srs-meta-value">{physicalReceiverDisplay}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Receiver Designation:</span>
                        <span className="srs-meta-value">{physicalReceiverDesignationDisplay}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Recorded By:</span>
                        <span className="srs-meta-value">{recordedByName}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Recorded By Role:</span>
                        <span className="srs-meta-value">{formatRoleLabel(recordedByRole)}</span>
                      </div>
                      <div className="srs-meta-row">
                        <span className="srs-meta-label">Receiving Location:</span>
                        <span className="srs-meta-value">{activeReceipt.receivingLocation || slipData.toLocationName || "—"}</span>
                      </div>
                    </div>
                  </div>

                  {/* Receiving Items Table (no prices/cost) */}
                  <table className="srs-table">
                    <thead>
                      <tr>
                        <th className="center" style={{ width: 40 }}>Sr #</th>
                        <th>Article Code</th>
                        <th className="num">Dispatched Qty</th>
                        <th className="num">Received Qty</th>
                        <th className="num">Damaged Qty</th>
                        <th className="num">Confirmed Missing Qty</th>
                        <th className="num">Pending Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it) => {
                        const unit = it.unitName || "Pcs";
                        return (
                          <tr key={`${it.transferItemId}-${it.srNo}`}>
                            <td className="center">{it.srNo}</td>
                            <td>
                              <strong>{it.articleCode}</strong>
                              <div className="srs-sub-item">
                                {it.productName}
                                {it.remarks ? ` — ${it.remarks}` : ""}
                              </div>
                            </td>
                            <td className="num">{formatQty(it.dispatchedQty)} {unit}</td>
                            <td className="num">
                              <strong>{formatQty(it.receiptReceivedQty)} {unit}</strong>
                              {isMultiReceipt && (
                                <div className="srs-sub-item">
                                  Total: {formatQty(it.cumulativeReceivedQty)} {unit}
                                </div>
                              )}
                            </td>
                            <td className="num">{formatQty(it.receiptDamagedQty)} {unit}</td>
                            <td className="num">{formatQty(it.receiptMissingQty)} {unit}</td>
                            <td className="num">{formatQty(it.pendingQty)} {unit}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {/* Receiving Summary & Remarks */}
                  <div className="srs-summary-grid">
                    <div className="srs-summary-box">
                      <div className="srs-meta-heading">Receiving Remarks</div>
                      <p style={{ margin: 0, fontSize: "11.5px", color: "#334155", whiteSpace: "pre-wrap" }}>
                        {activeReceipt.notes || slipData.transferNotes || "No receiving remarks recorded."}
                      </p>
                      {activeReceipt.discrepancyResolution && (
                        <p style={{ margin: "6px 0 0", fontSize: "11px", color: "#475569" }}>
                          <strong>Resolution Note:</strong> {activeReceipt.discrepancyResolution}
                        </p>
                      )}
                    </div>

                    <div className="srs-summary-box">
                      <div className="srs-meta-heading">
                        {isMultiReceipt ? `Batch #${activeReceipt.batchNumber} Summary` : "Receiving Summary"}
                      </div>
                      <table className="srs-summary-table">
                        <tbody>
                          <tr>
                            <td>Total Articles:</td>
                            <td>{formatQty(summary.totalArticles)}</td>
                          </tr>
                          <tr>
                            <td>Total Dispatched Quantity:</td>
                            <td>{formatQty(summary.totalDispatchedQty)}</td>
                          </tr>
                          <tr>
                            <td>Total Received Quantity:</td>
                            <td>{formatQty(summary.totalReceivedQty)}</td>
                          </tr>
                          <tr>
                            <td>Total Damaged Quantity:</td>
                            <td>{formatQty(summary.totalDamagedQty)}</td>
                          </tr>
                          <tr>
                            <td>Total Confirmed Missing Quantity:</td>
                            <td>{formatQty(summary.totalMissingQty)}</td>
                          </tr>
                          <tr>
                            <td>Total Pending Quantity:</td>
                            <td>{formatQty(summary.totalPendingQty)}</td>
                          </tr>
                          <tr>
                            <td>Receiving Status:</td>
                            <td>{statusLabel}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Signature Section */}
                  <div className="srs-signatures">
                    <div className="srs-sig-col">
                      <div className="srs-sig-name">
                        {slipData.dispatchedByName || slipData.transferredByName || ""}
                      </div>
                      <div className="srs-sig-line">Dispatched By</div>
                    </div>
                    <div className="srs-sig-col">
                      <div className="srs-sig-name">
                        {signatureReceiverName}
                      </div>
                      <div className="srs-sig-line">Received By</div>
                    </div>
                    <div className="srs-sig-col">
                      <div className="srs-sig-name">{activeReceipt.verifiedByName || ""}</div>
                      <div className="srs-sig-line">Verified By</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export default StockReceivingSlipModal;
