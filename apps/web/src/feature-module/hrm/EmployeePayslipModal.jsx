import React, { useRef, useState, useCallback } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { resolveReceiptBranding } from "../../core/utils/receiptHelpers";
import { formatDateToDDMMYYYY } from "../../core/utils/dateRangePresets";

const DEFAULT_LOGO_PATH = "/assets/img/logo.png";

const FULL_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function round2(val) {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function formatPayslipPkr(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "Rs 0.00";
  return `Rs ${round2(num).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function getPayslipMonthName(monthNum) {
  const idx = Number(monthNum) - 1;
  return FULL_MONTH_NAMES[idx] || String(monthNum || "");
}

export function buildPayslipPdfFilename(payroll) {
  const rawCode = String(payroll?.employee?.empCode || payroll?.employeeId || "EMP")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "");
  const monthName = getPayslipMonthName(payroll?.month).replace(/\s+/g, "") || "Month";
  const year = String(payroll?.year || new Date().getFullYear()).replace(/[^0-9]/g, "");
  return `Payslip-${rawCode || "EMP"}-${monthName}-${year}.pdf`;
}

/**
 * Extracts only actual saved employee, earnings, deductions, and summary fields
 * without recalculating or altering saved payroll amounts.
 */
export function normalizePayslipData(payroll) {
  if (!payroll) return null;

  const emp = payroll.employee || {};
  const employeeName =
    `${emp.firstName || ""} ${emp.lastName || ""}`.trim() ||
    payroll.employeeName ||
    "—";
  const employeeId = emp.empCode || payroll.empCode || "—";
  const department = emp.department?.name || payroll.departmentName || null;
  const designation = emp.designation?.name || payroll.designationName || null;
  const branchStore = payroll.store?.name || emp.store?.name || payroll.branchName || null;
  const monthName = getPayslipMonthName(payroll.month);
  const year = payroll.year || "";
  const payPeriod = monthName && year ? `${monthName} ${year}` : "—";
  const paymentDate = payroll.paidAt ? formatDateToDDMMYYYY(payroll.paidAt) : null;
  const paymentMethod = payroll.paymentMethod ? String(payroll.paymentMethod).replace(/_/g, " ") : null;
  const rawStatus = String(payroll.status || "PENDING").trim().toUpperCase();
  const statusLabel =
    rawStatus === "PAID"
      ? "Paid"
      : rawStatus === "UNPAID"
        ? "Unpaid"
        : rawStatus === "PENDING"
          ? "Unpaid"
          : rawStatus.charAt(0) + rawStatus.slice(1).toLowerCase();
  const referenceNumber = payroll.referenceNumber || payroll.payslipNumber || null;

  const basicSalary = round2(Number(payroll.basicSalary || 0));
  const allowances = round2(Number(payroll.allowances || 0));
  const overtime = round2(Number(payroll.overtime || 0));
  const bonus = round2(Number(payroll.bonus || 0));
  const commission = round2(Number(payroll.commission || 0));
  const otherEarnings = round2(Number(payroll.otherEarnings || 0));

  const earnings = [{ label: "Basic Salary", amount: basicSalary }];
  if (allowances > 0 || payroll.allowances !== undefined) {
    earnings.push({ label: "Allowances", amount: allowances });
  }
  if (overtime > 0) earnings.push({ label: "Overtime", amount: overtime });
  if (bonus > 0) earnings.push({ label: "Bonus", amount: bonus });
  if (commission > 0) earnings.push({ label: "Commission", amount: commission });
  if (otherEarnings > 0) earnings.push({ label: "Other Earnings", amount: otherEarnings });

  const attendanceDeduction = round2(Number(payroll.attendanceDeductions || 0));
  const leaveDeduction = round2(Number(payroll.leaveDeductions || 0));
  const advanceDeduction = round2(Number(payroll.salaryAdvanceDeductions || 0));
  const loanDeduction = round2(Number(payroll.loanDeductions || 0));
  const taxDeduction = round2(Number(payroll.taxDeductions || 0));
  const otherDeduction = round2(Number(payroll.otherDeductions || 0));

  const itemizedDeductions = [];
  if (attendanceDeduction > 0) itemizedDeductions.push({ label: "Attendance Deductions", amount: attendanceDeduction });
  if (leaveDeduction > 0) itemizedDeductions.push({ label: "Leave Deductions", amount: leaveDeduction });
  if (advanceDeduction > 0) itemizedDeductions.push({ label: "Salary Advance Deductions", amount: advanceDeduction });
  if (loanDeduction > 0) itemizedDeductions.push({ label: "Loan Deductions", amount: loanDeduction });
  if (taxDeduction > 0) itemizedDeductions.push({ label: "Tax Deductions", amount: taxDeduction });
  if (otherDeduction > 0) itemizedDeductions.push({ label: "Other Deductions", amount: otherDeduction });

  const totalDeductions = round2(Number(payroll.deductions || 0));
  const deductions =
    itemizedDeductions.length > 0
      ? itemizedDeductions
      : [{ label: "Total Deductions", amount: totalDeductions }];

  const grossSalary = round2(earnings.reduce((sum, e) => sum + e.amount, 0));
  // Preserve exact saved netSalary from database without recalculating
  const netSalary = round2(Number(payroll.netSalary ?? 0));

  return {
    id: payroll.id,
    referenceNumber,
    employeeName,
    employeeId,
    department,
    designation,
    branchStore,
    payPeriod,
    paymentDate,
    paymentMethod,
    rawStatus,
    statusLabel,
    isPaid: rawStatus === "PAID",
    earnings,
    deductions,
    grossSalary,
    totalDeductions,
    netSalary,
  };
}

function resolvePayslipBranding(businessSettings) {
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

  return {
    companyHeading,
    logoSrc,
    address: branding.address || "",
    contactParts,
  };
}

export function buildEmployeePayslipPrintHtml(sheetElement, title = "Employee Payslip") {
  const sheetHtml = sheetElement?.outerHTML || "";
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      @page {
        size: A4 portrait;
        margin: 12mm;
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
        font-size: 13px;
        line-height: 1.45;
      }
      #employee-payslip-printable {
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
      tr, .payslip-keep-together {
        break-inside: avoid;
        page-break-inside: avoid;
      }
    </style>
  </head>
  <body>${sheetHtml}</body>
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

export async function downloadEmployeePayslipPdf(payroll, businessSettings = null) {
  const data = normalizePayslipData(payroll);
  if (!data) return;

  const brand = resolvePayslipBranding(businessSettings);
  const logoDataUrl = await fetchImageDataUrl(brand.logoSrc);

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  // 1. Header Left: Logo + Company Branding
  let textStartX = margin;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", margin, y, 24, 14, undefined, "FAST");
      textStartX = margin + 28;
    } catch {
      // Skip unsupported image format gracefully
    }
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(9, 13, 26);
  doc.text(brand.companyHeading, textStartX, y + 5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  let metaY = y + 9.5;
  if (brand.address) {
    doc.text(brand.address, textStartX, metaY, { maxWidth: 96 });
    metaY += 4;
  }
  if (brand.contactParts.length > 0) {
    doc.text(brand.contactParts.join(" | "), textStartX, metaY, { maxWidth: 96 });
    metaY += 4;
  }

  // Header Right: EMPLOYEE PAYSLIP + Ref + Pay Period + Status
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(9, 13, 26);
  doc.text("EMPLOYEE PAYSLIP", pageWidth - margin, y + 5, { align: "right" });

  let rightY = y + 10;
  if (data.referenceNumber) {
    doc.setFontSize(9.5);
    doc.setTextColor(30, 98, 236);
    doc.text(`Ref #: ${data.referenceNumber}`, pageWidth - margin, rightY, { align: "right" });
    rightY += 4.5;
  }
  doc.setFontSize(9.5);
  doc.setTextColor(30, 98, 236);
  doc.text(`Pay Period: ${data.payPeriod}`, pageWidth - margin, rightY, { align: "right" });
  rightY += 4.5;

  doc.setFontSize(8.5);
  doc.setTextColor(data.isPaid ? 22 : 180, data.isPaid ? 101 : 83, data.isPaid ? 52 : 9);
  doc.text(`Status: ${data.statusLabel.toUpperCase()}`, pageWidth - margin, rightY, { align: "right" });

  y = Math.max(metaY + 2, rightY + 3, y + 19);
  doc.setDrawColor(9, 13, 26);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // 2. Employee Information Grid
  const infoPairs = [
    ["Employee Name", data.employeeName],
    ["Employee ID", data.employeeId],
    ...(data.department ? [["Department", data.department]] : []),
    ...(data.designation ? [["Designation", data.designation]] : []),
    ...(data.branchStore ? [["Branch / Store", data.branchStore]] : []),
    ["Pay Period", data.payPeriod],
    ...(data.paymentDate ? [["Payment Date", data.paymentDate]] : []),
    ...(data.paymentMethod ? [["Payment Method", data.paymentMethod]] : []),
    ["Payment Status", data.statusLabel],
  ];

  const infoRows = [];
  for (let i = 0; i < infoPairs.length; i += 2) {
    const left = infoPairs[i];
    const right = infoPairs[i + 1];
    infoRows.push([
      left ? `${left[0]}: ${left[1]}` : "",
      right ? `${right[0]}: ${right[1]}` : "",
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: { fontSize: 8.5, textColor: [9, 13, 26], fillColor: [248, 250, 252], cellPadding: 2.8, lineColor: [226, 232, 240] },
    body: infoRows,
  });
  y = (doc.lastAutoTable?.finalY || y + 20) + 6;

  // 3. Earnings & Deductions Tables
  const maxRows = Math.max(data.earnings.length, data.deductions.length);
  const breakdownBody = [];
  for (let i = 0; i < maxRows; i++) {
    const e = data.earnings[i];
    const d = data.deductions[i];
    breakdownBody.push([
      e ? e.label : "",
      e ? formatPayslipPkr(e.amount) : "",
      d ? d.label : "",
      d ? formatPayslipPkr(d.amount) : "",
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [9, 13, 26], cellPadding: 2.8 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: "right", fontStyle: "bold" },
      3: { halign: "right", fontStyle: "bold" },
    },
    head: [["Earnings", "Amount (PKR)", "Deductions", "Amount (PKR)"]],
    body: breakdownBody,
  });
  y = (doc.lastAutoTable?.finalY || y + 30) + 6;

  // 4. Salary Summary Box (Right-aligned, matching Stock Transfer Slip)
  autoTable(doc, {
    startY: y,
    margin: { left: pageWidth - margin - 82, right: margin },
    theme: "grid",
    bodyStyles: { fontSize: 9, cellPadding: 3 },
    columnStyles: {
      0: { fontStyle: "bold", textColor: [71, 85, 105] },
      1: { halign: "right", fontStyle: "bold", textColor: [9, 13, 26] },
    },
    body: [
      ["Gross Salary", formatPayslipPkr(data.grossSalary)],
      ["Total Deductions", formatPayslipPkr(data.totalDeductions)],
      ["Net Salary", formatPayslipPkr(data.netSalary)],
    ],
    didParseCell(hookData) {
      if (hookData.row.index === 2) {
        hookData.cell.styles.fillColor = [15, 23, 42];
        hookData.cell.styles.textColor = [255, 255, 255];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
  });
  y = (doc.lastAutoTable?.finalY || y + 25) + 18;

  // 5. Three Signature Lines
  const sigY = Math.max(y, 232);
  if (sigY > 265) {
    doc.addPage();
    y = 32;
  } else {
    y = sigY;
  }
  const colW = (pageWidth - margin * 2 - 20) / 3;
  const sigRoles = ["Prepared By", "Authorized By", "Employee Signature"];
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.35);
  sigRoles.forEach((lbl, idx) => {
    const x1 = margin + idx * (colW + 10);
    doc.line(x1, y, x1 + colW, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(lbl, x1 + colW / 2, y + 4.8, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Name & Signature", x1 + colW / 2, y + 8.5, { align: "center" });
  });

  // 6. Subtle Confidentiality Footer
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text("Confidential — Employee Payroll Document", pageWidth / 2, y + 17, { align: "center" });

  doc.save(buildPayslipPdfFilename(payroll));
}

/**
 * Branded A4 Portrait Employee Payslip Preview, Isolated Print & PDF Modal.
 * Visually aligned 1:1 with StockTransferSlipModal without mutating payroll data.
 */
const EmployeePayslipModal = ({ payroll, businessSettings, onClose }) => {
  const sheetRef = useRef(null);
  const [downloading, setDownloading] = useState(false);

  const data = normalizePayslipData(payroll);
  const brand = resolvePayslipBranding(businessSettings);

  const handlePrint = useCallback(() => {
    if (!sheetRef.current || !data) return;
    const html = buildEmployeePayslipPrintHtml(
      sheetRef.current,
      `Employee Payslip - ${data.employeeName} (${data.payPeriod})`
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
  }, [data]);

  const handleDownloadPdf = async () => {
    if (!payroll || downloading) return;
    setDownloading(true);
    try {
      await downloadEmployeePayslipPdf(payroll, businessSettings);
    } finally {
      setDownloading(false);
    }
  };

  if (!data) return null;

  const infoItems = [
    { label: "Employee Name", value: data.employeeName },
    { label: "Employee ID", value: data.employeeId },
    ...(data.department ? [{ label: "Department", value: data.department }] : []),
    ...(data.designation ? [{ label: "Designation", value: data.designation }] : []),
    ...(data.branchStore ? [{ label: "Branch / Store", value: data.branchStore }] : []),
    { label: "Pay Period", value: data.payPeriod },
    ...(data.paymentDate ? [{ label: "Payment Date", value: data.paymentDate }] : []),
    ...(data.paymentMethod ? [{ label: "Payment Method", value: data.paymentMethod }] : []),
    { label: "Payment Status", value: data.statusLabel },
  ];

  const maxBreakdownRows = Math.max(data.earnings.length, data.deductions.length);

  return (
    <div
      id="employee-payslip-modal-root"
      className="modal fade show d-block"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="employee-payslip-modal-title"
      style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
    >
      <div
        className="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-xl"
        style={{ maxWidth: "860px" }}
      >
        <div className="modal-content border-0 shadow-lg">
          {/* Modal Chrome Header (Excluded from Print & PDF) */}
          <div className="modal-header bg-light border-bottom py-2 px-3">
            <div className="d-flex align-items-center gap-2">
              <i className="ti ti-file-invoice text-primary fs-18" />
              <h5 id="employee-payslip-modal-title" className="modal-title mb-0 fs-15 fw-semibold">
                Employee Payslip — {data.employeeName} ({data.payPeriod})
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
              id="employee-payslip-printable"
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
              {/* 1. Document Header (Matches Stock Transfer Slip) */}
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
                    src={brand.logoSrc}
                    alt={`${brand.companyHeading} Logo`}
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
                      {brand.companyHeading}
                    </div>
                    {brand.address && (
                      <div style={{ fontSize: "11.5px", color: "#475569", marginTop: "3px" }}>
                        {brand.address}
                      </div>
                    )}
                    {brand.contactParts.length > 0 && (
                      <div style={{ fontSize: "11px", color: "#475569", marginTop: "2px" }}>
                        {brand.contactParts.join("  |  ")}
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
                    EMPLOYEE PAYSLIP
                  </div>
                  {data.referenceNumber && (
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: 700,
                        color: "#1e62ec",
                        marginTop: "3px",
                      }}
                    >
                      Ref #: {data.referenceNumber}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: "12.5px",
                      fontWeight: 700,
                      color: "#1e62ec",
                      marginTop: "4px",
                    }}
                  >
                    {data.payPeriod}
                  </div>
                  <div style={{ marginTop: "5px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 9px",
                        fontSize: "11px",
                        fontWeight: 700,
                        borderRadius: "4px",
                        border: data.isPaid ? "1px solid #86efac" : "1px solid #fcd34d",
                        backgroundColor: data.isPaid ? "#dcfce7" : "#fef3c7",
                        color: data.isPaid ? "#166534" : "#92400e",
                        textTransform: "uppercase",
                        letterSpacing: "0.04em",
                      }}
                    >
                      {data.statusLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Employee Information Grid */}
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
                {infoItems.map((item) => (
                  <div key={item.label}>
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#64748b",
                        textTransform: "uppercase",
                        fontWeight: 600,
                      }}
                    >
                      {item.label}
                    </div>
                    <div
                      style={{
                        fontSize: "13px",
                        fontWeight: 700,
                        color: "#090d1a",
                        marginTop: "2px",
                      }}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* 3. Earnings & Deductions Table */}
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  marginBottom: "18px",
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
                        textAlign: "left",
                        border: "1px solid #0f172a",
                        width: "30%",
                      }}
                    >
                      Earnings
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        fontSize: "12px",
                        fontWeight: 700,
                        textAlign: "right",
                        border: "1px solid #0f172a",
                        width: "20%",
                      }}
                    >
                      Amount (Rs)
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        fontSize: "12px",
                        fontWeight: 700,
                        textAlign: "left",
                        border: "1px solid #0f172a",
                        width: "30%",
                      }}
                    >
                      Deductions
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        fontSize: "12px",
                        fontWeight: 700,
                        textAlign: "right",
                        border: "1px solid #0f172a",
                        width: "20%",
                      }}
                    >
                      Amount (Rs)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: maxBreakdownRows }).map((_, idx) => {
                    const earning = data.earnings[idx];
                    const deduction = data.deductions[idx];
                    return (
                      <tr
                        key={idx}
                        style={{
                          backgroundColor: idx % 2 === 1 ? "#f8fafc" : "#ffffff",
                        }}
                      >
                        <td
                          style={{
                            padding: "8px 10px",
                            fontWeight: 600,
                            border: "1px solid #cbd5e1",
                            color: "#090d1a",
                          }}
                        >
                          {earning ? earning.label : ""}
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
                          {earning ? formatPayslipPkr(earning.amount) : ""}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontWeight: 600,
                            border: "1px solid #cbd5e1",
                            color: "#090d1a",
                          }}
                        >
                          {deduction ? deduction.label : ""}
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
                          {deduction ? formatPayslipPkr(deduction.amount) : ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* 4. Salary Summary Box (Matches Stock Transfer Slip Totals Box) */}
              <div className="payslip-keep-together" style={{ marginBottom: "28px" }}>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <div
                    style={{
                      minWidth: "290px",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      overflow: "hidden",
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
                      <span style={{ color: "#475569", fontWeight: 600 }}>Gross Salary</span>
                      <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                        {formatPayslipPkr(data.grossSalary)}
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
                      <span style={{ color: "#475569", fontWeight: 600 }}>Total Deductions</span>
                      <span style={{ fontWeight: 700, color: "#090d1a", whiteSpace: "nowrap" }}>
                        {formatPayslipPkr(data.totalDeductions)}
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
                      <span style={{ fontWeight: 800, color: "#ffffff" }}>Net Salary</span>
                      <span style={{ fontWeight: 800, color: "#ffffff", whiteSpace: "nowrap" }}>
                        {formatPayslipPkr(data.netSalary)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 5. Three Signature Blocks (Matches Stock Transfer Slip) */}
              <div
                className="payslip-keep-together"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "28px",
                  marginTop: "36px",
                  marginBottom: "18px",
                }}
              >
                {["Prepared By", "Authorized By", "Employee Signature"].map((roleLabel) => (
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

              {/* 6. Subtle Confidentiality Footer */}
              <div
                style={{
                  textAlign: "center",
                  fontSize: "11px",
                  color: "#64748b",
                  borderTop: "1px solid #e2e8f0",
                  paddingTop: "10px",
                }}
              >
                Confidential — Employee Payroll Document
              </div>
            </div>
          </div>

          {/* Modal Footer Actions (Excluded from Print & PDF) */}
          <div className="modal-footer bg-white border-top">
            <button
              type="button"
              className="btn btn-outline-primary d-inline-flex align-items-center gap-1"
              disabled={downloading}
              onClick={handleDownloadPdf}
            >
              <i className="ti ti-file-type-pdf fs-16" />
              {downloading ? "Generating PDF..." : "Download PDF"}
            </button>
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

export default EmployeePayslipModal;
