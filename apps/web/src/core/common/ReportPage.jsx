import React, { useState, useEffect, useCallback, useRef } from "react";
import Table from "../pagination/datatable";
import CommonFooter from "./footer/commonFooter";
import TooltipIcons from "./tooltip-content/tooltipIcons";
import RefreshIcon from "./tooltip-content/refresh";
import CollapesIcon from "./tooltip-content/collapes";
import { apiClient } from "../apiClient";
import {
  exportGenericReportToPdf,
  exportGenericReportToExcel,
  exportGenericReportToCsv,
} from "../utils/productExport";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ReportPage = ({
  title,
  subtitle,
  endpoint,
  columns,
  mapRow,
  showStoreFilter = false,
  summaryBuilder = null,
  exportPrefix = null,
  pdfTitle = null,
}) => {
  const [rows, setRows] = useState([]);
  const [rawMeta, setRawMeta] = useState({});
  const [stores, setStores] = useState([]);
  const [storeId, setStoreId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState({ type: "", msg: "" });

  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (showStoreFilter) {
      apiClient
        .get("/catalog/stores")
        .then((res) => setStores(res.data?.data?.items || []))
        .catch(() => setStores([]));
    }
  }, [showStoreFilter]);

  const fetchReport = useCallback(
    (opts = {}) => {
      if (startDate && endDate && startDate > endDate) {
        setError("From Date cannot be later than To Date.");
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const isRefresh = opts.refresh === true;
      const reqId = ++requestSeqRef.current;

      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      if (!opts.keepNotice) setNotice({ type: "", msg: "" });

      const params = {};
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      if (storeId) params.storeId = storeId;

      apiClient
        .get(endpoint, { params })
        .then((res) => {
          if (reqId !== requestSeqRef.current) return;
          const data = res.data?.data || {};
          const items = data.items || [];
          setRawMeta(data);
          setRows(items.map((item, idx) => mapRow(item, idx)));
        })
        .catch((err) => {
          if (reqId !== requestSeqRef.current) return;
          setError(err?.response?.data?.message || err?.message || `Failed to load ${title}`);
          setRows([]);
        })
        .finally(() => {
          if (reqId === requestSeqRef.current) {
            setLoading(false);
            setRefreshing(false);
          }
        });
    },
    [endpoint, startDate, endDate, storeId, mapRow, title]
  );

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleRefresh = () => fetchReport({ refresh: true });

  const filtered = rows.filter((r) => {
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return Object.values(r).some((v) => String(v ?? "").toLowerCase().includes(q));
  });

  const summaryItems = summaryBuilder ? summaryBuilder(filtered, rawMeta) : [];

  const selectedStoreName = storeId
    ? stores.find((s) => s.id === storeId)?.name || "Selected Store"
    : "All Stores";
  const dateLabel =
    startDate && endDate
      ? `${startDate} to ${endDate}`
      : startDate
      ? `From ${startDate}`
      : endDate
      ? `Until ${endDate}`
      : "All Dates";
  const filterParts = [`Date: ${dateLabel}`];
  if (showStoreFilter) filterParts.push(`Store: ${selectedStoreName}`);
  if (searchTerm.trim()) filterParts.push(`Search: "${searchTerm.trim()}"`);
  const filterLabel = filterParts.join("  |  ");

  const resolvedPrefix =
    exportPrefix || `MR_BILAL_${title.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
  const resolvedPdfTitle = pdfTitle || `M. BILAL — ${title}`;

  const handlePdfExport = async () => {
    if (exporting) return;
    if (filtered.length === 0) {
      setNotice({ type: "warning", msg: `No records available to export for ${title}.` });
      return;
    }
    setExporting(true);
    try {
      await exportGenericReportToPdf({
        reportTitle: resolvedPdfTitle,
        rows: filtered,
        columns,
        summaryItems,
        filterLabel,
        filenamePrefix: resolvedPrefix,
      });
    } catch (err) {
      setNotice({ type: "danger", msg: `PDF export failed: ${err?.message || "Unexpected error"}` });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = () => {
    if (exporting) return;
    if (filtered.length === 0) {
      setNotice({ type: "warning", msg: `No records available to export for ${title}.` });
      return;
    }
    setExporting(true);
    try {
      exportGenericReportToExcel({
        sheetName: title,
        rows: filtered,
        columns,
        summaryItems,
        filterLabel,
        filenamePrefix: resolvedPrefix,
      });
    } catch (err) {
      setNotice({ type: "danger", msg: `Excel export failed: ${err?.message || "Unexpected error"}` });
    } finally {
      setExporting(false);
    }
  };

  const exportCsv = () => {
    if (filtered.length === 0) {
      setNotice({ type: "warning", msg: `No records available to export for ${title}.` });
      return;
    }
    exportGenericReportToCsv({
      rows: filtered,
      columns,
      filenamePrefix: resolvedPrefix,
    });
  };

  const handlePrint = () => {
    if (filtered.length === 0) {
      setNotice({ type: "warning", msg: `No records available to print for ${title}.` });
      return;
    }
    const win = window.open("", "_blank", "width=1100,height=760");
    if (!win) {
      window.print();
      return;
    }

    const headerCells = columns.map((c) => `<th>${escapeHtml(c.title)}</th>`).join("");
    const bodyRows = filtered
      .map(
        (row, idx) =>
          `<tr><td style="text-align:center;">${idx + 1}</td>${columns
            .map((c) => `<td>${escapeHtml(row[c.dataIndex] ?? "—")}</td>`)
            .join("")}</tr>`
      )
      .join("");
    const summaryCardsHtml =
      summaryItems.length > 0
        ? `<div class="summary">${summaryItems
            .map(
              (s) =>
                `<div class="card"><small>${escapeHtml(s.label)}</small><strong>${escapeHtml(
                  s.value
                )}</strong></div>`
            )
            .join("")}</div>`
        : "";

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${escapeHtml(resolvedPdfTitle)}</title>
          <style>
            @page { size: A4 landscape; margin: 12mm; }
            body { font-family: Arial, Helvetica, sans-serif; color: #090D1A; margin: 0; padding: 16px; }
            .header { background: #0E1B42; color: #fff; padding: 14px 18px; border-radius: 6px; margin-bottom: 12px; }
            .header h2 { margin: 0 0 4px 0; font-size: 18px; }
            .header p { margin: 0; font-size: 12px; opacity: 0.9; }
            .summary { display: flex; gap: 12px; margin-bottom: 14px; }
            .card { flex: 1; border: 1px solid #d9e2ef; background: #f4f7fc; border-radius: 6px; padding: 10px 12px; }
            .card small { display: block; color: #556; font-size: 11px; margin-bottom: 4px; }
            .card strong { font-size: 15px; color: #0E1B42; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th { background: #1E62EC; color: #fff; text-align: left; padding: 8px; border: 1px solid #1E62EC; }
            td { padding: 7px 8px; border: 1px solid #e1e6ef; }
            tr:nth-child(even) td { background: #f9fbff; }
          </style>
        </head>
        <body>
          <div class="header">
            <h2>${escapeHtml(resolvedPdfTitle)}</h2>
            <p>Generated: ${escapeHtml(new Date().toLocaleString("en-PK"))} | ${escapeHtml(filterLabel)}</p>
          </div>
          ${summaryCardsHtml}
          <table>
            <thead><tr><th style="text-align:center;">#</th>${headerCells}</tr></thead>
            <tbody>${bodyRows}</tbody>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-print-none">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>{title}</h4>
              <h6>{subtitle}</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn d-flex gap-2">
            <button
              type="button"
              className="btn btn-outline-secondary"
              onClick={exportCsv}
              disabled={filtered.length === 0}
            >
              <i className="ti ti-download me-1" /> Export CSV
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handlePrint}
              disabled={filtered.length === 0}
            >
              <i className="ti ti-printer me-1" /> Print
            </button>
          </div>
        </div>

        {notice.msg && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3 d-print-none`} role="alert">
            {notice.msg}
            <button
              type="button"
              className="btn-close"
              onClick={() => setNotice({ type: "", msg: "" })}
              aria-label="Close"
            />
          </div>
        )}

        {summaryItems.length > 0 && (
          <div className="row mb-3">
            {summaryItems.map((s) => (
              <div key={s.label} className="col-md-3 col-sm-6 mb-2">
                <div className="card mb-0">
                  <div className="card-body py-3">
                    <p className="text-muted mb-1 fs-13">{s.label}</p>
                    <h5 className="mb-0 fw-bold">{s.value}</h5>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="card table-list-card">
          <div className="card-header d-print-none">
            <div
              className="d-flex align-items-center flex-wrap"
              style={{ gap: "12px", width: "100%" }}
            >
              <div style={{ flex: "1 1 220px", minWidth: "200px", maxWidth: "300px" }}>
                <input
                  type="text"
                  className="form-control"
                  style={{ height: "42px", width: "100%" }}
                  placeholder="Search product, SKU, category..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              <div style={{ flex: "0 0 auto", width: "165px" }}>
                <input
                  type="date"
                  className="form-control"
                  style={{ height: "42px", width: "100%" }}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  title="From Date"
                  aria-label="From Date"
                />
              </div>
              <div style={{ flex: "0 0 auto", width: "165px" }}>
                <input
                  type="date"
                  className="form-control"
                  style={{ height: "42px", width: "100%" }}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  title="To Date"
                  aria-label="To Date"
                />
              </div>
              {showStoreFilter && (
                <div style={{ flex: "0 1 200px", minWidth: "160px" }}>
                  <select
                    className="form-select"
                    style={{ height: "42px", width: "100%" }}
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                    aria-label="Filter by Store"
                  >
                    <option value="">All Stores</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(startDate || endDate || storeId || searchTerm) && (
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  style={{ height: "42px" }}
                  onClick={() => {
                    setStartDate("");
                    setEndDate("");
                    setStoreId("");
                    setSearchTerm("");
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="card-body">
            <div className="table-responsive">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                  <p className="mt-2 text-muted">Loading {title.toLowerCase()}...</p>
                </div>
              )}
              {!loading && error && (
                <div className="alert alert-danger d-flex justify-content-between align-items-center">
                  <span>{error}</span>
                  <button type="button" className="btn btn-sm btn-danger" onClick={handleRefresh}>
                    Retry
                  </button>
                </div>
              )}
              {!loading && !error && filtered.length === 0 && (
                <div className="text-center py-5 text-muted">
                  <i className="ti ti-report-off fs-36 d-block mb-2" />
                  No records found for {title.toLowerCase()}.
                </div>
              )}
              <div className={loading || error || filtered.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={filtered} hideSearch />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default ReportPage;
