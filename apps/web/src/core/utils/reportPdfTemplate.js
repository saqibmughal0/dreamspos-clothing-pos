import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const REPORT_BUSINESS_NAME = "M. Bilal Collection";
const reportLogoCache = new Map();

function getOfficialReportLogoUrl() {
  const base =
    typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
      ? String(import.meta.env.BASE_URL)
      : "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}assets/img/logo.png`;
}

/**
 * Strips any leading brand prefix (e.g. "M. BILAL — ", "MR. BILAL - ", "Dreams Apparel — ")
 * so the report subtitle underneath "M. Bilal Collection" stays clean and never duplicates branding.
 */
export function normalizeReportTitle(rawTitle) {
  const cleaned = String(rawTitle || "Report")
    .trim()
    .replace(/^(m\.?\s*bilal(\s+collection|\s+pos)?|mr\.?\s*bilal|dreams\s*apparel)\s*[—–\-:]\s*/i, "")
    .trim();
  return cleaned || "Report";
}

function fitLogoBox(naturalWidth, naturalHeight, maxW, maxH) {
  const w = Number(naturalWidth || 0);
  const h = Number(naturalHeight || 0);
  if (w <= 0 || h <= 0) return { width: maxW, height: maxH };
  const scale = Math.min(maxW / w, maxH / h);
  return {
    width: Number((w * scale).toFixed(2)),
    height: Number((h * scale).toFixed(2)),
  };
}

/**
 * Loads the official M. BILAL logo as a cached PNG data URL for Report PDFs.
 * Degrades gracefully to null if image loading fails so report downloads never break.
 */
export async function loadOfficialReportLogo(customLoader) {
  const url = getOfficialReportLogoUrl();
  if (typeof customLoader === "function") {
    try {
      const loaded = await customLoader(url);
      return loaded?.dataUrl ? loaded : null;
    } catch {
      return null;
    }
  }

  if (reportLogoCache.has(url)) {
    return reportLogoCache.get(url);
  }
  if (typeof window === "undefined" || typeof Image === "undefined" || typeof document === "undefined") {
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result) reportLogoCache.set(url, result);
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 4000);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          finish(null);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        finish({ dataUrl: canvas.toDataURL("image/png"), width, height });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

/**
 * Reusable branded Report PDF generator (strictly for Reports modules).
 * Renders:
 * - Navy (#0E1B42) & White header with embedded official M. BILAL logo,
 *   "M. Bilal Collection" business heading, and clean report title underneath
 * - Report metadata line (generated timestamp, filters, record count)
 * - Highlighted summary metrics strip (using only actual existing report data)
 * - Multi-page autoTable with repeating headers
 * - Consistent footer and "Page X of Y" numbering on every page
 */
