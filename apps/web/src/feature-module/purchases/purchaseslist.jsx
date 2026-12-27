import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import { Download } from "feather-icons-react/build/IconComponents";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import ImportPurchases from "../../core/modals/purchases/importpurchases";
import AddPurchases from "../../core/modals/purchases/addpurchases";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, isSuperAdminUser } from "../../core/utils/rbac";
import {
  exportPurchasesToPdf,
  exportPurchasesToExcel,
} from "../../core/utils/productExport";

const STATUS_LABELS = {
  RECEIVED: "Received",
  PARTIALLY_RECEIVED: "Partial",
  ORDERED: "Ordered",
  CANCELLED: "Cancelled",
};

const STATUS_BADGE = {
  RECEIVED: "bg-success",
  PARTIALLY_RECEIVED: "bg-info",
  ORDERED: "bg-warning text-dark",
  CANCELLED: "bg-secondary",
};

const PAYMENT_LABELS = {
  PAID: "Paid",
  PARTIAL: "Partially Paid",
  DUE: "Unpaid",
};

const PAYMENT_BADGE = {
  PAID: "text-success bg-success-transparent",
  PARTIAL: "text-warning bg-warning-transparent",
  DUE: "text-danger bg-danger-transparent",
};

function formatPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function mapPurchaseRow(p, idx) {
  const totalAmountNum = Number(p.totalAmount ?? 0);
  const paidAmountNum = Number(p.paidAmount ?? 0);
  const dueAmountNum = Math.max(0, Number(p.dueAmount ?? totalAmountNum - paidAmountNum));
  return {
    id: p.id,
    key: p.id || idx,
    supplierId: p.supplierId,
    supplierName: p.supplierName || "",
    warehouseId: p.warehouseId,
    warehouseName: p.warehouseName || "",
    reference: p.purchaseNumber,
    purchaseNumber: p.purchaseNumber,
    date: p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-PK") : "",
    createdAt: p.createdAt,
    status: p.status,
    statusLabel: STATUS_LABELS[p.status] || p.status,
    paymentStatus: p.paymentStatus,
    paymentStatusLabel: PAYMENT_LABELS[p.paymentStatus] || p.paymentStatus,
    subtotalNum: Number(p.subtotal ?? 0),
    taxAmountNum: Number(p.taxAmount ?? 0),
    totalAmountNum,
    paidAmountNum,
    dueAmountNum,
    grandTotal: formatPkr(totalAmountNum),
    paid: formatPkr(paidAmountNum),
    due: formatPkr(dueAmountNum),
    notes: p.notes || "",
    items: p.items || [],
    payments: p.payments || [],
  };
}

