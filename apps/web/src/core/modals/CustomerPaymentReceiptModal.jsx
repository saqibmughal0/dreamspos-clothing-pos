import React, { useRef, useState, useEffect, useCallback } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { apiClient } from "../apiClient";
import { resolveMediaUrl } from "../utils/mediaUrl";
import { resolveReceiptBranding } from "../utils/receiptHelpers";
import { formatPricingCategoryLabel } from "../utils/customerPricing";
import { formatKarachiDateTime } from "../../feature-module/stock/stockTransferHelpers";

const DEFAULT_LOGO_PATH = "/assets/img/logo.png";

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function integerToWords(n) {
  const num = Math.floor(Math.abs(Number(n) || 0));
  if (num === 0) return "Zero";

  const belowThousand = (x) => {
    let out = "";
    if (x >= 100) {
      out += `${ONES[Math.floor(x / 100)]} Hundred`;
      x %= 100;
      if (x > 0) out += " ";
    }
    if (x >= 20) {
      out += TENS[Math.floor(x / 10)];
      x %= 10;
      if (x > 0) out += ` ${ONES[x]}`;
    } else if (x > 0) {
      out += ONES[x];
    }
    return out;
  };

  const scales = [
    { value: 1_000_000_000, label: "Billion" },
    { value: 1_000_000, label: "Million" },
    { value: 1_000, label: "Thousand" },
    { value: 1, label: "" },
  ];

  let remaining = num;
  const parts = [];
  for (const s of scales) {
    if (remaining >= s.value) {
      const chunk = Math.floor(remaining / s.value);
      remaining %= s.value;
      const chunkWords = belowThousand(chunk);
      parts.push(s.label ? `${chunkWords} ${s.label}` : chunkWords);
    }
  }
  return parts.join(" ");
}

/**
 * Converts a monetary amount into English words for Pakistani Rupees & Paisa.
 * Example: 10000 -> "Ten Thousand Rupees Only"
 * Example: 1250.5 -> "One Thousand Two Hundred Fifty Rupees and Fifty Paisa Only"
 */
export function amountToPakistaniRupeesWords(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num < 0) return "Zero Rupees Only";
  const rounded = Math.round(num * 100);
  const rupees = Math.floor(rounded / 100);
  const paisa = rounded % 100;

  const rupeeText = `${integerToWords(rupees)} ${rupees === 1 ? "Rupee" : "Rupees"}`;
  if (paisa > 0) {
    return `${rupeeText} and ${integerToWords(paisa)} Paisa Only`;
  }
  return `${rupeeText} Only`;
}

