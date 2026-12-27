import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import AddPurchaseReturn from "../../core/modals/purchases/addpurchasereturn";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, isSuperAdminUser } from "../../core/utils/rbac";
import {
  exportPurchaseReturnsToPdf,
  exportPurchaseReturnsToExcel,
} from "../../core/utils/productExport";

const STATUS_OPTIONS = [
  { key: "ALL", label: "All Statuses" },
  { key: "COMPLETED", label: "Completed" },
  { key: "CANCELLED", label: "Cancelled" },
];

const SORT_OPTIONS = [
  { key: "last7days", label: "Last 7 Days", dateFilter: "last7days", sortBy: "newest" },
  { key: "lastMonth", label: "Last Month", dateFilter: "lastMonth", sortBy: "newest" },
  { key: "recentlyAdded", label: "Recently Added", dateFilter: "all", sortBy: "newest" },
  { key: "asc", label: "Oldest First", dateFilter: "all", sortBy: "asc" },
  { key: "desc", label: "Newest First", dateFilter: "all", sortBy: "desc" },
];

function formatPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function mapReturnRow(r, idx) {
  const refundNum = Number(r.refundAmount ?? 0);
  const creditedNum = r.status === "CANCELLED" ? 0 : refundNum;
  return {
    id: r.id,
    key: r.id || idx,
    img: r.image || "/assets/img/products/no-product-image.svg",
    date: r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-PK") : "",
    createdAt: r.createdAt,
    supplier: r.supplierName || "",
    supplierName: r.supplierName || "",
    warehouseName: r.warehouseName || "",
    reference: r.returnNumber,
    returnNumber: r.returnNumber,
    purchaseNumber: r.purchaseNumber || "—",
    status: r.status || "COMPLETED",
    refundAmountNum: refundNum,
    creditedAmountNum: creditedNum,
    grandTotal: formatPkr(refundNum),
    paid: formatPkr(creditedNum),
    due: formatPkr(0),
    paymentStatus: r.paymentStatus || (r.status === "CANCELLED" ? "Cancelled" : "Credited"),
    totalQty: Number(r.totalQty ?? 0),
    productSummary: r.productSummary || "—",
    reason: r.reason || "",
    items: r.items || [],
  };
}

