import { fetchBusinessSettings, formatCurrency } from "./businessSettings";
import { resolveReceiptBranding } from "./receiptHelpers";
import { resolveMediaUrl } from "./mediaUrl";

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMoney(val, currency, fallback = "Not Available") {
  if (val === null || val === undefined) return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return formatCurrency(num, currency || { code: "PKR", symbol: "Rs", position: "PREFIX" }, {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function formatGeneratedAtPkt(iso, timezone = "Asia/Karachi") {
  try {
    const dt = iso ? new Date(iso) : new Date();
    if (Number.isNaN(dt.getTime())) return new Date().toLocaleString();
    return new Intl.DateTimeFormat("en-PK", {
      timeZone: timezone || "Asia/Karachi",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(dt);
  } catch {
    return new Date().toLocaleString();
  }
}

function buildPrintDocumentShell({
  title,
  data,
  businessSettings,
  summaryCardsHtml = "",
  tableRowsHtml,
  footnoteText = "",
}) {
  const branding = resolveReceiptBranding(businessSettings || {});
  const meta = data?.reportMeta || {};
  const companyName = meta.companyName || branding.heading || "M. Bilal Collection";
  const storeName = meta.storeName || "All Stores (Consolidated)";
  const address = meta.storeAddress || branding.address || "";
  const phone = meta.storePhone || meta.storeWhatsapp || branding.whatsapp || "";
  const email = branding.email || "";
  const logoSrc = businessSettings?.logo
    ? resolveMediaUrl(businessSettings.logo)
    : `${typeof window !== "undefined" ? window.location.origin : ""}/assets/img/logo.png`;

  const reportDate = data?.businessDate || new Date().toISOString().slice(0, 10);
  const timezone = data?.timezone || "Asia/Karachi";
  const generatedAt = formatGeneratedAtPkt(meta.generatedAt || new Date().toISOString(), timezone);
  const generatedBy = meta.generatedBy || "POS User";
  const scopeLabel = meta.scopeLabel || storeName;
  const registerRef = meta.registerReference || "Not Applicable";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — ${escapeHtml(reportDate)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .report-wrap {
      width: 100%;
      max-width: 780px;
      margin: 0 auto;
      border: 1.5px solid #101E40;
      padding: 18px 22px;
    }
    .report-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 2px solid #101E40;
      padding-bottom: 10px;
      margin-bottom: 14px;
      gap: 12px;
    }
    .logo-box { width: 100px; text-align: left; }
    .logo-box img { max-height: 56px; max-width: 100px; object-fit: contain; }
    .brand-box { flex: 1; text-align: center; }
    .brand-box h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 800;
      color: #101E40;
      letter-spacing: 0.4px;
    }
    .brand-box .store-line { font-size: 12px; font-weight: 600; color: #1f2937; margin-top: 2px; }
    .brand-box .contact-line { font-size: 11px; color: #4b5563; margin-top: 2px; }
    .title-badge {
      background: #101E40;
      color: #ffffff;
      padding: 6px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.6px;
      text-transform: uppercase;
      border-radius: 4px;
      white-space: nowrap;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 12px;
    }
    .meta-table th, .meta-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 8px;
      text-align: left;
    }
    .meta-table th {
      background: #f1f5f9;
      color: #101E40;
      font-weight: 700;
      width: 22%;
    }
    .cards-row {
      display: flex;
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi-card {
      flex: 1;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .kpi-card .kpi-label { font-size: 11px; color: #475569; margin-bottom: 3px; font-weight: 600; }
    .kpi-card .kpi-value { font-size: 16px; font-weight: 800; color: #101E40; }
    .kpi-card .kpi-value.text-green { color: #15803D; }
    .kpi-card .kpi-value.text-red { color: #DC2626; }
    .breakdown-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
    }
    .breakdown-table th, .breakdown-table td {
      border: 1px solid #cbd5e1;
      padding: 7px 10px;
    }
    .breakdown-table thead th {
      background: #101E40;
      color: #ffffff;
      font-weight: 700;
      text-align: left;
      font-size: 12px;
    }
    .breakdown-table thead th.num,
    .breakdown-table tbody td.num {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .breakdown-table tbody tr:nth-child(even) { background: #f8fafc; }
    .breakdown-table tbody tr.highlight-row td {
      background: #eef2ff;
      font-weight: 800;
      color: #101E40;
      border-top: 1.5px solid #101E40;
    }
    .breakdown-table tbody tr.loss-row td {
      background: #fef2f2;
      font-weight: 800;
      color: #DC2626;
      border-top: 1.5px solid #DC2626;
    }
    .breakdown-table tbody tr.profit-row td {
      background: #f0fdf4;
      font-weight: 800;
      color: #15803D;
      border-top: 1.5px solid #15803D;
    }
    .sub-note { display: block; font-size: 10.5px; font-weight: 400; color: #64748b; }
    .text-red { color: #DC2626 !important; }
    .text-green { color: #15803D !important; }
    .footnote {
      font-size: 11px;
      color: #475569;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      padding: 7px 10px;
      border-radius: 4px;
      margin-bottom: 14px;
    }
    .report-footer {
      border-top: 1.5px solid #101E40;
      padding-top: 8px;
      text-align: center;
      font-size: 11px;
      color: #334155;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="report-wrap">
    <div class="report-header">
      <div class="logo-box">
        <img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(companyName)}" onerror="this.style.display='none'" />
      </div>
      <div class="brand-box">
        <h1>${escapeHtml(companyName)}</h1>
        <div class="store-line">${escapeHtml(storeName)}</div>
        ${address ? `<div class="contact-line">${escapeHtml(address)}</div>` : ""}
        ${phone || email ? `<div class="contact-line">${phone ? `Contact: ${escapeHtml(phone)}` : ""}${phone && email ? " | " : ""}${email ? escapeHtml(email) : ""}</div>` : ""}
      </div>
      <div class="title-badge">${escapeHtml(title)}</div>
    </div>

    <table class="meta-table">
      <tbody>
        <tr>
          <th>Report Date</th>
          <td>${escapeHtml(reportDate)} (${escapeHtml(timezone)})</td>
          <th>Generated At</th>
          <td>${escapeHtml(generatedAt)}</td>
        </tr>
        <tr>
          <th>Prepared By</th>
          <td>${escapeHtml(generatedBy)}</td>
          <th>Cash Register</th>
          <td>${escapeHtml(registerRef)}</td>
        </tr>
        <tr>
          <th>Location Scope</th>
          <td colspan="3">${escapeHtml(scopeLabel)}</td>
        </tr>
      </tbody>
    </table>

    ${summaryCardsHtml}

    <table class="breakdown-table">
      <thead>
        <tr>
          <th>Metric / Category</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${tableRowsHtml}
      </tbody>
    </table>

    ${footnoteText ? `<div class="footnote">${escapeHtml(footnoteText)}</div>` : ""}

    <div class="report-footer">
      Powered by Blank Slate Technology Pvt. Ltd.
    </div>
  </div>
</body>
</html>`;
}

export function buildTodaySalePrintHtml(data, businessSettings = null) {
  const c = data?.currency;
  const m = data?.metrics || {};
  const row = (label, val, opts = {}) => `
    <tr class="${opts.rowClass || ""}">
      <td>${escapeHtml(label)}${opts.sub ? `<span class="sub-note">${escapeHtml(opts.sub)}</span>` : ""}</td>
      <td class="num ${opts.valClass || ""}">${escapeHtml(formatMoney(val, c, opts.fallback || "Not Available"))}</td>
    </tr>`;

  const rows = [
    row("Total Sale Amount", m.totalSaleAmount),
    row("Cash Payment", m.cashPayments),
    row("Card Payment", m.cardPayments),
    row("Bank Transfer", m.bankTransferPayments),
    row("JazzCash Payment", m.jazzCashPayments),
    row("Easypaisa Payment", m.easypaisaPayments),
    row("Cheque Payment", m.chequePayments),
    row("Points Payment", m.pointsPayments),
    row("Gift Card Payment", m.giftCardPayments),
    ...(Number(m.otherPayments || 0) > 0 ? [row("Other Payments", m.otherPayments)] : []),
    row("Pay Later (Due Balance)", m.payLaterAmount, { sub: "Credit sales not counted as received cash" }),
    row("Total Payment Received (Today's Sales)", m.totalPaymentsReceived),
    row("Customer Credit Collections (Total)", m.customerCreditCollections ?? 0, {
      sub: `Cash: ${formatMoney(m.cashCustomerCreditCollections ?? 0, c)} | Non-Cash: ${formatMoney(m.nonCashCustomerCreditCollections ?? 0, c)} (Tracked separately from new sales)`,
    }),
    row("Total Sale Return & Refunds", m.totalSalesReturns, {
      sub: `Cash Refunds: ${formatMoney(m.cashRefunds ?? 0, c)} | Non-Cash Refunds: ${formatMoney(m.nonCashRefunds ?? 0, c)}`,
    }),
    row("Total Expenses", m.totalExpenses, {
      sub: `Cash Expenses (deducted from cash): ${formatMoney(m.cashExpenses ?? 0, c)}`,
    }),
    row("Total Cash (Net Daily Cash Movement)", m.totalCash, {
      rowClass: "highlight-row",
      sub: "Cash Sales + Cash Credit Collections − Cash Refunds − Cash Expenses (Excludes opening float; differs from physical cash register drawer balance)",
    }),
  ].join("");

  return buildPrintDocumentShell({
    title: "Today's Sale Report",
    data,
    businessSettings,
    tableRowsHtml: rows,
    footnoteText:
      data?.notes?.totalCashDefinition ||
      "Net daily cash movement excludes opening register float and represents operational cash flow for the business day.",
  });
}

export function buildTodayProfitPrintHtml(data, businessSettings = null) {
  const c = data?.currency;
  const m = data?.metrics || {};
  const isLoss = m.netProfit !== null && m.netProfit !== undefined && Number(m.netProfit) < 0;
  const netLabel = isLoss ? "Net Loss" : "Net Profit";
  const netDisplay =
    m.netProfit === null || m.netProfit === undefined
      ? "Missing Cost"
      : isLoss
        ? `-${formatMoney(Math.abs(Number(m.netProfit)), c)}`
        : formatMoney(m.netProfit, c);

  const operatingIsLoss =
    m.operatingProfit !== null && m.operatingProfit !== undefined && Number(m.operatingProfit) < 0;
  const operatingDisplay =
    m.operatingProfit === null || m.operatingProfit === undefined
      ? "Missing Cost"
      : operatingIsLoss
        ? `-${formatMoney(Math.abs(Number(m.operatingProfit)), c)}`
        : formatMoney(m.operatingProfit, c);

  const summaryCardsHtml = `
    <div class="cards-row">
      <div class="kpi-card">
        <div class="kpi-label">Total Sales</div>
        <div class="kpi-value text-green">${escapeHtml(formatMoney(m.totalSales, c))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Operating Expenses</div>
        <div class="kpi-value text-red">${escapeHtml(formatMoney(m.operatingExpenses, c))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(netLabel)}</div>
        <div class="kpi-value ${isLoss ? "text-red" : "text-green"}">${escapeHtml(netDisplay)}</div>
      </div>
    </div>`;

  const row = (label, valText, opts = {}) => `
    <tr class="${opts.rowClass || ""}">
      <td>${escapeHtml(label)}${opts.sub ? `<span class="sub-note">${escapeHtml(opts.sub)}</span>` : ""}</td>
      <td class="num ${opts.valClass || ""}">${escapeHtml(valText)}</td>
    </tr>`;

  const rows = [
    row("Total Sales", formatMoney(m.totalSales, c)),
    row("Sales Returns", formatMoney(m.salesReturns, c)),
    row("Discounts", formatMoney(m.discounts, c)),
    row("Product Revenue (Net of Discounts & Returns)", formatMoney(m.productRevenue, c)),
    row("Cost of Goods Sold (COGS)", formatMoney(m.costOfGoodsSold, c, "Missing Cost")),
    row("Gross Profit", formatMoney(m.grossProfit, c, "Missing Cost")),
    row("Operating Expenses", formatMoney(m.operatingExpenses, c)),
    row(operatingIsLoss ? "Operating Loss" : "Operating Profit", operatingDisplay, {
      valClass: operatingIsLoss ? "text-red" : "text-green",
      sub: "Gross Profit − Operating Expenses",
    }),
    row(
      "Recognized Inventory Losses",
      Number(m.recognizedInventoryLoss || 0) > 0
        ? `-${formatMoney(m.recognizedInventoryLoss, c)}`
        : formatMoney(0, c),
      { sub: "Damaged, missing, or write-off stock losses recognized in P&L" }
    ),
    row("Stock Additions (Asset Movement)", formatMoney(m.stockAdditionsValue ?? 0, c), {
      sub: "Opening stock & normal stock additions — inventory asset only (excluded from profit)",
    }),
    row("Closing Stock Value", formatMoney(m.closingStockValue, c), {
      sub: "Inventory asset valuation (excluded from profit)",
    }),
    row(netLabel, netDisplay, {
      rowClass: isLoss ? "loss-row" : "profit-row",
      sub: "Operating Profit − Recognized Inventory Losses",
    }),
    row("Total Cash (Net Daily Cash Movement)", formatMoney(m.totalCash, c), {
      rowClass: "highlight-row",
      sub: "Excludes opening cash float",
    }),
  ].join("");

  return buildPrintDocumentShell({
    title: "Today's Profit Report",
    data,
    businessSettings,
    summaryCardsHtml,
    tableRowsHtml: rows,
    footnoteText:
      "Normal stock additions, opening stock, internal transfers, and closing stock valuation are inventory asset movements and are excluded from Net Profit.",
  });
}

export async function printPosSummaryReport(type, data) {
  let settings = null;
  try {
    settings = await fetchBusinessSettings();
  } catch {
    settings = null;
  }

  const html =
    type === "PROFIT"
      ? buildTodayProfitPrintHtml(data, settings)
      : buildTodaySalePrintHtml(data, settings);

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return;
  }

  win.document.open();
  win.document.write(html);
  win.document.close();

  const cleanup = () => {
    setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        // ignore cleanup error
      }
    }, 300);
  };

  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      cleanup();
    }
  }, 250);
}
