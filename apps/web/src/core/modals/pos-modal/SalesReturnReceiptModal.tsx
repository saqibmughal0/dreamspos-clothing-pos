import React, { useState, useEffect } from "react";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";
import { resolveMediaUrl } from "../../utils/mediaUrl";
import { resolveReceiptPresentationConfig, safeTrim } from "../../utils/receiptHelpers";

type ReturnPrintFormat = "invoice" | "80mm" | "58mm";

const REFUND_METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank Transfer",
  CARD: "Card",
  STORE_CREDIT: "Customer Credit",
};

interface SalesReturnReceiptModalProps {
  returnData: any;
  onClose: () => void;
  initialFormat?: ReturnPrintFormat;
}

function formatPakistanDateTime(raw?: string): string {
  const d = raw ? new Date(raw) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-PK", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

export const SalesReturnReceiptModal: React.FC<SalesReturnReceiptModalProps> = ({
  returnData,
  onClose,
  initialFormat = "invoice",
}) => {
  const [printFormat, setPrintFormat] = useState<ReturnPrintFormat>(initialFormat);
  const [businessSettings, setBusinessSettings] = useState<any>(null);

  useEffect(() => {
    apiClient
      .get("/settings")
      .then((res) => {
        if (res.data?.success && res.data.data) {
          setBusinessSettings(res.data.data);
        }
      })
      .catch(() => {});
  }, []);

  if (!returnData) return null;

  const currency = businessSettings?.currency || { code: "PKR", symbol: "Rs", position: "PREFIX" };
  const fmt = (amount: number) =>
    formatCurrency(Number(amount || 0), currency, {
      minimumFractionDigits: Number(amount || 0) % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });

  const presentation = resolveReceiptPresentationConfig(returnData, businessSettings);
  const logoSrc = presentation.logo ? resolveMediaUrl(presentation.logo) : "/assets/img/logo.png";

  const isThermal = printFormat === "80mm" || printFormat === "58mm";
  const dialogMaxWidth =
    printFormat === "invoice" ? "720px" : printFormat === "80mm" ? "430px" : "340px";

  const items: any[] = Array.isArray(returnData.receiptItems) && returnData.receiptItems.length > 0
    ? returnData.receiptItems
    : Array.isArray(returnData.items)
      ? returnData.items.map((it: any) => ({
          productName: it.productName || it.product?.name || "Item",
          articleCode: it.articleCode || it.product?.articleCode || null,
          sku: it.sku || it.saleItem?.variant?.sku || it.product?.sku || null,
          quantity: Number(it.quantity || 0),
          refundAmount: Number(it.refundAmount || 0),
          condition: it.condition || (it.isRestocked === false ? "DAMAGED" : "SELLABLE"),
          isRestocked: it.isRestocked !== false,
        }))
      : [];

  const returnNumber = safeTrim(returnData.returnNumber);
  const originalInvoiceNumber =
    safeTrim(returnData.originalInvoiceNumber) || safeTrim(returnData.sale?.invoiceNumber);
  const storeName = safeTrim(returnData.storeName) || safeTrim(returnData.store?.name);
  const cashierName = safeTrim(returnData.cashierName);
  const registerReference = safeTrim(returnData.registerReference);
  const customerName =
    safeTrim(returnData.customerName) || safeTrim(returnData.sale?.customer?.name) || "Walk-in Customer";
  const customerPhone =
    safeTrim(returnData.customerPhone) || safeTrim(returnData.sale?.customer?.phone);
  const reason = safeTrim(returnData.reason) || "Customer return";
  const refundMethodRaw = safeTrim(returnData.refundMethod).toUpperCase();
  const refundMethodLabel = REFUND_METHOD_LABELS[refundMethodRaw] || refundMethodRaw || "Cash";
  const refundAmount = Number(returnData.refundAmount || 0);
  const dueReduction = Number(returnData.dueReduction || 0);
  const monetaryRefund = Number(returnData.monetaryRefund ?? Math.max(0, refundAmount - dueReduction));
  const advanceCredit = Number(returnData.advanceCredit || 0);
  const dateTimeStr = formatPakistanDateTime(returnData.createdAt);

  return (
    <div
      className="modal fade show d-block pos-return-receipt-modal-root"
      style={{ backgroundColor: "rgba(0,0,0,0.6)", overflowY: "auto", zIndex: 1065 }}
      tabIndex={-1}
    >
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #pos-return-receipt-printable,
          #pos-return-receipt-printable * { visibility: visible !important; }
          #pos-return-receipt-printable {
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
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: dialogMaxWidth }}>
        <div className="modal-content">
          <div className="modal-header border-bottom py-2 no-print">
            <h5 className="modal-title fs-16 fw-bold text-dark">
              <i className="ti ti-receipt-refund me-2 text-primary" />
              Sales Return Receipt
            </h5>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close" />
          </div>

          <div className="d-flex justify-content-center gap-2 p-2 bg-light border-bottom no-print">
            <button
              type="button"
              className={`btn btn-sm ${printFormat === "invoice" ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setPrintFormat("invoice")}
            >
              A4 / PDF Style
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
              id="pos-return-receipt-printable"
              data-testid="sales-return-receipt"
              style={{
                fontFamily: isThermal
                  ? "'Courier New', Courier, monospace"
                  : "'Segoe UI', Arial, Helvetica, sans-serif",
                fontSize: printFormat === "58mm" ? "11px" : printFormat === "80mm" ? "12px" : "13px",
                color: "#111",
                backgroundColor: "#fff",
                width: "100%",
                lineHeight: 1.45,
                padding: isThermal ? "4px" : "16px 20px",
                border: isThermal ? "none" : "1px solid #222",
              }}
            >
              {/* Header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: isThermal ? "center" : "space-between",
                  flexDirection: isThermal ? "column" : "row",
                  borderBottom: "2px solid #111",
                  paddingBottom: "10px",
                  marginBottom: "12px",
                  gap: "10px",
                }}
              >
                <div style={{ flex: isThermal ? "none" : "0 0 100px", textAlign: isThermal ? "center" : "left" }}>
                  <img
                    src={logoSrc}
                    alt="Store Logo"
                    style={{
                      maxHeight: isThermal ? "40px" : "58px",
                      maxWidth: isThermal ? "100px" : "115px",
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
                      fontSize: printFormat === "58mm" ? "16px" : printFormat === "80mm" ? "19px" : "24px",
                      letterSpacing: "1px",
                      color: "#000",
                    }}
                  >
                    {presentation.heading}
                  </h2>
                  {storeName && (
                    <div style={{ fontSize: "12px", fontWeight: 700, marginTop: "2px" }}>
                      {storeName}
                    </div>
                  )}
                  {presentation.address && (
                    <div style={{ fontSize: "11.5px", marginTop: "2px" }}>{presentation.address}</div>
                  )}
                  {(presentation.contactValue || presentation.email) && (
                    <div style={{ fontSize: "11.5px", marginTop: "2px" }}>
                      {presentation.contactValue && (
                        <span>
                          {presentation.contactLabel}: {presentation.contactValue}
                        </span>
                      )}
                      {presentation.contactValue && presentation.email && <span> &nbsp;|&nbsp; </span>}
                      {presentation.email && <span>{presentation.email}</span>}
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
                      Sales Return Receipt
                    </span>
                  </div>
                )}
              </div>

              {/* Metadata Block */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: isThermal ? "1fr" : "1fr 1fr",
                  gap: isThermal ? "3px" : "14px",
                  border: "1px solid #333",
                  padding: isThermal ? "6px 8px" : "8px 12px",
                  marginBottom: "12px",
                  fontSize: isThermal ? "11px" : "12.5px",
                }}
              >
                <div>
                  <div><strong>Customer:</strong> {customerName}</div>
                  {customerPhone && <div><strong>Phone:</strong> {customerPhone}</div>}
                  <div><strong>Reason:</strong> {reason}</div>
                </div>
                <div>
                  <div><strong>Return Ref:</strong> <span style={{ fontWeight: 700 }}>{returnNumber}</span></div>
                  <div><strong>Original Invoice:</strong> {originalInvoiceNumber}</div>
                  <div><strong>Date &amp; Time:</strong> {dateTimeStr}</div>
                  {cashierName && <div><strong>Cashier:</strong> {cashierName}</div>}
                  {registerReference && <div><strong>Register:</strong> {registerReference}</div>}
                </div>
              </div>

              {/* Returned Items Table */}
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
                      <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", width: "40px" }}>
                        Sr #
                      </th>
                    )}
                    <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "left" }}>
                      Product
                    </th>
                    <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: isThermal ? "34px" : "56px" }}>
                      Qty
                    </th>
                    {!isThermal && (
                      <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center", width: "110px" }}>
                        Condition
                      </th>
                    )}
                    <th style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", width: isThermal ? "72px" : "110px" }}>
                      Refund
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx}>
                      {!isThermal && (
                        <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center" }}>
                          {idx + 1}
                        </td>
                      )}
                      <td style={{ border: "1px solid #333", padding: "5px 6px" }}>
                        <div style={{ fontWeight: 600 }}>{it.productName}</div>
                        <div style={{ fontSize: "10.5px", color: "#555" }}>
                          {[it.articleCode, it.sku].filter(Boolean).join(" | ")}
                        </div>
                      </td>
                      <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right" }}>
                        {it.quantity}
                      </td>
                      {!isThermal && (
                        <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "center" }}>
                          {it.isRestocked ? "Sellable" : it.condition || "Damaged"}
                        </td>
                      )}
                      <td style={{ border: "1px solid #333", padding: "5px 6px", textAlign: "right", fontWeight: 600 }}>
                        {fmt(it.refundAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Refund Summary */}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <table
                  style={{
                    width: isThermal ? "100%" : "290px",
                    borderCollapse: "collapse",
                    fontSize: isThermal ? "11.5px" : "12.5px",
                  }}
                >
                  <tbody>
                    <tr>
                      <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Total Return Value</td>
                      <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 700 }}>
                        {fmt(refundAmount)}
                      </td>
                    </tr>
                    {dueReduction > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Invoice Due Adjusted</td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                          {fmt(dueReduction)}
                        </td>
                      </tr>
                    )}
                    {advanceCredit > 0 && (
                      <tr>
                        <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Customer Credit Issued</td>
                        <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 700 }}>
                          {fmt(advanceCredit)}
                        </td>
                      </tr>
                    )}
                    {monetaryRefund > 0 && (
                      <tr style={{ backgroundColor: "#f2f2f2" }}>
                        <td style={{ border: "1px solid #333", padding: "6px 8px", fontWeight: 700 }}>
                          Refund Paid ({refundMethodLabel})
                        </td>
                        <td style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "right", fontWeight: 800 }}>
                          {fmt(monetaryRefund)}
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Refund Method</td>
                      <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                        {refundMethodLabel}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {presentation.footerMessage && (
                <div style={{ textAlign: "center", marginTop: "12px", fontSize: "11.5px", color: "#333" }}>
                  {presentation.footerMessage}
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer border-top py-2 no-print">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
              <i className="ti ti-printer me-1" />
              Print Return Receipt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
