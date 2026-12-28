import React from "react";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { resolveReceiptBranding } from "../../core/utils/receiptHelpers";
import { getStockTransferPricingLabel } from "../../core/utils/stockTransferPricing";

const DEFAULT_LOGO_PATH = "/assets/img/logo.png";

function formatLocationType(type) {
  return String(type || "WAREHOUSE").toUpperCase() === "STORE" ? "Store" : "Warehouse";
}

function stripLocationTypeSuffix(label) {
  return String(label || "")
    .replace(/\s*\((Warehouse|Store)\)\s*$/i, "")
    .trim();
}

function formatStatusLabel(status, refNumber) {
  if (String(refNumber || "").startsWith("REV-TRF-")) {
    return "Reversal";
  }
  const raw = String(status || "COMPLETED").replace(/_/g, " ").toLowerCase();
  return raw.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatQty(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString("en-US");
}

function round2(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

function formatPkrAmount(val) {
  if (val === undefined || val === null || val === "") return "—";
  const num = Number(val);
  if (!Number.isFinite(num)) return "—";
  const rounded = round2(num);
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Resolves the original unit rate recorded on the transfer item.
 * Never falls back to the current product selling price when reprinting historical transfers.
 */
export function resolveTransferItemRate(item) {
  if (item?.unitPrice !== undefined && item?.unitPrice !== null && item?.unitPrice !== "") {
    const snap = Number(item.unitPrice);
    if (Number.isFinite(snap) && snap >= 0) {
      return round2(snap);
    }
  }
  return null;
}

export function calculateTransferSlipTotals(items, shippingChargeRaw) {
  const safeItems = Array.isArray(items) ? items : [];
  const parsedShipping = Number(shippingChargeRaw || 0);
  const shippingCharge = Number.isFinite(parsedShipping) && parsedShipping >= 0 ? round2(parsedShipping) : 0;

  const rows = safeItems.map((item) => {
    const qty = Number(item?.quantity || 0);
    const validQty = Number.isFinite(qty) ? qty : 0;
    const rate = resolveTransferItemRate(item);
    const amount = rate !== null ? round2(validQty * rate) : null;
    return { item, qty: validQty, rate, amount };
  });

  const hasMissingRate = rows.some((r) => r.rate === null);
  const totalQuantity = rows.reduce((sum, r) => sum + r.qty, 0);
  const totalAmount =
    rows.length === 0
      ? 0
      : hasMissingRate
        ? null
        : round2(rows.reduce((sum, r) => sum + r.amount, 0));
  const grandTotal = totalAmount !== null ? round2(totalAmount + shippingCharge) : null;

  return {
    rows,
    hasMissingRate,
    totalProducts: rows.length,
    totalQuantity,
    totalAmount,
    shippingCharge,
    grandTotal,
  };
}

function resolveTransferDateTimeText(transfer) {
  if (transfer?.dateTimeCombined && String(transfer.dateTimeCombined).trim()) {
    return String(transfer.dateTimeCombined).trim();
  }
  if (transfer?.dateTimeDisplay && String(transfer.dateTimeDisplay).trim()) {
    return String(transfer.dateTimeDisplay).trim();
  }
  if (transfer?.date && transfer?.time) {
    return `${transfer.date} — ${transfer.time}`;
  }
  if (transfer?.date) {
    return String(transfer.date);
  }
  return "—";
}

/**
 * Read-only A4 Portrait Printable Stock Transfer Slip Modal.
 * Reuses existing Stock Transfer record details without mutating stock or transfer status.
 */
const StockTransferSlipModal = ({ transfer, businessSettings, onClose }) => {
  if (!transfer) return null;

  const branding = resolveReceiptBranding(businessSettings);
  const companyHeading =
    businessSettings?.shopName && branding.heading
      ? branding.heading.toUpperCase()
      : "M. BILAL COLLECTIONS";

  const logoSrc = businessSettings?.logo
    ? resolveMediaUrl(businessSettings.logo, DEFAULT_LOGO_PATH)
    : DEFAULT_LOGO_PATH;

  const fromType = formatLocationType(transfer.fromLocationType);
  const toType = formatLocationType(transfer.toLocationType);
  const fromName =
    stripLocationTypeSuffix(transfer.fromLocationLabel || transfer.fromWarehouse) || "—";
  const toName =
    stripLocationTypeSuffix(transfer.toLocationLabel || transfer.toWarehouse) || "—";

  const items = Array.isArray(transfer.items) ? transfer.items : [];
  const {
    rows: resolvedItems,
    hasMissingRate,
    totalProducts: calculatedProducts,
    totalQuantity: calculatedQuantity,
    totalAmount,
    shippingCharge,
    grandTotal,
  } = calculateTransferSlipTotals(items, transfer.shippingCharge);
  const totalProducts = items.length > 0 ? calculatedProducts : Number(transfer.noOfProducts || 0);
  const totalQuantity = items.length > 0 ? calculatedQuantity : Number(transfer.totalQuantity || 0);

  const refNumber = transfer.refNumber || transfer.transferNumber || "—";
  const dateTimeText = resolveTransferDateTimeText(transfer);
  const createdBy = transfer.createdByName || transfer.createdBy?.name || "—";
  const statusLabel = formatStatusLabel(transfer.status, refNumber);
  const pricingBasisLabel =
    (transfer.pricingBasisLabel && String(transfer.pricingBasisLabel).trim()) ||
    getStockTransferPricingLabel(transfer.pricingBasis) ||
    null;
  const notes = typeof transfer.notes === "string" ? transfer.notes.trim() : "";

  const contactParts = [
    branding.whatsapp ? `WhatsApp: ${branding.whatsapp}` : "",
    branding.email ? `Email: ${branding.email}` : "",
    branding.website ? branding.website : "",
  ].filter(Boolean);

  const handlePrint = () => {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
  };

  return (
    <>
      <style>{`
        @page {
          size: A4 portrait;
          margin: 12mm;
        }
        @media print {
          body * {
            visibility: hidden !important;
          }
          #stock-transfer-slip-modal-root,
          #stock-transfer-slip-modal-root * {
            box-shadow: none !important;
          }
          #stock-transfer-slip-printable,
          #stock-transfer-slip-printable * {
            visibility: visible !important;
          }
          #stock-transfer-slip-printable {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            color: #090d1a !important;
            border: none !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .no-print-transfer-slip {
            display: none !important;
          }
          #stock-transfer-slip-printable thead {
            display: table-header-group;
          }
          #stock-transfer-slip-printable tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          #stock-transfer-slip-printable .slip-keep-together {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      <div
        id="stock-transfer-slip-modal-root"
        className="modal fade show d-block"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-transfer-slip-title"
        style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
      >
        <div
          className="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-xl"
          style={{ maxWidth: "860px" }}
        >
          <div className="modal-content border-0 shadow-lg">
            {/* Modal Chrome Header (hidden on print) */}
            <div className="modal-header no-print-transfer-slip bg-light border-bottom py-2 px-3">
              <div className="d-flex align-items-center gap-2">
                <i className="ti ti-printer text-primary fs-18" />
                <h5 id="stock-transfer-slip-title" className="modal-title mb-0 fs-15 fw-semibold">
                  Stock Transfer Slip — {refNumber}
                </h5>
              </div>
              <button
                type="button"
                className="btn-close"
                aria-label="Close"
                onClick={onClose}
              />
            </div>

            {/* Scrollable Preview Body */}
            <div className="modal-body p-3 p-md-4 bg-light">
              <div
                id="stock-transfer-slip-printable"
                style={{
                  backgroundColor: "#ffffff",
                  color: "#090d1a",
                  border: "1px solid #d9e2ef",
                  borderRadius: "6px",
                  padding: "28px 30px",
                  fontFamily: "'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                  fontSize: "13px",
                  lineHeight: 1.45,
                }}
              >
                {/* 1. Document Header */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "16px",
                    paddingBottom: "16px",
                    borderBottom: "2px solid #090d1a",
                    marginBottom: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                    <img
                      src={logoSrc}
                      alt="M. Bilal Collections Logo"
                      style={{
                        maxHeight: "56px",
                        maxWidth: "150px",
                        width: "auto",
                        height: "auto",
                        objectFit: "contain",
                      }}
                    />
                    <div>
                      <div
                        style={{
                          fontSize: "20px",
                          fontWeight: 800,
                          letterSpacing: "0.03em",
                          color: "#090d1a",
                          lineHeight: 1.2,
                        }}
                      >
                        {companyHeading}
                      </div>
                      {branding.address && (
                        <div style={{ fontSize: "11.5px", color: "#475569", marginTop: "3px" }}>
                          {branding.address}
                        </div>
                      )}
                      {contactParts.length > 0 && (
                        <div style={{ fontSize: "11px", color: "#475569", marginTop: "2px" }}>
                          {contactParts.join("  |  ")}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div
                      style={{
                        fontSize: "16px",
                        fontWeight: 800,
                        letterSpacing: "0.06em",
                        color: "#090d1a",
                      }}
                    >
                      STOCK TRANSFER SLIP
                    </div>
                    <div
                      style={{
                        fontSize: "12.5px",
                        fontWeight: 700,
                        color: "#1e62ec",
                        marginTop: "4px",
                      }}
                    >
                      Ref #: {refNumber}
                    </div>
                    <div style={{ marginTop: "4px" }}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "2px 8px",
                          fontSize: "11px",
                          fontWeight: 700,
                          borderRadius: "4px",
                          border: "1px solid #cbd5e1",
                          backgroundColor: "#f8fafc",
                          color: "#0f172a",
                          textTransform: "uppercase",
                          letterSpacing: "0.04em",
                        }}
                      >
                        {statusLabel}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 2. Transfer Information Grid */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "12px 24px",
                    padding: "12px 14px",
                    backgroundColor: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "6px",
                    marginBottom: "18px",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", fontWeight: 600 }}>
                      From Location
                    </div>
                    <div style={{ fontSize: "13.5px", fontWeight: 700, color: "#090d1a", marginTop: "2px" }}>
                      {fromName}{" "}
                      <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#475569" }}>
                        ({fromType})
                      </span>
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", fontWeight: 600 }}>
                      To Location
                    </div>
                    <div style={{ fontSize: "13.5px", fontWeight: 700, color: "#090d1a", marginTop: "2px" }}>
                      {toName}{" "}
                      <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#475569" }}>
                        ({toType})
                      </span>
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", fontWeight: 600 }}>
                      Transfer Date &amp; Time
                    </div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#090d1a", marginTop: "2px" }}>
                      {dateTimeText}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", fontWeight: 600 }}>
                      Created By
                    </div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#090d1a", marginTop: "2px" }}>
                      {createdBy}
                    </div>
                  </div>

                  {pricingBasisLabel && (
                    <div style={{ gridColumn: "1 / -1", paddingTop: "6px", borderTop: "1px dashed #cbd5e1" }}>
                      <span style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", fontWeight: 600 }}>
                        Pricing Basis:{" "}
                      </span>
                      <span style={{ fontSize: "12.5px", fontWeight: 700, color: "#090d1a" }}>
                        {pricingBasisLabel}
                      </span>
                    </div>
                  )}
                </div>

                {/* 3. Product Details Table (5 Columns — Sr #, Article Code, Qty, Rate (Rs), Amount (Rs)) */}
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    marginBottom: hasMissingRate ? "8px" : "18px",
                    tableLayout: "fixed",
                  }}
                >
                  <thead>
                    <tr style={{ backgroundColor: "#0f172a", color: "#ffffff" }}>
                      <th
                        style={{
                          padding: "8px 10px",
                          fontSize: "12px",
                          fontWeight: 700,
                          textAlign: "center",
                          border: "1px solid #0f172a",
                          width: "8%",
                        }}
                      >
                        Sr #
                      </th>
                      <th
                        style={{
                          padding: "8px 10px",
                          fontSize: "12px",
                          fontWeight: 700,
                          textAlign: "left",
                          border: "1px solid #0f172a",
                          width: "32%",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Article Code
                      </th>
                      <th
                        style={{
                          padding: "8px 10px",
                          fontSize: "12px",
                          fontWeight: 700,
                          textAlign: "right",
                          border: "1px solid #0f172a",
                          width: "18%",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Qty
                      </th>
                      <th
                        style={{
                          padding: "8px 10px",
                          fontSize: "12px",
                          fontWeight: 700,
                          textAlign: "right",
                          border: "1px solid #0f172a",
                          width: "20%",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Rate (Rs)
                      </th>
                      <th
                        style={{
                          padding: "8px 10px",
                          fontSize: "12px",
                          fontWeight: 700,
                          textAlign: "right",
                          border: "1px solid #0f172a",
                          width: "22%",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Amount (Rs)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          style={{
                            padding: "14px 10px",
                            textAlign: "center",
                            color: "#64748b",
                            border: "1px solid #cbd5e1",
                          }}
                        >
                          No product items recorded on this stock transfer.
                        </td>
                      </tr>
                    ) : (
                      resolvedItems.map(({ item, rate, amount }, index) => {
                        const unit = item.unitName || item.unit || "Pcs";
                        return (
                          <tr
                            key={item.id || `${item.productId || "item"}-${index}`}
                            style={{
                              backgroundColor: index % 2 === 1 ? "#f8fafc" : "#ffffff",
                            }}
                          >
                            <td
                              style={{
                                padding: "8px 10px",
                                textAlign: "center",
                                border: "1px solid #cbd5e1",
                                color: "#334155",
                              }}
                            >
                              {index + 1}
                            </td>
                            <td
                              style={{
                                padding: "8px 10px",
                                fontWeight: 600,
                                border: "1px solid #cbd5e1",
                                overflowWrap: "anywhere",
                              }}
                            >
                              {item.productArticleCode || item.articleCode || "—"}
                            </td>
                            <td
                              style={{
                                padding: "8px 10px",
                                textAlign: "right",
                                fontWeight: 700,
                                border: "1px solid #cbd5e1",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {formatQty(item.quantity)} {unit}
                            </td>
                            <td
                              style={{
                                padding: "8px 10px",
                                textAlign: "right",
                                fontWeight: 600,
                                border: "1px solid #cbd5e1",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {formatPkrAmount(rate)}
                            </td>
                            <td
                              style={{
                                padding: "8px 10px",
                                textAlign: "right",
                                fontWeight: 700,
                                border: "1px solid #cbd5e1",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {formatPkrAmount(amount)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {hasMissingRate && (
                  <div
                    style={{
                      fontSize: "11.5px",
                      color: "#64748b",
                      marginBottom: "16px",
                      fontStyle: "italic",
                    }}
                  >
                    Note: Original unit rate was not recorded for one or more historical transfer items; amounts and totals are unavailable for those lines.
                  </div>
                )}

                {/* 4. Transfer Summary & Notes */}
                <div className="slip-keep-together" style={{ marginBottom: "28px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "20px",
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ flex: "1 1 300px", minWidth: "220px" }}>
                      {notes && (
                        <div
                          style={{
                            padding: "10px 12px",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            backgroundColor: "#f8fafc",
                            fontSize: "12px",
                          }}
                        >
                          <div
                            style={{
                              fontWeight: 700,
                              color: "#334155",
                              marginBottom: "3px",
                              textTransform: "uppercase",
                              fontSize: "11px",
                            }}
                          >
                            Notes / Remarks
                          </div>
                          <div style={{ color: "#0f172a", whiteSpace: "pre-wrap" }}>{notes}</div>
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        minWidth: "270px",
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
                          padding: "8px 12px",
                          borderBottom: "1px solid #e2e8f0",
                          backgroundColor: "#ffffff",
                        }}
                      >
                        <span style={{ color: "#475569", fontWeight: 600 }}>Total Products</span>
                        <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                          {formatQty(totalProducts)}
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
                        <span style={{ color: "#475569", fontWeight: 600 }}>Total Quantity</span>
                        <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                          {formatQty(totalQuantity)} Pcs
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
                        <span style={{ color: "#475569", fontWeight: 600 }}>Total Amount</span>
                        <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                          {totalAmount !== null ? `Rs ${formatPkrAmount(totalAmount)}` : "—"}
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: "16px",
                          padding: "8px 12px",
                          borderBottom: "1px solid #e2e8f0",
                          backgroundColor: "#f8fafc",
                        }}
                      >
                        <span style={{ color: "#475569", fontWeight: 600 }}>Shipping Charges</span>
                        <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                          Rs {formatPkrAmount(shippingCharge)}
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: "16px",
                          padding: "10px 12px",
                          backgroundColor: "#0f172a",
                          color: "#ffffff",
                        }}
                      >
                        <span style={{ fontWeight: 800, color: "#ffffff" }}>Grand Total</span>
                        <span style={{ fontWeight: 800, color: "#ffffff", whiteSpace: "nowrap" }}>
                          {grandTotal !== null ? `Rs ${formatPkrAmount(grandTotal)}` : "—"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 5. Handwritten Signature Blocks */}
                <div
                  className="slip-keep-together"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: "28px",
                    marginTop: "36px",
                    marginBottom: "0",
                  }}
                >
                  {["Prepared By", "Dispatched By", "Received By"].map((roleLabel) => (
                    <div key={roleLabel} style={{ textAlign: "center" }}>
                      <div
                        style={{
                          height: "36px",
                          borderBottom: "1px solid #334155",
                          marginBottom: "6px",
                        }}
                      />
                      <div style={{ fontSize: "12px", fontWeight: 700, color: "#0f172a" }}>
                        {roleLabel}
                      </div>
                      <div style={{ fontSize: "10.5px", color: "#64748b" }}>
                        Name &amp; Signature
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Modal Footer Actions (hidden on print) */}
            <div className="modal-footer no-print-transfer-slip bg-white border-top">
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
    </>
  );
};

export default StockTransferSlipModal;
