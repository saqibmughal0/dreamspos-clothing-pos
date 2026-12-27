import React, { useRef, useCallback } from "react";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { resolveReceiptBranding } from "../../core/utils/receiptHelpers";
import { formatKarachiDateTime } from "../stock/stockTransferHelpers";

const DEFAULT_LOGO_PATH = "/assets/img/logo.png";

export function formatShiftPkr(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "Rs 0.00";
  return `Rs ${num.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShiftDateTimePkt(iso) {
  if (!iso) return null;
  const dt = formatKarachiDateTime(iso);
  if (dt?.dateTimeCombined && dt.dateTimeCombined !== "—") {
    return dt.dateTimeCombined;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString("en-PK", { timeZone: "Asia/Karachi" });
}

export function resolveShiftVarianceMeta(shift) {
  const isOpen = String(shift?.status || "").toUpperCase() === "OPEN";
  const hasClosing =
    !isOpen && shift?.closingCash !== null && shift?.closingCash !== undefined;
  const hasDiff =
    !isOpen && shift?.difference !== null && shift?.difference !== undefined;

  if (isOpen || !hasDiff) {
    return {
      isOpen,
      hasClosing,
      hasDiff: false,
      label: "Pending",
      statusTag: null,
      color: "#64748b",
      amountText: "Pending",
    };
  }

  const diff = Number(shift.difference || 0);
  if (Math.abs(diff) < 0.005) {
    return {
      isOpen: false,
      hasClosing,
      hasDiff: true,
      label: "Balanced",
      statusTag: "Balanced",
      color: "#166534",
      amountText: `${formatShiftPkr(0)} (Balanced)`,
    };
  }
  if (diff < 0) {
    return {
      isOpen: false,
      hasClosing,
      hasDiff: true,
      label: "Shortage",
      statusTag: "Shortage",
      color: "#b91c1c",
      amountText: `-${formatShiftPkr(Math.abs(diff))} (Shortage)`,
    };
  }
  return {
    isOpen: false,
    hasClosing,
    hasDiff: true,
    label: "Excess",
    statusTag: "Excess",
    color: "#b45309",
    amountText: `+${formatShiftPkr(diff)} (Excess)`,
  };
}

export function buildShiftClosingReportPrintHtml(
  sheetElement,
  title = "Shift Closing Report"
) {
  const sheetHtml = sheetElement?.outerHTML || "";
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      @page {
        size: A4 portrait;
        margin: 10mm 12mm;
      }
      * {
        box-sizing: border-box;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #090d1a;
        font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
        font-size: 12px;
        line-height: 1.4;
      }
      #shift-closing-report-printable {
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        background: #ffffff !important;
      }
      thead {
        display: table-header-group;
      }
      tr, .shift-keep-together {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    </style>
  </head>
  <body>${sheetHtml}</body>
</html>`;
}

/**
 * Branded A4 Portrait Cash Register & Shift Closing Report Modal.
 * Visually aligned 1:1 with StockTransferSlipModal using authoritative backend shift values.
 */