const PurchasesList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("ALL");

  // Modals state
  const [viewTarget, setViewTarget] = useState(null);
  const [payTarget, setPayTarget] = useState(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("CASH");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [paying, setPaying] = useState(false);

  const [receiveTarget, setReceiveTarget] = useState(null);
  const [receiveQtys, setReceiveQtys] = useState({});
  const [receiving, setReceiving] = useState(false);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchPurchases = useCallback(
    async ({ isRefresh = false, search = searchQuery, paymentStatus = paymentFilter } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = { limit: 200 };
        if (paymentStatus && paymentStatus !== "ALL") params.paymentStatus = paymentStatus;
        if (search && search.trim()) params.search = search.trim();

        const res = await apiClient.get("/purchases", { params });
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapPurchaseRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load purchases",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, paymentFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchPurchases({ search: searchQuery, paymentStatus: paymentFilter });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, paymentFilter, fetchPurchases]);

  const handleRefresh = useCallback(() => {
    fetchPurchases({ isRefresh: true, search: searchQuery, paymentStatus: paymentFilter });
  }, [fetchPurchases, searchQuery, paymentFilter]);

  const fetchAllMatchingForExport = async () => {
    const params = { limit: 500 };
    if (paymentFilter && paymentFilter !== "ALL") params.paymentStatus = paymentFilter;
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/purchases", { params });
    return (res.data?.data?.items || []).map(mapPurchaseRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No purchase records match the current filters to export." });
        return;
      }
      exportPurchasesToPdf(rows, { paymentStatus: paymentFilter, search: searchQuery });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, paymentFilter, searchQuery]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No purchase records match the current filters to export." });
        return;
      }
      exportPurchasesToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, paymentFilter, searchQuery]);

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/purchases/${record.id}`);
      if (res.data?.data) {
        const full = res.data.data;
        setViewTarget({
          ...record,
          ...full,
          items: full.items || record.items,
          payments: full.payments || record.payments,
        });
      }
    } catch {
      // Keep summary record if detail lookup fails
    }
  };

  const openPayModal = (record) => {
    setPayTarget(record);
    setPayAmount(String(record.dueAmountNum || ""));
    setPayMethod("CASH");
    setPayRef(record.reference);
    setPayNotes("");
  };

  const submitPayment = async (e) => {
    e.preventDefault();
    if (!payTarget || paying) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setNotice({ type: "danger", text: "Payment amount must be greater than 0." });
      return;
    }
    if (amt > payTarget.dueAmountNum + 0.01) {
      setNotice({
        type: "danger",
        text: `Payment amount (Rs ${amt}) exceeds outstanding due (Rs ${payTarget.dueAmountNum}).`,
      });
      return;
    }
    setPaying(true);
    try {
      await apiClient.post("/purchases/payments", {
        supplierId: payTarget.supplierId,
        purchaseId: payTarget.id,
        amount: amt,
        paymentMethod: payMethod,
        referenceNumber: payRef || undefined,
        notes: payNotes || undefined,
      });
      const ref = payTarget.reference;
      setPayTarget(null);
      await fetchPurchases({ isRefresh: true });
      setNotice({ type: "success", text: `Payment of ${formatPkr(amt)} recorded for ${ref}.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to record payment",
      });
    } finally {
      setPaying(false);
    }
  };

  const openReceiveModal = (record) => {
    const initial = {};
    for (const item of record.items || []) {
      const remaining = Math.max(0, Number(item.quantity) - Number(item.receivedQty || 0));
      initial[item.id] = remaining;
    }
    setReceiveQtys(initial);
    setReceiveTarget(record);
  };

  const submitReceive = async (e) => {
    e.preventDefault();
    if (!receiveTarget || receiving) return;
    const lines = (receiveTarget.items || [])
      .map((item) => ({
        purchaseItemId: item.id,
        receivedQty: Number(receiveQtys[item.id] || 0),
      }))
      .filter((l) => l.receivedQty > 0);

    if (lines.length === 0) {
      setNotice({ type: "warning", text: "Enter a positive quantity to receive." });
      return;
    }

    setReceiving(true);
    try {
      await apiClient.post(`/purchases/${receiveTarget.id}/receive`, { items: lines });
      const ref = receiveTarget.reference;
      setReceiveTarget(null);
      await fetchPurchases({ isRefresh: true });
      setNotice({ type: "success", text: `Stock received for ${ref}.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to receive stock",
      });
    } finally {
      setReceiving(false);
    }
  };

  const isSuperAdmin = isSuperAdminUser(getCurrentUser());
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ taxAmount: 0, notes: "", correctionReason: "" });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  const openEditPurchase = (record) => {
    setEditError("");
    setEditTarget(record);
    setEditForm({
      taxAmount: Number(record.taxAmount || 0),
      notes: record.notes || "",
      correctionReason: "",
    });
  };

  const handleSaveEditPurchase = async (e) => {
    e.preventDefault();
    if (!editTarget || savingEdit) return;
    const isUnreceived = ["PENDING", "ORDERED", "DRAFT"].includes(String(editTarget.status || "").toUpperCase());
    if (!isUnreceived && editForm.correctionReason.trim().length < 3) {
      setEditError("Please enter a mandatory correction reason (at least 3 characters).");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    try {
      const payload = {
        notes: editForm.notes,
        correctionReason: editForm.correctionReason.trim(),
      };
      if (isUnreceived) {
        payload.taxAmount = Number(editForm.taxAmount || 0);
      }
      const res = await apiClient.put(`/purchases/${editTarget.id}`, payload);
      setEditTarget(null);
      await fetchPurchases({ isRefresh: true });
      setNotice({ type: "success", text: res.data?.message || `Purchase ${editTarget.reference} updated.` });
    } catch (err) {
      setEditError(err?.response?.data?.message || err?.message || "Failed to update purchase.");
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmCancelOrDelete = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      const res = await apiClient.delete(`/purchases/${cancelTarget.id}`, {
        data: { reason: cancelReason || "Cancelled from Purchases list" },
      });
      const data = res.data?.data;
      const ref = cancelTarget.reference;
      setCancelTarget(null);
      setCancelReason("");
      await fetchPurchases({ isRefresh: true });
      if (data?.cancelled) {
        setNotice({
          type: "warning",
          text: `Purchase ${ref} has received stock or payments and was safely marked CANCELLED (audit history preserved).`,
        });
      } else {
        setNotice({ type: "success", text: `Unused draft purchase ${ref} deleted.` });
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to cancel/delete purchase",
      });
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  };

  const columns = [
    {
      title: "Supplier Name",
      dataIndex: "supplierName",
      sorter: (a, b) => (a.supplierName || "").localeCompare(b.supplierName || ""),
    },
    {
      title: "Reference",
      dataIndex: "reference",
      sorter: (a, b) => (a.reference || "").localeCompare(b.reference || ""),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0),
    },
    {
      title: "Status",
      dataIndex: "statusLabel",
      sorter: (a, b) => (a.statusLabel || "").localeCompare(b.statusLabel || ""),
      render: (text, record) => (
        <span className={`badge ${STATUS_BADGE[record.status] || "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "Grand Total",
      dataIndex: "grandTotal",
      sorter: (a, b) => (a.totalAmountNum || 0) - (b.totalAmountNum || 0),
    },
    {
      title: "Paid",
      dataIndex: "paid",
      sorter: (a, b) => (a.paidAmountNum || 0) - (b.paidAmountNum || 0),
    },
    {
      title: "Due",
      dataIndex: "due",
      sorter: (a, b) => (a.dueAmountNum || 0) - (b.dueAmountNum || 0),
    },
    {
      title: "Payment Status",
      dataIndex: "paymentStatusLabel",
      sorter: (a, b) => (a.paymentStatusLabel || "").localeCompare(b.paymentStatusLabel || ""),
      render: (text, record) => (
        <span
          className={`p-1 pe-2 rounded-1 fs-10 ${
            PAYMENT_BADGE[record.paymentStatus] || "text-danger bg-danger-transparent"
          }`}
        >
          <i className="ti ti-point-filled me-1 fs-11" /> {text}
        </span>
      ),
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
              title="View Purchase"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            {(record.status === "ORDERED" || record.status === "PARTIALLY_RECEIVED") && (
              <Link
                className="me-2 p-2 text-primary"
                to="#"
                title="Receive Stock"
                onClick={(e) => {
                  e.preventDefault();
                  openReceiveModal(record);
                }}
              >
                <i className="ti ti-package-import" />
              </Link>
            )}
            {record.status !== "CANCELLED" && record.dueAmountNum > 0 && (
              <Link
                className="me-2 p-2 text-success"
                to="#"
                title="Record Payment"
                onClick={(e) => {
                  e.preventDefault();
                  openPayModal(record);
                }}
              >
                <i className="ti ti-cash" />
              </Link>
            )}
            {isSuperAdmin && (
              <Link
                className="me-2 p-2 text-primary"
                to="#"
                title="Edit Purchase (Super Admin)"
                aria-label="Edit Purchase"
                onClick={(e) => {
                  e.preventDefault();
                  openEditPurchase(record);
                }}
              >
                <i className="ti ti-edit" aria-hidden="true" />
              </Link>
            )}
            {isSuperAdmin && record.status !== "CANCELLED" && (
              <Link
                className="p-2 text-danger"
                to="#"
                title="Cancel / Delete (Super Admin)"
                aria-label="Delete Purchase"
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
                <h4>Purchase</h4>
                <h6>Manage Your purchase</h6>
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
                data-bs-target="#add-units"
              >
                <i className="ti ti-circle-plus me-1" />
                Add Purchase
              </Link>
            </div>
            <div className="page-btn import">
              <Link
                to="#"
                className="btn btn-secondary color"
                data-bs-toggle="modal"
                data-bs-target="#view-notes"
              >
                <Download className="me-2" />
                Import Purchase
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
                    placeholder="Search reference, supplier, or SKU..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                <div className="dropdown">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {paymentFilter === "ALL"
                      ? "Payment Status"
                      : `Payment: ${PAYMENT_LABELS[paymentFilter] || paymentFilter}`}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    <li>
                      <Link
                        to="#"
                        className="dropdown-item rounded-1"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentFilter("ALL");
                        }}
                      >
                        All
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="#"
                        className="dropdown-item rounded-1"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentFilter("PAID");
                        }}
                      >
                        Paid
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="#"
                        className="dropdown-item rounded-1"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentFilter("PARTIAL");
                        }}
                      >
                        Partially Paid
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="#"
                        className="dropdown-item rounded-1"
                        onClick={(e) => {
                          e.preventDefault();
                          setPaymentFilter("DUE");
                        }}
                      >
                        Unpaid
                      </Link>
                    </li>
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

      <AddPurchases
        onSuccess={(msg) => {
          fetchPurchases({ isRefresh: true });
          if (msg) setNotice({ type: "success", text: msg });
        }}
      />
      <ImportPurchases
        onSuccess={(msg) => {
          fetchPurchases({ isRefresh: true });
          if (msg) setNotice({ type: "success", text: msg });
        }}
      />

      {/* ── View Purchase Modal ── */}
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
                <h5 className="modal-title">Purchase Details — {viewTarget.reference || viewTarget.purchaseNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <div className="row mb-3 small">
                  <div className="col-md-4"><strong>Supplier:</strong> {viewTarget.supplierName || viewTarget.supplier?.name}</div>
                  <div className="col-md-4"><strong>Warehouse:</strong> {viewTarget.warehouseName || viewTarget.warehouse?.name}</div>
                  <div className="col-md-4"><strong>Date:</strong> {viewTarget.date || new Date(viewTarget.createdAt).toLocaleDateString("en-PK")}</div>
                  <div className="col-md-4 mt-2"><strong>Purchase Status:</strong> {STATUS_LABELS[viewTarget.status] || viewTarget.status}</div>
                  <div className="col-md-4 mt-2"><strong>Payment Status:</strong> {PAYMENT_LABELS[viewTarget.paymentStatus] || viewTarget.paymentStatus}</div>
                </div>
                <table className="table table-sm table-bordered">
                  <thead className="table-light">
                    <tr>
                      <th>Product</th>
                      <th>Variant</th>
                      <th className="text-end">Ordered</th>
                      <th className="text-end">Received</th>
                      <th className="text-end">Unit Cost</th>
                      <th className="text-end">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(viewTarget.items || []).map((it) => (
                      <tr key={it.id}>
                        <td>{it.productName}</td>
                        <td>{[it.size, it.color, it.variantSku].filter(Boolean).join(" / ") || "Standard"}</td>
                        <td className="text-end">{it.quantity}</td>
                        <td className="text-end">{it.receivedQty}</td>
                        <td className="text-end">{formatPkr(it.unitCost)}</td>
                        <td className="text-end">{formatPkr(it.totalCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="text-end">
                  <span className="me-3">Grand Total: <strong>{formatPkr(viewTarget.totalAmountNum ?? viewTarget.totalAmount)}</strong></span>
                  <span className="me-3 text-success">Paid: <strong>{formatPkr(viewTarget.paidAmountNum ?? viewTarget.paidAmount)}</strong></span>
                  <span className="text-danger">Due: <strong>{formatPkr(viewTarget.dueAmountNum ?? viewTarget.dueAmount)}</strong></span>
                </div>
                {viewTarget.payments?.length > 0 && (
                  <div className="mt-3">
                    <h6>Payment History</h6>
                    <ul className="list-group list-group-flush small">
                      {viewTarget.payments.map((pay) => (
                        <li key={pay.id} className="list-group-item d-flex justify-content-between px-0">
                          <span>{pay.paymentNumber} ({pay.paymentMethod}) — {new Date(pay.createdAt).toLocaleDateString("en-PK")}</span>
                          <strong>{formatPkr(pay.amount)}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewTarget(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Record Payment Modal ── */}
      {payTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Record Payment — {payTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setPayTarget(null)} />
              </div>
              <form onSubmit={submitPayment}>
                <div className="modal-body">
                  <p className="small text-muted">
                    Outstanding Due: <strong>{formatPkr(payTarget.dueAmountNum)}</strong>
                  </p>
                  <div className="mb-3">
                    <label className="form-label">Amount (Rs)</label>
                    <input
                      type="number"
                      min="0.01"
                      max={payTarget.dueAmountNum}
                      step="0.01"
                      className="form-control"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Payment Method</label>
                    <select className="form-select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                      <option value="CASH">Cash</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CHEQUE">Cheque</option>
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Reference Number</label>
                    <input type="text" className="form-control" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Notes</label>
                    <input type="text" className="form-control" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPayTarget(null)} disabled={paying}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={paying}>
                    {paying ? "Saving…" : "Record Payment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Receive Stock Modal ── */}
      {receiveTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Receive Stock — {receiveTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setReceiveTarget(null)} />
              </div>
              <form onSubmit={submitReceive}>
                <div className="modal-body">
                  <table className="table table-sm table-bordered">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Remaining</th>
                        <th>Receive Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(receiveTarget.items || []).map((item) => {
                        const remaining = Math.max(0, Number(item.quantity) - Number(item.receivedQty || 0));
                        return (
                          <tr key={item.id}>
                            <td>{item.productName}</td>
                            <td>{remaining}</td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                max={remaining}
                                step="0.01"
                                className="form-control form-control-sm"
                                value={receiveQtys[item.id] ?? 0}
                                onChange={(e) =>
                                  setReceiveQtys({ ...receiveQtys, [item.id]: e.target.value })
                                }
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReceiveTarget(null)} disabled={receiving}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={receiving}>
                    {receiving ? "Receiving…" : "Confirm Receipt"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Safe Cancel / Delete Confirmation Modal ── */}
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
                  Cancel / Delete Purchase
                </h5>
                <button type="button" className="btn-close" onClick={() => setCancelTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Confirm action for purchase <strong>{cancelTarget.reference}</strong> ({cancelTarget.grandTotal}):
                </p>
                <p className="text-muted small">
                  Unused draft orders (no received stock or payments) will be deleted. Finalized purchases with received stock or payments will be safely marked <strong>CANCELLED</strong> while preserving financial and stock audit history.
                </p>
                <label className="form-label small">Reason</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Optional cancellation reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelTarget(null)} disabled={cancelling}>Close</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={confirmCancelOrDelete} disabled={cancelling}>
                  {cancelling ? "Processing…" : "Confirm"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Exclusive Edit Purchase Modal */}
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
                  <h5 className="modal-title fw-bold mb-0">Edit Purchase — {editTarget.reference}</h5>
                  <small className="text-muted">Super Admin audited purchase correction</small>
                </div>
                <button type="button" className="btn-close" disabled={savingEdit} onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleSaveEditPurchase}>
                <div className="modal-body small">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row g-2 border rounded p-3 bg-light mb-3">
                    <div className="col-md-4"><strong>Reference:</strong><div>{editTarget.reference}</div></div>
                    <div className="col-md-4"><strong>Supplier:</strong><div>{editTarget.supplierName}</div></div>
                    <div className="col-md-4"><strong>Date:</strong><div>{editTarget.date}</div></div>
                    <div className="col-md-4"><strong>Status:</strong><div>{editTarget.statusLabel}</div></div>
                    <div className="col-md-4"><strong>Payment Status:</strong><div>{editTarget.paymentStatusLabel}</div></div>
                    <div className="col-md-4"><strong>Grand Total / Paid / Due:</strong><div>{editTarget.grandTotal} / {editTarget.paid} / {editTarget.due}</div></div>
                  </div>

                  {!["PENDING", "ORDERED", "DRAFT"].includes(String(editTarget.status || "").toUpperCase()) && (
                    <div className="alert alert-warning py-2 mb-3">
                      This purchase is <strong>{editTarget.statusLabel}</strong>. Received quantities and financial totals are locked to protect warehouse stock and supplier ledgers. You may update audited notes below, or use <strong>Purchase Return</strong> / <strong>Cancel</strong> to adjust stock.
                    </div>
                  )}

                  {["PENDING", "ORDERED", "DRAFT"].includes(String(editTarget.status || "").toUpperCase()) && (
                    <div className="mb-3">
                      <label className="form-label fw-semibold">Tax Amount (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control form-control-sm"
                        value={editForm.taxAmount}
                        onChange={(e) => setEditForm((p) => ({ ...p, taxAmount: e.target.value }))}
                      />
                    </div>
                  )}

                  <div className="mb-3">
                    <label className="form-label fw-semibold">Notes / Remarks</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      value={editForm.notes}
                      onChange={(e) => setEditForm((p) => ({ ...p, notes: e.target.value }))}
                    />
                  </div>

                  <div className="mb-0">
                    <label className="form-label fw-semibold">
                      Correction Reason {!["PENDING", "ORDERED", "DRAFT"].includes(String(editTarget.status || "").toUpperCase()) && <span className="text-danger">*</span>}
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required={!["PENDING", "ORDERED", "DRAFT"].includes(String(editTarget.status || "").toUpperCase())}
                      minLength={3}
                      placeholder="Enter audit reason for editing this purchase..."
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

export default PurchasesList;
