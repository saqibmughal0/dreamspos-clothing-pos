import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import StockReceivingSlipModal from "./StockReceivingSlipModal";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  formatDateFilterLabel,
  formatDateKeyDDMMYYYY,
  formatKarachiDateTime,
  getCurrentUserFromStorage,
  matchesTransferDateFilter,
} from "./stockTransferHelpers";

const RECEIVABLE_STATUSES = new Set([
  "DISPATCHED",
  "IN_TRANSIT",
  "PARTIALLY_RECEIVED",
  "RECEIVING_DISCREPANCY",
]);

const MULTI_BRANCH_RECEIVER_ROLES = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "STORE_MANAGER",
  "WAREHOUSE_STAFF",
  "INVENTORY_CLERK",
]);

/**
 * Dynamically determines if the authenticated user may execute Receive on a transfer:
 * - Transfer must be in a receivable status with pendingQty > 0.
 * - INVENTORY (including Central All Stores): strictly view/monitoring only — cannot receive stock.
 * - CASHIER: must be active, assigned to a valid store, and transfer destination storeId must match cashier's storeId.
 * - Authorized multi-branch/warehouse roles: preserve existing receiving access.
 */
export function canUserReceiveTransfer(transfer, user) {
  if (!transfer || !user || user.isActive === false) return false;
  const status = String(transfer.status || "").toUpperCase();
  if (!RECEIVABLE_STATUSES.has(status) || Number(transfer.pendingQty || 0) <= 0) {
    return false;
  }

  const role = String(user.role || "").toUpperCase();
  if (role === "INVENTORY") {
    return false;
  }
  if (role === "CASHIER") {
    const userStoreId = user.storeId ? String(user.storeId).trim() : "";
    const destStoreId = transfer.toStoreId ? String(transfer.toStoreId).trim() : "";
    return Boolean(userStoreId && destStoreId && userStoreId === destStoreId);
  }
  return MULTI_BRANCH_RECEIVER_ROLES.has(role);
}

const STATUS_BADGE = {
  DRAFT: "bg-secondary",
  DISPATCHED: "bg-info",
  IN_TRANSIT: "bg-primary",
  PARTIALLY_RECEIVED: "bg-warning text-dark",
  RECEIVING_DISCREPANCY: "bg-danger",
  COMPLETED: "bg-success",
  CANCELLED: "bg-dark",
};

