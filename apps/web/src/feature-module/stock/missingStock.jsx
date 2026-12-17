import React, { useState, useEffect, useCallback, useRef } from "react";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportMissingStockToExcel,
  exportMissingStockToPdf,
} from "../../core/utils/productExport";
import {
  formatDateFilterLabel,
  formatDateKeyDDMMYYYY,
  formatKarachiDateTime,
  getCurrentUserFromStorage,
  getIndependentWarehouses,
  matchesLocationFilter,
  matchesTransferDateFilter,
} from "./stockTransferHelpers";

const PRIVILEGED_RESOLVE_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "STORE_MANAGER"]);

const RESOLUTION_LABELS = {
  FOUND_AT_DESTINATION: "Stock Found and Received",
  RETURNED_TO_SOURCE: "Stock Returned to Source",
  CONFIRMED_STOCK_LOSS: "Confirmed Lost / Write-Off",
};

const MISSING_STATUS_BADGE = {
  UNRESOLVED: "bg-danger",
  PARTIALLY_RESOLVED: "bg-warning text-dark",
  RESOLVED: "bg-success",
};

export function canUserApproveMissingWriteOff(user) {
  if (!user || user.isActive === false) return false;
  return PRIVILEGED_RESOLVE_ROLES.has(String(user.role || "").toUpperCase());
}

/**
 * Dynamic Missing Stock resolution permission check:
 * - Record must have pendingMissingQty > 0 and status !== RESOLVED.
 * - SUPER_ADMIN / ADMIN / STORE_MANAGER: authorized for all outcomes including write-offs.
 * - CASHIER: authorized ONLY for their own destination store (toStoreId === user.storeId), and cannot approve write-offs.
 * - Sending cashier, unrelated cashier, INVENTORY, ACCOUNTANT, SUPERVISOR: cannot resolve.
 */
export function canUserResolveMissingRecord(record, user) {
  if (!record || !user || user.isActive === false) return false;
  if (String(record.status || "").toUpperCase() === "RESOLVED" || Number(record.pendingMissingQty || 0) <= 0) {
    return false;
  }
  const role = String(user.role || "").toUpperCase();
  if (PRIVILEGED_RESOLVE_ROLES.has(role)) return true;
  if (role === "CASHIER") {
    const userStoreId = user.storeId ? String(user.storeId).trim() : "";
    const destStoreId = record.toStoreId ? String(record.toStoreId).trim() : "";
    return Boolean(userStoreId && destStoreId && userStoreId === destStoreId);
  }
  return false;
}