export async function generateBrandedReportPdf({
  reportTitle,
  metadataParts = [],
  summaryMetrics = [],
  head = [],
  body = [],
  columnStyles = {},
  orientation,
  filename,
  options = {},
}) {
  const cleanTitle = normalizeReportTitle(reportTitle);
  const colCount = Array.isArray(head[0]) ? head[0].length : 0;
  const resolvedOrientation =
    orientation || (colCount > 6 ? "landscape" : "portrait");

  const doc = new jsPDF({
    orientation: resolvedOrientation,
    unit: "pt",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 34;
  const contentWidth = pageWidth - marginX * 2;
  const headerHeight = 82;

  const logoAsset = await loadOfficialReportLogo(options.imageLoader);

  // 1. Navy Branded Header Band (#0E1B42)
  doc.setFillColor(14, 27, 66);
  doc.rect(0, 0, pageWidth, headerHeight, "F");

  // Subtle Royal Blue bottom accent line (#1E62EC)
  doc.setFillColor(30, 98, 236);
  doc.rect(0, headerHeight - 3, pageWidth, 3, "F");

  let textStartX = marginX;

  // Official M. BILAL Logo inside crisp white rounded container on the left
  if (logoAsset?.dataUrl) {
    try {
      const boxSize = 52;
      const boxX = marginX;
      const boxY = (headerHeight - 3 - boxSize) / 2;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(boxX, boxY, boxSize, boxSize, 6, 6, "F");

      const fitted = fitLogoBox(logoAsset.width, logoAsset.height, boxSize - 8, boxSize - 8);
      const imgX = boxX + (boxSize - fitted.width) / 2;
      const imgY = boxY + (boxSize - fitted.height) / 2;
      doc.addImage(logoAsset.dataUrl, "PNG", imgX, imgY, fitted.width, fitted.height);
      textStartX = boxX + boxSize + 14;
    } catch {
      // Graceful degradation: never break report download if logo fails
    }
  }

  // Business Name: M. Bilal Collection
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(REPORT_BUSINESS_NAME, textStartX, 30);

  // Report Title underneath
  doc.setTextColor(214, 228, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(cleanTitle, textStartX, 49);

  // Metadata line inside header (only applicable filters & record count)
  const cleanMeta = metadataParts
    .map((p) => String(p || "").trim())
    .filter(Boolean);
  if (cleanMeta.length > 0) {
    doc.setTextColor(196, 211, 240);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const metaText = cleanMeta.join("   |   ");
    const maxMetaWidth = pageWidth - textStartX - marginX;
    const wrappedMeta = doc.splitTextToSize(metaText, maxMetaWidth);
    doc.text(wrappedMeta[0] || metaText, textStartX, 66);
  }

  // 2. Highlighted Summary Strip (below header, only when summaryMetrics provided)
  let currentY = headerHeight + 12;
  const validMetrics = (summaryMetrics || []).filter(
    (m) => m && m.label && m.value !== undefined && m.value !== null && String(m.value).trim() !== ""
  );

  if (validMetrics.length > 0) {
    const maxColsPerRow = Math.min(4, validMetrics.length);
    const rowsOfMetrics = [];
    for (let i = 0; i < validMetrics.length; i += maxColsPerRow) {
      rowsOfMetrics.push(validMetrics.slice(i, i + maxColsPerRow));
    }

    const stripRowHeight = 36;
    const stripGap = 6;

    for (const metricRow of rowsOfMetrics) {
      const cardGap = 8;
      const cardCount = metricRow.length;
      const cardWidth = (contentWidth - cardGap * (cardCount - 1)) / cardCount;

      metricRow.forEach((metric, idx) => {
        const cx = marginX + idx * (cardWidth + cardGap);
        doc.setFillColor(244, 247, 252);
        doc.setDrawColor(215, 225, 240);
        doc.setLineWidth(0.7);
        doc.roundedRect(cx, currentY, cardWidth, stripRowHeight, 4, 4, "FD");

        // Left navy accent bar
        doc.setFillColor(30, 98, 236);
        doc.rect(cx, currentY + 4, 2.5, stripRowHeight - 8, "F");

        doc.setTextColor(90, 102, 125);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.text(String(metric.label).toUpperCase(), cx + 9, currentY + 13, {
          maxWidth: cardWidth - 14,
        });

        doc.setTextColor(14, 27, 66);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.text(String(metric.value), cx + 9, currentY + 27, {
          maxWidth: cardWidth - 14,
        });
      });

      currentY += stripRowHeight + stripGap;
    }

    currentY += 4;
  }

  // 3. Report Data Table (repeating header across pages, clean alignment)
  autoTable(doc, {
    startY: currentY,
    head,
    body,
    showHead: "everyPage",
    headStyles: {
      fillColor: [14, 27, 66], // #0E1B42 Navy Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
      cellPadding: 6,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.2,
      cellPadding: 5.5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    styles: {
      lineColor: [224, 230, 240],
      lineWidth: 0.4,
    },
    columnStyles,
    margin: { left: marginX, right: marginX, bottom: 34 },
  });

  // 4. Page Numbering & Branded Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(220, 226, 236);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 28, pageWidth - marginX, pageHeight - 28);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(90, 100, 120);
    doc.text(`${REPORT_BUSINESS_NAME} — ${cleanTitle}`, marginX, pageHeight - 15);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 15, {
      align: "right",
    });
  }

  if (!options.skipSave && filename) {
    doc.save(filename);
  }
  return doc;
}