const StockReceiving = () => {
  const [searchParams] = useSearchParams();
  const currentUser = useMemo(() => getCurrentUserFromStorage(), []);

  const [transfers, setTransfers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [businessSettings, setBusinessSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Receiving Slip modal state
  const [slipModalData, setSlipModalData] = useState(null);
  const [slipAutoPrint, setSlipAutoPrint] = useState(false);
  const [slipLoadingId, setSlipLoadingId] = useState(null);

  // Filters: Search, Date Range (Asia/Karachi), Status, Source, Destination
  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState("ALL");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const dateMenuRef = useRef(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [fromWhFilter, setFromWhFilter] = useState("");
  const [toWhFilter, setToWhFilter] = useState("");

  // Receiving modal state
  const [receivingTransfer, setReceivingTransfer] = useState(null);
  const [receiveLines, setReceiveLines] = useState([]);
  const [receiverType, setReceiverType] = useState("SELF");
  const [physicalReceiverName, setPhysicalReceiverName] = useState("");
  const [physicalReceiverDesignation, setPhysicalReceiverDesignation] = useState("");
  const [receiverError, setReceiverError] = useState("");
  const [receiveNotes, setReceiveNotes] = useState("");
  const [confirmMissing, setConfirmMissing] = useState(false);
  const [submittingReceive, setSubmittingReceive] = useState(false);

  const authenticatedUserName = useMemo(() => {
    const raw = currentUser?.name || currentUser?.fullName || currentUser?.email || "Logged-in User";
    return String(raw).trim() || "Logged-in User";
  }, [currentUser]);

  const authenticatedUserRoleLabel = useMemo(() => {
    const raw = currentUser?.role ? String(currentUser.role).replace(/_/g, " ").toLowerCase() : "";
    if (!raw) return "User";
    return raw.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }, [currentUser]);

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

  const openReceiveModal = useCallback(
    (tr) => {
      if (!canUserReceiveTransfer(tr, currentUser)) {
        setError("You are not authorized to receive stock for this destination.");
        return;
      }
      setReceivingTransfer(tr);
      setReceiverType("SELF");
      setPhysicalReceiverName("");
      setPhysicalReceiverDesignation("");
      setReceiverError("");
      setReceiveNotes("");
      setConfirmMissing(false);
      setError("");
      setReceiveLines(
        (tr.items || [])
          .filter((it) => it.pendingQty > 0)
          .map((it) => ({
            transferItemId: it.id,
            articleCode: it.articleCode,
            productName: it.productName,
            sku: it.sku,
            dispatchedQty: it.dispatchedQty,
            prevReceivedQty: it.receivedTotalQty,
            pendingQty: it.pendingQty,
            actualReceivedQty: it.pendingQty,
            damagedQty: 0,
            missingQty: 0,
            damageReason: "Transport Damage",
            remarks: "",
          }))
      );
    },
    [currentUser]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
      if (fromWhFilter) params.fromWarehouseId = fromWhFilter;
      if (toWhFilter) params.toWarehouseId = toWhFilter;
      if (search.trim()) params.search = search.trim();

      const [rcvRes, whRes, settingsRes] = await Promise.all([
        apiClient.get("/inventory/receiving", { params }),
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/settings").catch(() => ({ data: { data: null } })),
      ]);
      const list = rcvRes.data?.data?.items || [];
      setTransfers(list);
      setWarehouses(whRes.data?.data?.items || []);
      if (settingsRes.data?.data) {
        setBusinessSettings(settingsRes.data.data);
      }

      const targetId = searchParams.get("transferId");
      if (targetId) {
        const match = list.find((t) => t.id === targetId && canUserReceiveTransfer(t, currentUser));
        if (match && canUserReceiveTransfer(match, currentUser)) openReceiveModal(match);
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load stock receiving records.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, fromWhFilter, toWhFilter, search, searchParams]);

  useEffect(() => {
    loadData();
  }, [loadData]);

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

  // Apply Asia/Karachi dispatch-date filter together with backend Search, Status, Source, and Destination filters
  const filteredTransfers = transfers.filter((tr) =>
    matchesTransferDateFilter(
      {
        status: tr.status,
        dispatchedAt: tr.dispatchedAt,
        createdAt: tr.createdAt,
      },
      dateFilterConfig
    )
  );

  const totalConfirmedMissingInForm = receiveLines.reduce(
    (sum, l) => sum + Number(l.missingQty || 0),
    0
  );

  const handleConfirmReceive = async (e) => {
    e.preventDefault();
    if (!receivingTransfer || submittingReceive) return;
    if (receiverType === "OTHER" && !physicalReceiverName.trim()) {
      setReceiverError("Receiver Full Name is required when Other Person is selected.");
      return;
    }
    setReceiverError("");
    if (totalConfirmedMissingInForm > 0 && !confirmMissing) {
      setError("Please check the confirmation box before reporting stock as missing.");
      return;
    }
    setSubmittingReceive(true);
    setError("");
    try {
      await apiClient.post(`/inventory/transfers/${receivingTransfer.id}/receive`, {
        receiverType,
        physicalReceiverName: receiverType === "OTHER" ? physicalReceiverName.trim() : undefined,
        physicalReceiverDesignation:
          receiverType === "OTHER" && physicalReceiverDesignation.trim()
            ? physicalReceiverDesignation.trim()
            : undefined,
        notes: receiveNotes.trim() || undefined,
        confirmMissing: totalConfirmedMissingInForm > 0 ? confirmMissing : false,
        items: receiveLines.map((l) => ({
          transferItemId: l.transferItemId,
          actualReceivedQty: Number(l.actualReceivedQty || 0),
          damagedQty: Number(l.damagedQty || 0),
          missingQty: Number(l.missingQty || 0),
          confirmMissing: Number(l.missingQty || 0) > 0 ? confirmMissing : false,
          damageReason: l.damageReason,
          remarks: l.remarks || undefined,
        })),
      });
      setNotice(
        totalConfirmedMissingInForm > 0
          ? `Stock receipt recorded for ${receivingTransfer.transferNumber} and ${totalConfirmedMissingInForm} missing unit(s) reported to Missing Stock.`
          : `Stock receipt recorded for transfer ${receivingTransfer.transferNumber}.`
      );
      setReceivingTransfer(null);
      setConfirmMissing(false);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to record stock receipt.");
    } finally {
      setSubmittingReceive(false);
    }
  };

  const handleOpenReceivingSlip = async (tr, { printImmediately = false } = {}) => {
    if (!tr?.id || !Array.isArray(tr.receipts) || tr.receipts.length === 0) return;
    setSlipLoadingId(tr.id);
    setError("");
    try {
      const res = await apiClient.get(`/inventory/receiving/${tr.id}/slip`);
      if (res.data?.success && res.data.data) {
        setSlipAutoPrint(Boolean(printImmediately));
        setSlipModalData(res.data.data);
      } else {
        setError(res.data?.message || "Unable to load stock receiving slip.");
      }
    } catch (err) {
      setError(extractApiError(err, "Unable to load stock receiving slip."));
    } finally {
      setSlipLoadingId(null);
    }
  };

  const handleDispatchDraft = async (tr) => {
    setError("");
    try {
      await apiClient.post(`/inventory/transfers/${tr.id}/dispatch`);
      setNotice(`Transfer ${tr.transferNumber} dispatched and is now In Transit.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to dispatch draft transfer.");
    }
  };

  return (
    <>
      <style>{`
        .stock-receiving-search-wrap {
          position: relative;
          width: 230px;
        }
        .stock-receiving-search-icon {
          position: absolute;
          left: 10px;
          top: 50%;
          transform: translateY(-50%);
          color: #101E40;
          font-size: 15px;
          line-height: 1;
          pointer-events: none;
          z-index: 2;
        }
        .stock-receiving-search-input {
          padding-left: 32px !important;
          padding-right: 26px !important;
          height: 34px;
        }
        .stock-receiving-date-trigger {
          height: 34px;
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
        .stock-receiving-date-trigger.active {
          border-color: #101E40;
          background-color: #F8FAFC;
        }
        .stock-receiving-date-popover {
          position: absolute;
          top: calc(100% + 6px);
          left: 0;
          z-index: 1050;
          width: 280px;
          background-color: #FFFFFF;
          border: 1px solid #E2E2E2;
          border-radius: 8px;
          box-shadow: 0 10px 25px rgba(16, 30, 64, 0.12);
          padding: 10px;
        }
        .stock-receiving-date-option {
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
        .stock-receiving-date-option:hover {
          background-color: #F1F5F9;
        }
        .stock-receiving-date-option.selected {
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
                <h4>Stock Receiving</h4>
                <h6>Verify incoming branch shipments, record partial or damaged deliveries, and report confirmed missing stock</h6>
              </div>
            </div>
          </div>

          {error && (
            <div className="alert alert-danger py-2 fs-13">
              <i className="ti ti-alert-circle me-1" /> {error}
            </div>
          )}
          {notice && (
            <div className="alert alert-success py-2 fs-13">
              <i className="ti ti-circle-check me-1" /> {notice}
            </div>
          )}

          <div className="card">
            <div className="card-header d-flex flex-wrap gap-2 align-items-center justify-content-between">
              <div className="d-flex flex-wrap gap-2 align-items-center">
                {/* Search with Dark Navy Blue Magnifying Glass Icon */}
                <div className="stock-receiving-search-wrap">
                  <i className="ti ti-search stock-receiving-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="form-control form-control-sm stock-receiving-search-input"
                    placeholder="Search Transfer # / Article Code"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Search Transfer Reference or Article Code"
                  />
                  {search && (
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 position-absolute end-0 top-50 translate-middle-y me-2 text-muted"
                      title="Clear search"
                      onClick={() => setSearch("")}
                    >
                      <i className="ti ti-x" />
                    </button>
                  )}
                </div>

                {/* Date Range Filter (Asia/Karachi Dispatch Date) */}
                <div className="position-relative" ref={dateMenuRef}>
                  <button
                    type="button"
                    className={`stock-receiving-date-trigger ${isDateFilterActive ? "active" : ""}`}
                    aria-label="Filter by Dispatch Date Range"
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
                          aria-label="Clear Date Filter"
                          className="text-muted px-1"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleClearDateFilter();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              handleClearDateFilter();
                            }
                          }}
                        >
                          <i className="ti ti-x" style={{ fontSize: "13px" }} />
                        </span>
                      )}
                      <i
                        className={`ti ti-chevron-${dateMenuOpen ? "up" : "down"} text-muted`}
                        style={{ fontSize: "13px" }}
                      />
                    </span>
                  </button>

                  {dateMenuOpen && (
                    <div className="stock-receiving-date-popover" role="dialog" aria-label="Dispatch Date Range">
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
                            className={`stock-receiving-date-option ${
                              datePreset === opt.value ? "selected" : ""
                            }`}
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
                            <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" onClick={handleClearDateFilter}>
                              Clear Date Filter
                            </button>
                            <button type="button" className="btn btn-sm btn-primary py-0 px-2" onClick={() => setDateMenuOpen(false)}>
                              Done
                            </button>
                          </div>
                        </div>
                      )}

                      {isDateFilterActive && datePreset !== "CUSTOM_RANGE" && (
                        <div className="mt-2 pt-2 border-top d-flex justify-content-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-link text-danger p-0 text-decoration-none"
                            onClick={handleClearDateFilter}
                          >
                            Clear Date Filter
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <select
                  className="form-select form-select-sm"
                  style={{ width: 165, height: 34 }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by Status"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="IN_TRANSIT">In Transit</option>
                  <option value="PARTIALLY_RECEIVED">Partially Received</option>
                  <option value="RECEIVING_DISCREPANCY">Receiving Discrepancy</option>
                  <option value="COMPLETED">Completed</option>
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: 170, height: 34 }}
                  value={fromWhFilter}
                  onChange={(e) => setFromWhFilter(e.target.value)}
                  aria-label="Filter by Source Warehouse"
                >
                  <option value="">All Source Warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: 170, height: 34 }}
                  value={toWhFilter}
                  onChange={(e) => setToWhFilter(e.target.value)}
                  aria-label="Filter by Destination Warehouse"
                >
                  <option value="">All Destination Warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadData}>
                <i className="ti ti-refresh me-1" /> Refresh
              </button>
            </div>

            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Transfer Ref</th>
                      <th>Dispatch Date</th>
                      <th>From Warehouse</th>
                      <th>To Warehouse</th>
                      <th className="text-end">Articles</th>
                      <th className="text-end">Received</th>
                      <th className="text-end">Pending</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan={9} className="text-center py-4 text-muted">Loading transfers...</td></tr>
                    ) : filteredTransfers.length === 0 ? (
                      <tr><td colSpan={9} className="text-center py-4 text-muted">No stock receiving transfers found.</td></tr>
                    ) : (
                      filteredTransfers.map((tr) => {
                        const dt = tr.dispatchedAt ? formatKarachiDateTime(tr.dispatchedAt) : null;
                        return (
                          <tr key={tr.id}>
                            <td className="fw-semibold">{tr.transferNumber}</td>
                            <td>
                              {dt ? (
                                <div className="lh-sm">
                                  <div>{dt.date}</div>
                                  {dt.time && <div className="small text-muted">{dt.time}</div>}
                                </div>
                              ) : (
                                "Draft"
                              )}
                            </td>
                            <td>{tr.fromLocationLabel || tr.fromWarehouseName}</td>
                            <td>{tr.toLocationLabel || tr.toWarehouseName}</td>
                            <td className="text-end">{tr.totalArticles}</td>
                            <td className="text-end">{tr.receivedQty}</td>
                            <td className="text-end fw-bold">{tr.pendingQty}</td>
                            <td>
                              <span className={`badge ${STATUS_BADGE[tr.status] || "bg-secondary"}`}>
                                {String(tr.status).replace(/_/g, " ")}
                              </span>
                            </td>
                            <td className="text-end">
                              <div className="d-inline-flex align-items-center gap-1">
                                {Array.isArray(tr.receipts) && tr.receipts.length > 0 && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-primary"
                                      title="View Receiving Slip"
                                      aria-label="View Receiving Slip"
                                      disabled={slipLoadingId === tr.id}
                                      onClick={() => handleOpenReceivingSlip(tr, { printImmediately: false })}
                                    >
                                      <i className="ti ti-eye" />
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-secondary"
                                      title="Print Receiving Slip"
                                      aria-label="Print Receiving Slip"
                                      disabled={slipLoadingId === tr.id}
                                      onClick={() => handleOpenReceivingSlip(tr, { printImmediately: true })}
                                    >
                                      <i className="ti ti-printer" />
                                    </button>
                                  </>
                                )}
                                {tr.status === "DRAFT" && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() => handleDispatchDraft(tr)}
                                  >
                                    Dispatch
                                  </button>
                                )}
                                {canUserReceiveTransfer(tr, currentUser) && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-success"
                                    onClick={() => openReceiveModal(tr)}
                                  >
                                    Receive
                                  </button>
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
          </div>
        </div>
        <CommonFooter />

        {/* Receive Transfer Modal */}
        {receivingTransfer && (
          <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
            <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
              <div className="modal-content">
                <div className="modal-header">
                  <h5 className="modal-title fw-bold">
                    Receive Stock — {receivingTransfer.transferNumber} ({receivingTransfer.fromLocationLabel || receivingTransfer.fromWarehouseName} → {receivingTransfer.toLocationLabel || receivingTransfer.toWarehouseName})
                  </h5>
                  <button type="button" className="btn-close" onClick={() => setReceivingTransfer(null)} />
                </div>
                <form onSubmit={handleConfirmReceive}>
                  <div className="modal-body">
                    <div className="table-responsive">
                      <table className="table table-bordered align-middle fs-13">
                        <thead className="table-light">
                          <tr>
                            <th>Sr #</th>
                            <th>Article Code</th>
                            <th>Product Name</th>
                            <th className="text-end">Dispatched</th>
                            <th className="text-end">Prev. Recv</th>
                            <th className="text-end">Pending</th>
                            <th style={{ width: 105 }}>Actual Recv</th>
                            <th style={{ width: 95 }}>Damaged</th>
                            <th style={{ width: 110 }}>Confirm Missing</th>
                            <th className="text-end">Sellable</th>
                            <th className="text-end">In-Transit</th>
                            <th>Remarks</th>
                          </tr>
                        </thead>
                        <tbody>
                          {receiveLines.map((line, idx) => {
                            const actual = Number(line.actualReceivedQty || 0);
                            const dmg = Number(line.damagedQty || 0);
                            const miss = Number(line.missingQty || 0);
                            const maxMissing = Math.max(0, line.pendingQty - actual);
                            const sellable = Math.max(0, actual - dmg);
                            const stillInTransit = Math.max(0, line.pendingQty - actual - miss);
                            return (
                              <tr key={line.transferItemId}>
                                <td>{idx + 1}</td>
                                <td className="fw-semibold">{line.articleCode || "—"}</td>
                                <td>{line.productName}</td>
                                <td className="text-end">{line.dispatchedQty}</td>
                                <td className="text-end">{line.prevReceivedQty}</td>
                                <td className="text-end fw-bold">{line.pendingQty}</td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    max={line.pendingQty}
                                    className="form-control form-control-sm"
                                    value={line.actualReceivedQty}
                                    onChange={(e) => {
                                      const next = [...receiveLines];
                                      const nextActual = Number(e.target.value || 0);
                                      const clampedMiss = Math.min(
                                        Number(next[idx].missingQty || 0),
                                        Math.max(0, line.pendingQty - nextActual)
                                      );
                                      next[idx] = {
                                        ...next[idx],
                                        actualReceivedQty: e.target.value,
                                        missingQty: clampedMiss,
                                      };
                                      setReceiveLines(next);
                                    }}
                                  />
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    max={actual}
                                    className="form-control form-control-sm"
                                    value={line.damagedQty}
                                    onChange={(e) => {
                                      const next = [...receiveLines];
                                      next[idx] = { ...next[idx], damagedQty: e.target.value };
                                      setReceiveLines(next);
                                    }}
                                  />
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    max={maxMissing}
                                    className="form-control form-control-sm"
                                    value={line.missingQty}
                                    onChange={(e) => {
                                      const next = [...receiveLines];
                                      next[idx] = { ...next[idx], missingQty: e.target.value };
                                      setReceiveLines(next);
                                    }}
                                  />
                                </td>
                                <td className="text-end text-success fw-bold">{sellable}</td>
                                <td className={`text-end fw-semibold ${stillInTransit > 0 ? "text-primary" : "text-muted"}`}>
                                  {stillInTransit}
                                </td>
                                <td>
                                  <input
                                    type="text"
                                    className="form-control form-control-sm"
                                    placeholder="Optional remarks"
                                    value={line.remarks}
                                    onChange={(e) => {
                                      const next = [...receiveLines];
                                      next[idx] = { ...next[idx], remarks: e.target.value };
                                      setReceiveLines(next);
                                    }}
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {totalConfirmedMissingInForm > 0 && (
                      <div className="alert alert-warning py-2 px-3 mt-2 mb-2 fs-13">
                        <div className="form-check mb-0">
                          <input
                            id="confirm-missing-stock-chk"
                            type="checkbox"
                            className="form-check-input"
                            checked={confirmMissing}
                            onChange={(e) => setConfirmMissing(e.target.checked)}
                          />
                          <label htmlFor="confirm-missing-stock-chk" className="form-check-label fw-medium">
                            I confirm that <strong>{totalConfirmedMissingInForm}</strong> missing unit(s)
                            are genuinely missing and should be recorded in the Missing Stock module (not added to sellable stock).
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Receiver Details Section (directly below product table and above Receiving Notes) */}
                    <div className="border rounded p-3 mt-3 mb-2 bg-light">
                      <div className="fw-semibold fs-13 text-dark mb-2">Receiver Details</div>

                      <div className="mb-1">
                        <label className="form-label fs-13 fw-medium mb-1 d-block">
                          Stock Received By <span className="text-danger">*</span>
                        </label>
                        <div className="d-flex flex-wrap align-items-center gap-4">
                          <div className="form-check mb-0">
                            <input
                              id="receiver-type-self"
                              type="radio"
                              name="stockReceiverType"
                              className="form-check-input"
                              value="SELF"
                              checked={receiverType === "SELF"}
                              onChange={() => {
                                setReceiverType("SELF");
                                setReceiverError("");
                              }}
                            />
                            <label htmlFor="receiver-type-self" className="form-check-label fs-13">
                              Self — {authenticatedUserName}
                            </label>
                          </div>

                          <div className="form-check mb-0">
                            <input
                              id="receiver-type-other"
                              type="radio"
                              name="stockReceiverType"
                              className="form-check-input"
                              value="OTHER"
                              checked={receiverType === "OTHER"}
                              onChange={() => {
                                setReceiverType("OTHER");
                                setReceiverError("");
                              }}
                            />
                            <label htmlFor="receiver-type-other" className="form-check-label fs-13">
                              Other Person
                            </label>
                          </div>
                        </div>
                      </div>

                      {receiverType === "OTHER" && (
                        <div className="row g-2 mt-2">
                          <div className="col-12 col-md-6">
                            <label htmlFor="physical-receiver-name" className="form-label fs-12 fw-medium mb-1">
                              Receiver Full Name <span className="text-danger">*</span>
                            </label>
                            <input
                              id="physical-receiver-name"
                              type="text"
                              className={`form-control form-control-sm ${receiverError ? "is-invalid" : ""}`}
                              placeholder="Enter full name of person who physically received stock"
                              maxLength={120}
                              value={physicalReceiverName}
                              onChange={(e) => {
                                setPhysicalReceiverName(e.target.value);
                                if (receiverError && e.target.value.trim()) {
                                  setReceiverError("");
                                }
                              }}
                            />
                            {receiverError && (
                              <div className="invalid-feedback d-block fs-12">{receiverError}</div>
                            )}
                          </div>
                          <div className="col-12 col-md-6">
                            <label htmlFor="physical-receiver-designation" className="form-label fs-12 fw-medium mb-1">
                              Designation / Relationship <span className="text-muted fw-normal">(Optional)</span>
                            </label>
                            <input
                              id="physical-receiver-designation"
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="e.g. Store Helper, Runner, Driver"
                              maxLength={120}
                              value={physicalReceiverDesignation}
                              onChange={(e) => setPhysicalReceiverDesignation(e.target.value)}
                            />
                          </div>
                        </div>
                      )}

                      <div className="mt-2 pt-1 border-top fs-12 text-muted">
                        Recorded By: {authenticatedUserName} ({authenticatedUserRoleLabel})
                      </div>
                    </div>

                    <div className="mt-2">
                      <label className="form-label fs-13 fw-medium">Receiving Notes</label>
                      <textarea
                        rows={2}
                        className="form-control"
                        value={receiveNotes}
                        onChange={(e) => setReceiveNotes(e.target.value)}
                        placeholder="Optional delivery verification notes"
                      />
                    </div>
                  </div>
                  <div className="modal-footer">
                    <button type="button" className="btn btn-secondary" onClick={() => setReceivingTransfer(null)}>Cancel</button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={submittingReceive || (totalConfirmedMissingInForm > 0 && !confirmMissing)}
                    >
                      {submittingReceive ? "Recording Receipt..." : "Confirm Stock Receipt"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}
        {/* Read-Only A4 Stock Receiving Slip Modal */}
        {slipModalData && (
          <StockReceivingSlipModal
            slipData={slipModalData}
            businessSettings={businessSettings}
            autoPrint={slipAutoPrint}
            onClose={() => {
              setSlipModalData(null);
              setSlipAutoPrint(false);
            }}
          />
        )}
      </div>
    </>
  );
};

export default StockReceiving;
