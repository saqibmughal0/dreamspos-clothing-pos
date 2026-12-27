import React, { useState, useEffect } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { all_routes } from "../../Router/all_routes";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import { extractApiError, formatCurrency } from "../../core/utils/businessSettings";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { exportSingleInvoicePdf } from "../../core/utils/productExport";
import {
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  resolveReceiptPresentationConfig,
  safeTrim,
} from "../../core/utils/receiptHelpers";
import { formatPerUnitDiscountDisplay } from "../../core/utils/quotationHelpers";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";

const PAYMENT_LABELS = {
  CASH: "Cash",
  CARD: "Card",
  BANK_TRANSFER: "Online / Bank Transfer",
  GIFT_CARD: "Gift Card",
  POINTS: "Points",
  SPLIT: "Split",
};

const Invoicedetails = () => {
  const route = all_routes;
  const [searchParams] = useSearchParams();
  const saleId = searchParams.get("id");

  const [settings, setSettings] = useState(null);
  const [sale, setSale] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showThermal, setShowThermal] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError("");

    Promise.all([
      apiClient.get("/settings").catch(() => ({ data: null })),
      saleId
        ? apiClient.get(`/sales/${encodeURIComponent(saleId)}`)
        : apiClient.get("/sales", { params: { limit: 1 } }),
    ])
      .then(([settingsRes, salesRes]) => {
        if (!mounted) return;
        if (settingsRes?.data?.success && settingsRes.data.data) {
          setSettings(settingsRes.data.data);
        }
        if (salesRes?.data?.success && salesRes.data.data) {
          const payload = salesRes.data.data;
          if (saleId) {
            setSale(payload);
          } else if (Array.isArray(payload) && payload.length > 0) {
            setSale(payload[0]);
          } else if (Array.isArray(payload.items) && payload.items.length > 0) {
            setSale(payload.items[0]);
          } else {
            setSale(null);
          }
        } else {
          setSale(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(extractApiError(err, "Failed to load invoice details."));
          setSale(null);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [saleId]);

  const fmt = (val) =>
    formatCurrency(Number(val || 0), settings?.currency, {
      minimumFractionDigits: Number(val || 0) % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  const presentation = resolveReceiptPresentationConfig(sale, settings);
  const displayTitle = presentation.heading;
  const businessAddress = presentation.address;
  const contactLabel = presentation.contactLabel;
  const contactValue = presentation.contactValue;
  const businessEmail = presentation.email;
  const businessWebsite = presentation.website;
  const headerMessage = presentation.headerMessage;
  const businessTaxNumber = presentation.taxNumber;
  const logoSrc = presentation.logo ? resolveMediaUrl(presentation.logo) : "/assets/img/logo.png";

  const businessSaleDate = sale?.saleDate || sale?.createdAt;
  const createdDate = businessSaleDate ? new Date(businessSaleDate) : null;
  const formattedInvoiceDate = createdDate
    ? createdDate.toLocaleString("en-PK", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : "";

  const customer = getCustomerDetails(sale);
  const cashierName = getCashierName(sale);
  const items = normalizeReceiptItems(sale?.items);
  const payments = Array.isArray(sale?.payments) ? sale.payments : [];
  const totals = normalizeReceiptTotals(sale, payments);
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  const billRemarks = safeTrim(sale?.notes);
  const displayInvoice = safeTrim(sale?.invoiceNumber);

  const INVOICE_POLICY_LINE_1 =
    "Garments eligible for return/exchange within 14 days of purchase with original receipt and hangtags intact.";
  const INVOICE_POLICY_LINE_2 =
    "Thank you for shopping with us! Returns within 14 days, exchanges within 30 days.";

  return (
    <div>
      <style>{`
        @page {
          size: A4 portrait;
          margin: 0;
        }
        @media print {
          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            overflow: visible !important;
            background: #fff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body * {
            visibility: hidden !important;
          }
          .header,
          .sidebar,
          .two-col-bar,
          .footer,
          .page-header,
          .no-print {
            display: none !important;
          }
          .page-wrapper,
          .page-wrapper .content,
          .card,
          .card-body {
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            min-height: 0 !important;
            height: auto !important;
            background: #fff !important;
          }
          #invoice-details-printable,
          #invoice-details-printable * {
            visibility: visible !important;
          }
          #invoice-details-printable {
            position: static !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 12mm 14mm !important;
            border: none !important;
            box-shadow: none !important;
            background: #fff !important;
            box-sizing: border-box !important;
          }
          #invoice-details-printable table {
            page-break-inside: auto !important;
          }
          #invoice-details-printable tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          #invoice-details-printable thead {
            display: table-header-group !important;
          }
        }
      `}</style>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header no-print">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Invoice Details</h4>
                <h6>Saved transaction invoice preview &amp; print</h6>
              </div>
            </div>
            <div className="page-btn d-flex gap-2 flex-wrap">
              {sale && (
                <>
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={() => setShowThermal(true)}
                  >
                    <i className="ti ti-receipt me-1" />
                    58mm / 80mm Receipt
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => exportSingleInvoicePdf(sale, settings)}
                  >
                    <i className="ti ti-download me-1" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => window.print()}
                  >
                    <i className="ti ti-printer me-1" />
                    Print Invoice
                  </button>
                </>
              )}
              <Link to={route.invoice} className="btn btn-primary">
                <i className="ti ti-arrow-left me-1" />
                Back to Invoices
              </Link>
            </div>
          </div>

          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}

          {loading ? (
            <div className="card">
              <div className="card-body text-center py-5">
                <div className="spinner-border text-primary" role="status" />
                <p className="mt-2 text-muted mb-0">Loading invoice...</p>
              </div>
            </div>
          ) : !sale ? (
            <div className="card">
              <div className="card-body text-center py-5">
                <i className="ti ti-file-invoice fs-36 text-muted mb-2 d-block" />
                <h5 className="mb-1">No Invoice Selected</h5>
                <p className="text-muted mb-3">
                  Select any saved invoice from the Invoices list to inspect, print, or download it.
                </p>
                <Link to={route.invoice} className="btn btn-primary btn-sm">
                  View Invoices List
                </Link>
              </div>
            </div>
          ) : (
            <div className="card">
              <div className="card-body">
                <div
                  id="invoice-details-printable"
                  style={{
                    fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif",
                    fontSize: "13px",
                    color: "#111",
                    backgroundColor: "#fff",
                    width: "100%",
                    maxWidth: "820px",
                    margin: "0 auto",
                    lineHeight: 1.45,
                    padding: "18px 22px",
                    border: "1px solid #222",
                  }}
                >
                  {/* HEADER: Logo on Left + Bold M. Bilal Collection + Business Contact Details + Sales Invoice Badge */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      borderBottom: "2px solid #111",
                      paddingBottom: "10px",
                      marginBottom: "12px",
                      gap: "12px",
                    }}
                  >
                    <div style={{ flex: "0 0 110px", textAlign: "left" }}>
                      <img
                        src={logoSrc}
                        alt="M. BILAL Logo"
                        style={{
                          maxHeight: "64px",
                          maxWidth: "120px",
                          objectFit: "contain",
                        }}
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </div>

                    <div style={{ flex: 1, textAlign: "center" }}>
                      <h2
                        style={{
                          margin: 0,
                          fontWeight: 900,
                          fontSize: "28px",
                          letterSpacing: "1.2px",
                          color: "#000",
                          lineHeight: 1.15,
                        }}
                      >
                        {displayTitle}
                      </h2>
                      {headerMessage && (
                        <div style={{ fontSize: "12px", fontWeight: 500, marginTop: "2px" }}>
                          {headerMessage}
                        </div>
                      )}
                      {businessAddress && (
                        <div style={{ fontSize: "12px", marginTop: "2px" }}>{businessAddress}</div>
                      )}
                      {(contactValue || businessEmail) && (
                        <div style={{ fontSize: "12px", marginTop: "2px" }}>
                          {contactValue && <span>{contactLabel}: {contactValue}</span>}
                          {contactValue && businessEmail && <span> &nbsp;|&nbsp; </span>}
                          {businessEmail && <span>{businessEmail}</span>}
                        </div>
                      )}
                      {(businessWebsite || businessTaxNumber) && (
                        <div style={{ fontSize: "11px", color: "#333", marginTop: "2px" }}>
                          {businessWebsite && <span>{businessWebsite}</span>}
                          {businessWebsite && businessTaxNumber && <span> &nbsp;|&nbsp; </span>}
                          {businessTaxNumber && <span>NTN / Tax: {businessTaxNumber}</span>}
                        </div>
                      )}
                    </div>

                    <div style={{ flex: "0 0 auto", textAlign: "right" }}>
                      <span
                        style={{
                          display: "inline-block",
                          border: "1.5px solid #111",
                          padding: "4px 10px",
                          fontWeight: 700,
                          fontSize: "11px",
                          letterSpacing: "0.8px",
                          textTransform: "uppercase",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Sales Invoice
                      </span>
                    </div>
                  </div>

                  {/* TOP INFORMATION BLOCK */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "16px",
                      border: "1px solid #333",
                      padding: "8px 12px",
                      marginBottom: "12px",
                      fontSize: "12.5px",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                        <strong style={{ minWidth: "98px" }}>Customer Name:</strong>
                        <span>{customer.name}</span>
                      </div>
                      {customer.phone && (
                        <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                          <strong style={{ minWidth: "98px" }}>Contact:</strong>
                          <span>{customer.phone}</span>
                        </div>
                      )}
                      {customer.address && (
                        <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                          <strong style={{ minWidth: "98px" }}>Address:</strong>
                          <span>{customer.address}</span>
                        </div>
                      )}
                      {billRemarks && (
                        <div style={{ display: "flex", gap: "6px" }}>
                          <strong style={{ minWidth: "98px" }}>Bill Remarks:</strong>
                          <span>{billRemarks}</span>
                        </div>
                      )}
                    </div>

                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "6px", marginBottom: "3px" }}>
                        <strong>Invoice No:</strong>
                        <span style={{ fontWeight: 700 }}>{displayInvoice}</span>
                      </div>
                      {formattedInvoiceDate && (
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "6px", marginBottom: "3px" }}>
                          <strong>Invoice Date:</strong>
                          <span>{formattedInvoiceDate}</span>
                        </div>
                      )}
                      {cashierName && (
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
                          <strong>Cashier:</strong>
                          <span>{cashierName}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* ITEM TABLE */}
                  {(() => {
                    const hasItemDiscount = Array.isArray(sale?.items) && sale.items.some((it) => Number(it.discountAmount || 0) > 0);
                    return (
                  <div className="table-responsive">
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        marginBottom: "12px",
                        fontSize: "12.5px",
                      }}
                    >
                      <thead>
                        <tr style={{ backgroundColor: "#f2f2f2", borderTop: "1.5px solid #111", borderBottom: "1.5px solid #111" }}>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", width: "40px", whiteSpace: "nowrap" }}>
                            Sr #
                          </th>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "left", width: "120px", whiteSpace: "nowrap" }}>
                            Article Code
                          </th>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "left" }}>
                            Item Name
                          </th>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "48px", whiteSpace: "nowrap" }}>
                            Qty
                          </th>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "84px", whiteSpace: "nowrap" }}>
                            Rate
                          </th>
                          {hasItemDiscount && (
                            <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "118px", whiteSpace: "nowrap" }}>
                              Item Disc / Pcs
                            </th>
                          )}
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "68px", whiteSpace: "nowrap" }}>
                            Tax
                          </th>
                          <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "94px", whiteSpace: "nowrap" }}>
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.length === 0 ? (
                          <tr>
                            <td colSpan={hasItemDiscount ? 8 : 7} style={{ border: "1px solid #333", padding: "12px", textAlign: "center", color: "#666" }}>
                              No line items available for this invoice.
                            </td>
                          </tr>
                        ) : (
                          sale.items.map((rawItem, idx) => {
                            const qty = Number(rawItem.quantity || 0);
                            const rate = Number(rawItem.unitPrice ?? rawItem.price ?? 0);
                            const lineDisc = Number(rawItem.discountAmount || 0);
                            const lineTax = Number(rawItem.taxAmount || 0);
                            const amount = Number(rawItem.totalPrice ?? rawItem.subtotal ?? rate * qty);
                            const itemName = rawItem.product?.name || rawItem.name || rawItem.productName || "Item";
                            const articleCode =
                              (typeof rawItem.articleCode === "string" && rawItem.articleCode.trim()) ||
                              (typeof rawItem.product?.articleCode === "string" && rawItem.product.articleCode.trim()) ||
                              "";
                            const variantLabel = [
                              rawItem.color || rawItem.variant?.color,
                              rawItem.size || rawItem.variant?.size,
                            ]
                              .filter(Boolean)
                              .join(" / ");
                            return (
                              <tr key={rawItem.id || idx}>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", verticalAlign: "top" }}>
                                  {idx + 1}
                                </td>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", verticalAlign: "top", fontWeight: 500, whiteSpace: "nowrap" }}>
                                  {articleCode || "—"}
                                </td>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", verticalAlign: "top" }}>
                                  <div style={{ fontWeight: 600 }}>{itemName}</div>
                                  {variantLabel && (
                                    <div style={{ fontSize: "11px", color: "#444" }}>
                                      Variant: {variantLabel}
                                    </div>
                                  )}
                                </td>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", verticalAlign: "top" }}>
                                  {qty}
                                </td>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", verticalAlign: "top" }}>
                                  {fmt(rate)}
                                </td>
                                {hasItemDiscount && (
                                  <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", verticalAlign: "top", whiteSpace: "nowrap" }}>
                                    {formatPerUnitDiscountDisplay(lineDisc, qty, fmt)}
                                  </td>
                                )}
                                <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", verticalAlign: "top" }}>
                                  {fmt(lineTax)}
                                </td>
                                <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", fontWeight: 600, verticalAlign: "top" }}>
                                  {fmt(amount)}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                    );
                  })()}

                  {/* TOTALS & PAYMENT SUMMARY SECTION */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 290px",
                      gap: "12px",
                      alignItems: "start",
                    }}
                  >
                    {/* Left: Payment & Tender Summary */}
                    <div
                      style={{
                        border: "1px solid #333",
                        padding: "8px 10px",
                        fontSize: "12px",
                      }}
                    >
                      <div style={{ fontWeight: 700, borderBottom: "1px solid #ccc", paddingBottom: "4px", marginBottom: "6px" }}>
                        Payment Details
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                        <span>Total Qty:</span>
                        <strong>{totalQty}</strong>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                        <span>Payment Status:</span>
                        <strong>{totals.paymentStatusLabel}</strong>
                      </div>
                      {payments.map((pm, pIdx) => {
                        const label = PAYMENT_LABELS[String(pm.method || "").toUpperCase()] || pm.method;
                        return (
                          <div key={pm.id || pIdx} style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                            <span>{label}:</span>
                            <span>{fmt(Number(pm.amount || 0))}</span>
                          </div>
                        );
                      })}
                      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", paddingTop: "4px", borderTop: "1px dashed #999" }}>
                        <span>Paid Amount:</span>
                        <strong>{fmt(totals.paidAmount)}</strong>
                      </div>
                      {totals.changeDue > 0 && totals.dueAmount <= 0 && (
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: "4px" }}>
                          <span>Change Returned:</span>
                          <span>{fmt(totals.changeDue)}</span>
                        </div>
                      )}
                      {totals.dueAmount > 0 && (
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#b91c1c", marginTop: "4px" }}>
                          <span>Balance Due:</span>
                          <span>{fmt(totals.dueAmount)}</span>
                        </div>
                      )}
                    </div>

                    {/* Right: Invoice Totals Box */}
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: "12.5px",
                      }}
                    >
                      <tbody>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Gross Amount</td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                            {fmt(totals.grossAmount)}
                          </td>
                        </tr>
                        {totals.itemDiscountTotal > 0 && (
                          <>
                            <tr>
                              <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Item Discounts</td>
                              <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                                -{fmt(totals.itemDiscountTotal)}
                              </td>
                            </tr>
                            <tr>
                              <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Sub Total</td>
                              <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                                {fmt(totals.subtotal)}
                              </td>
                            </tr>
                          </>
                        )}
                        {totals.discountAmount > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px" }}>
                              {Number(sale?.customerDiscountPercent || 0) > 0
                                ? sale?.customerDiscountType === "FIXED"
                                  ? `Customer Discount (Rs ${Number(sale.customerDiscountPercent)})`
                                  : `Customer Discount (${Number(sale.customerDiscountPercent)}%)`
                                : "Overall Discount"}
                            </td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                              -{fmt(totals.discountAmount)}
                            </td>
                          </tr>
                        )}
                        {totals.taxAmount > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px" }}>
                              Sales Tax
                            </td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                              {fmt(totals.taxAmount)}
                            </td>
                          </tr>
                        )}
                        {totals.shippingFee > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Shipping</td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                              {fmt(totals.shippingFee)}
                            </td>
                          </tr>
                        )}
                        <tr style={{ backgroundColor: "#f2f2f2" }}>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", fontWeight: 800, fontSize: "14px" }}>
                            Net Bill
                          </td>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", textAlign: "right", fontWeight: 800, fontSize: "14px" }}>
                            {fmt(totals.netBill)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* FOOTER: Return / Exchange Policy */}
                  <div
                    style={{
                      marginTop: "14px",
                      paddingTop: "10px",
                      borderTop: "1.5px solid #111",
                      textAlign: "center",
                      pageBreakInside: "avoid",
                      breakInside: "avoid",
                    }}
                  >
                    <div style={{ fontSize: "11px", color: "#222", marginBottom: "4px" }}>
                      {INVOICE_POLICY_LINE_1}
                    </div>
                    <div style={{ fontSize: "12px", fontWeight: 700, color: "#111" }}>
                      {INVOICE_POLICY_LINE_2}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
        <CommonFooter />
      </div>

      {showThermal && sale && (
        <ThermalReceiptModal saleData={sale} onClose={() => setShowThermal(false)} />
      )}
    </div>
  );
};

export default Invoicedetails;