const ShiftClosingReportModal = ({ shift, businessSettings, onClose }) => {
  const sheetRef = useRef(null);

  const handlePrint = useCallback(() => {
    if (!sheetRef.current || !shift) return;
    const regTitle = shift.registerReference || shift.registerName || "Register";
    const branchTitle = shift.storeName || "Branch";
    const html = buildShiftClosingReportPrintHtml(
      sheetRef.current,
      `Shift Closing Report - ${regTitle} (${branchTitle})`
    );

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    if (!win) {
      document.body.removeChild(iframe);
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();

    const triggerPrint = () => {
      try {
        win.focus();
        win.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1000);
      }
    };

    const imgs = win.document.querySelectorAll("img");
    if (imgs.length === 0) {
      setTimeout(triggerPrint, 120);
    } else {
      let pending = imgs.length;
      let printed = false;
      const done = () => {
        if (printed) return;
        pending -= 1;
        if (pending <= 0) {
          printed = true;
          setTimeout(triggerPrint, 120);
        }
      };
      imgs.forEach((img) => {
        if (img.complete) done();
        else {
          img.onload = done;
          img.onerror = done;
        }
      });
      setTimeout(() => {
        if (!printed) {
          printed = true;
          triggerPrint();
        }
      }, 1500);
    }
  }, [shift]);

  if (!shift) return null;

  const branding = resolveReceiptBranding(businessSettings);
  const companyHeading =
    businessSettings?.shopName && branding.heading
      ? branding.heading.toUpperCase()
      : "M. BILAL COLLECTIONS";
  const logoSrc = businessSettings?.logo
    ? resolveMediaUrl(businessSettings.logo, DEFAULT_LOGO_PATH)
    : DEFAULT_LOGO_PATH;

  const contactParts = [
    branding.whatsapp ? `WhatsApp: ${branding.whatsapp}` : "",
    branding.email ? `Email: ${branding.email}` : "",
    branding.website ? branding.website : "",
  ].filter(Boolean);

  const registerRef = shift.registerReference || shift.registerName || "—";
  const registerDisplay =
    shift.registerReference &&
    shift.registerName &&
    shift.registerReference !== shift.registerName
      ? `${shift.registerReference} (${shift.registerName})`
      : registerRef;
  const branchName = shift.storeName || "—";
  const shiftRef = shift.shiftReference || shift.sessionNumber || null;
  const statusUpper = String(shift.status || "CLOSED").toUpperCase();
  const isOpen = statusUpper === "OPEN";
  const openedText = formatShiftDateTimePkt(shift.openedAt) || "—";
  const closedText = isOpen
    ? "Still Open"
    : formatShiftDateTimePkt(shift.closedAt) || "—";

  const totalCashOut = Number(shift.totalCashOut ?? shift.cashOut ?? 0);
  const manualCashOut = Number(shift.manualCashOut ?? 0);
  const cashExpenses = Number(shift.cashExpensesTotal ?? 0);
  const varianceMeta = resolveShiftVarianceMeta(shift);
  const closingNotes =
    typeof shift.closingNotes === "string" ? shift.closingNotes.trim() : "";

  const shiftInfoItems = [
    { label: "Branch / Store", value: branchName },
    { label: "Cash Register", value: registerDisplay },
    { label: "Cashier Name", value: shift.cashierName || "—" },
    ...(shiftRef ? [{ label: "Shift Reference", value: shiftRef }] : []),
    { label: "Opened Date & Time", value: openedText },
    { label: "Closed Date & Time", value: closedText },
    { label: "Shift Status", value: statusUpper },
  ];

  return (
    <div
      id="shift-closing-report-modal-root"
      className="modal fade show d-block"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shift-closing-report-title"
      style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
    >
      <div
        className="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-xl"
        style={{ maxWidth: "860px" }}
      >
        <div className="modal-content border-0 shadow-lg">
          {/* Modal Chrome Header (Excluded from Print) */}
          <div className="modal-header bg-light border-bottom py-2 px-3">
            <div className="d-flex align-items-center gap-2">
              <i className="ti ti-file-analytics text-primary fs-18" />
              <h5
                id="shift-closing-report-title"
                className="modal-title mb-0 fs-15 fw-semibold"
              >
                Shift Closing Report — {registerRef} ({branchName})
              </h5>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger d-inline-flex align-items-center justify-content-center p-0"
              style={{ width: 28, height: 28, borderRadius: "50%" }}
              aria-label="Close"
              onClick={onClose}
            >
              <i className="ti ti-x fs-15" />
            </button>
          </div>

          {/* Scrollable Preview Body */}
          <div className="modal-body p-3 p-md-4 bg-light">
            <div
              ref={sheetRef}
              id="shift-closing-report-printable"
              style={{
                backgroundColor: "#ffffff",
                color: "#090d1a",
                border: "1px solid #d9e2ef",
                borderRadius: "6px",
                padding: "24px 28px",
                fontFamily: "'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                fontSize: "12.5px",
                lineHeight: 1.4,
              }}
            >
              {/* 1. Document Header (Matches Stock Transfer Slip) */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: "16px",
                  paddingBottom: "14px",
                  borderBottom: "2px solid #090d1a",
                  marginBottom: "14px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  <img
                    src={logoSrc}
                    alt={`${companyHeading} Logo`}
                    style={{
                      maxHeight: "54px",
                      maxWidth: "145px",
                      width: "auto",
                      height: "auto",
                      objectFit: "contain",
                    }}
                  />
                  <div>
                    <div
                      style={{
                        fontSize: "19px",
                        fontWeight: 800,
                        letterSpacing: "0.03em",
                        color: "#090d1a",
                        lineHeight: 1.2,
                      }}
                    >
                      {companyHeading}
                    </div>
                    {branding.address && (
                      <div style={{ fontSize: "11px", color: "#475569", marginTop: "3px" }}>
                        {branding.address}
                      </div>
                    )}
                    {contactParts.length > 0 && (
                      <div style={{ fontSize: "10.5px", color: "#475569", marginTop: "2px" }}>
                        {contactParts.join("  |  ")}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div
                    style={{
                      fontSize: "15.5px",
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                      color: "#090d1a",
                    }}
                  >
                    SHIFT CLOSING REPORT
                  </div>
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#1e62ec",
                      marginTop: "3px",
                    }}
                  >
                    Register: {registerRef}
                  </div>
                  {shiftRef && (
                    <div
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 600,
                        color: "#334155",
                        marginTop: "2px",
                      }}
                    >
                      Shift Ref: {shiftRef}
                    </div>
                  )}
                  <div style={{ marginTop: "5px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 9px",
                        fontSize: "10.5px",
                        fontWeight: 700,
                        borderRadius: "4px",
                        border: isOpen ? "1px solid #86efac" : "1px solid #cbd5e1",
                        backgroundColor: isOpen ? "#dcfce7" : "#f1f5f9",
                        color: isOpen ? "#166534" : "#0f172a",
                        textTransform: "uppercase",
                        letterSpacing: "0.04em",
                      }}
                    >
                      {statusUpper}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Shift Information Panel */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: "10px 22px",
                  padding: "10px 14px",
                  backgroundColor: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: "6px",
                  marginBottom: "14px",
                }}
              >
                {shiftInfoItems.map((item) => (
                  <div key={item.label}>
                    <div
                      style={{
                        fontSize: "10.5px",
                        color: "#64748b",
                        textTransform: "uppercase",
                        fontWeight: 600,
                      }}
                    >
                      {item.label}
                    </div>
                    <div
                      style={{
                        fontSize: "12.5px",
                        fontWeight: 700,
                        color: "#090d1a",
                        marginTop: "1px",
                      }}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* 3. Cash Transactions Table */}
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  marginBottom: "14px",
                }}
              >
                <thead>
                  <tr style={{ backgroundColor: "#0f172a", color: "#ffffff" }}>
                    <th
                      style={{
                        padding: "7px 10px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        textAlign: "left",
                        border: "1px solid #0f172a",
                      }}
                    >
                      Cash Drawer Transactions
                    </th>
                    <th
                      style={{
                        padding: "7px 10px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        textAlign: "right",
                        border: "1px solid #0f172a",
                        width: "30%",
                      }}
                    >
                      Amount (PKR)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Opening Cash Float
                    </td>
                    <td style={{ padding: "6.5px 10px", textAlign: "right", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      {formatShiftPkr(shift.openingFloat)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "#f8fafc" }}>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Cash Sales (Net)
                    </td>
                    <td style={{ padding: "6.5px 10px", textAlign: "right", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      {formatShiftPkr(shift.cashSalesTotal)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Cash Customer Dues Received
                    </td>
                    <td style={{ padding: "6.5px 10px", textAlign: "right", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      {formatShiftPkr(shift.cashCustomerPaymentsTotal || 0)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "#f8fafc" }}>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Cash In
                    </td>
                    <td
                      style={{
                        padding: "6.5px 10px",
                        textAlign: "right",
                        fontWeight: 700,
                        color: "#166534",
                        border: "1px solid #cbd5e1",
                      }}
                    >
                      +{formatShiftPkr(shift.cashIn)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "6.5px 10px", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      Total Cash Out
                    </td>
                    <td
                      style={{
                        padding: "6.5px 10px",
                        textAlign: "right",
                        fontWeight: 700,
                        color: "#b91c1c",
                        border: "1px solid #cbd5e1",
                      }}
                    >
                      -{formatShiftPkr(totalCashOut)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "#f8fafc" }}>
                    <td
                      style={{
                        padding: "5.5px 10px 5.5px 28px",
                        color: "#475569",
                        border: "1px solid #cbd5e1",
                        fontSize: "12px",
                      }}
                    >
                      ↳ Manual Cash Out
                    </td>
                    <td
                      style={{
                        padding: "5.5px 10px",
                        textAlign: "right",
                        color: "#b91c1c",
                        border: "1px solid #cbd5e1",
                        fontSize: "12px",
                      }}
                    >
                      -{formatShiftPkr(manualCashOut)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "#f8fafc" }}>
                    <td
                      style={{
                        padding: "5.5px 10px 5.5px 28px",
                        color: "#475569",
                        border: "1px solid #cbd5e1",
                        fontSize: "12px",
                      }}
                    >
                      ↳ Cash Expenses (Automatic)
                    </td>
                    <td
                      style={{
                        padding: "5.5px 10px",
                        textAlign: "right",
                        color: "#b91c1c",
                        border: "1px solid #cbd5e1",
                        fontSize: "12px",
                      }}
                    >
                      -{formatShiftPkr(cashExpenses)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Cash Refunds
                    </td>
                    <td
                      style={{
                        padding: "6.5px 10px",
                        textAlign: "right",
                        fontWeight: 700,
                        color: "#b91c1c",
                        border: "1px solid #cbd5e1",
                      }}
                    >
                      -{formatShiftPkr(shift.cashRefundsTotal)}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* 4. Non-Cash Transactions Table (Separate from Physical Cash Reconciliation) */}
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  marginBottom: "14px",
                }}
              >
                <thead>
                  <tr style={{ backgroundColor: "#0f172a", color: "#ffffff" }}>
                    <th
                      style={{
                        padding: "7px 10px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        textAlign: "left",
                        border: "1px solid #0f172a",
                      }}
                    >
                      Non-Cash Transactions (Excluded from Physical Drawer)
                    </th>
                    <th
                      style={{
                        padding: "7px 10px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        textAlign: "right",
                        border: "1px solid #0f172a",
                        width: "30%",
                      }}
                    >
                      Amount (PKR)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Card Sales (Non-Cash)
                    </td>
                    <td style={{ padding: "6.5px 10px", textAlign: "right", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      {formatShiftPkr(shift.cardSalesTotal)}
                    </td>
                  </tr>
                  <tr style={{ backgroundColor: "#f8fafc" }}>
                    <td style={{ padding: "6.5px 10px", fontWeight: 600, border: "1px solid #cbd5e1" }}>
                      Bank Transfer Sales (Non-Cash)
                    </td>
                    <td style={{ padding: "6.5px 10px", textAlign: "right", fontWeight: 700, border: "1px solid #cbd5e1" }}>
                      {formatShiftPkr(shift.bankSalesTotal)}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* 5. Closing Notes & Cash Reconciliation Summary */}
              <div className="shift-keep-together" style={{ marginBottom: "22px" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "18px",
                    flexWrap: "wrap",
                  }}
                >
                  {/* Dedicated Closing Notes Box */}
                  <div style={{ flex: "1 1 280px", minWidth: "220px" }}>
                    <div
                      style={{
                        padding: "10px 12px",
                        border: "1px solid #e2e8f0",
                        borderRadius: "6px",
                        backgroundColor: "#f8fafc",
                        fontSize: "12px",
                        minHeight: "96px",
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 700,
                          color: "#334155",
                          marginBottom: "4px",
                          textTransform: "uppercase",
                          fontSize: "10.5px",
                        }}
                      >
                        Closing Notes
                      </div>
                      <div style={{ color: closingNotes ? "#0f172a" : "#64748b", whiteSpace: "pre-wrap" }}>
                        {closingNotes || "No closing notes recorded."}
                      </div>
                    </div>
                  </div>

                  {/* Right-Aligned Cash Reconciliation Summary Box */}
                  <div
                    style={{
                      minWidth: "300px",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      overflow: "hidden",
                      marginLeft: "auto",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "16px",
                        padding: "9px 12px",
                        backgroundColor: "#0f172a",
                        color: "#ffffff",
                      }}
                    >
                      <span style={{ fontWeight: 800, color: "#ffffff" }}>
                        Expected Closing Cash
                      </span>
                      <span style={{ fontWeight: 800, color: "#ffffff", whiteSpace: "nowrap" }}>
                        {formatShiftPkr(shift.expectedCash)}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "16px",
                        padding: "8px 12px",
                        borderBottom: "1px solid #e2e8f0",
                        backgroundColor: "#ffffff",
                      }}
                    >
                      <span style={{ color: "#475569", fontWeight: 600 }}>
                        Actual Counted Cash
                      </span>
                      <span
                        style={{
                          fontWeight: 700,
                          color: varianceMeta.hasClosing ? "#090d1a" : "#64748b",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {varianceMeta.hasClosing
                          ? formatShiftPkr(shift.closingCash)
                          : "Pending"}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "16px",
                        padding: "8px 12px",
                        backgroundColor: "#f8fafc",
                      }}
                    >
                      <span style={{ color: "#475569", fontWeight: 600 }}>
                        Cash Difference / Variance
                      </span>
                      <span
                        style={{
                          fontWeight: 800,
                          color: varianceMeta.color,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {varianceMeta.amountText}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 6. Three Signature Blocks (Matches Stock Transfer Slip) */}
              <div
                className="shift-keep-together"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "28px",
                  marginTop: "28px",
                  marginBottom: "0",
                }}
              >
                {["Cashier Signature", "Verified By", "Authorized By"].map((roleLabel) => (
                  <div key={roleLabel} style={{ textAlign: "center" }}>
                    <div
                      style={{
                        height: "32px",
                        borderBottom: "1px solid #334155",
                        marginBottom: "5px",
                      }}
                    />
                    <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#0f172a" }}>
                      {roleLabel}
                    </div>
                    <div style={{ fontSize: "10px", color: "#64748b" }}>
                      Name &amp; Signature
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Modal Footer Actions (Excluded from Print — Orange Print, Dark Navy Close) */}
          <div className="modal-footer bg-white border-top">
            <button
              type="button"
              className="btn btn-primary d-inline-flex align-items-center gap-1"
              onClick={handlePrint}
            >
              <i className="ti ti-printer fs-16" />
              Print
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShiftClosingReportModal;
