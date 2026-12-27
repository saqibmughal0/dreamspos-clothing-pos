import React, { useState, useEffect, useMemo } from "react";
import { usePosStore } from "../../posStore";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";
import { resolveMediaUrl } from "../../utils/mediaUrl";
import {
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  resolveReceiptPresentationConfig,
  safeTrim,
} from "../../utils/receiptHelpers";
import { formatPerUnitDiscountDisplay } from "../../utils/quotationHelpers";

interface ThermalReceiptModalProps {
  saleData?: any;
  onClose: () => void;
  initialFormat?: PrintFormat;
}

type PrintFormat = "invoice" | "80mm" | "58mm";

const PAYMENT_LABELS: Record<string, string> = {
  CASH: "Cash",
  CARD: "Card",
  BANK_TRANSFER: "Online / Bank Transfer",
  GIFT_CARD: "Gift Card",
  POINTS: "Points",
  SPLIT: "Split",
};

function formatReceiptDate(rawDate?: string, fallbackDate?: string, fallbackTime?: string): string {
  if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleString("en-PK", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    }
  }
  if (fallbackDate) {
    return fallbackTime ? `${fallbackDate} ${fallbackTime}` : fallbackDate;
  }
  return new Date().toLocaleString("en-PK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({
  saleData,
  onClose,
  initialFormat = "invoice",
}) => {
  const [printFormat, setPrintFormat] = useState<PrintFormat>(initialFormat);
  const [businessSettings, setBusinessSettings] = useState<any>(null);
  const lastSale = usePosStore((state) => state.lastCompletedSale);
  const data = saleData || lastSale;

  useEffect(() => {
    apiClient
      .get("/settings")
      .then((res) => {
        if (res.data?.success && res.data.data) {
          setBusinessSettings(res.data.data);
        }
      })
      .catch(() => {
        // Fallback gracefully without inventing demo data
      });
  }, []);

  const items = useMemo(() => normalizeReceiptItems(data?.items), [data]);
  const payments = useMemo(() => (Array.isArray(data?.payments) ? data.payments : []), [data]);

  if (!data) return null;

  const currency = businessSettings?.currency || { code: "PKR", symbol: "Rs", position: "PREFIX" };
  const fmt = (amount: number) =>
    formatCurrency(Number(amount || 0), currency, {
      minimumFractionDigits: Number(amount || 0) % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });

  const presentation = resolveReceiptPresentationConfig(data, businessSettings);
  const showCashier = presentation.showCashierName;
  const showCustomer = presentation.showCustomerName;

  const displayInvoice = safeTrim(data.invoiceNumber);
  const formattedDate = formatReceiptDate(data.saleDate || data.createdAt, data.date, data.time);

  // Header branding: store-specific invoice presentation (snapshot -> store settings -> safe defaults)
  const displayTitle = presentation.heading;

  const logoSrc = presentation.logo
    ? resolveMediaUrl(presentation.logo)
    : "/assets/img/logo.png";

  const businessAddress = presentation.address;
  const contactLabel = presentation.contactLabel;
  const contactValue = presentation.contactValue;
  const businessEmail = presentation.email;
  const businessWebsite = presentation.website;
  const headerMessage = presentation.headerMessage;

  const customerDetails = getCustomerDetails(data);
  const customerName = customerDetails.name;
  const customerPhone = customerDetails.phone;
  const customerAddress = customerDetails.address;
  const billRemarks = safeTrim(data.notes);
  const cashierName = getCashierName(data);

  const totalQty = items.reduce((sum: number, it: any) => sum + Number(it.quantity || 0), 0);
  const hasItemDiscount = items.some((it: any) => Number(it.discountAmount || 0) > 0);
  const {
    grossAmount,
    itemDiscountTotal,
    subtotal,
    discountAmount,
    taxAmount,
    shippingFee,
    netBill,
    paidAmount,
    dueAmount,
    changeDue,
    paymentStatusLabel,
  } = normalizeReceiptTotals(data, payments, items);

  const isExchange = Boolean(
    data?.isExchange || (Array.isArray(data?.returnedItems) && data.returnedItems.length > 0)
  );
  const returnedItems = Array.isArray(data?.returnedItems) ? data.returnedItems : [];
  const previousBillAdjustment = isExchange ? Number(data?.previousBillAdjustment || 0) : 0;
  const creditReductionOnOrigSale = isExchange ? Number(data?.creditReductionOnOrigSale || 0) : 0;
  const remainingPayable = isExchange
    ? Number(data?.remainingPayable ?? Math.max(0, netBill - previousBillAdjustment))
    : netBill;
  const refundToCustomer = isExchange
    ? Number(data?.refundToCustomer ?? Math.max(0, previousBillAdjustment - netBill))
    : 0;
  const refundMethodRaw = isExchange ? safeTrim(data?.refundMethod).toUpperCase() : "";
  const refundMethodLabel =
    refundMethodRaw === "CASH"
      ? "Cash"
      : refundMethodRaw === "BANK_TRANSFER"
        ? "Bank Transfer"
        : refundMethodRaw || "";
  const displayPaidAmount = isExchange ? Number(data?.paidAmount ?? paidAmount) : paidAmount;
  const displayDueAmount = isExchange ? Number(data?.dueAmount ?? dueAmount) : dueAmount;
  const displayChangeDue = isExchange ? Number(data?.changeDue ?? changeDue) : changeDue;
  const displayAdvanceUsed = isExchange ? Number(data?.advanceUsed || 0) : 0;

  const onlinePaid = payments
    .filter((pm: any) => {
      const m = String(pm.method || "").toUpperCase();
      return m === "BANK_TRANSFER" || m === "CARD";
    })
    .reduce((sum: number, pm: any) => sum + Number(pm.amount || 0), 0);

  const policyText = presentation.policyTerms;
  const footerMessage = presentation.footerMessage;

  const handlePrint = () => {
    window.print();
  };

  const isThermal = printFormat === "58mm" || printFormat === "80mm";
  const dialogMaxWidth =
    printFormat === "invoice" ? "760px" : printFormat === "80mm" ? "440px" : "340px";

  return (
    <div
      className="modal fade show d-block pos-receipt-modal-root"
      style={{ backgroundColor: "rgba(0,0,0,0.6)", overflowY: "auto" }}
      tabIndex={-1}
    >
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #pos-receipt-printable,
          #pos-receipt-printable * {
            visibility: visible !important;
          }
          #pos-receipt-printable {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: ${printFormat === "58mm" ? "58mm" : printFormat === "80mm" ? "80mm" : "100%"} !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: ${isThermal ? "4mm" : "10mm"} !important;
            background: #fff !important;
            color: #000 !important;
            box-shadow: none !important;
            border: none !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: dialogMaxWidth }}>
        <div className="modal-content">
          <div className="modal-header border-bottom py-2 no-print">
            <h5 className="modal-title fs-16 fw-bold text-dark">
              <i className="feather-printer me-2 text-primary"></i> POS Invoice / Receipt Preview
            </h5>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close"></button>
          </div>

          {/* Print format switcher */}
          <div className="d-flex justify-content-center gap-2 p-2 bg-light border-bottom no-print">
            <button
              type="button"
              className={`btn btn-sm ${printFormat === "invoice" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setPrintFormat("invoice")}
            >
              Invoice (A4 / PDF Style)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${printFormat === "80mm" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setPrintFormat("80mm")}
            >
              80 mm Thermal
            </button>
            <button
              type="button"
              className={`btn btn-sm ${printFormat === "58mm" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setPrintFormat("58mm")}
            >
              58 mm Thermal
            </button>
          </div>

          <div className="modal-body p-3">
            <div
              id="pos-receipt-printable"
              data-testid="thermal-receipt"
              style={{
                fontFamily: isThermal
                  ? "'Courier New', Courier, monospace"
                  : "'Segoe UI', Arial, Helvetica, sans-serif",
                fontSize: printFormat === "58mm" ? "11px" : printFormat === "80mm" ? "12.5px" : "13px",
                color: "#111",
                backgroundColor: "#fff",
                width: "100%",
                lineHeight: 1.45,
                padding: isThermal ? "4px" : "16px 20px",
                border: isThermal ? "none" : "1px solid #222",
              }}
            >
              {/* HEADER: Logo on Left + Bold M. BILAL Title + Business Contact Details */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: isThermal ? "center" : "space-between",
                  flexDirection: isThermal ? "column" : "row",
                  borderBottom: "2px solid #111",
                  paddingBottom: "10px",
                  marginBottom: "12px",
                  gap: "12px",
                }}
              >
                <div style={{ flex: isThermal ? "none" : "0 0 110px", textAlign: isThermal ? "center" : "left" }}>
                  <img
                    src={logoSrc}
                    alt="M. BILAL Logo"
                    style={{
                      maxHeight: isThermal ? "44px" : "64px",
                      maxWidth: isThermal ? "110px" : "120px",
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
                      fontSize: printFormat === "58mm" ? "17px" : printFormat === "80mm" ? "20px" : "28px",
                      letterSpacing: "1.5px",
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
                  {businessWebsite && (
                    <div style={{ fontSize: "11px", color: "#333", marginTop: "2px" }}>
                      <span>{businessWebsite}</span>
                    </div>
                  )}
                </div>

                {!isThermal && (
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
                      {isExchange ? "Exchange Invoice" : "Sales Invoice"}
                    </span>
                  </div>
                )}
              </div>

              {/* TOP INFORMATION BLOCK */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: isThermal ? "1fr" : "1fr 1fr",
                  gap: isThermal ? "4px" : "16px",
                  border: "1px solid #333",
                  padding: isThermal ? "6px 8px" : "8px 12px",
                  marginBottom: "12px",
                  fontSize: isThermal ? "11.5px" : "12.5px",
                }}
              >
                <div>
                  {showCustomer && (
                    <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                      <strong style={{ minWidth: "95px" }}>Customer Name:</strong>
                      <span>{customerName}</span>
                    </div>
                  )}
                  {customerPhone && (
                    <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                      <strong style={{ minWidth: "95px" }}>Contact:</strong>
                      <span>{customerPhone}</span>
                    </div>
                  )}
                  {customerAddress && (
                    <div style={{ display: "flex", gap: "6px", marginBottom: "3px" }}>
                      <strong style={{ minWidth: "95px" }}>Address:</strong>
                      <span>{customerAddress}</span>
                    </div>
                  )}
                  {billRemarks && (
                    <div style={{ display: "flex", gap: "6px" }}>
                      <strong style={{ minWidth: "95px" }}>Bill Remarks:</strong>
                      <span>{billRemarks}</span>
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginBottom: "3px" }}>
                    <strong>{isExchange ? "Exchange Invoice:" : "Invoice No:"}</strong>
                    <span style={{ fontWeight: 700 }}>{displayInvoice}</span>
                  </div>
                  {isExchange && data.originalInvoiceNumber && (
                    <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginBottom: "3px" }}>
                      <strong>Original Invoice:</strong>
                      <span style={{ fontWeight: 600 }}>{data.originalInvoiceNumber}</span>
                    </div>
                  )}
                  {isExchange && data.returnNumber && (
                    <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginBottom: "3px" }}>
                      <strong>Return Ref:</strong>
                      <span>{data.returnNumber}</span>
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginBottom: "3px" }}>
                    <strong>Invoice Date:</strong>
                    <span>{formattedDate}</span>
                  </div>
                  {showCashier && cashierName && (
                    <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px" }}>
                      <strong>Cashier:</strong>
                      <span>{cashierName}</span>
                    </div>
                  )}
                  {data.storeName && (
                    <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginTop: "3px" }}>
                      <strong>Branch:</strong>
                      <span>{data.storeName}</span>
                    </div>
                  )}
                  {(data.registerReference || data.registerNumber) && (
                    <div style={{ display: "flex", justifyContent: isThermal ? "flex-start" : "space-between", gap: "6px", marginTop: "3px" }}>
                      <strong>Register:</strong>
                      <span>{data.registerReference || `REG: ${data.registerNumber}`}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* RETURNED ITEMS TABLE (Exchange Invoice only) */}
              {isExchange && returnedItems.length > 0 && (
                <div style={{ marginBottom: "10px" }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: isThermal ? "11px" : "12px",
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                      marginBottom: "4px",
                      color: "#111",
                    }}
                  >
                    Returned Items
                  </div>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: isThermal ? "10.5px" : "12px",
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: "#f8f9fa", borderTop: "1px solid #333", borderBottom: "1px solid #333" }}>
                        <th style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "left", whiteSpace: "nowrap" }}>
                          Article Code
                        </th>
                        <th style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right", width: isThermal ? "34px" : "56px", whiteSpace: "nowrap" }}>
                          Qty
                        </th>
                        {!isThermal && (
                          <th style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right", width: "96px", whiteSpace: "nowrap" }}>
                            Net Rate
                          </th>
                        )}
                        <th style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right", width: isThermal ? "68px" : "108px", whiteSpace: "nowrap" }}>
                          Adjustment
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {returnedItems.map((ret: any, rIdx: number) => (
                        <tr key={rIdx}>
                          <td style={{ border: "1px solid #333", padding: "4px 6px", fontWeight: 600, whiteSpace: isThermal ? "normal" : "nowrap" }}>
                            <span>{ret.articleCode || "—"}</span>
                            {ret.isRestocked === false && (
                              <span style={{ fontSize: "10px", color: "#b91c1c", marginLeft: "4px" }}>
                                (Damaged)
                              </span>
                            )}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right" }}>
                            {Number(ret.quantity || 0)}
                          </td>
                          {!isThermal && (
                            <td style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                              {fmt(Number(ret.netUnitRate || 0))}
                            </td>
                          )}
                          <td style={{ border: "1px solid #333", padding: "4px 6px", textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>
                            -{fmt(Number(ret.adjustmentAmount || 0))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* ITEM TABLE: A4 6-column layout when item discount exists, 5-column layout when no item discount exists; compact 80mm/58mm thermal layout */}
              {isExchange && (
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: isThermal ? "11px" : "12px",
                    textTransform: "uppercase",
                    letterSpacing: "0.5px",
                    marginBottom: "4px",
                    color: "#111",
                  }}
                >
                  Replacement Items
                </div>
              )}
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  marginBottom: "12px",
                  fontSize: printFormat === "58mm" ? "10px" : isThermal ? "11px" : "12.5px",
                }}
              >
                <thead>
                  <tr style={{ backgroundColor: "#f2f2f2", borderTop: "1.5px solid #111", borderBottom: "1.5px solid #111" }}>
                    {!isThermal && (
                      <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", width: hasItemDiscount ? "44px" : "48px", whiteSpace: "nowrap" }}>
                        Sr #
                      </th>
                    )}
                    <th style={{ border: "1px solid #333", padding: printFormat === "58mm" ? "4px 4px" : "5px 6px", textAlign: "left", whiteSpace: isThermal ? "normal" : "nowrap" }}>
                      Article Code
                    </th>
                    <th style={{ border: "1px solid #333", padding: printFormat === "58mm" ? "4px 4px" : "5px 6px", textAlign: "right", width: printFormat === "58mm" ? "28px" : isThermal ? "36px" : hasItemDiscount ? "56px" : "68px", whiteSpace: "nowrap" }}>
                      Qty
                    </th>
                    <th style={{ border: "1px solid #333", padding: printFormat === "58mm" ? "4px 4px" : "5px 6px", textAlign: "right", width: printFormat === "58mm" ? "50px" : isThermal ? "62px" : hasItemDiscount ? "96px" : "112px", whiteSpace: "nowrap" }}>
                      Rate
                    </th>
                    {!isThermal && hasItemDiscount && (
                      <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: "126px", whiteSpace: "nowrap" }}>
                        Item Disc / Pcs
                      </th>
                    )}
                    <th style={{ border: "1px solid #333", padding: printFormat === "58mm" ? "4px 4px" : "5px 6px", textAlign: "right", width: printFormat === "58mm" ? "54px" : isThermal ? "68px" : hasItemDiscount ? "108px" : "124px", whiteSpace: "nowrap" }}>
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it: any, idx: number) => {
                    const qty = Number(it.quantity || 0);
                    const rate = Number(it.unitPrice ?? it.price ?? 0);
                    const lineDisc = Number(it.discountAmount || 0);
                    const amount = Number(it.totalPrice ?? Math.max(0, rate * qty - lineDisc));
                    const variantLabel = [it.color, it.size].filter(Boolean).join(" / ");
                    const perUnitDiscLabel = formatPerUnitDiscountDisplay(lineDisc, qty, fmt);
                    const cellPad = printFormat === "58mm" ? "4px 4px" : "5px 6px";
                    return (
                      <tr key={idx}>
                        {!isThermal && (
                          <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", verticalAlign: "top" }}>
                            {idx + 1}
                          </td>
                        )}
                        <td style={{ border: "1px solid #333", padding: cellPad, verticalAlign: "top", wordBreak: isThermal ? "break-word" : "normal" }}>
                          <div style={{ fontWeight: 600, whiteSpace: isThermal ? "normal" : "nowrap" }}>
                            {it.articleCode || "—"}
                          </div>
                          {variantLabel && (
                            <div style={{ fontSize: "10px", color: "#444" }}>
                              Variant: {variantLabel}
                            </div>
                          )}
                          {isThermal && lineDisc > 0 && (
                            <div style={{ fontSize: printFormat === "58mm" ? "9.5px" : "10.5px", color: "#b91c1c" }}>
                              Disc: {perUnitDiscLabel}/pc (-{fmt(lineDisc)})
                            </div>
                          )}
                        </td>
                        <td style={{ border: "1px solid #333", padding: cellPad, textAlign: "right", verticalAlign: "top", whiteSpace: "nowrap" }}>
                          {qty}
                        </td>
                        <td style={{ border: "1px solid #333", padding: cellPad, textAlign: "right", verticalAlign: "top", whiteSpace: "nowrap" }}>
                          {fmt(rate)}
                        </td>
                        {!isThermal && hasItemDiscount && (
                          <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", verticalAlign: "top", whiteSpace: "nowrap" }}>
                            {lineDisc > 0 ? perUnitDiscLabel : fmt(0)}
                          </td>
                        )}
                        <td style={{ border: "1px solid #333", padding: cellPad, textAlign: "right", fontWeight: 600, verticalAlign: "top", whiteSpace: "nowrap" }}>
                          {fmt(amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* TOTALS & PAYMENT SUMMARY SECTION */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: isThermal ? "1fr" : "1fr 290px",
                  gap: "12px",
                  alignItems: "start",
                }}
              >
                {/* Left: Payment & Tender Summary */}
                <div
                  style={{
                    border: "1px solid #333",
                    padding: "8px 10px",
                    fontSize: isThermal ? "11.5px" : "12px",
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
                    <strong>{paymentStatusLabel}</strong>
                  </div>
                  {payments.map((pm: any, pIdx: number) => {
                    const label = PAYMENT_LABELS[String(pm.method || "").toUpperCase()] || pm.method;
                    return (
                      <div key={pIdx} style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                        <span>{label}:</span>
                        <span>{fmt(Number(pm.amount || 0))}</span>
                      </div>
                    );
                  })}
                  {displayAdvanceUsed > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                      <span>Customer Advance Used:</span>
                      <span>{fmt(displayAdvanceUsed)}</span>
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", paddingTop: "4px", borderTop: "1px dashed #999" }}>
                    <span>Paid Amount:</span>
                    <strong>{fmt(displayPaidAmount)}</strong>
                  </div>
                  {displayChangeDue > 0 && displayDueAmount <= 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: "4px" }}>
                      <span>Change Returned:</span>
                      <span>{fmt(displayChangeDue)}</span>
                    </div>
                  )}
                  {displayDueAmount > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#b91c1c", marginTop: "4px" }}>
                      <span>Balance Due:</span>
                      <span>{fmt(displayDueAmount)}</span>
                    </div>
                  )}
                </div>

                {/* Right: Invoice Totals Box */}
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: isThermal ? "11.5px" : "12.5px",
                  }}
                >
                  <tbody>
                    <tr>
                      <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Gross Amount</td>
                      <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                        {fmt(grossAmount)}
                      </td>
                    </tr>
                    {itemDiscountTotal > 0 && (
                      <>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Item Discounts</td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                            -{fmt(itemDiscountTotal)}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Sub Total</td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                            {fmt(subtotal)}
                          </td>
                        </tr>
                      </>
                    )}
                    {discountAmount > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>
                          {Number((data as any)?.customerDiscountPercent || 0) > 0
                            ? (data as any)?.customerDiscountType === "FIXED"
                              ? `Customer Discount (Rs ${Number((data as any).customerDiscountPercent)})`
                              : `Customer Discount (${Number((data as any).customerDiscountPercent)}%)`
                            : "Overall Discount"}
                        </td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                          -{fmt(discountAmount)}
                        </td>
                      </tr>
                    )}
                    {taxAmount > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>
                          Sales Tax
                        </td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                          {fmt(taxAmount)}
                        </td>
                      </tr>
                    )}
                    {shippingFee > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Shipping</td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                          {fmt(shippingFee)}
                        </td>
                      </tr>
                    )}
                    {onlinePaid > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Online / Card</td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                          {fmt(onlinePaid)}
                        </td>
                      </tr>
                    )}
                    {isExchange ? (
                      <>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", fontWeight: 700 }}>
                            New Bill Total
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 700 }}>
                            {fmt(netBill)}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", color: "#15803d", fontWeight: 600 }}>
                            Previous Bill Adjustment
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", color: "#15803d", fontWeight: 700 }}>
                            -{fmt(previousBillAdjustment)}
                          </td>
                        </tr>
                        {creditReductionOnOrigSale > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", fontSize: "11px" }}>
                              Orig. Invoice Due Reduced
                            </td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontSize: "11px" }}>
                              -{fmt(creditReductionOnOrigSale)}
                            </td>
                          </tr>
                        )}
                        <tr style={{ backgroundColor: "#f2f2f2" }}>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", fontWeight: 800, fontSize: isThermal ? "13px" : "14px" }}>
                            Remaining Payable
                          </td>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", textAlign: "right", fontWeight: 800, fontSize: isThermal ? "13px" : "14px" }}>
                            {fmt(remainingPayable)}
                          </td>
                        </tr>
                        {refundToCustomer > 0 && (
                          <tr style={{ backgroundColor: "#ecfdf5" }}>
                            <td style={{ border: "1.5px solid #15803d", padding: "6px 8px", fontWeight: 800, color: "#15803d", fontSize: isThermal ? "12.5px" : "13.5px" }}>
                              Refund to Customer{refundMethodLabel ? ` (${refundMethodLabel})` : ""}
                            </td>
                            <td style={{ border: "1.5px solid #15803d", padding: "6px 8px", textAlign: "right", fontWeight: 800, color: "#15803d", fontSize: isThermal ? "12.5px" : "13.5px" }}>
                              {fmt(refundToCustomer)}
                            </td>
                          </tr>
                        )}
                      </>
                    ) : (
                      <tr style={{ backgroundColor: "#f2f2f2" }}>
                        <td style={{ border: "1.5px solid #111", padding: "6px 8px", fontWeight: 800, fontSize: isThermal ? "13px" : "14px" }}>
                          Net Bill
                        </td>
                        <td style={{ border: "1.5px solid #111", padding: "6px 8px", textAlign: "right", fontWeight: 800, fontSize: isThermal ? "13px" : "14px" }}>
                          {fmt(netBill)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* FOOTER: Dynamic Policy & Thank You Message (no duplicate bottom invoice number in thermal or A4) */}
              {(policyText || footerMessage) && (
                <div
                  style={{
                    marginTop: "14px",
                    paddingTop: "10px",
                    borderTop: "1.5px solid #111",
                    textAlign: "center",
                  }}
                >
                  {policyText && (
                    <div style={{ fontSize: "11px", color: "#222", marginBottom: "6px", whiteSpace: "pre-line" }}>
                      {policyText}
                    </div>
                  )}
                  {footerMessage && (
                    <div style={{ fontSize: "12px", fontWeight: 700 }}>{footerMessage}</div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer justify-content-between no-print py-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn btn-primary btn-sm px-3" onClick={handlePrint}>
              <i className="feather-printer me-1"></i> Print Receipt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
