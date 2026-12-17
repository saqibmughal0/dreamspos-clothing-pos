import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { escapeSpreadsheetCell } from "./productExport";

/**
 * Returns { fromDate, toDate } in YYYY-MM-DD (Asia/Karachi timezone) matching backend resolveReportDateBounds.
 */
export function getPakistanPeriodDateRange(period) {
  const p = String(period || "MONTHLY").toUpperCase();
  const formatKey = (d) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const y = parts.find((x) => x.type === "year")?.value || "2026";
    const m = parts.find((x) => x.type === "month")?.value || "01";
    const day = parts.find((x) => x.type === "day")?.value || "01";
    return `${y}-${m}-${day}`;
  };

  const today = formatKey(new Date());
  if (p === "DAILY") {
    return { fromDate: today, toDate: today };
  }
  if (p === "WEEKLY") {
    const end = new Date(`${today}T23:59:59.999+05:00`);
    const startStr = formatKey(new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000));
    return { fromDate: startStr, toDate: today };
  }
  if (p === "MONTHLY") {
    return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
  }
  if (p === "ALL") {
    return { fromDate: "", toDate: "" };
  }
  return { fromDate: "", toDate: "" };
}

/**
 * Validates Custom date range inputs before sending to backend.
 */
export function validateCustomDateRange(period, fromDate, toDate) {
  if (String(period || "").toUpperCase() !== "CUSTOM") return null;
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (fromDate && !isoRe.test(fromDate)) {
    return "Invalid From Date format. Please select a valid date.";
  }
  if (toDate && !isoRe.test(toDate)) {
    return "Invalid To Date format. Please select a valid date.";
  }
  if (fromDate && toDate && fromDate > toDate) {
    return "From Date cannot be later than To Date.";
  }
  return null;
}

export function formatPkr(val, { showDashOnNull = true } = {}) {
  if (val === null || val === undefined || val === "") {
    return showDashOnNull ? "—" : "Rs 0.00";
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return showDashOnNull ? "—" : "Rs 0.00";
  const sign = num < 0 ? "-" : "";
  return `${sign}Rs ${Math.abs(num).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatQty(val, { showDashOnNull = true } = {}) {
  if (val === null || val === undefined || val === "") {
    return showDashOnNull ? "—" : "0";
  }
  const num = Number(val);
  if (!Number.isFinite(num)) return showDashOnNull ? "—" : "0";
  return num.toLocaleString("en-PK", {
    maximumFractionDigits: 2,
  });
}

export function formatDateTimePkt(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

export function formatDatePkt(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveHeaderLines(branding) {
  const title = branding?.headerName || "M. Bilal Collection";
  const subParts = [];
  if (branding?.scopeLabel) subParts.push(branding.scopeLabel);
  if (branding?.address) subParts.push(branding.address);
  if (branding?.phone) subParts.push(`Phone: ${branding.phone}`);
  if (branding?.whatsapp && branding.whatsapp !== branding.phone) {
    subParts.push(`WhatsApp: ${branding.whatsapp}`);
  }
  return {
    brandTitle: title,
    brandSubline: subParts.join("  |  "),
  };
}

/**
 * Exports a complete filtered report dataset to Excel (.xlsx) with branded header rows and Grand Total footer.
 */
export function exportReportToExcel({
  fileName = "report",
  sheetName = "Report",
  reportTitle = "Business Report",
  branding = null,
  filterSummary = "",
  columns = [],
  rows = [],
  footerRow = null,
}) {
  const { brandTitle, brandSubline } = resolveHeaderLines(branding);
  const generatedAt = formatDateTimePkt(new Date().toISOString());

  const aoa = [
    [escapeSpreadsheetCell(`${brandTitle} — ${reportTitle}`)],
    ...(brandSubline ? [[escapeSpreadsheetCell(brandSubline)]] : []),
    [escapeSpreadsheetCell(`Filters: ${filterSummary || "All Records"}   |   Generated (PKT): ${generatedAt}`)],
    [],
    columns.map((c) => escapeSpreadsheetCell(c.header)),
  ];

  for (const row of rows) {
    aoa.push(
      columns.map((c) => {
        const val = typeof c.excelValue === "function" ? c.excelValue(row) : c.value ? c.value(row) : row[c.key];
        return escapeSpreadsheetCell(val ?? "");
      })
    );
  }

  if (footerRow) {
    aoa.push(
      columns.map((c) => escapeSpreadsheetCell(footerRow[c.key] ?? ""))
    );
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = columns.map((c) => ({ wch: c.wch || 16 }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, String(sheetName || "Report").slice(0, 31));
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${fileName}_${dateStamp}.xlsx`);
}