const MissingStock = () => {
  const currentUser = getCurrentUserFromStorage();
  const currentUserName = currentUser?.name || currentUser?.email || "—";
  const canWriteOff = canUserApproveMissingWriteOff(currentUser);

  const [records, setRecords] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);

  // Filters: Search, Date Range (Reporting Date, Asia/Karachi), From Location, To Location, Status, Sort
  const [searchTerm, setSearchTerm] = useState("");
  const [datePreset, setDatePreset] = useState("ALL");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const dateMenuRef = useRef(null);
  const [fromFilter, setFromFilter] = useState("ALL");
  const [toFilter, setToFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("NEWEST");

  // View & Resolve Modals
  const [viewTarget, setViewTarget] = useState(null);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolutionType, setResolutionType] = useState("FOUND_AT_DESTINATION");
  const [resolvedQty, setResolvedQty] = useState("");
  const [resolutionRemarks, setResolutionRemarks] = useState("");
  const [confirmResolution, setConfirmResolution] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState("");

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  useEffect(() => {
    if (!dateMenuOpen) return undefined;
    const handleOutsideClick = (event) => {
      if (dateMenuRef.current && !dateMenuRef.current.contains(event.target)) {
        setDateMenuOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") setDateMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [dateMenuOpen]);

  const fetchData = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const [msRes, whRes, storeRes] = await Promise.all([
        apiClient.get("/inventory/missing-stock"),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      const rawItems = msRes.data?.data?.items || [];
      setWarehouses(whRes.data?.data?.items || []);
      setStores(storeRes.data?.data?.items || []);

      setRecords(
        rawItems.map((item) => {
          const dt = formatKarachiDateTime(item.reportedAt);
          return {
            ...item,
            key: item.id,
            date: dt.date,
            time: dt.time,
            dateTimeDisplay: dt.combined,
            sortMs: dt.sortMs,
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load Missing Stock records."));
      if (!silent) setRecords([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const dateFilterConfig = {
    preset: datePreset,
    startDate: customStartDate,
    endDate: customEndDate,
  };

  const isDateFilterActive =
    datePreset !== "ALL" &&
    (datePreset !== "CUSTOM_RANGE" || Boolean(customStartDate || customEndDate));

  const dateFilterLabel = formatDateFilterLabel(dateFilterConfig);

  const handleClearDateFilter = () => {
    setDatePreset("ALL");
    setCustomStartDate("");
    setCustomEndDate("");
    setDateMenuOpen(false);
  };

  const independentActiveWarehouses = getIndependentWarehouses(warehouses);

  const resolveFilterLabel = (val) => {
    if (!val || val === "ALL") return "ALL";
    if (val.startsWith("ST:")) {
      const s = stores.find((item) => item.id === val.slice(3));
      return s ? `${s.name} (Store)` : val.slice(3);
    }
    if (val.startsWith("WH:")) {
      const w = warehouses.find((item) => item.id === val.slice(3));
      return w ? `${w.name} (Warehouse)` : val.slice(3);
    }
    return val;
  };

  const filteredData = (() => {
    const q = searchTerm.trim().toLowerCase();
    const list = records.filter((item) => {
      if (q) {
        const matches =
          (item.transferNumber || "").toLowerCase().includes(q) ||
          (item.articleCode || "").toLowerCase().includes(q) ||
          (item.fromLocationLabel || "").toLowerCase().includes(q) ||
          (item.toLocationLabel || "").toLowerCase().includes(q) ||
          (item.reportedByName || "").toLowerCase().includes(q) ||
          (item.remarks || "").toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (!matchesTransferDateFilter(item, dateFilterConfig)) return false;
      if (!matchesLocationFilter(item, fromFilter, "from")) return false;
      if (!matchesLocationFilter(item, toFilter, "to")) return false;
      if (statusFilter !== "ALL" && String(item.status || "").toUpperCase() !== statusFilter) {
        return false;
      }
      return true;
    });

    if (sortBy === "OLDEST") {
      return [...list].sort((a, b) => (a.sortMs || 0) - (b.sortMs || 0));
    }
    return [...list].sort((a, b) => (b.sortMs || 0) - (a.sortMs || 0));
  })();

  const summary = {
    totalMissingQty: filteredData.reduce((sum, r) => sum + Number(r.missingQty || 0), 0),
    unresolvedMissingQty: filteredData.reduce((sum, r) => sum + Number(r.pendingMissingQty || 0), 0),
    resolvedMissingQty: filteredData.reduce((sum, r) => sum + Number(r.resolvedQty || 0), 0),
    totalRecords: filteredData.length,
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching missing stock records available to export.");
      return;
    }
    try {
      exportMissingStockToPdf(filteredData, {
        search: searchTerm.trim(),
        fromLocation: resolveFilterLabel(fromFilter),
        toLocation: resolveFilterLabel(toFilter),
        status: statusFilter,
        range: isDateFilterActive ? dateFilterLabel : "All Dates",
      });
      showNotice("success", `Exported ${filteredData.length} missing stock record(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching missing stock records available to export.");
      return;
    }
    try {
      exportMissingStockToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} missing stock record(s) to Excel.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const openResolveModal = (record) => {
    if (!canUserResolveMissingRecord(record, currentUser)) return;
    setResolveTarget(record);
    setResolutionType("FOUND_AT_DESTINATION");
    setResolvedQty(String(record.pendingMissingQty || ""));
    setResolutionRemarks("");
    setConfirmResolution(false);
    setResolveError("");
  };

  const handleConfirmResolve = async (e) => {
    e.preventDefault();
    if (!resolveTarget || resolving) return;
    const qty = Number(resolvedQty);
    const maxAllowed = Number(resolveTarget.pendingMissingQty || 0);
    if (!Number.isFinite(qty) || qty <= 0 || qty > maxAllowed) {
      setResolveError(`Enter a valid quantity between 1 and ${maxAllowed}.`);
      return;
    }
    if (!resolutionRemarks.trim()) {
      setResolveError("Remarks / reason are required.");
      return;
    }
    if (!confirmResolution) {
      setResolveError("Please confirm before completing the resolution.");
      return;
    }

    setResolving(true);
    setResolveError("");
    try {
      await apiClient.post(`/inventory/missing-stock/${resolveTarget.id}/resolve`, {
        resolutionType,
        resolvedQty: qty,
        remarks: resolutionRemarks.trim(),
        confirmed: true,
      });
      showNotice(
        "success",
        `Resolved ${qty} ${resolveTarget.unitName || "Pcs"} for ${resolveTarget.transferNumber} (${RESOLUTION_LABELS[resolutionType]}).`
      );
      setResolveTarget(null);
      await fetchData({ silent: true });
    } catch (err) {
      setResolveError(extractApiError(err, "Failed to resolve missing stock record."));
    } finally {
      setResolving(false);
    }
  };

  // Exact 13 columns (no Product Name or clothing variant columns)
  const columns = [
    {
      title: "Transfer Ref",
      dataIndex: "transferNumber",
      sorter: (a, b) => (a.transferNumber || "").localeCompare(b.transferNumber || ""),
      render: (val) => <span className="fw-semibold">{val}</span>,
    },
    {
      title: "Date & Time",
      dataIndex: "dateTimeDisplay",
      sorter: (a, b) => (a.sortMs || 0) - (b.sortMs || 0),
      render: (_, rec) => (
        <div className="lh-sm">
          <div>{rec.date}</div>
          {rec.time && <div className="small text-muted">{rec.time}</div>}
        </div>
      ),
    },
    {
      title: "From Location",
      dataIndex: "fromLocationLabel",
      sorter: (a, b) => (a.fromLocationLabel || "").localeCompare(b.fromLocationLabel || ""),
    },
    {
      title: "To Location",
      dataIndex: "toLocationLabel",
      sorter: (a, b) => (a.toLocationLabel || "").localeCompare(b.toLocationLabel || ""),
    },
    {
      title: "Article Code",
      dataIndex: "articleCode",
      sorter: (a, b) => (a.articleCode || "").localeCompare(b.articleCode || ""),
      render: (val) => <span className="fw-medium">{val}</span>,
    },
    {
      title: "Transferred Qty",
      dataIndex: "transferredQty",
      sorter: (a, b) => a.transferredQty - b.transferredQty,
      render: (val, rec) => <span>{Number(val || 0).toLocaleString("en-US")} {rec.unitName || "Pcs"}</span>,
    },
    {
      title: "Received Qty",
      dataIndex: "receivedQty",
      sorter: (a, b) => a.receivedQty - b.receivedQty,
      render: (val, rec) => <span>{Number(val || 0).toLocaleString("en-US")} {rec.unitName || "Pcs"}</span>,
    },
    {
      title: "Missing Qty",
      dataIndex: "missingQty",
      sorter: (a, b) => a.missingQty - b.missingQty,
      render: (val, rec) => (
        <span className="fw-bold text-danger">
          {Number(val || 0).toLocaleString("en-US")} {rec.unitName || "Pcs"}
        </span>
      ),
    },
    {
      title: "Resolved Qty",
      dataIndex: "resolvedQty",
      sorter: (a, b) => a.resolvedQty - b.resolvedQty,
      render: (val, rec) => (
        <span className="text-success fw-semibold">
          {Number(val || 0).toLocaleString("en-US")} {rec.unitName || "Pcs"}
        </span>
      ),
    },
    {
      title: "Pending Missing Qty",
      dataIndex: "pendingMissingQty",
      sorter: (a, b) => a.pendingMissingQty - b.pendingMissingQty,
      render: (val, rec) => (
        <span className={`fw-bold ${Number(val || 0) > 0 ? "text-warning" : "text-muted"}`}>
          {Number(val || 0).toLocaleString("en-US")} {rec.unitName || "Pcs"}
        </span>
      ),
    },
    {
      title: "Reported By",
      dataIndex: "reportedByName",
      sorter: (a, b) => (a.reportedByName || "").localeCompare(b.reportedByName || ""),
    },
    {
      title: "Status",
      dataIndex: "status",
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
      render: (status) => {
        const key = String(status || "UNRESOLVED").toUpperCase();
        const cls = MISSING_STATUS_BADGE[key] || "bg-secondary";
        const label = key.replace(/_/g, " ");
        return <span className={`badge fw-medium fs-10 ${cls}`}>{label}</span>;
      },
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      render: (_, record) => (
        <div className="d-inline-flex align-items-center gap-1">
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary py-0 px-2"
            title="View Missing Stock Details"
            onClick={() => setViewTarget(record)}
          >
            View
          </button>
          {canUserResolveMissingRecord(record, currentUser) && (
            <button
              type="button"
              className="btn btn-sm btn-outline-danger py-0 px-2"
              title="Resolve Missing Stock"
              onClick={() => openResolveModal(record)}
            >
              Resolve Missing
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <style>{`
        .missing-stock-search-wrap {
          position: relative;
          flex: 1 1 220px;
          min-width: 200px;
          max-width: 270px;
        }
        .missing-stock-search-icon {
          position: absolute;
          left: 11px;
          top: 50%;
          transform: translateY(-50%);
          color: #101E40;
          font-size: 15px;
          line-height: 1;
          pointer-events: none;
          z-index: 2;
        }
        .missing-stock-search-input {
          height: 36px;
          padding-left: 34px !important;
          padding-right: 28px !important;
          border-color: #E2E2E2;
          border-radius: 6px;
        }
        .missing-stock-select {
          height: 36px;
          border-color: #E2E2E2;
          border-radius: 6px;
          min-width: 145px;
          width: auto;
        }
        .missing-stock-date-trigger {
          height: 36px;
          min-width: 170px;
          padding: 0 10px;
          background-color: #FFFFFF;
          border: 1px solid #E2E2E2;
          border-radius: 6px;
          display: inline-flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 13px;
          color: #090d1a;
          cursor: pointer;
          white-space: nowrap;
        }
        .missing-stock-date-trigger.active {
          border-color: #101E40;
          background-color: #F8FAFC;
        }
        .missing-stock-date-popover {
          position: absolute;
          top: calc(100% + 6px);
          left: 0;
          z-index: 1050;
          width: 285px;
          background-color: #FFFFFF;
          border: 1px solid #E2E2E2;
          border-radius: 8px;
          box-shadow: 0 10px 25px rgba(16, 30, 64, 0.12);
          padding: 10px;
        }
        .missing-stock-date-option {
          width: 100%;
          text-align: left;
          padding: 6px 10px;
          border: none;
          border-radius: 6px;
          background: transparent;
          font-size: 13px;
          color: #1e293b;
          display: flex;
          align-items: center;
          justify-content: space-between;
          cursor: pointer;
        }
        .missing-stock-date-option:hover {
          background-color: #F1F5F9;
        }
        .missing-stock-date-option.selected {
          background-color: #EEF2FF;
          color: #101E40;
          font-weight: 600;
        }
      `}</style>

      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Missing Stock</h4>
                <h6>Investigate and resolve confirmed missing quantities from branch stock transfers</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={() => fetchData({ silent: true })} loading={refreshing} />
              <CollapesIcon />
            </ul>
          </div>

          {notice && (
            <div
              className={`alert alert-${notice.type} alert-dismissible fade show d-flex align-items-center justify-content-between py-2 mb-3`}
              role="alert"
            >
              <span>{notice.text}</span>
              <button
                type="button"
                className="btn-close position-static p-1"
                aria-label="Close"
                onClick={() => setNotice(null)}
              />
            </div>
          )}

          {/* 4 Dynamic Dashboard Summary Cards */}
          <div className="row g-3 mb-3">
            <div className="col-sm-6 col-xl-3">
              <div className="card mb-0 border">
                <div className="card-body py-3">
                  <div className="text-muted small fw-medium">Total Missing Quantity</div>
                  <div className="fs-24 fw-bold text-danger mt-1">
                    {summary.totalMissingQty.toLocaleString("en-US")} Pcs
                  </div>
                </div>
              </div>
            </div>
            <div className="col-sm-6 col-xl-3">
              <div className="card mb-0 border">
                <div className="card-body py-3">
                  <div className="text-muted small fw-medium">Unresolved Missing Quantity</div>
                  <div className="fs-24 fw-bold text-warning mt-1">
                    {summary.unresolvedMissingQty.toLocaleString("en-US")} Pcs
                  </div>
                </div>
              </div>
            </div>
            <div className="col-sm-6 col-xl-3">
              <div className="card mb-0 border">
                <div className="card-body py-3">
                  <div className="text-muted small fw-medium">Resolved Missing Quantity</div>
                  <div className="fs-24 fw-bold text-success mt-1">
                    {summary.resolvedMissingQty.toLocaleString("en-US")} Pcs
                  </div>
                </div>
              </div>
            </div>
            <div className="col-sm-6 col-xl-3">
              <div className="card mb-0 border">
                <div className="card-body py-3">
                  <div className="text-muted small fw-medium">Total Missing Stock Records</div>
                  <div className="fs-24 fw-bold text-dark mt-1">
                    {summary.totalRecords.toLocaleString("en-US")}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center flex-wrap gap-2">
              {/* Search Bar */}
              <div className="missing-stock-search-wrap">
                <i className="ti ti-search missing-stock-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  className="form-control form-control-sm missing-stock-search-input"
                  placeholder="Search Transfer # / Article Code"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  aria-label="Search Missing Stock by Transfer Reference or Article Code"
                />
                {searchTerm && (
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0 position-absolute end-0 top-50 translate-middle-y me-2 text-muted"
                    title="Clear search"
                    onClick={() => setSearchTerm("")}
                  >
                    <i className="ti ti-x" />
                  </button>
                )}
              </div>

              {/* Date Range Filter (Shortage Reporting Date, Asia/Karachi) */}
              <div className="position-relative" ref={dateMenuRef}>
                <button
                  type="button"
                  className={`missing-stock-date-trigger ${isDateFilterActive ? "active" : ""}`}
                  aria-label="Filter Missing Stock by Date Range"
                  aria-expanded={dateMenuOpen}
                  onClick={() => setDateMenuOpen((prev) => !prev)}
                >
                  <span className="d-inline-flex align-items-center gap-2 text-truncate">
                    <i className="ti ti-calendar" style={{ color: "#101E40", fontSize: "15px" }} />
                    <span className={isDateFilterActive ? "fw-medium text-dark" : "text-muted"}>
                      {dateFilterLabel}
                    </span>
                  </span>
                  <span className="d-inline-flex align-items-center gap-1">
                    {isDateFilterActive && (
                      <span
                        role="button"
                        tabIndex={0}
                        title="Clear Date Filter"
                        className="text-muted px-1"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleClearDateFilter();
                        }}
                      >
                        <i className="ti ti-x" style={{ fontSize: "13px" }} />
                      </span>
                    )}
                    <i className={`ti ti-chevron-${dateMenuOpen ? "up" : "down"} text-muted`} style={{ fontSize: "13px" }} />
                  </span>
                </button>

                {dateMenuOpen && (
                  <div className="missing-stock-date-popover" role="dialog" aria-label="Missing Stock Date Range">
                    <div className="d-flex flex-column gap-1">
                      {[
                        { value: "ALL", label: "All Dates" },
                        { value: "TODAY", label: "Today" },
                        { value: "YESTERDAY", label: "Yesterday" },
                        { value: "LAST_7_DAYS", label: "Last 7 Days" },
                        { value: "LAST_30_DAYS", label: "Last 30 Days" },
                        { value: "CUSTOM_RANGE", label: "Custom Date Range" },
                      ].map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`missing-stock-date-option ${datePreset === opt.value ? "selected" : ""}`}
                          onClick={() => {
                            setDatePreset(opt.value);
                            if (opt.value !== "CUSTOM_RANGE") setDateMenuOpen(false);
                          }}
                        >
                          <span>{opt.label}</span>
                          {datePreset === opt.value && <i className="ti ti-check" style={{ fontSize: "14px" }} />}
                        </button>
                      ))}
                    </div>

                    {datePreset === "CUSTOM_RANGE" && (
                      <div className="mt-2 pt-2 border-top">
                        <div className="row g-2">
                          <div className="col-6">
                            <label className="form-label small fw-semibold mb-1">From Date</label>
                            <input
                              type="date"
                              className="form-control form-control-sm"
                              value={customStartDate}
                              onChange={(e) => setCustomStartDate(e.target.value)}
                            />
                          </div>
                          <div className="col-6">
                            <label className="form-label small fw-semibold mb-1">To Date</label>
                            <input
                              type="date"
                              className="form-control form-control-sm"
                              value={customEndDate}
                              onChange={(e) => setCustomEndDate(e.target.value)}
                            />
                          </div>
                        </div>
                        {(customStartDate || customEndDate) && (
                          <div className="small text-muted mt-1">
                            Range: <strong>{formatDateKeyDDMMYYYY(customStartDate) || "Any"} — {formatDateKeyDDMMYYYY(customEndDate) || "Any"}</strong>
                          </div>
                        )}
                        <div className="d-flex justify-content-end gap-2 mt-2">
                          <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" onClick={handleClearDateFilter}>Clear Date Filter</button>
                          <button type="button" className="btn btn-sm btn-primary py-0 px-2" onClick={() => setDateMenuOpen(false)}>Done</button>
                        </div>
                      </div>
                    )}

                    {isDateFilterActive && datePreset !== "CUSTOM_RANGE" && (
                      <div className="mt-2 pt-2 border-top d-flex justify-content-end">
                        <button type="button" className="btn btn-sm btn-link text-danger p-0 text-decoration-none" onClick={handleClearDateFilter}>
                          Clear Date Filter
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* From Location */}
              <select
                className="form-select form-select-sm missing-stock-select"
                value={fromFilter}
                onChange={(e) => setFromFilter(e.target.value)}
                aria-label="Filter by From Location"
              >
                <option value="ALL">From Location: All</option>
                {independentActiveWarehouses.length > 0 && (
                  <optgroup label="Warehouses">
                    {independentActiveWarehouses.map((w) => (
                      <option key={`wh-${w.id}`} value={`WH:${w.id}`}>{w.name} (Warehouse)</option>
                    ))}
                  </optgroup>
                )}
                {stores.length > 0 && (
                  <optgroup label="Stores">
                    {stores.map((s) => (
                      <option key={`st-${s.id}`} value={`ST:${s.id}`}>{s.name} (Store)</option>
                    ))}
                  </optgroup>
                )}
              </select>

              {/* To Location */}
              <select
                className="form-select form-select-sm missing-stock-select"
                value={toFilter}
                onChange={(e) => setToFilter(e.target.value)}
                aria-label="Filter by To Location"
              >
                <option value="ALL">To Location: All</option>
                {independentActiveWarehouses.length > 0 && (
                  <optgroup label="Warehouses">
                    {independentActiveWarehouses.map((w) => (
                      <option key={`wh-${w.id}`} value={`WH:${w.id}`}>{w.name} (Warehouse)</option>
                    ))}
                  </optgroup>
                )}
                {stores.length > 0 && (
                  <optgroup label="Stores">
                    {stores.map((s) => (
                      <option key={`st-${s.id}`} value={`ST:${s.id}`}>{s.name} (Store)</option>
                    ))}
                  </optgroup>
                )}
              </select>

              {/* Status */}
              <select
                className="form-select form-select-sm missing-stock-select"
                style={{ minWidth: 155 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by Status"
              >
                <option value="ALL">Status: All</option>
                <option value="UNRESOLVED">Unresolved</option>
                <option value="PARTIALLY_RESOLVED">Partially Resolved</option>
                <option value="RESOLVED">Resolved</option>
              </select>

              {/* Sort */}
              <select
                className="form-select form-select-sm missing-stock-select"
                style={{ minWidth: 135 }}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                aria-label="Sort Missing Stock"
              >
                <option value="NEWEST">Sort: Latest</option>
                <option value="OLDEST">Sort: Oldest</option>
              </select>
            </div>

            <div className="card-body">
              <div className="custom-datatable-filter table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="text-muted mt-2">Loading missing stock records...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load missing stock</h5>
                    <p className="text-muted">{error}</p>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => fetchData()}>
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && (
                  <Table
                    props={`${fromFilter}|${toFilter}|${statusFilter}|${datePreset}|${customStartDate}|${customEndDate}|${sortBy}|${searchTerm.trim()}`}
                    columns={columns}
                    dataSource={filteredData}
                    hideSearch
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* View Missing Stock Details Modal */}
      {viewTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  Missing Stock Details — {viewTarget.transferNumber}
                </h5>
                <button type="button" className="btn-close" aria-label="Close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body fs-13">
                <div className="row g-3">
                  <div className="col-md-4"><strong>Transfer Ref:</strong> {viewTarget.transferNumber}</div>
                  <div className="col-md-4"><strong>Article Code:</strong> {viewTarget.articleCode}</div>
                  <div className="col-md-4">
                    <strong>Status:</strong>{" "}
                    <span className={`badge ${MISSING_STATUS_BADGE[viewTarget.status] || "bg-secondary"}`}>
                      {String(viewTarget.status || "UNRESOLVED").replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="col-md-6"><strong>From Location:</strong> {viewTarget.fromLocationLabel}</div>
                  <div className="col-md-6"><strong>To Location:</strong> {viewTarget.toLocationLabel}</div>
                  <div className="col-md-3"><strong>Transferred:</strong> {viewTarget.transferredQty} {viewTarget.unitName || "Pcs"}</div>
                  <div className="col-md-3"><strong>Received:</strong> {viewTarget.receivedQty} {viewTarget.unitName || "Pcs"}</div>
                  <div className="col-md-3"><strong>Missing:</strong> <span className="text-danger fw-bold">{viewTarget.missingQty} {viewTarget.unitName || "Pcs"}</span></div>
                  <div className="col-md-3"><strong>Resolved:</strong> <span className="text-success fw-bold">{viewTarget.resolvedQty} {viewTarget.unitName || "Pcs"}</span></div>
                  <div className="col-md-4"><strong>Pending Missing:</strong> {viewTarget.pendingMissingQty} {viewTarget.unitName || "Pcs"}</div>
                  <div className="col-md-4"><strong>Reported By:</strong> {viewTarget.reportedByName}</div>
                  <div className="col-md-4"><strong>Date &amp; Time:</strong> {viewTarget.dateTimeDisplay}</div>
                  {viewTarget.remarks && (
                    <div className="col-12"><strong>Reporting Remarks:</strong> {viewTarget.remarks}</div>
                  )}
                  {viewTarget.resolvedAt && (
                    <div className="col-12 border-top pt-2 mt-2">
                      <div className="fw-semibold mb-1">Latest Resolution Record</div>
                      <div><strong>Resolution Type:</strong> {RESOLUTION_LABELS[viewTarget.resolutionType] || viewTarget.resolutionType}</div>
                      <div><strong>Resolved By:</strong> {viewTarget.resolvedByName || "—"}</div>
                      <div><strong>Resolution Date &amp; Time:</strong> {formatKarachiDateTime(viewTarget.resolvedAt).combined}</div>
                      {viewTarget.resolutionRemarks && <div><strong>Remarks / Reason:</strong> {viewTarget.resolutionRemarks}</div>}
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setViewTarget(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Missing Stock Modal */}
      {resolveTarget && canUserResolveMissingRecord(resolveTarget, currentUser) && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  Resolve Missing Stock — {resolveTarget.transferNumber}
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={resolving}
                  onClick={() => setResolveTarget(null)}
                />
              </div>
              <form onSubmit={handleConfirmResolve}>
                <div className="modal-body fs-13">
                  {resolveError && <div className="alert alert-danger py-2">{resolveError}</div>}
                  <div className="mb-3 p-2 rounded bg-light border">
                    <div className="row g-1">
                      <div className="col-6"><strong>Transfer Ref:</strong> {resolveTarget.transferNumber}</div>
                      <div className="col-6"><strong>Article Code:</strong> {resolveTarget.articleCode}</div>
                      <div className="col-4"><strong>Original Missing:</strong> {resolveTarget.missingQty}</div>
                      <div className="col-4"><strong>Prev. Resolved:</strong> {resolveTarget.resolvedQty}</div>
                      <div className="col-4"><strong>Remaining:</strong> <strong className="text-danger">{resolveTarget.pendingMissingQty}</strong></div>
                      <div className="col-12 mt-1"><strong>Resolved By:</strong> {currentUserName}</div>
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-medium">Resolution Type <span className="text-danger">*</span></label>
                    <select
                      className="form-select form-select-sm"
                      value={resolutionType}
                      onChange={(e) => setResolutionType(e.target.value)}
                    >
                      <option value="FOUND_AT_DESTINATION">Stock Found and Received</option>
                      <option value="RETURNED_TO_SOURCE">Stock Returned to Source</option>
                      {canWriteOff && (
                        <option value="CONFIRMED_STOCK_LOSS">Confirmed Lost / Write-Off</option>
                      )}
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-medium">
                      Resolution Quantity (partial or full) <span className="text-danger">*</span>
                    </label>
                    <input
                      type="number"
                      min="1"
                      max={resolveTarget.pendingMissingQty}
                      step="1"
                      className="form-control form-control-sm"
                      value={resolvedQty}
                      onChange={(e) => setResolvedQty(e.target.value)}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-medium">Remarks / Reason <span className="text-danger">*</span></label>
                    <textarea
                      rows={3}
                      className="form-control form-control-sm"
                      placeholder="Explain investigation findings and resolution decision..."
                      value={resolutionRemarks}
                      onChange={(e) => setResolutionRemarks(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-check">
                    <input
                      id="confirm-missing-resolution-chk"
                      type="checkbox"
                      className="form-check-input"
                      checked={confirmResolution}
                      onChange={(e) => setConfirmResolution(e.target.checked)}
                    />
                    <label htmlFor="confirm-missing-resolution-chk" className="form-check-label fw-medium">
                      I confirm this missing stock resolution and understand inventory balances will update accordingly.
                    </label>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" disabled={resolving} onClick={() => setResolveTarget(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-danger"
                    disabled={resolving || !confirmResolution}
                  >
                    {resolving ? "Resolving..." : "Confirm Resolution"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default MissingStock;