const PurchaseReturns = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedSort, setSelectedSort] = useState(SORT_OPTIONS[0]); // Last 7 Days

  const [viewTarget, setViewTarget] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchReturns = useCallback(
    async ({
      isRefresh = false,
      search = searchQuery,
      status = statusFilter,
      sortOpt = selectedSort,
    } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = {
          dateFilter: sortOpt.dateFilter,
          sortBy: sortOpt.sortBy,
          limit: 200,
        };
        if (status && status !== "ALL") params.status = status;
        if (search && search.trim()) params.search = search.trim();

        const res = await apiClient.get("/purchases/returns", { params });
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapReturnRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load purchase returns",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, statusFilter, selectedSort]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchReturns({ search: searchQuery, status: statusFilter, sortOpt: selectedSort });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, statusFilter, selectedSort, fetchReturns]);

  const handleRefresh = useCallback(() => {
    fetchReturns({
      isRefresh: true,
      search: searchQuery,
      status: statusFilter,
      sortOpt: selectedSort,
    });
  }, [fetchReturns, searchQuery, statusFilter, selectedSort]);

  const fetchAllMatchingForExport = async () => {
    const params = {
      dateFilter: selectedSort.dateFilter,
      sortBy: selectedSort.sortBy,
      limit: 500,
    };
    if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/purchases/returns", { params });
    return (res.data?.data?.items || []).map(mapReturnRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({
          type: "warning",
          text: "No purchase return records match the current filters to export.",
        });
        return;
      }
      exportPurchaseReturnsToPdf(rows, {
        status: statusFilter,
        dateLabel: selectedSort.label,
        search: searchQuery,
      });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, statusFilter, selectedSort, searchQuery]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({
          type: "warning",
          text: "No purchase return records match the current filters to export.",
        });
        return;
      }
      exportPurchaseReturnsToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, statusFilter, selectedSort, searchQuery]);

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/purchases/returns/${record.id}`);
      if (res.data?.data) {
        setViewTarget({ ...record, ...res.data.data });
      }
    } catch {
      // Keep summary record
    }
  };

  const isSuperAdmin = isSuperAdminUser(getCurrentUser());
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ reason: "", correctionReason: "" });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  const openEditReturn = (record) => {
    setEditError("");
    setEditTarget(record);
    setEditForm({
      reason: record.reason || "",
      correctionReason: "",
    });
  };

  const handleSaveEditReturn = async (e) => {
    e.preventDefault();
    if (!editTarget || savingEdit) return;
    if (editForm.correctionReason.trim().length < 3) {
      setEditError("Please enter a mandatory correction reason (at least 3 characters).");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    try {
      const res = await apiClient.put(`/purchases/returns/${editTarget.id}`, {
        reason: editForm.reason,
        correctionReason: editForm.correctionReason.trim(),
      });
      setEditTarget(null);
      await fetchReturns({ isRefresh: true });
      setNotice({ type: "success", text: res.data?.message || `Purchase return ${editTarget.reference} updated.` });
    } catch (err) {
      setEditError(err?.response?.data?.message || err?.message || "Failed to update purchase return.");
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmCancelReturn = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      const res = await apiClient.delete(`/purchases/returns/${cancelTarget.id}`, {
        data: { reason: cancelReason || "Cancelled from Purchase Returns list" },
      });
      const data = res.data?.data;
      const ref = cancelTarget.reference;
      setCancelTarget(null);
      setCancelReason("");
      await fetchReturns({ isRefresh: true });
      if (data?.cancelled) {
        setNotice({
          type: "warning",
          text: `Purchase return ${ref} was safely marked CANCELLED (audit & stock history preserved).`,
        });
      } else {
        setNotice({ type: "success", text: `Unused draft purchase return ${ref} deleted.` });
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to cancel purchase return",
      });
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  };

  const columns = [
    {
      title: "Product Image",
      dataIndex: "img",
      render: (text) => (
        <Link to="#" className="avatar avatar-md me-2" onClick={(e) => e.preventDefault()}>
          <img src={text} alt="product" />
        </Link>
      ),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0),
    },
    {
      title: "Supplier Name",
      dataIndex: "supplier",
      sorter: (a, b) => (a.supplier || "").localeCompare(b.supplier || ""),
    },
    {
      title: "Reference",
      dataIndex: "reference",
      sorter: (a, b) => (a.reference || "").localeCompare(b.reference || ""),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`badge badge-xs ${
            text === "COMPLETED" ? "bg-success" : "bg-secondary"
          }`}
        >
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "Total",
      dataIndex: "grandTotal",
      sorter: (a, b) => (a.refundAmountNum || 0) - (b.refundAmountNum || 0),
    },
    {
      title: "Credited",
      dataIndex: "paid",
      sorter: (a, b) => (a.creditedAmountNum || 0) - (b.creditedAmountNum || 0),
    },
    {
      title: "Due",
      dataIndex: "due",
      sorter: () => 0,
    },
    {
      title: "Payment Status",
      dataIndex: "paymentStatus",
      render: (text) => (
        <span
          className={`p-1 pe-2 rounded-1 fs-10 ${
            text === "Credited"
              ? "text-success bg-success-transparent"
              : "text-secondary bg-secondary-transparent"
          }`}
        >
          <i className="ti ti-point-filled me-1 fs-11" /> {text}
        </span>
      ),
      sorter: (a, b) => (a.paymentStatus || "").localeCompare(b.paymentStatus || ""),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to="#"
              title="View Return"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            {isSuperAdmin && (
              <Link
                className="me-2 p-2 text-primary"
                to="#"
                title="Edit Purchase Return (Super Admin)"
                aria-label="Edit Purchase Return"
                onClick={(e) => {
                  e.preventDefault();
                  openEditReturn(record);
                }}
              >
                <i className="ti ti-edit" aria-hidden="true" />
              </Link>
            )}
            {isSuperAdmin && record.status !== "CANCELLED" && (
              <Link
                className="p-2 text-danger"
                to="#"
                title="Cancel Return (Super Admin)"
                aria-label="Delete Purchase Return"
                onClick={(e) => {
                  e.preventDefault();
                  setCancelTarget(record);
                  setCancelReason("");
                }}
              >
                <i className="ti ti-trash" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Purchase Return List</h4>
                <h6>Manage Your Returns</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <Link
                to="#"
                className="btn btn-primary"
                data-bs-toggle="modal"
                data-bs-target="#add-sales-new"
              >
                <i className="ti ti-circle-plus me-1" />
                Add Purchase Return
              </Link>
            </div>
          </div>

          {notice && (
            <div className={`alert alert-${notice.type} alert-dismissible fade show`} role="alert">
              {notice.text}
              <button
                type="button"
                className="btn-close"
                onClick={() => setNotice(null)}
                aria-label="Close"
              />
            </div>
          )}

          {exporting && (
            <div className="text-center py-2">
              <span className="spinner-border spinner-border-sm text-primary me-2" />
              <span className="text-muted">Preparing export…</span>
            </div>
          )}

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="search-set">
                <div className="search-input">
                  <a href="#" className="btn btn-searchset" onClick={(e) => e.preventDefault()}>
                    <i className="ti ti-search fs-14 feather-search" />
                  </a>
                  <input
                    type="search"
                    className="form-control form-control-sm"
                    placeholder="Search return ref, purchase ref, supplier, or SKU..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                <div className="dropdown me-2">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label || "Status"}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    {STATUS_OPTIONS.map((opt) => (
                      <li key={opt.key}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${statusFilter === opt.key ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setStatusFilter(opt.key);
                          }}
                        >
                          {opt.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="dropdown">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    Sort By : {selectedSort.label}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    {SORT_OPTIONS.map((opt) => (
                      <li key={opt.key}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${selectedSort.key === opt.key ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setSelectedSort(opt);
                          }}
                        >
                          {opt.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="card-body">
              <div className="table-responsive">
                {loading ? (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" />
                  </div>
                ) : (
                  <Table columns={columns} dataSource={dataSource} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      <AddPurchaseReturn
        onSuccess={(msg) => {
          fetchReturns({ isRefresh: true });
          if (msg) setNotice({ type: "success", text: msg });
        }}
      />

      {/* ── View Purchase Return Modal ── */}
      {viewTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">
                  Purchase Return — {viewTarget.reference || viewTarget.returnNumber}
                </h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <div className="row mb-3 small">
                  <div className="col-md-4"><strong>Original Purchase:</strong> {viewTarget.purchaseNumber || "—"}</div>
                  <div className="col-md-4"><strong>Supplier:</strong> {viewTarget.supplierName || viewTarget.supplier}</div>
                  <div className="col-md-4"><strong>Warehouse:</strong> {viewTarget.warehouseName}</div>
                  <div className="col-md-4 mt-2"><strong>Date:</strong> {viewTarget.date}</div>
                  <div className="col-md-4 mt-2"><strong>Return Status:</strong> {viewTarget.status}</div>
                  <div className="col-md-4 mt-2"><strong>Accounting:</strong> {viewTarget.paymentStatus}</div>
                </div>
                <table className="table table-sm table-bordered">
                  <thead className="table-light">
                    <tr>
                      <th>Product</th>
                      <th>Variant / SKU</th>
                      <th className="text-end">Qty</th>
                      <th className="text-end">Unit Cost</th>
                      <th className="text-end">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(viewTarget.items || []).map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td>{it.productName}</td>
                        <td>{[it.size, it.color, it.variantSku || it.productSku].filter(Boolean).join(" / ") || "Standard"}</td>
                        <td className="text-end">{it.quantity}</td>
                        <td className="text-end">{formatPkr(it.unitCost)}</td>
                        <td className="text-end">{formatPkr(it.totalAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {viewTarget.reason && (
                  <p className="small text-muted mb-2">
                    <strong>Reason:</strong> {viewTarget.reason}
                  </p>
                )}
                <div className="text-end">
                  <span className="me-3">Total Return: <strong>{formatPkr(viewTarget.refundAmountNum ?? viewTarget.refundAmount)}</strong></span>
                  <span className="text-success">Supplier Credit: <strong>{formatPkr(viewTarget.creditedAmountNum ?? 0)}</strong></span>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-primary btn-sm me-2" onClick={() => window.print()}>
                  <i className="ti ti-printer me-1" /> Print
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewTarget(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Safe Cancel Return Modal ── */}
      {cancelTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title text-danger">
                  <i className="ti ti-alert-triangle me-1" />
                  Cancel Purchase Return
                </h5>
                <button type="button" className="btn-close" onClick={() => setCancelTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Confirm cancellation for purchase return <strong>{cancelTarget.reference}</strong> ({cancelTarget.grandTotal}):
                </p>
                <p className="text-muted small">
                  Completed purchase returns are financial &amp; inventory audit records and will be safely marked <strong>CANCELLED</strong> without silently altering stock or closed cash registers.
                </p>
                <label className="form-label small">Cancellation Reason</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Optional reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                  Close
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={confirmCancelReturn} disabled={cancelling}>
                  {cancelling ? "Processing…" : "Confirm Cancel"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Exclusive Edit Purchase Return Modal */}
      {isSuperAdmin && editTarget && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold mb-0">Edit Purchase Return — {editTarget.reference}</h5>
                  <small className="text-muted">Super Admin audited purchase return correction</small>
                </div>
                <button type="button" className="btn-close" disabled={savingEdit} onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleSaveEditReturn}>
                <div className="modal-body small">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row g-2 border rounded p-3 bg-light mb-3">
                    <div className="col-md-4"><strong>Reference:</strong><div>{editTarget.reference}</div></div>
                    <div className="col-md-4"><strong>Supplier:</strong><div>{editTarget.supplier}</div></div>
                    <div className="col-md-4"><strong>Date:</strong><div>{editTarget.date}</div></div>
                    <div className="col-md-4"><strong>Status:</strong><div>{editTarget.status}</div></div>
                    <div className="col-md-4"><strong>Payment Status:</strong><div>{editTarget.paymentStatus}</div></div>
                    <div className="col-md-4"><strong>Total / Credited / Due:</strong><div>{editTarget.grandTotal} / {editTarget.paid} / {editTarget.due}</div></div>
                  </div>

                  {editTarget.status === "COMPLETED" && (
                    <div className="alert alert-warning py-2 mb-3">
                      This purchase return is already <strong>COMPLETED</strong> and credited. Returned quantities and supplier credit amounts are protected so physically returned stock is never restored without a valid transaction. Update audited return remarks below, or cancel and create a replacement return.
                    </div>
                  )}

                  <div className="mb-3">
                    <label className="form-label fw-semibold">Return Reason / Notes</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      value={editForm.reason}
                      onChange={(e) => setEditForm((p) => ({ ...p, reason: e.target.value }))}
                    />
                  </div>

                  <div className="mb-0">
                    <label className="form-label fw-semibold">
                      Correction Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required
                      minLength={3}
                      placeholder="Enter mandatory audit reason..."
                      value={editForm.correctionReason}
                      onChange={(e) => setEditForm((p) => ({ ...p, correctionReason: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={savingEdit} onClick={() => setEditTarget(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PurchaseReturns;