export function fmtRs(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatRoleLabel(role) {
  if (!role) return "";
  return String(role)
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatPaymentMethodLabel(method) {
  const map = {
    CASH: "Cash",
    BANK_TRANSFER: "Bank Transfer",
    CHEQUE: "Cheque",
    CARD: "Card",
    JAZZCASH: "JazzCash",
    EASYPAISA: "Easypaisa",
    OTHER: "Other",
  };
  const key = String(method || "").toUpperCase();
  return map[key] || method || "—";
}

function formatDateTimePkt(iso) {
  if (!iso) return "—";
  const dt = formatKarachiDateTime(iso);
  if (!dt) return "—";
  return dt.time ? `${dt.date} — ${dt.time}` : dt.date;
}

/**
 * Normalizes a persisted CustomerPayment record (from either POST /payments or GET /payments)
 * without ever fabricating unavailable historical values.
 */
export function normalizePaymentReceiptData(payment, fallbackCustomer = null) {
  if (!payment) return null;
  const custObj = payment.customer || fallbackCustomer || {};
  const custId = payment.customerId || custObj.id || "";
  const customerCode =
    payment.customerCode ||
    custObj.code ||
    (custId ? `CUST-${String(custId).slice(0, 8).toUpperCase()}` : "—");

  const allocations = Array.isArray(payment.allocations)
    ? payment.allocations
        .filter((a) => Number(a?.amount || 0) > 0)
        .map((a, idx) => ({
          id: a.id || `alloc-${idx}`,
          invoiceNumber: a.sale?.invoiceNumber || a.invoiceNumber || "—",
          amount: Number(a.amount || 0),
          invoiceStatus: a.sale?.paymentStatus || a.invoiceStatus || a.status || "POSTED",
        }))
    : [];

  const hasRemainingAdvance =
    payment.remainingAdvance !== undefined &&
    payment.remainingAdvance !== null &&
    Number.isFinite(Number(payment.remainingAdvance));

  const txRef =
    payment.referenceNumber ||
    (payment.chequeNumber ? `Cheque #${payment.chequeNumber}${payment.chequeStatus ? ` (${payment.chequeStatus})` : ""}` : "");

  return {
    id: payment.id,
    receiptNumber: payment.receiptNumber || "RCP-PENDING",
    status: String(payment.status || "POSTED").toUpperCase(),
    paymentDate: payment.paymentDate || payment.createdAt || null,
    paymentMethod: formatPaymentMethodLabel(payment.paymentMethod),
    transactionRef: txRef || "",
    receivedByName: payment.receivedBy?.name || payment.receivedByName || "—",
    receivedByRole: formatRoleLabel(payment.receivedBy?.role?.name || payment.receivedByRole || ""),
    storeName: payment.store?.name || payment.storeName || "—",
    storeCode: payment.store?.code || payment.storeCode || "",
    registerRef: payment.registerRef || payment.registerName || "",
    customerName: custObj.name || payment.customerName || "—",
    customerCode,
    customerPhone: custObj.phone || payment.customerPhone || "—",
    customerCategory: formatPricingCategoryLabel(custObj.customerType || payment.customerType || "WALK_IN"),
    customerAddress: custObj.address || payment.customerAddress || "",
    previousBalance: Number(payment.previousBalance || 0),
    amountReceived: Number(payment.amount || 0),
    allocatedAmount: Number(payment.allocatedAmount || 0),
    advanceAmount: Number(payment.advanceAmount || 0),
    newBalance: Number(payment.newBalance || 0),
    remainingAdvance: hasRemainingAdvance ? Number(payment.remainingAdvance) : null,
    notes: payment.notes || "",
    allocations,
  };
}

const RECEIPT_PRINT_STYLES = `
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
  .cpr-sheet {
    width: 100%;
    max-width: 186mm;
    margin: 0 auto;
    background: #ffffff;
    color: #111827;
  }
  .cpr-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #1e293b;
    padding-bottom: 12px;
    margin-bottom: 14px;
    gap: 16px;
  }
  .cpr-brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .cpr-logo {
    max-height: 54px;
    max-width: 120px;
    object-fit: contain;
  }
  .cpr-company-name {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: 0.4px;
    color: #0f172a;
    margin: 0 0 2px 0;
  }
  .cpr-company-meta {
    font-size: 11px;
    color: #475569;
    margin: 0;
  }
  .cpr-doc-badge {
    text-align: right;
    flex-shrink: 0;
  }
  .cpr-doc-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.8px;
    color: #0f172a;
    margin: 0 0 4px 0;
  }
  .cpr-doc-ref {
    font-size: 12px;
    font-weight: 700;
    color: #1d4ed8;
    margin: 0 0 4px 0;
  }
  .cpr-status-pill {
    display: inline-block;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    background: #dcfce7;
    color: #166534;
    border: 1px solid #86efac;
  }
  .cpr-status-pill.pending {
    background: #fef9c3;
    color: #854d0e;
    border-color: #fde047;
  }
  .cpr-status-pill.reversed {
    background: #fee2e2;
    color: #991b1b;
    border-color: #fca5a5;
  }
  .cpr-meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 14px;
  }
  .cpr-meta-box {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 10px 12px;
    background: #f8fafc;
  }
  .cpr-meta-heading {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: #475569;
    border-bottom: 1px solid #e2e8f0;
    padding-bottom: 4px;
    margin-bottom: 6px;
  }
  .cpr-meta-row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 11.5px;
    margin-bottom: 3px;
  }
  .cpr-meta-label {
    color: #64748b;
    font-weight: 500;
    flex-shrink: 0;
  }
  .cpr-meta-value {
    color: #0f172a;
    font-weight: 600;
    text-align: right;
    word-break: break-word;
  }
  .cpr-section-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #1e293b;
    margin: 0 0 6px 0;
  }
  .cpr-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 11.5px;
  }
  .cpr-table thead {
    display: table-header-group;
  }
  .cpr-table tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .cpr-table th {
    background: #1e293b;
    color: #ffffff;
    font-weight: 600;
    padding: 7px 8px;
    border: 1px solid #1e293b;
    text-align: left;
    font-size: 11px;
  }
  .cpr-table th.num,
  .cpr-table td.num {
    text-align: right;
    white-space: nowrap;
  }
  .cpr-table td {
    padding: 6px 8px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
  }
  .cpr-table tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  .cpr-highlight-row td {
    background: #ecfdf5 !important;
    font-weight: 700;
    color: #065f46;
    font-size: 12.5px;
  }
  .cpr-words-box {
    border: 1px solid #cbd5e1;
    border-left: 4px solid #1e293b;
    border-radius: 4px;
    padding: 8px 12px;
    background: #f8fafc;
    margin-bottom: 12px;
    font-size: 11.5px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .cpr-remarks-box {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 8px 12px;
    background: #ffffff;
    margin-bottom: 16px;
    font-size: 11.5px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .cpr-signatures {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 24px;
    margin-top: 32px;
    margin-bottom: 14px;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .cpr-sig-col {
    text-align: center;
  }
  .cpr-sig-space {
    min-height: 26px;
  }
  .cpr-sig-line {
    border-top: 1px solid #334155;
    padding-top: 5px;
    font-size: 11px;
    font-weight: 700;
    color: #334155;
  }
  .cpr-footer-note {
    text-align: center;
    font-size: 11px;
    color: #475569;
    border-top: 1px solid #e2e8f0;
    padding-top: 8px;
    margin-top: 10px;
  }
`;

export function buildPaymentReceiptPrintHtml(sheetElement, title = "Payment Receipt") {
  if (!sheetElement) return "";
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>${RECEIPT_PRINT_STYLES}</style>
  </head>
  <body>${sheetElement.outerHTML}</body>
</html>`;
}

async function fetchImageDataUrl(url) {
  if (!url) return null;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function resolveDocumentBranding(settings) {
  const raw = settings || {};
  const base = resolveReceiptBranding(raw);
  const logoSrc = raw.logoUrl ? resolveMediaUrl(raw.logoUrl) : DEFAULT_LOGO_PATH;
  const footerMessage =
    String(raw.receipt?.footerMessage || raw.receiptFooter || "").trim() ||
    "Thank you for your payment.";
  return {
    companyName: base.heading,
    companyAddress: base.address,
    companyPhone: base.whatsapp,
    companyEmail: base.email,
    companyWebsite: base.website,
    logoSrc,
    footerMessage,
  };
}

export async function downloadPaymentReceiptPdf(rawPayment, businessSettings = null, fallbackCustomer = null) {
  const data = normalizePaymentReceiptData(rawPayment, fallbackCustomer);
  if (!data) return;

  let settings = businessSettings;
  if (!settings) {
    try {
      const res = await apiClient.get("/settings");
      settings = res.data?.data || {};
    } catch {
      settings = {};
    }
  }
  const branding = resolveDocumentBranding(settings);
  const logoDataUrl = await fetchImageDataUrl(branding.logoSrc);

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  // Header left: logo + company branding
  let textStartX = margin;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", margin, y, 24, 14, undefined, "FAST");
      textStartX = margin + 28;
    } catch {
      // skip if logo format unsupported
    }
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(branding.companyName || "M. BILAL COLLECTIONS", textStartX, y + 5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const metaLines = [
    branding.companyAddress,
    [branding.companyPhone ? `Phone: ${branding.companyPhone}` : "", branding.companyEmail ? `Email: ${branding.companyEmail}` : ""]
      .filter(Boolean)
      .join(" | "),
    branding.companyWebsite,
  ].filter(Boolean);
  let metaY = y + 9.5;
  for (const line of metaLines.slice(0, 3)) {
    doc.text(String(line), textStartX, metaY);
    metaY += 4;
  }

  // Header right: PAYMENT RECEIPT + Ref + Status
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text("PAYMENT RECEIPT", pageWidth - margin, y + 5, { align: "right" });
  doc.setFontSize(10);
  doc.setTextColor(29, 78, 216);
  doc.text(data.receiptNumber, pageWidth - margin, y + 10.5, { align: "right" });
  doc.setFontSize(8.5);
  doc.setTextColor(22, 101, 52);
  doc.text(`Status: ${data.status}`, pageWidth - margin, y + 15.5, { align: "right" });

  y = Math.max(metaY + 2, y + 20);
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Two-column info table (Customer Details | Payment Details)
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    headStyles: { fillColor: [241, 245, 249], textColor: [30, 41, 59], fontStyle: "bold", fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [15, 23, 42], cellPadding: 2.5 },
    head: [["CUSTOMER DETAILS", "PAYMENT DETAILS"]],
    body: [
      [
        [
          `Name: ${data.customerName}`,
          `Code: ${data.customerCode}`,
          `Phone: ${data.customerPhone}`,
          `Category: ${data.customerCategory}`,
          data.customerAddress ? `Address: ${data.customerAddress}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
        [
          `Receipt Ref: ${data.receiptNumber}`,
          `Date & Time: ${formatDateTimePkt(data.paymentDate)}`,
          `Method: ${data.paymentMethod}`,
          data.transactionRef ? `Reference: ${data.transactionRef}` : null,
          `Received By: ${data.receivedByName}${data.receivedByRole ? ` (${data.receivedByRole})` : ""}`,
          `Store / Branch: ${data.storeName}${data.storeCode ? ` (${data.storeCode})` : ""}`,
          data.registerRef ? `Cash Register: ${data.registerRef}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      ],
    ],
  });

  y = (doc.lastAutoTable?.finalY || y + 32) + 6;

  // Payment Breakdown Table
  const breakdownBody = [
    ["Previous Outstanding Balance", fmtRs(data.previousBalance)],
    ["Amount Received", fmtRs(data.amountReceived)],
    ["Amount Allocated to Outstanding Invoices", fmtRs(data.allocatedAmount)],
    ["Advance Credited (Customer Advance Deposit)", fmtRs(data.advanceAmount)],
    ["New Outstanding Balance", fmtRs(data.newBalance)],
  ];
  if (data.remainingAdvance !== null) {
    breakdownBody.push(["Remaining Available Advance", fmtRs(data.remainingAdvance)]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 9 },
    bodyStyles: { fontSize: 9, textColor: [15, 23, 42], cellPadding: 3 },
    columnStyles: { 1: { halign: "right", fontStyle: "bold" } },
    head: [["Payment Breakdown", "Amount (PKR)"]],
    body: breakdownBody,
    didParseCell: (hook) => {
      if (hook.section === "body" && hook.row.index === 1) {
        hook.cell.styles.fillColor = [236, 253, 245];
        hook.cell.styles.textColor = [6, 95, 70];
        hook.cell.styles.fontStyle = "bold";
      }
    },
  });

  y = (doc.lastAutoTable?.finalY || y + 40) + 6;

  // Conditional Invoice Allocation Table
  if (data.allocations.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: "grid",
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8.5 },
      bodyStyles: { fontSize: 8.5, textColor: [15, 23, 42], cellPadding: 2.5 },
      columnStyles: { 2: { halign: "right", fontStyle: "bold" } },
      head: [["Invoice Reference", "Invoice Status", "Allocated Amount (PKR)"]],
      body: data.allocations.map((a) => [a.invoiceNumber, a.invoiceStatus, fmtRs(a.amount)]),
    });
    y = (doc.lastAutoTable?.finalY || y + 20) + 6;
  }

  // Amount in Words
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, pageWidth - margin * 2, 11, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  const wordsLine = `Amount in Words: ${fmtRs(data.amountReceived)} — ${amountToPakistaniRupeesWords(data.amountReceived)}.`;
  doc.text(wordsLine, margin + 3, y + 6.5, { maxWidth: pageWidth - margin * 2 - 6 });
  y += 16;

  if (data.notes) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(`Remarks: ${data.notes}`, margin, y, { maxWidth: pageWidth - margin * 2 });
    y += 10;
  }

  // Signature lines
  y = Math.max(y + 14, 235);
  if (y > 265) {
    doc.addPage();
    y = 30;
  }
  const colW = (pageWidth - margin * 2 - 20) / 3;
  const sigLabels = ["Received By", "Customer Signature", "Authorized By"];
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.35);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  sigLabels.forEach((lbl, idx) => {
    const x1 = margin + idx * (colW + 10);
    doc.line(x1, y, x1 + colW, y);
    doc.text(lbl, x1 + colW / 2, y + 5, { align: "center" });
  });

  // Footer note
  const footerNote = branding.footerMessage || "Thank you for your payment.";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(footerNote, pageWidth / 2, y + 14, { align: "center" });

  doc.save(`Payment-Receipt-${data.receiptNumber}.pdf`);
}

const CustomerPaymentReceiptModal = ({
  payment,
  fallbackCustomer = null,
  businessSettings: passedSettings = null,
  onClose,
}) => {
  const sheetRef = useRef(null);
  const [settings, setSettings] = useState(passedSettings);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (passedSettings) {
      setSettings(passedSettings);
      return;
    }
    apiClient
      .get("/settings")
      .then((res) => {
        if (res.data?.success && res.data?.data) setSettings(res.data.data);
      })
      .catch(() => {});
  }, [passedSettings]);

  const data = normalizePaymentReceiptData(payment, fallbackCustomer);
  const branding = resolveDocumentBranding(settings);
  const logoSrc = branding.logoSrc;

  const handlePrint = useCallback(() => {
    if (!sheetRef.current || !data) return;
    const html = buildPaymentReceiptPrintHtml(sheetRef.current, `Payment Receipt - ${data.receiptNumber}`);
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
      setTimeout(triggerPrint, 150);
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
  }, [data]);

  const handleDownloadPdf = async () => {
    if (!payment || downloading) return;
    setDownloading(true);
    try {
      await downloadPaymentReceiptPdf(payment, settings, fallbackCustomer);
    } finally {
      setDownloading(false);
    }
  };

  if (!data) return null;

  const statusCls =
    data.status === "PENDING" ? "pending" : data.status === "REVERSED" || data.status === "BOUNCED" ? "reversed" : "";

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.6)", zIndex: 1070 }}
      tabIndex={-1}
      role="dialog"
    >
      <div className="modal-dialog modal-xl modal-dialog-centered" style={{ maxWidth: "900px", maxHeight: "94dvh" }}>
        <div className="modal-content d-flex flex-column" style={{ maxHeight: "94dvh" }}>
          {/* Modal Action Header (Excluded from Print & PDF) */}
          <div className="modal-header border-bottom py-2 px-3 bg-white flex-shrink-0">
            <h5 className="modal-title fw-bold fs-15 mb-0">
              <i className="ti ti-receipt me-2 text-primary" />
              Payment Receipt — {data.receiptNumber}
            </h5>
            <div className="d-flex align-items-center gap-2">
              <button
                type="button"
                className="btn btn-outline-primary btn-sm"
                disabled={downloading}
                onClick={handleDownloadPdf}
              >
                <i className="ti ti-file-type-pdf me-1" />
                {downloading ? "Generating PDF..." : "Download PDF"}
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>
                <i className="ti ti-printer me-1" /> Print
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
                Close
              </button>
            </div>
          </div>

          {/* Centered A4 Preview Surface */}
          <div
            className="modal-body overflow-y-auto p-3 p-md-4"
            style={{ backgroundColor: "#e2e8f0" }}
          >
            <style>{RECEIPT_PRINT_STYLES}</style>
            <div
              ref={sheetRef}
              className="cpr-sheet shadow-sm"
              style={{ padding: "24px 28px", borderRadius: "4px" }}
            >
              {/* Header */}
              <div className="cpr-header">
                <div className="cpr-brand">
                  <img
                    src={logoSrc}
                    alt={branding.companyName}
                    className="cpr-logo"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                  <div>
                    <h2 className="cpr-company-name">{branding.companyName}</h2>
                    {branding.companyAddress && <p className="cpr-company-meta">{branding.companyAddress}</p>}
                    {(branding.companyPhone || branding.companyEmail) && (
                      <p className="cpr-company-meta">
                        {[
                          branding.companyPhone ? `Phone: ${branding.companyPhone}` : "",
                          branding.companyEmail ? `Email: ${branding.companyEmail}` : "",
                        ]
                          .filter(Boolean)
                          .join(" | ")}
                      </p>
                    )}
                    {branding.companyWebsite && <p className="cpr-company-meta">{branding.companyWebsite}</p>}
                  </div>
                </div>
                <div className="cpr-doc-badge">
                  <div className="cpr-doc-title">PAYMENT RECEIPT</div>
                  <div className="cpr-doc-ref">{data.receiptNumber}</div>
                  <span className={`cpr-status-pill ${statusCls}`}>{data.status}</span>
                </div>
              </div>

              {/* Customer & Payment Details */}
              <div className="cpr-meta-grid">
                <div className="cpr-meta-box">
                  <div className="cpr-meta-heading">Customer Details</div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Customer Name</span>
                    <span className="cpr-meta-value">{data.customerName}</span>
                  </div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Customer Code</span>
                    <span className="cpr-meta-value">{data.customerCode}</span>
                  </div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Phone Number</span>
                    <span className="cpr-meta-value">{data.customerPhone}</span>
                  </div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Customer Category</span>
                    <span className="cpr-meta-value">{data.customerCategory}</span>
                  </div>
                  {data.customerAddress && (
                    <div className="cpr-meta-row">
                      <span className="cpr-meta-label">Address</span>
                      <span className="cpr-meta-value">{data.customerAddress}</span>
                    </div>
                  )}
                </div>

                <div className="cpr-meta-box">
                  <div className="cpr-meta-heading">Payment Details</div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Receipt Reference</span>
                    <span className="cpr-meta-value">{data.receiptNumber}</span>
                  </div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Date &amp; Time</span>
                    <span className="cpr-meta-value">{formatDateTimePkt(data.paymentDate)}</span>
                  </div>
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Payment Method</span>
                    <span className="cpr-meta-value">{data.paymentMethod}</span>
                  </div>
                  {data.transactionRef && (
                    <div className="cpr-meta-row">
                      <span className="cpr-meta-label">Transaction Ref</span>
                      <span className="cpr-meta-value">{data.transactionRef}</span>
                    </div>
                  )}
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Received By</span>
                    <span className="cpr-meta-value">{data.receivedByName}</span>
                  </div>
                  {data.receivedByRole && (
                    <div className="cpr-meta-row">
                      <span className="cpr-meta-label">Designation</span>
                      <span className="cpr-meta-value">{data.receivedByRole}</span>
                    </div>
                  )}
                  <div className="cpr-meta-row">
                    <span className="cpr-meta-label">Store / Branch</span>
                    <span className="cpr-meta-value">
                      {data.storeName}
                      {data.storeCode ? ` (${data.storeCode})` : ""}
                    </span>
                  </div>
                  {data.registerRef && (
                    <div className="cpr-meta-row">
                      <span className="cpr-meta-label">Cash Register</span>
                      <span className="cpr-meta-value">{data.registerRef}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Breakdown Table */}
              <div className="cpr-section-title">Payment Breakdown</div>
              <table className="cpr-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="num">Amount (PKR)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Previous Outstanding Balance</td>
                    <td className="num">{fmtRs(data.previousBalance)}</td>
                  </tr>
                  <tr className="cpr-highlight-row">
                    <td>Total Amount Received</td>
                    <td className="num">{fmtRs(data.amountReceived)}</td>
                  </tr>
                  <tr>
                    <td>Amount Allocated to Outstanding Invoices</td>
                    <td className="num">{fmtRs(data.allocatedAmount)}</td>
                  </tr>
                  <tr>
                    <td>Advance Credited (Customer Advance Deposit)</td>
                    <td className="num">{fmtRs(data.advanceAmount)}</td>
                  </tr>
                  <tr>
                    <td>New Outstanding Balance</td>
                    <td className="num" style={{ fontWeight: 700 }}>{fmtRs(data.newBalance)}</td>
                  </tr>
                  {data.remainingAdvance !== null && (
                    <tr>
                      <td>Remaining Available Advance</td>
                      <td className="num" style={{ fontWeight: 700, color: "#1d4ed8" }}>
                        {fmtRs(data.remainingAdvance)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>

              {/* Conditional Invoice Allocation Table */}
              {data.allocations.length > 0 && (
                <>
                  <div className="cpr-section-title">Allocated Invoices</div>
                  <table className="cpr-table">
                    <thead>
                      <tr>
                        <th>Invoice Reference</th>
                        <th>Status</th>
                        <th className="num">Allocated Amount (PKR)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.allocations.map((a) => (
                        <tr key={a.id}>
                          <td style={{ fontWeight: 600 }}>{a.invoiceNumber}</td>
                          <td>{a.invoiceStatus}</td>
                          <td className="num" style={{ fontWeight: 600 }}>{fmtRs(a.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {/* Amount in Words */}
              <div className="cpr-words-box">
                <strong>Amount in Words:</strong> {fmtRs(data.amountReceived)} —{" "}
                {amountToPakistaniRupeesWords(data.amountReceived)}.
              </div>

              {/* Remarks */}
              {data.notes && (
                <div className="cpr-remarks-box">
                  <strong>Remarks:</strong> {data.notes}
                </div>
              )}

              {/* Signature Lines */}
              <div className="cpr-signatures">
                <div className="cpr-sig-col">
                  <div className="cpr-sig-space" />
                  <div className="cpr-sig-line">Received By</div>
                </div>
                <div className="cpr-sig-col">
                  <div className="cpr-sig-space" />
                  <div className="cpr-sig-line">Customer Signature</div>
                </div>
                <div className="cpr-sig-col">
                  <div className="cpr-sig-space" />
                  <div className="cpr-sig-line">Authorized By</div>
                </div>
              </div>

              {/* Footer Message */}
              <div className="cpr-footer-note">
                {branding.footerMessage || "Thank you for your payment."}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CustomerPaymentReceiptModal;
