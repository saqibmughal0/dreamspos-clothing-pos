import React, { useEffect, useState, useCallback, useRef } from "react";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { getEffectiveRole } from "../../core/utils/rbac";
import ReleaseDetailsModal, {
  formatDateSafe,
  formatReleaseChannelLabel,
  formatReleaseTypeLabel,
  getStatusBadgeClass,
} from "./ReleaseDetailsModal";

const ReleaseHistory = () => {
  const isSuperAdmin = getEffectiveRole() === "SUPER_ADMIN";
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, limit: 20, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedRelease, setSelectedRelease] = useState(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [releaseType, setReleaseType] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const dateRangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const loadReleases = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    if (dateRangeInvalid) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 20 };
      if (debouncedSearch) params.search = debouncedSearch;
      if (releaseType !== "ALL") params.releaseType = releaseType;
      if (isSuperAdmin && status !== "ALL") params.status = status;
      if (fromDate) params.fromDate = fromDate;
      if (toDate) params.toDate = toDate;

      const res = await apiClient.get("/version-control/releases", { params });
      if (seq !== reqSeqRef.current) return;
      setItems(res.data?.data?.items || []);
      setMeta(res.data?.data?.meta || { total: 0, page: 1, limit: 20, totalPages: 1 });
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err?.response?.data?.message || "Failed to load release history.");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [page, debouncedSearch, releaseType, status, fromDate, toDate, isSuperAdmin, dateRangeInvalid]);

  useEffect(() => {
    loadReleases();
  }, [loadReleases]);

  const handleReset = () => {
    setSearch("");
    setDebouncedSearch("");
    setReleaseType("ALL");
    setStatus("ALL");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  const fetchAllFilteredForExport = async () => {
    const params = { page: 1, limit: 200 };
    if (debouncedSearch) params.search = debouncedSearch;
    if (releaseType !== "ALL") params.releaseType = releaseType;
    if (isSuperAdmin && status !== "ALL") params.status = status;
    if (fromDate) params.fromDate = fromDate;
    if (toDate) params.toDate = toDate;
    const res = await apiClient.get("/version-control/releases", { params });
    return res.data?.data?.items || items;
  };

  const handleExportExcel = async () => {
    const all = await fetchAllFilteredForExport();
    const rows = all.map((r) => ({
      "Version Number": `v${r.versionNumber}`,
      "Release Title": r.title,
      "Release Type": formatReleaseTypeLabel(r.releaseType),
      "Release Date": formatDateSafe(r.releaseDate),
      "Release Channel": formatReleaseChannelLabel(r.releaseChannel),
      Status: r.status,
      "Published By": r.publishedByName || "—",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Release History");
    XLSX.writeFile(wb, `ALFAPOS-Release-History-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = async () => {
    const all = await fetchAllFilteredForExport();
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(14);
    doc.text("ALFAPOS — Software Release History", 14, 16);
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toLocaleString("en-GB", { timeZone: "Asia/Karachi" })}`, 14, 22);
    autoTable(doc, {
      startY: 28,
      head: [["Version", "Release Title", "Type", "Release Date", "Channel", "Status", "Published By"]],
      body: all.map((r) => [
        `v${r.versionNumber}`,
        r.title,
        formatReleaseTypeLabel(r.releaseType),
        formatDateSafe(r.releaseDate),
        formatReleaseChannelLabel(r.releaseChannel),
        r.status,
        r.publishedByName || "—",
      ]),
    });
    doc.save(`ALFAPOS-Release-History-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const hasFilters = Boolean(search || releaseType !== "ALL" || status !== "ALL" || fromDate || toDate);

  if (!isSuperAdmin) {
    return (
      <div className="page-wrapper">
        <div className="content">
          <div className="card">
            <div className="card-body text-center py-5">
              <i className="ti ti-shield-lock fs-40 text-danger d-block mb-2" />
              <h5 className="fw-bold text-danger">Access Denied</h5>
              <p className="text-muted mb-0">Version Control is strictly restricted to the Super Admin.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4>Release History</h4>
            <h6>Track published software releases and version history</h6>
          </div>
          <div className="d-flex align-items-center gap-2">
            <button type="button" className="btn btn-outline-danger btn-sm" onClick={handleExportPdf} title="Export PDF">
              <i className="ti ti-file-type-pdf me-1" /> PDF
            </button>
            <button type="button" className="btn btn-outline-success btn-sm" onClick={handleExportExcel} title="Export Excel">
              <i className="ti ti-file-spreadsheet me-1" /> Excel
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadReleases} title="Refresh">
              <i className="ti ti-refresh" />
            </button>
          </div>
        </div>

        {dateRangeInvalid && (
          <div className="alert alert-warning py-2 fs-13">From Date cannot be later than To Date.</div>
        )}
        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        <div className="card">
          {/* Filter Toolbar: Search left, Filters right, NO Filter/Apply button */}
          <div className="card-header bg-white py-3">
            <div className="d-flex flex-wrap align-items-center" style={{ gap: "8px" }}>
              <div className="position-relative" style={{ flex: "1 1 240px", minWidth: 190, maxWidth: 280 }}>
                <i
                  className="ti ti-search position-absolute top-50 translate-middle-y text-muted"
                  style={{ left: 10, fontSize: 15, pointerEvents: "none" }}
                />
                <input
                  type="text"
                  className="form-control form-control-sm"
                  style={{ paddingLeft: 32, height: 34 }}
                  placeholder="Search Version or Title..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 145, height: 34, flex: "0 0 auto" }}
                value={releaseType}
                onChange={(e) => {
                  setReleaseType(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All Types</option>
                <option value="MAJOR">Major Release</option>
                <option value="MINOR">Minor Release</option>
                <option value="PATCH">Patch / Bug Fix</option>
              </select>

              {isSuperAdmin && (
                <select
                  className="form-select form-select-sm"
                  style={{ width: 130, height: 34, flex: "0 0 auto" }}
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="PUBLISHED">Published</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              )}

              <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                <label className="mb-0 text-muted fs-12 text-nowrap">From Date</label>
                <input
                  type="date"
                  className="form-control form-control-sm"
                  style={{ width: 130, height: 34 }}
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>

              <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                <label className="mb-0 text-muted fs-12 text-nowrap">To Date</label>
                <input
                  type="date"
                  className="form-control form-control-sm"
                  style={{ width: 130, height: 34 }}
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                />
              </div>

              <button
                type="button"
                className="btn btn-sm btn-outline-secondary ms-auto"
                style={{ height: 34, flex: "0 0 auto" }}
                disabled={!hasFilters}
                onClick={handleReset}
              >
                Reset
              </button>
            </div>
          </div>

          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Version Number</th>
                    <th>Release Title</th>
                    <th>Release Type</th>
                    <th>Release Date</th>
                    <th>Release Channel</th>
                    <th>Status</th>
                    <th>Published By</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="text-center py-4">
                        <div className="spinner-border spinner-border-sm text-primary" />
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-4 text-muted">
                        No software releases found matching the selected filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((rel) => (
                      <tr key={rel.id}>
                        <td className="fw-bold text-primary">v{rel.versionNumber}</td>
                        <td className="fw-medium">{rel.title}</td>
                        <td>{formatReleaseTypeLabel(rel.releaseType)}</td>
                        <td>{formatDateSafe(rel.releaseDate)}</td>
                        <td>{formatReleaseChannelLabel(rel.releaseChannel)}</td>
                        <td>
                          <span className={`badge ${getStatusBadgeClass(rel.status)}`}>{rel.status}</span>
                        </td>
                        <td>{rel.publishedByName || "—"}</td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary"
                            title="View Release Details"
                            onClick={() => setSelectedRelease(rel)}
                          >
                            <i className="ti ti-eye me-1" /> View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {meta.totalPages > 1 && (
              <div className="d-flex align-items-center justify-content-between px-3 py-2 border-top">
                <span className="fs-12 text-muted">
                  Page {meta.page} of {meta.totalPages} ({meta.total} total)
                </span>
                <div className="d-flex gap-1">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    disabled={page >= meta.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <CommonFooter />
      <ReleaseDetailsModal release={selectedRelease} onClose={() => setSelectedRelease(null)} />
    </div>
  );
};

export default ReleaseHistory;