/**
 * Exports a complete filtered report dataset to M. Bilal Collection branded PDF (A4 Landscape by default).
 */
export function exportReportToPdf({
  fileName = "report",
  reportTitle = "Business Report",
  branding = null,
  filterSummary = "",
  summaryCards = [],
  columns = [],
  rows = [],
  footerRow = null,
  orientation = "landscape",
}) {
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const { brandTitle, brandSubline } = resolveHeaderLines(branding);
  const generatedAt = formatDateTimePkt(new Date().toISOString());

  // Navy header band (#0E1B42)
  doc.setFillColor(14, 27, 66);
  doc.rect(0, 0, pageWidth, 68, "F");

  // Accent bar (#FE9F43)
  doc.setFillColor(254, 159, 67);
  doc.rect(0, 68, pageWidth, 3, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(`${brandTitle.toUpperCase()} — ${reportTitle.toUpperCase()}`, 28, 28);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (brandSubline) {
    doc.text(brandSubline.slice(0, 145), 28, 43);
  }
  doc.text(
    `Filters: ${(filterSummary || "All Records").slice(0, 105)}   |   Generated (PKT): ${generatedAt}`,
    28,
    57
  );

  let startY = 84;

  // Compact KPI summary grid (up to 4 cards per row)
  if (summaryCards.length > 0) {
    const perRow = Math.min(4, summaryCards.length);
    const gap = 8;
    const cardW = (pageWidth - 56 - gap * (perRow - 1)) / perRow;
    const cardH = 34;

    summaryCards.forEach((card, idx) => {
      const col = idx % perRow;
      const rowIdx = Math.floor(idx / perRow);
      const x = 28 + col * (cardW + gap);
      const y = startY + rowIdx * (cardH + 6);

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, y, cardW, cardH, 3, 3, "FD");

      doc.setTextColor(100, 116, 139);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.text(String(card.label || "").slice(0, 32), x + 8, y + 12);

      doc.setTextColor(15, 23, 42);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.text(String(card.value ?? "—").slice(0, 28), x + 8, y + 26);
    });

    const totalRows = Math.ceil(summaryCards.length / perRow);
    startY += totalRows * (cardH + 6) + 8;
  }

  const head = [columns.map((c) => c.header)];
  const body = rows.map((row) =>
    columns.map((c) => {
      const val = typeof c.pdfValue === "function" ? c.pdfValue(row) : c.value ? c.value(row) : row[c.key];
      return String(val ?? "—");
    })
  );

  const foot = footerRow
    ? [columns.map((c) => String(footerRow[c.key] ?? ""))]
    : undefined;

  const fontSize = columns.length > 14 ? 6.2 : columns.length > 10 ? 7.2 : 8;

  autoTable(doc, {
    startY,
    head,
    body,
    foot,
    showFoot: "lastPage",
    margin: { left: 24, right: 24, bottom: 30 },
    styles: {
      fontSize,
      cellPadding: 3,
      overflow: "linebreak",
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [14, 27, 66],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [14, 27, 66],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [249, 250, 251],
    },
    didDrawPage: (data) => {
      const pageCount = doc.internal.getNumberOfPages();
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `${brandTitle} — ${reportTitle}   |   Page ${data.pageNumber} of ${pageCount}`,
        24,
        pageHeight - 14
      );
    },
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  doc.save(`${fileName}_${dateStamp}.pdf`);
}

/**
 * Opens a clean, branded print view of the complete filtered report dataset.
 */
export function printStructuredReport({
  reportTitle = "Business Report",
  branding = null,
  filterSummary = "",
  summaryCards = [],
  columns = [],
  rows = [],
  footerRow = null,
}) {
  const { brandTitle, brandSubline } = resolveHeaderLines(branding);
  const generatedAt = formatDateTimePkt(new Date().toISOString());

  const kpiHtml = summaryCards.length
    ? `<div class="kpi-grid">${summaryCards
        .map(
          (c) =>
            `<div class="kpi-card"><div class="kpi-label">${escapeHtml(c.label)}</div><div class="kpi-val">${escapeHtml(c.value)}</div></div>`
        )
        .join("")}</div>`
    : "";

  const headHtml = `<tr>${columns
    .map((c) => `<th style="text-align:${c.align || "left"}">${escapeHtml(c.header)}</th>`)
    .join("")}</tr>`;

  const bodyHtml = rows
    .map(
      (row) =>
        `<tr>${columns
          .map((c) => {
            const val = typeof c.pdfValue === "function" ? c.pdfValue(row) : c.value ? c.value(row) : row[c.key];
            return `<td style="text-align:${c.align || "left"}">${escapeHtml(val ?? "—")}</td>`;
          })
          .join("")}</tr>`
    )
    .join("");

  const footHtml = footerRow
    ? `<tfoot><tr>${columns
        .map((c) => `<td style="text-align:${c.align || "left"}"><strong>${escapeHtml(footerRow[c.key] ?? "")}</strong></td>`)
        .join("")}</tr></tfoot>`
    : "";

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(brandTitle)} — ${escapeHtml(reportTitle)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 11px; }
    .header { background: #0E1B42; color: #fff; padding: 14px 18px; border-bottom: 3px solid #FE9F43; margin-bottom: 12px; }
    .header h1 { margin: 0 0 4px; font-size: 17px; letter-spacing: 0.3px; }
    .header .sub { font-size: 11px; opacity: 0.9; }
    .header .meta { font-size: 10px; opacity: 0.85; margin-top: 4px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi-card { border: 1px solid #cbd5e1; border-radius: 5px; padding: 8px 10px; background: #f8fafc; }
    .kpi-label { font-size: 10px; color: #475569; margin-bottom: 3px; }
    .kpi-val { font-size: 13px; font-weight: 700; color: #0E1B42; }
    table { width: 100%; border-collapse: collapse; font-size: 10px; }
    th { background: #0E1B42; color: #fff; padding: 6px 5px; border: 1px solid #0E1B42; }
    td { padding: 5px; border: 1px solid #cbd5e1; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    tfoot td { background: #e2e8f0; color: #0E1B42; }
    @media print {
      .header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      th, tfoot td, .kpi-card { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(brandTitle)} — ${escapeHtml(reportTitle)}</h1>
    ${brandSubline ? `<div class="sub">${escapeHtml(brandSubline)}</div>` : ""}
    <div class="meta">Filters: ${escapeHtml(filterSummary || "All Records")} &nbsp;|&nbsp; Generated (PKT): ${escapeHtml(generatedAt)}</div>
  </div>
  ${kpiHtml}
  <table>
    <thead>${headHtml}</thead>
    <tbody>${bodyHtml || `<tr><td colspan="${columns.length}" style="text-align:center;padding:16px;">No records found for selected filters.</td></tr>`}</tbody>
    ${footHtml}
  </table>
</body>
</html>`;

  const w = window.open("", "_blank", "width=1200,height=800");
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => {
    w.print();
  }, 350);
}
