import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { getEffectiveRole, isRouteAllowedForRole, isSuperAdminUser } from "../../core/utils/rbac";
import { fetchBusinessSettings } from "../../core/utils/businessSettings";
import { resolveReceiptBranding } from "../../core/utils/receiptHelpers";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import {
  exportReportToExcel,
  exportReportToPdf,
  formatDateTimePkt,
} from "../../core/utils/muazzamReportExport";
import {
  getCurrentUserFromStorage,
  getEligibleSourceStores,
  getEligibleSourceWarehouses,
  getIndependentWarehouses,
} from "./stockTransferHelpers";

export const MOVEMENT_TYPE_META = {
  ADJUSTMENT_ADD: { label: "Adjustment Add", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  ADJUSTMENT_SUB: { label: "Adjustment Sub", bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" },
  OPENING_STOCK: { label: "Opening Stock", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  TRANSFER_DISPATCH: { label: "Transfer Dispatch", bg: "#FFEDD5", color: "#C2410C", border: "#FED7AA" },
  TRANSFER_OUT: { label: "Transfer Dispatch", bg: "#FFEDD5", color: "#C2410C", border: "#FED7AA" },
  TRANSFER_RECEIVE: { label: "Transfer Receive", bg: "#CCFBF1", color: "#0F766E", border: "#99F6E4" },
  TRANSFER_PARTIAL_RECEIVE: { label: "Transfer Receive", bg: "#CCFBF1", color: "#0F766E", border: "#99F6E4" },
  TRANSFER_IN: { label: "Transfer Receive", bg: "#CCFBF1", color: "#0F766E", border: "#99F6E4" },
  TRANSFER_REVERSAL: { label: "Transfer Reversal", bg: "#F3E8FF", color: "#7E22CE", border: "#E9D5FF" },
  SALE: { label: "Sale", bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" },
  PURCHASE: { label: "Purchase", bg: "#DBEAFE", color: "#1D4ED8", border: "#BFDBFE" },
  SALE_RETURN: { label: "Sales Return", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  SALES_RETURN: { label: "Sales Return", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  PURCHASE_RETURN: { label: "Purchase Return", bg: "#F3E8FF", color: "#7E22CE", border: "#E9D5FF" },
  DAMAGED_TRANSFER: { label: "Damaged Stock", bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" },
  DAMAGED_WRITEOFF: { label: "Damaged Stock", bg: "#FEE2E2", color: "#B91C1C", border: "#FECACA" },
  DAMAGED_RESTORE: { label: "Damaged Restore", bg: "#DCFCE7", color: "#15803D", border: "#BBF7D0" },
  MISSING_STOCK: { label: "Missing Stock", bg: "#FFEDD5", color: "#C2410C", border: "#FED7AA" },
  MISSING_LOSS: { label: "Missing Stock", bg: "#FFEDD5", color: "#C2410C", border: "#FED7AA" },
  STOCK_AUDIT: { label: "Stock Audit", bg: "#F1F5F9", color: "#334155", border: "#CBD5E1" },
  PHYSICAL_COUNT: { label: "Stock Audit", bg: "#F1F5F9", color: "#334155", border: "#CBD5E1" },
};

export function getMovementTypeBadgeMeta(rawType) {
  const key = String(rawType || "").trim().toUpperCase();
  if (MOVEMENT_TYPE_META[key]) return MOVEMENT_TYPE_META[key];
  return {
    label: key ? key.replace(/_/g, " ") : "Movement",
    bg: "#F1F5F9",
    color: "#334155",
    border: "#CBD5E1",
  };
}

export function formatSummaryMetricByUnit(byUnit, field, { signed = false } = {}) {
  if (!Array.isArray(byUnit) || byUnit.length === 0) return "0";
  return byUnit
    .map((entry) => {
      const val = Number(entry[field] || 0);
      const formatted = Math.abs(val).toLocaleString("en-PK", { maximumFractionDigits: 2 });
      const prefix = signed ? (val > 0 ? "+" : val < 0 ? "-" : "") : "";
      return `${prefix}${formatted} ${entry.unitName || "Pcs"}`;
    })
    .join(" • ");
}

export function resolveRelatedTransactionLink(movement, user) {
  const refType = String(movement?.referenceType || "").trim().toUpperCase();
  if (!refType) return null;
  let route = null;
  let label = "";
  if (refType.includes("SALE")) {
    route = "/sales-list";
    label = "View Sales";
  } else if (refType.includes("PURCHASE")) {
    route = "/purchase-list";
    label = "View Purchases";
  } else if (refType.includes("TRANSFER")) {
    route = "/stock-transfer";
    label = "View Stock Transfers";
  } else if (refType.includes("DAMAGED")) {
    route = "/damaged-stock";
    label = "Manage Damaged Stock";
  } else if (refType.includes("MISSING")) {
    route = "/missing-stock";
    label = "Manage Missing Stock";
  } else if (refType.includes("COUNT") || refType.includes("AUDIT")) {
    route = "/stock-count";
    label = "View Stock Audits";
  }
  if (!route) return null;
  if (user && !isRouteAllowedForRole(route, getEffectiveRole(user))) return null;
  return { route, label };
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildStockMovementSlipHtml(movement, businessSettings = null) {
  const branding = resolveReceiptBranding(businessSettings || {});
  const logoSrc = businessSettings?.logo
    ? resolveMediaUrl(businessSettings.logo)
    : `${typeof window !== "undefined" ? window.location.origin : ""}/assets/img/logo.png`;
  const badge = getMovementTypeBadgeMeta(movement?.type);
  const unit = movement?.unitName || "Pcs";
  const prevQty =
    movement?.previousQuantity !== null && movement?.previousQuantity !== undefined
      ? `${movement.previousQuantity} ${unit}`
      : "Not Recorded";
  const closingQty =
    movement?.resultingQuantity !== null && movement?.resultingQuantity !== undefined
      ? `${movement.resultingQuantity} ${unit}`
      : "Not Recorded";
  const stockInText = Number(movement?.stockIn || 0) > 0 ? `+${movement.stockIn} ${unit}` : `0 ${unit}`;
  const stockOutText = Number(movement?.stockOut || 0) > 0 ? `-${movement.stockOut} ${unit}` : `0 ${unit}`;
  const locationName = movement?.locationName || movement?.warehouseName || "Not Recorded";
  const locationType = movement?.locationType === "STORE" ? "Store" : "Warehouse";
  const relatedRef = movement?.referenceId
    ? `${movement?.referenceType ? `${movement.referenceType}: ` : ""}${movement.referenceId}`
    : "Not Recorded";
  const performedBy = movement?.performedBy || "Not Recorded";
  const notes = movement?.notes && String(movement.notes).trim() ? String(movement.notes).trim() : "Not Recorded";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Stock Movement Slip - ${escapeHtml(movement?.id || "")}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111111;
      font-family: "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 12.5px;
      line-height: 1.45;
    }
    .slip-container {
      width: 100%;
      max-width: 780px;
      margin: 0 auto;
      border: 1.5px solid #111111;
      padding: 18px 22px;
    }
    .slip-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 2px solid #111111;
      padding-bottom: 10px;
      margin-bottom: 14px;
      gap: 12px;
    }
    .slip-logo { width: 105px; text-align: left; }
    .slip-logo img { max-height: 58px; max-width: 105px; object-fit: contain; }
    .slip-brand { flex: 1; text-align: center; }
    .slip-brand h2 { margin: 0; font-size: 22px; font-weight: 900; letter-spacing: 0.8px; color: #000000; }
    .slip-brand .meta { font-size: 11px; color: #333333; margin-top: 2px; }
    .slip-badge {
      border: 1.5px solid #111111;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .slip-grid {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
    }
    .slip-grid th, .slip-grid td {
      border: 1px solid #333333;
      padding: 6px 9px;
      text-align: left;
      vertical-align: top;
    }
    .slip-grid th {
      background: #f3f4f6;
      font-weight: 700;
      width: 24%;
      color: #111111;
    }
    .qty-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
    }
    .qty-table th, .qty-table td {
      border: 1px solid #333333;
      padding: 8px 10px;
      text-align: center;
    }
    .qty-table th {
      background: #f3f4f6;
      font-weight: 700;
      font-size: 12px;
    }
    .qty-table td {
      font-size: 14px;
      font-weight: 700;
    }
    .notes-box {
      border: 1px solid #333333;
      padding: 8px 10px;
      margin-bottom: 0;
    }
    .notes-title {
      font-weight: 700;
      margin-bottom: 4px;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="slip-container">
    <div class="slip-header">
      <div class="slip-logo">
        <img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(branding.heading)}" onerror="this.style.display='none'" />
      </div>
      <div class="slip-brand">
        <h2>${escapeHtml(branding.heading)}</h2>
        ${branding.address ? `<div class="meta">${escapeHtml(branding.address)}</div>` : ""}
        ${branding.whatsapp || branding.email ? `<div class="meta">${branding.whatsapp ? `WhatsApp: ${escapeHtml(branding.whatsapp)}` : ""}${branding.whatsapp && branding.email ? " | " : ""}${branding.email ? escapeHtml(branding.email) : ""}</div>` : ""}
      </div>
      <div class="slip-badge">Stock Movement Slip</div>
    </div>

    <table class="slip-grid">
      <tbody>
        <tr>
          <th>Movement Reference</th>
          <td>${escapeHtml(movement?.id || "Not Recorded")}</td>
          <th>Date &amp; Time</th>
          <td>${escapeHtml(formatDateTimePkt(movement?.createdAt) || "Not Recorded")}</td>
        </tr>
        <tr>
          <th>Movement Type</th>
          <td><strong>${escapeHtml(badge.label)}</strong></td>
          <th>Stock Bucket</th>
          <td>${escapeHtml(movement?.stockBucket || "SELLABLE")}</td>
        </tr>
        <tr>
          <th>Article Code</th>
          <td><strong>${escapeHtml(movement?.articleCode || "Not Recorded")}</strong></td>
          <th>SKU</th>
          <td>${escapeHtml(movement?.productSku || "Not Recorded")}</td>
        </tr>
        <tr>
          <th>Product Name</th>
          <td colspan="3">${escapeHtml(movement?.productName || "Not Recorded")}</td>
        </tr>
        <tr>
          <th>Location Name</th>
          <td>${escapeHtml(locationName)}</td>
          <th>Location Type</th>
          <td>${escapeHtml(locationType)}</td>
        </tr>
        <tr>
          <th>Related Transaction Ref</th>
          <td>${escapeHtml(relatedRef)}</td>
          <th>Performed By</th>
          <td>${escapeHtml(performedBy)}</td>
        </tr>
      </tbody>
    </table>

    <table class="qty-table">
      <thead>
        <tr>
          <th>Previous Quantity</th>
          <th>Stock In Quantity</th>
          <th>Stock Out Quantity</th>
          <th>Closing Quantity</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(prevQty)}</td>
          <td>${escapeHtml(stockInText)}</td>
          <td>${escapeHtml(stockOutText)}</td>
          <td>${escapeHtml(closingQty)}</td>
        </tr>
      </tbody>
    </table>

    <div class="notes-box">
      <div class="notes-title">Notes / Remarks</div>
      <div>${escapeHtml(notes)}</div>
    </div>
  </div>
</body>
</html>`;
}

function formatDateParts(iso) {
  if (!iso) return { date: "—", time: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "—", time: "" };
  return {
    date: d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit", hour12: true }),
  };
}

const StockMovementHistory = () => {
  const currentUser = getCurrentUserFromStorage();
  const isSuperAdmin = isSuperAdminUser(currentUser);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({ totalMovements: 0, byUnit: [], hasInternalTransfers: false });
  const [meta, setMeta] = useState({ total: 0, page: 1, limit: 25, totalPages: 1 });
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [businessSettings, setBusinessSettings] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedMovement, setSelectedMovement] = useState(null);
  const [editingMovement, setEditingMovement] = useState(null);
  const [editForm, setEditForm] = useState({ correctedQuantity: "", notes: "", correctionReason: "" });
  const [deletingMovement, setDeletingMovement] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [mutating, setMutating] = useState(false);

  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [bucketFilter, setBucketFilter] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  // Load authorized warehouses, stores, and dynamic company branding once
  useEffect(() => {
    let active = true;
    Promise.all([
      apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
      apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
      fetchBusinessSettings().catch(() => null),
    ]).then(([wRes, sRes, biz]) => {
      if (!active) return;
      setWarehouses(wRes.data?.data?.items || []);
      setStores(sRes.data?.data?.items || []);
      if (biz) setBusinessSettings(biz);
    });
    return () => {
      active = false;
    };
  }, []);

  const eligibleWarehouses = useMemo(
    () => getEligibleSourceWarehouses(warehouses, currentUser),
    [warehouses, currentUser]
  );
  const independentEligibleWarehouses = useMemo(
    () => getIndependentWarehouses(eligibleWarehouses),
    [eligibleWarehouses]
  );
  const eligibleStores = useMemo(
    () => getEligibleSourceStores(stores, currentUser),
    [stores, currentUser]
  );

  const buildFilterParams = useCallback(
    ({ exportAll = false } = {}) => {
      const params = exportAll ? { exportAll: "true" } : { page, limit };
      if (search.trim()) params.search = search.trim();
      if (locationFilter.startsWith("ST:")) {
        params.storeId = locationFilter.slice(3);
      } else if (locationFilter.startsWith("WH:")) {
        params.warehouseId = locationFilter.slice(3);
      } else if (locationFilter) {
        params.warehouseId = locationFilter;
      }
      if (typeFilter !== "ALL") params.type = typeFilter;
      if (bucketFilter !== "ALL") params.stockBucket = bucketFilter;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      return params;
    },
    [search, locationFilter, typeFilter, bucketFilter, startDate, endDate, page, limit]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/inventory/movements/history", {
        params: buildFilterParams(),
      });
      const data = res.data?.data || {};
      setItems(data.items || []);
      setSummary(data.summary || { totalMovements: 0, byUnit: [], hasInternalTransfers: false });
      setMeta(data.meta || { total: 0, page: 1, limit, totalPages: 1 });
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load stock movement history.");
    } finally {
      setLoading(false);
    }
  }, [buildFilterParams, limit]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleResetFilters = () => {
    setSearch("");
    setLocationFilter("");
    setTypeFilter("ALL");
    setBucketFilter("ALL");
    setStartDate("");
    setEndDate("");
    setPage(1);
  };

  const fetchAllFilteredRowsForExport = async () => {
    const res = await apiClient.get("/inventory/movements/history", {
      params: buildFilterParams({ exportAll: true }),
    });
    return res.data?.data?.items || [];
  };

  const exportColumns = useMemo(
    () => [
      { key: "createdAt", header: "Date & Time", wch: 20, value: (m) => formatDateTimePkt(m.createdAt) },
      { key: "type", header: "Movement Type", wch: 18, value: (m) => getMovementTypeBadgeMeta(m.type).label },
      { key: "articleCode", header: "Article Code", wch: 15, value: (m) => m.articleCode || "—" },
      { key: "productName", header: "Product Name", wch: 24, value: (m) => m.productName || "—" },
      { key: "productSku", header: "SKU", wch: 14, value: (m) => m.productSku || "—" },
      { key: "locationLabel", header: "Location", wch: 24, value: (m) => m.locationLabel || m.warehouseName || "—" },
      { key: "stockBucket", header: "Stock Bucket", wch: 13, value: (m) => m.stockBucket || "SELLABLE" },
      { key: "previousQuantity", header: "Previous Qty", wch: 13, align: "right", value: (m) => (m.previousQuantity !== null && m.previousQuantity !== undefined ? `${m.previousQuantity} ${m.unitName || "Pcs"}` : "Not Recorded"), excelValue: (m) => (m.previousQuantity !== null && m.previousQuantity !== undefined ? Number(m.previousQuantity) : "Not Recorded") },
      { key: "stockIn", header: "Stock In", wch: 11, align: "right", value: (m) => (m.stockIn > 0 ? `+${m.stockIn}` : "—"), excelValue: (m) => Number(m.stockIn || 0) },
      { key: "stockOut", header: "Stock Out", wch: 11, align: "right", value: (m) => (m.stockOut > 0 ? `-${m.stockOut}` : "—"), excelValue: (m) => Number(m.stockOut || 0) },
      { key: "resultingQuantity", header: "Closing Qty", wch: 13, align: "right", value: (m) => (m.resultingQuantity !== null && m.resultingQuantity !== undefined ? `${m.resultingQuantity} ${m.unitName || "Pcs"}` : "Not Recorded"), excelValue: (m) => (m.resultingQuantity !== null && m.resultingQuantity !== undefined ? Number(m.resultingQuantity) : "Not Recorded") },
      { key: "referenceId", header: "Reference #", wch: 18, value: (m) => m.referenceId || "—" },
      { key: "performedBy", header: "Performed By", wch: 16, value: (m) => m.performedBy || "Not Recorded" },
      { key: "notes", header: "Remarks", wch: 28, value: (m) => m.notes || "Not Recorded" },
    ],
    []
  );

  const handleExport = async (format) => {
    if (exporting) return;
    setExporting(true);
    setError("");
    try {
      const allRows = await fetchAllFilteredRowsForExport();
      if (allRows.length === 0) {
        setError("No stock movement records match the selected filters for export.");
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === "CSV") {
        const headers = exportColumns.map((c) => c.header);
        const csvLines = [
          headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(","),
          ...allRows.map((row) =>
            exportColumns
              .map((c) => {
                const raw = typeof c.value === "function" ? c.value(row) : row[c.key] ?? "";
                return `"${String(raw).replace(/"/g, '""')}"`;
              })
              .join(",")
          ),
        ];
        const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `stock-movement-history-${stamp}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      } else if (format === "EXCEL") {
        exportReportToExcel({
          fileName: `stock-movement-history-${stamp}`,
          sheetName: "Stock Movements",
          title: "Stock Movement History",
          columns: exportColumns,
          rows: allRows,
        });
      } else if (format === "PDF") {
        await exportReportToPdf({
          fileName: `stock-movement-history-${stamp}`,
          title: "Stock Movement History",
          subtitle: `Generated on ${new Date().toLocaleString("en-PK")} • Total Movements: ${allRows.length}`,
          columns: exportColumns.slice(0, 11),
          rows: allRows,
          summaryCards: [
            { label: "Total Movements", value: String(summary.totalMovements) },
            { label: "Total Stock In", value: formatSummaryMetricByUnit(summary.byUnit, "totalIn") },
            { label: "Total Stock Out", value: formatSummaryMetricByUnit(summary.byUnit, "totalOut") },
            { label: "Net Movement", value: formatSummaryMetricByUnit(summary.byUnit, "netMovement", { signed: true }) },
          ],
        });
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || `Failed to export ${format}.`);
    } finally {
      setExporting(false);
    }
  };

  const handlePrintMovementSlip = (movement) => {
    if (!movement) return;
    const printHtml = buildStockMovementSlipHtml(movement, businessSettings);
    const existing = document.getElementById("dreamspos-movement-slip-print-frame");
    if (existing) existing.remove();

    const iframe = document.createElement("iframe");
    iframe.id = "dreamspos-movement-slip-print-frame";
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      return;
    }
    frameDoc.open();
    frameDoc.write(printHtml);
    frameDoc.close();

    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 500);
    };

    setTimeout(() => {
      try {
        const win = iframe.contentWindow;
        if (win) {
          win.onafterprint = cleanup;
          win.focus();
          win.print();
        } else {
          cleanup();
        }
      } catch {
        cleanup();
      }
    }, 150);
  };

  // Pagination helpers
  const startIdx = meta.total === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
  const endIdx = Math.min(meta.total, meta.page * meta.limit);
  const pageNumbers = useMemo(() => {
    const totalP = Math.max(1, meta.totalPages || 1);
    const curr = meta.page || 1;
    const pages = [];
    const start = Math.max(1, curr - 2);
    const end = Math.min(totalP, curr + 2);
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  }, [meta.page, meta.totalPages]);

  const relatedLink = selectedMovement ? resolveRelatedTransactionLink(selectedMovement, currentUser) : null;

  const isStandaloneAdjustmentMovement = (m) => {
    const ref = String(m?.referenceType || "").trim().toUpperCase();
    const tp = String(m?.type || "").trim().toUpperCase();
    if (ref && !["MANUAL_ADJUSTMENT", "ADJUSTMENT", "OPENING_STOCK"].includes(ref)) return false;
    return ["ADJUSTMENT_ADD", "ADJUSTMENT_SUB", "OPENING_STOCK"].includes(tp);
  };

  const openEditMovement = (m) => {
    const qtyAbs = Number(m?.stockIn || 0) > 0 ? Number(m.stockIn) : Number(m?.stockOut || 0);
    setEditingMovement(m);
    setEditForm({
      correctedQuantity: String(qtyAbs || 0),
      notes: m?.notes || "",
      correctionReason: "",
    });
  };

  const handleSaveMovementEdit = async (e) => {
    e.preventDefault();
    if (!editingMovement || mutating) return;
    if (editForm.correctionReason.trim().length < 3) {
      setError("Please enter a mandatory correction reason (at least 3 characters).");
      return;
    }
    setMutating(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        notes: editForm.notes,
        correctionReason: editForm.correctionReason.trim(),
      };
      if (isStandaloneAdjustmentMovement(editingMovement)) {
        payload.correctedQuantity = Number(editForm.correctedQuantity);
      }
      const res = await apiClient.put(`/inventory/movements/${editingMovement.id}`, payload);
      setEditingMovement(null);
      setNotice(res.data?.message || "Stock movement updated.");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update stock movement.");
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmMovementReverse = async (e) => {
    e.preventDefault();
    if (!deletingMovement || mutating) return;
    if (deleteReason.trim().length < 3) {
      setError("A mandatory reversal reason (at least 3 characters) is required.");
      return;
    }
    setMutating(true);
    setError("");
    setNotice("");
    try {
      const res = await apiClient.delete(`/inventory/movements/${deletingMovement.id}`, {
        data: { reason: deleteReason.trim() },
      });
      setDeletingMovement(null);
      setDeleteReason("");
      setNotice(res.data?.message || "Stock movement reversed safely.");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to reverse stock movement.");
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="page-wrapper">
      <style>{`
        .smh-table-wrap {
          max-height: 62vh;
          overflow-y: auto;
        }
        .smh-table thead th {
          position: sticky;
          top: 0;
          z-index: 2;
          background-color: #F8FAFC;
          color: #101E40;
          font-weight: 600;
          font-size: 12.5px;
          white-space: nowrap;
          border-bottom: 1px solid #E2E8F0;
        }
        .smh-table tbody tr:nth-child(even) {
          background-color: #FAFBFD;
        }
        .smh-table tbody tr:hover {
          background-color: #F1F5F9;
        }
        .smh-summary-card {
          border-radius: 10px;
          border: 1px solid #E5E7EB;
          background: #FFFFFF;
          transition: box-shadow 0.15s ease;
        }
        .smh-summary-card:hover {
          box-shadow: 0 4px 12px rgba(16, 30, 64, 0.06);
        }
        .smh-icon-box {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          font-size: 18px;
        }
        .smh-skeleton {
          height: 14px;
          border-radius: 4px;
          background: linear-gradient(90deg, #E5E7EB 25%, #F3F4F6 50%, #E5E7EB 75%);
        }
        .smh-export-icon-btn {
          width: 34px;
          height: 34px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background-color: #FFFFFF;
          border: 1px solid #E2E8F0;
          border-radius: 6px;
          cursor: pointer;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .smh-export-icon-btn:hover:not(:disabled) {
          background-color: #F8FAFC;
          border-color: #CBD5E1;
        }
        .smh-export-icon-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .smh-export-icon-btn img {
          width: 18px;
          height: 18px;
          object-fit: contain;
        }
        .smh-filter-bar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
        }
        .smh-filter-bar .form-control,
        .smh-filter-bar .form-select,
        .smh-filter-bar .input-group-text,
        .smh-filter-bar .btn {
          height: 34px;
          min-height: 34px;
        }
        .smh-filter-search {
          flex: 1 1 220px;
          min-width: 200px;
        }
        .smh-filter-location {
          flex: 0 1 185px;
          min-width: 165px;
        }
        .smh-filter-type {
          flex: 0 1 175px;
          min-width: 155px;
        }
        .smh-filter-bucket {
          flex: 0 1 130px;
          min-width: 118px;
        }
        .smh-filter-date {
          flex: 0 0 148px;
          min-width: 148px;
        }
        .smh-filter-actions {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          flex: 0 0 auto;
          margin-left: auto;
          white-space: nowrap;
        }
        .smh-action-btn {
          width: 30px;
          height: 30px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background-color: #FFFFFF;
          color: #101E40;
          border: 1px solid #101E40;
          border-radius: 6px;
          cursor: pointer;
          transition: background-color 0.15s ease;
        }
        .smh-action-btn:hover {
          background-color: #EEF2FF;
          color: #101E40;
        }
        .smh-page-circle-btn {
          width: 32px;
          height: 32px;
          padding: 0;
          border-radius: 50%;
          border: 1px solid #101E40;
          background-color: #FFFFFF;
          color: #101E40;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background-color 0.15s ease, opacity 0.15s ease;
        }
        .smh-page-circle-btn:hover:not(:disabled) {
          background-color: #EEF2FF;
        }
        .smh-page-circle-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
      `}</style>

      <div className="content">
        {/* Page Header */}
        <div className="page-header align-items-center flex-wrap gap-2">
          <div className="page-title">
            <h4 className="fw-bold mb-1" style={{ color: "#101E40" }}>
              Stock Movement History
            </h4>
            <h6 className="text-muted mb-0">
              Track and monitor inventory movements across all warehouses and stores.
            </h6>
          </div>

          <div className="d-flex align-items-center flex-wrap gap-2">
            <button
              type="button"
              className="smh-export-icon-btn"
              title="Export CSV"
              aria-label="Export CSV"
              disabled={exporting || meta.total === 0}
              onClick={() => handleExport("CSV")}
            >
              <i className="ti ti-file-type-csv fs-18" style={{ color: "#101E40" }} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="smh-export-icon-btn"
              title="Export Excel"
              aria-label="Export Excel"
              disabled={exporting || meta.total === 0}
              onClick={() => handleExport("EXCEL")}
            >
              <img src="/assets/img/icons/excel.svg" alt="Export Excel" />
            </button>
            <button
              type="button"
              className="smh-export-icon-btn"
              title="Export PDF"
              aria-label="Export PDF"
              disabled={exporting || meta.total === 0}
              onClick={() => handleExport("PDF")}
            >
              <img src="/assets/img/icons/pdf.svg" alt="Export PDF" />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1 px-3"
              title="Export CSV"
              disabled={exporting || meta.total === 0}
              onClick={() => handleExport("CSV")}
            >
              <i className="ti ti-download" aria-hidden="true" />
              <span>{exporting ? "Exporting..." : "Export"}</span>
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13 mb-3">{error}</div>}
        {notice && <div className="alert alert-success py-2 fs-13 mb-3">{notice}</div>}

        {/* 4 Compact Summary Cards */}
        <div className="row g-3 mb-2">
          <div className="col-xl-3 col-sm-6">
            <div className="smh-summary-card p-3 h-100 d-flex align-items-center justify-content-between gap-2">
              <div className="min-w-0">
                <div className="text-muted small fw-medium">Total Movements</div>
                <div className="fs-20 fw-bold mt-1" style={{ color: "#1D4ED8" }}>
                  {Number(summary.totalMovements || 0).toLocaleString("en-PK")}
                </div>
              </div>
              <div className="smh-icon-box" style={{ backgroundColor: "#DBEAFE", color: "#2563EB" }}>
                <i className="ti ti-arrows-left-right" />
              </div>
            </div>
          </div>

          <div className="col-xl-3 col-sm-6">
            <div className="smh-summary-card p-3 h-100 d-flex align-items-center justify-content-between gap-2">
              <div className="min-w-0">
                <div className="text-muted small fw-medium">Total Stock In</div>
                <div className="fs-18 fw-bold mt-1 text-truncate" style={{ color: "#15803D" }}>
                  {formatSummaryMetricByUnit(summary.byUnit, "totalIn")}
                </div>
              </div>
              <div className="smh-icon-box" style={{ backgroundColor: "#DCFCE7", color: "#16A34A" }}>
                <i className="ti ti-arrow-down-left" />
              </div>
            </div>
          </div>

          <div className="col-xl-3 col-sm-6">
            <div className="smh-summary-card p-3 h-100 d-flex align-items-center justify-content-between gap-2">
              <div className="min-w-0">
                <div className="text-muted small fw-medium">Total Stock Out</div>
                <div className="fs-18 fw-bold mt-1 text-truncate" style={{ color: "#B91C1C" }}>
                  {formatSummaryMetricByUnit(summary.byUnit, "totalOut")}
                </div>
              </div>
              <div className="smh-icon-box" style={{ backgroundColor: "#FEE2E2", color: "#DC2626" }}>
                <i className="ti ti-arrow-up-right" />
              </div>
            </div>
          </div>

          <div className="col-xl-3 col-sm-6">
            <div className="smh-summary-card p-3 h-100 d-flex align-items-center justify-content-between gap-2">
              <div className="min-w-0">
                <div className="text-muted small fw-medium">Net Movement</div>
                <div className="fs-18 fw-bold mt-1 text-truncate" style={{ color: "#EA580C" }}>
                  {formatSummaryMetricByUnit(summary.byUnit, "netMovement", { signed: true })}
                </div>
              </div>
              <div className="smh-icon-box" style={{ backgroundColor: "#FFEDD5", color: "#EA580C" }}>
                <i className="ti ti-scale" />
              </div>
            </div>
          </div>
        </div>

        <div className="small text-muted mb-3">
          <i className="ti ti-info-circle me-1" />
          Summary totals reflect recorded incoming minus outgoing movement quantities for the complete filtered scope (not current stock balances).
          {summary.hasInternalTransfers ? " Internal transfers between company locations balance out across company-wide totals." : ""}
        </div>

        {/* Main Ledger Card */}
        <div className="card border-0 shadow-sm">
          {/* Improved Responsive Flexbox Filter Toolbar */}
          <div className="card-header bg-white py-3">
            <div className="smh-filter-bar">
              <div className="smh-filter-search">
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-white border-end-0 text-muted">
                    <i className="ti ti-search" />
                  </span>
                  <input
                    type="text"
                    className="form-control border-start-0"
                    placeholder="Article Code, Product, SKU, Barcode, Ref #"
                    aria-label="Search stock movements"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </div>

              <div className="smh-filter-location">
                <select
                  className="form-select form-select-sm"
                  aria-label="Filter by Location"
                  value={locationFilter}
                  onChange={(e) => {
                    setLocationFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All Locations</option>
                  {independentEligibleWarehouses.length > 0 && (
                    <optgroup label="Warehouses">
                      {independentEligibleWarehouses.map((w) => (
                        <option key={`wh-${w.id}`} value={`WH:${w.id}`}>
                          {w.name} (Warehouse)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {eligibleStores.length > 0 && (
                    <optgroup label="Stores">
                      {eligibleStores.map((s) => (
                        <option key={`st-${s.id}`} value={`ST:${s.id}`}>
                          {s.name} (Store)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="smh-filter-type">
                <select
                  className="form-select form-select-sm"
                  aria-label="Filter by Movement Type"
                  value={typeFilter}
                  onChange={(e) => {
                    setTypeFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">All Movement Types</option>
                  <option value="OPENING_STOCK">Opening Stock</option>
                  <option value="ADJUSTMENT_ADD">Adjustment Add</option>
                  <option value="ADJUSTMENT_SUB">Adjustment Sub</option>
                  <option value="TRANSFER_DISPATCH">Transfer Dispatch</option>
                  <option value="TRANSFER_RECEIVE">Transfer Receive</option>
                  <option value="SALE">Sale</option>
                  <option value="PURCHASE">Purchase</option>
                  <option value="SALE_RETURN">Sales Return</option>
                  <option value="PURCHASE_RETURN">Purchase Return</option>
                  <option value="DAMAGED_TRANSFER">Damaged Stock</option>
                  <option value="DAMAGED_WRITEOFF">Damaged Write-Off</option>
                  <option value="DAMAGED_RESTORE">Damaged Restore</option>
                  <option value="STOCK_AUDIT">Stock Audit</option>
                  <option value="TRANSFER_REVERSAL">Transfer Reversal</option>
                </select>
              </div>

              <div className="smh-filter-bucket">
                <select
                  className="form-select form-select-sm"
                  aria-label="Filter by Stock Bucket"
                  value={bucketFilter}
                  onChange={(e) => {
                    setBucketFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">All Buckets</option>
                  <option value="SELLABLE">Sellable</option>
                  <option value="IN_TRANSIT">In-Transit</option>
                  <option value="DAMAGED">Damaged</option>
                  <option value="MISSING">Missing</option>
                </select>
              </div>

              <div className="smh-filter-date">
                <input
                  type="date"
                  className="form-control form-control-sm"
                  title="From Date"
                  aria-label="From Date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>

              <div className="smh-filter-date">
                <input
                  type="date"
                  className="form-control form-control-sm"
                  title="To Date"
                  aria-label="To Date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>

              <div className="smh-filter-actions">
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center" onClick={loadData} title="Refresh">
                  <i className="ti ti-refresh me-1" /> Refresh
                </button>
                <button type="button" className="btn btn-sm btn-outline-dark d-inline-flex align-items-center" onClick={handleResetFilters} title="Reset Filters">
                  Reset
                </button>
              </div>
            </div>
          </div>

          {/* Redesigned Responsive Ledger Table */}
          <div className="card-body p-0">
            <div className="table-responsive smh-table-wrap">
              <table className="table smh-table align-middle mb-0 fs-13">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Movement Type</th>
                    <th>Article / Product</th>
                    <th>Location</th>
                    <th className="d-none d-lg-table-cell">Stock Bucket</th>
                    <th className="text-end d-none d-xl-table-cell">Prev Qty</th>
                    <th className="text-end">Stock In</th>
                    <th className="text-end">Stock Out</th>
                    <th className="text-end">Closing Qty</th>
                    <th className="d-none d-xl-table-cell">Ref #</th>
                    <th className="text-center" style={{ minWidth: isSuperAdmin ? 148 : 92 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    Array.from({ length: 6 }).map((_, idx) => (
                      <tr key={`sk-${idx}`}>
                        {Array.from({ length: 11 }).map((__, cIdx) => (
                          <td key={cIdx}><div className="smh-skeleton" /></td>
                        ))}
                      </tr>
                    ))
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="text-center py-5 text-muted">
                        <i className="ti ti-history fs-32 d-block mb-2 opacity-50" />
                        <div className="fw-semibold text-dark">No stock movements found</div>
                        <div className="small">Try adjusting your filters or date range to view inventory ledger entries.</div>
                      </td>
                    </tr>
                  ) : (
                    items.map((m) => {
                      const dt = formatDateParts(m.createdAt);
                      const badge = getMovementTypeBadgeMeta(m.type);
                      return (
                        <tr key={m.id}>
                          <td className="text-nowrap lh-sm">
                            <div className="fw-medium text-dark">{dt.date}</div>
                            <div className="small text-muted">{dt.time}</div>
                          </td>
                          <td>
                            <span
                              className="badge fw-medium px-2 py-1"
                              style={{
                                backgroundColor: badge.bg,
                                color: badge.color,
                                border: `1px solid ${badge.border}`,
                                fontSize: "11.5px",
                              }}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td style={{ maxWidth: 230 }}>
                            <div className="fw-semibold text-dark text-truncate">
                              {m.articleCode || m.productSku || "—"}
                            </div>
                            <div className="small text-muted text-truncate">{m.productName}</div>
                          </td>
                          <td className="lh-sm">
                            <div className="fw-medium text-dark">{m.locationName || m.warehouseName || "—"}</div>
                            <div className="small text-muted">
                              {m.locationType === "STORE" ? "Store" : "Warehouse"}
                            </div>
                          </td>
                          <td className="d-none d-lg-table-cell">
                            <span className="badge bg-light text-dark border fw-normal">
                              {m.stockBucket || "SELLABLE"}
                            </span>
                          </td>
                          <td className="text-end d-none d-xl-table-cell text-muted">
                            {m.previousQuantity !== null && m.previousQuantity !== undefined
                              ? m.previousQuantity
                              : "—"}
                          </td>
                          <td className="text-end fw-semibold" style={{ color: "#15803D" }}>
                            {m.stockIn > 0 ? `+${m.stockIn} ${m.unitName || "Pcs"}` : "—"}
                          </td>
                          <td className="text-end fw-semibold" style={{ color: "#B91C1C" }}>
                            {m.stockOut > 0 ? `-${m.stockOut} ${m.unitName || "Pcs"}` : "—"}
                          </td>
                          <td className="text-end fw-bold text-dark">
                            {m.resultingQuantity !== null && m.resultingQuantity !== undefined
                              ? `${m.resultingQuantity} ${m.unitName || "Pcs"}`
                              : "—"}
                          </td>
                          <td className="d-none d-xl-table-cell text-muted small text-truncate" style={{ maxWidth: 120 }}>
                            {m.referenceId || "—"}
                          </td>
                          <td className="text-center text-nowrap">
                            <div className="d-inline-flex align-items-center justify-content-center" style={{ gap: "6px" }}>
                              <button
                                type="button"
                                className="smh-action-btn"
                                title="View Details"
                                aria-label="View Details"
                                onClick={() => setSelectedMovement(m)}
                              >
                                <i className="ti ti-eye" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="smh-action-btn"
                                title="Print Details"
                                aria-label="Print Details"
                                onClick={() => handlePrintMovementSlip(m)}
                              >
                                <i className="ti ti-printer" aria-hidden="true" />
                              </button>
                              {isSuperAdmin && (
                                <>
                                  <button
                                    type="button"
                                    className="smh-action-btn text-primary"
                                    title="Edit / Correct Movement (Super Admin)"
                                    aria-label="Edit Movement"
                                    onClick={() => openEditMovement(m)}
                                  >
                                    <i className="ti ti-edit" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="smh-action-btn text-danger"
                                    title="Reverse / Delete Movement (Super Admin)"
                                    aria-label="Delete Movement"
                                    onClick={() => {
                                      setDeleteReason("");
                                      setDeletingMovement(m);
                                    }}
                                  >
                                    <i className="ti ti-trash" aria-hidden="true" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination Footer */}
          <div className="card-footer bg-white d-flex flex-wrap justify-content-between align-items-center gap-2 py-2 px-3">
            <div className="d-flex align-items-center gap-2 small text-muted">
              <span>Rows per page:</span>
              <select
                className="form-select form-select-sm"
                style={{ width: 72 }}
                aria-label="Records per page"
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>
                Showing <strong>{startIdx}</strong>–<strong>{endIdx}</strong> of{" "}
                <strong>{meta.total}</strong> movements
              </span>
            </div>

            <div className="d-flex align-items-center gap-2">
              <button
                type="button"
                className="smh-page-circle-btn"
                title="Previous Page"
                aria-label="Previous Page"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <i className="ti ti-chevron-left" aria-hidden="true" />
              </button>
              {pageNumbers.map((num) => (
                <button
                  key={num}
                  type="button"
                  className={`btn btn-sm ${num === meta.page ? "btn-primary" : "btn-outline-secondary"}`}
                  style={{ minWidth: 32, height: 32, borderRadius: "6px" }}
                  disabled={loading}
                  onClick={() => setPage(num)}
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                className="smh-page-circle-btn"
                title="Next Page"
                aria-label="Next Page"
                disabled={page >= (meta.totalPages || 1) || loading}
                onClick={() => setPage((p) => Math.min(meta.totalPages || 1, p + 1))}
              >
                <i className="ti ti-chevron-right" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <CommonFooter />

      {/* Read-Only Stock Movement Details Modal */}
      {selectedMovement && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header border-bottom">
                <div>
                  <h5 className="modal-title fw-bold mb-0" style={{ color: "#101E40" }}>
                    Stock Movement Details
                  </h5>
                  <small className="text-muted">Read-only auditable inventory movement record</small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  onClick={() => setSelectedMovement(null)}
                />
              </div>

              <div className="modal-body">
                {(() => {
                  const badge = getMovementTypeBadgeMeta(selectedMovement.type);
                  const u = selectedMovement.unitName || "Pcs";
                  return (
                    <>
                      <div className="row g-3 small">
                        <div className="col-md-6">
                          <div className="text-muted">Movement Reference</div>
                          <div className="fw-semibold text-dark">{selectedMovement.id}</div>
                        </div>
                        <div className="col-md-6">
                          <div className="text-muted">Movement Type</div>
                          <span
                            className="badge fw-medium px-2 py-1 mt-1"
                            style={{
                              backgroundColor: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <div className="col-md-6">
                          <div className="text-muted">Date &amp; Time</div>
                          <div className="fw-medium text-dark">{formatDateTimePkt(selectedMovement.createdAt)}</div>
                        </div>
                        <div className="col-md-6">
                          <div className="text-muted">Warehouse or Store</div>
                          <div className="fw-medium text-dark">
                            {selectedMovement.locationLabel || selectedMovement.warehouseName || "Not Recorded"}
                          </div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">Article Code</div>
                          <div className="fw-semibold text-dark">{selectedMovement.articleCode || "Not Recorded"}</div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">Product Name</div>
                          <div className="fw-medium text-dark">{selectedMovement.productName || "Not Recorded"}</div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">SKU</div>
                          <div className="fw-medium text-dark">{selectedMovement.productSku || "Not Recorded"}</div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">Stock Bucket</div>
                          <div className="fw-medium text-dark">{selectedMovement.stockBucket || "SELLABLE"}</div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">Performed By</div>
                          <div className="fw-medium text-dark">{selectedMovement.performedBy || "Not Recorded"}</div>
                        </div>
                        <div className="col-md-4">
                          <div className="text-muted">Related Transaction Reference</div>
                          <div className="fw-medium text-dark">
                            {selectedMovement.referenceId
                              ? `${selectedMovement.referenceType ? `${selectedMovement.referenceType}: ` : ""}${selectedMovement.referenceId}`
                              : "Not Recorded"}
                          </div>
                          {relatedLink && (
                            <Link
                              to={relatedLink.route}
                              className="small text-primary text-decoration-none fw-medium"
                              onClick={() => setSelectedMovement(null)}
                            >
                              {relatedLink.label} &rarr;
                            </Link>
                          )}
                        </div>
                      </div>

                      <hr className="my-3" />

                      <div className="row g-2 text-center">
                        <div className="col-6 col-md-3">
                          <div className="border rounded p-2 bg-light">
                            <div className="small text-muted">Previous Quantity</div>
                            <div className="fw-bold text-dark">
                              {selectedMovement.previousQuantity !== null && selectedMovement.previousQuantity !== undefined
                                ? `${selectedMovement.previousQuantity} ${u}`
                                : "Not Recorded"}
                            </div>
                          </div>
                        </div>
                        <div className="col-6 col-md-3">
                          <div className="border rounded p-2" style={{ backgroundColor: "#F0FDF4" }}>
                            <div className="small text-muted">Incoming Quantity</div>
                            <div className="fw-bold" style={{ color: "#15803D" }}>
                              {selectedMovement.stockIn > 0 ? `+${selectedMovement.stockIn} ${u}` : `0 ${u}`}
                            </div>
                          </div>
                        </div>
                        <div className="col-6 col-md-3">
                          <div className="border rounded p-2" style={{ backgroundColor: "#FEF2F2" }}>
                            <div className="small text-muted">Outgoing Quantity</div>
                            <div className="fw-bold" style={{ color: "#B91C1C" }}>
                              {selectedMovement.stockOut > 0 ? `-${selectedMovement.stockOut} ${u}` : `0 ${u}`}
                            </div>
                          </div>
                        </div>
                        <div className="col-6 col-md-3">
                          <div className="border rounded p-2 bg-light">
                            <div className="small text-muted">Closing Quantity</div>
                            <div className="fw-bold text-dark">
                              {selectedMovement.resultingQuantity !== null && selectedMovement.resultingQuantity !== undefined
                                ? `${selectedMovement.resultingQuantity} ${u}`
                                : "Not Recorded"}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 small">
                        <div className="text-muted">Remarks / Reason</div>
                        <div className="border rounded p-2 bg-light text-dark mt-1">
                          {selectedMovement.notes && selectedMovement.notes.trim()
                            ? selectedMovement.notes
                            : "Not Recorded"}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>

              <div className="modal-footer border-top py-2">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSelectedMovement(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Edit / Correct Movement Modal */}
      {isSuperAdmin && editingMovement && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header border-bottom">
                <div>
                  <h5 className="modal-title fw-bold mb-0" style={{ color: "#101E40" }}>
                    Edit / Correct Stock Movement
                  </h5>
                  <small className="text-muted">Super Admin audited ledger correction</small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  onClick={() => !mutating && setEditingMovement(null)}
                />
              </div>
              <form onSubmit={handleSaveMovementEdit}>
                <div className="modal-body">
                  {(() => {
                    const standalone = isStandaloneAdjustmentMovement(editingMovement);
                    const link = resolveRelatedTransactionLink(editingMovement);
                    const u = editingMovement.unitName || "Pcs";
                    return (
                      <>
                        <div className="row g-2 small bg-light border rounded p-2 mb-3">
                          <div className="col-md-6">
                            <span className="text-muted">Movement Ref:</span>{" "}
                            <strong className="text-dark">{editingMovement.id}</strong>
                          </div>
                          <div className="col-md-6">
                            <span className="text-muted">Date &amp; Time:</span>{" "}
                            <strong className="text-dark">{formatDateTimePkt(editingMovement.createdAt)}</strong>
                          </div>
                          <div className="col-md-6">
                            <span className="text-muted">Product:</span>{" "}
                            <strong className="text-dark">
                              {editingMovement.articleCode ? `${editingMovement.articleCode} — ` : ""}
                              {editingMovement.productName}
                            </strong>
                          </div>
                          <div className="col-md-6">
                            <span className="text-muted">SKU:</span>{" "}
                            <strong className="text-dark">{editingMovement.productSku || "—"}</strong>
                          </div>
                          <div className="col-md-6">
                            <span className="text-muted">Location:</span>{" "}
                            <strong className="text-dark">
                              {editingMovement.locationName || editingMovement.warehouseName || "—"} (
                              {editingMovement.locationType === "STORE" ? "Store" : "Warehouse"})
                            </strong>
                          </div>
                          <div className="col-md-6">
                            <span className="text-muted">Type / Bucket:</span>{" "}
                            <strong className="text-dark">
                              {getMovementTypeBadgeMeta(editingMovement.type).label} / {editingMovement.stockBucket || "SELLABLE"}
                            </strong>
                          </div>
                          <div className="col-md-3">
                            <span className="text-muted">Prev Qty:</span>{" "}
                            <strong>{editingMovement.previousQuantity ?? "—"}</strong>
                          </div>
                          <div className="col-md-3">
                            <span className="text-muted">Stock In:</span>{" "}
                            <strong className="text-success">{editingMovement.stockIn > 0 ? `+${editingMovement.stockIn} ${u}` : "—"}</strong>
                          </div>
                          <div className="col-md-3">
                            <span className="text-muted">Stock Out:</span>{" "}
                            <strong className="text-danger">{editingMovement.stockOut > 0 ? `-${editingMovement.stockOut} ${u}` : "—"}</strong>
                          </div>
                          <div className="col-md-3">
                            <span className="text-muted">Closing Qty:</span>{" "}
                            <strong>{editingMovement.resultingQuantity ?? "—"}</strong>
                          </div>
                          <div className="col-12">
                            <span className="text-muted">Related Transaction Ref:</span>{" "}
                            <strong>
                              {editingMovement.referenceId
                                ? `${editingMovement.referenceType ? `${editingMovement.referenceType}: ` : ""}${editingMovement.referenceId}`
                                : "Standalone Adjustment"}
                            </strong>
                          </div>
                        </div>

                        {standalone ? (
                          <div className="mb-3">
                            <label className="form-label fw-semibold small">
                              Corrected Quantity ({u}) <span className="text-danger">*</span>
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              className="form-control form-control-sm"
                              value={editForm.correctedQuantity}
                              onChange={(e) => setEditForm((prev) => ({ ...prev, correctedQuantity: e.target.value }))}
                              required
                            />
                            <div className="form-text">
                              An audited offsetting ledger adjustment will be recorded for any quantity difference; the original movement row is never overwritten.
                            </div>
                          </div>
                        ) : (
                          <div className="alert alert-warning py-2 small mb-3">
                            <i className="ti ti-alert-triangle me-1" />
                            This movement is linked to a source business transaction (<strong>{getMovementTypeBadgeMeta(editingMovement.type).label}</strong>).
                            You may update its remarks below; to change quantities or reverse stock, edit the source record directly.
                            {link && (
                              <div className="mt-1">
                                <Link
                                  to={link.route}
                                  className="fw-semibold text-decoration-underline"
                                  onClick={() => setEditingMovement(null)}
                                >
                                  Open {link.label} &rarr;
                                </Link>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="mb-3">
                          <label className="form-label fw-semibold small">Notes / Remarks</label>
                          <textarea
                            className="form-control form-control-sm"
                            rows={2}
                            value={editForm.notes}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, notes: e.target.value }))}
                            placeholder="Optional updated notes or remarks..."
                          />
                        </div>

                        <div className="mb-1">
                          <label className="form-label fw-semibold small">
                            Correction Reason <span className="text-danger">*</span>
                          </label>
                          <textarea
                            className="form-control form-control-sm"
                            rows={2}
                            required
                            minLength={3}
                            value={editForm.correctionReason}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, correctionReason: e.target.value }))}
                            placeholder="Enter mandatory audit reason for this correction..."
                          />
                        </div>
                      </>
                    );
                  })()}
                </div>
                <div className="modal-footer border-top py-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={mutating}
                    onClick={() => setEditingMovement(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={mutating}>
                    {mutating ? "Saving..." : "Save Correction"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Reverse / Delete Movement Modal */}
      {isSuperAdmin && deletingMovement && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header border-bottom">
                <div>
                  <h5 className="modal-title fw-bold mb-0 text-danger">
                    Reverse Stock Movement
                  </h5>
                  <small className="text-muted">Audited Super Admin inventory reversal</small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  onClick={() => !mutating && setDeletingMovement(null)}
                />
              </div>
              <form onSubmit={handleConfirmMovementReverse}>
                <div className="modal-body">
                  {(() => {
                    const standalone = isStandaloneAdjustmentMovement(deletingMovement);
                    const link = resolveRelatedTransactionLink(deletingMovement);
                    const u = deletingMovement.unitName || "Pcs";
                    const qtyImpact =
                      deletingMovement.stockIn > 0
                        ? `-${deletingMovement.stockIn} ${u} (reversing +${deletingMovement.stockIn} ${u})`
                        : `+${deletingMovement.stockOut} ${u} (reversing -${deletingMovement.stockOut} ${u})`;
                    return (
                      <>
                        <div className="small bg-light border rounded p-2 mb-3">
                          <div><span className="text-muted">Movement Ref:</span> <strong>{deletingMovement.id}</strong></div>
                          <div><span className="text-muted">Product:</span> <strong>{deletingMovement.productName}</strong> ({deletingMovement.articleCode || deletingMovement.productSku || "—"})</div>
                          <div><span className="text-muted">Type:</span> <strong>{getMovementTypeBadgeMeta(deletingMovement.type).label}</strong></div>
                          <div><span className="text-muted">Location:</span> <strong>{deletingMovement.locationName || deletingMovement.warehouseName || "—"}</strong></div>
                          <div><span className="text-muted">Stock Bucket:</span> <strong>{deletingMovement.stockBucket || "SELLABLE"}</strong></div>
                          <div><span className="text-muted">Reversal Impact:</span> <strong className="text-danger">{qtyImpact}</strong></div>
                        </div>

                        {standalone ? (
                          <>
                            <p className="small text-muted mb-2">
                              This will post an offsetting reversal entry to the stock ledger and update the warehouse balance atomically. The original movement row will remain preserved for audit trail integrity.
                            </p>
                            <div className="mb-1">
                              <label className="form-label fw-semibold small">
                                Reversal Reason <span className="text-danger">*</span>
                              </label>
                              <textarea
                                className="form-control form-control-sm"
                                rows={2}
                                required
                                minLength={3}
                                value={deleteReason}
                                onChange={(e) => setDeleteReason(e.target.value)}
                                placeholder="Enter mandatory audit reason for reversing this movement..."
                              />
                            </div>
                          </>
                        ) : (
                          <div className="alert alert-warning py-2 small mb-0">
                            <i className="ti ti-alert-triangle me-1" />
                            Direct reversal is blocked for linked <strong>{getMovementTypeBadgeMeta(deletingMovement.type).label}</strong> movements to keep stock, transfers, and accounting synchronized.
                            {link && (
                              <div className="mt-2">
                                <Link
                                  to={link.route}
                                  className="btn btn-sm btn-outline-primary"
                                  onClick={() => setDeletingMovement(null)}
                                >
                                  Go to {link.label} &rarr;
                                </Link>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div className="modal-footer border-top py-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={mutating}
                    onClick={() => setDeletingMovement(null)}
                  >
                    Cancel
                  </button>
                  {isStandaloneAdjustmentMovement(deletingMovement) && (
                    <button type="submit" className="btn btn-danger btn-sm" disabled={mutating}>
                      {mutating ? "Reversing..." : "Confirm Reversal"}
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockMovementHistory;
