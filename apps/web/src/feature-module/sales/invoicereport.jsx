import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { all_routes } from "../../Router/all_routes";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import { canDeleteOrVoidSales, getCurrentUser } from "../../core/utils/rbac";
import {
  exportInvoicesToExcel,
  exportInvoicesToPdf,
  exportSingleInvoicePdf,
} from "../../core/utils/productExport";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";
import { getCashierName } from "../../core/utils/receiptHelpers";

const formatPkr = (val) =>
  `Rs ${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const mapPaymentStatus = (ps) => {
  const s = String(ps || "PAID").toUpperCase();
  if (s === "PAID") return "Paid";
  if (s === "PARTIAL") return "Partial";
  return "Unpaid";
};

const mapLifecycleStatus = (st) => {
  const s = String(st || "COMPLETED").toUpperCase();
  if (s === "COMPLETED") return "Completed";
  if (s === "PENDING") return "Pending";
  if (s === "VOIDED") return "Voided";
  if (s === "CANCELLED") return "Cancelled";
  return st;
};

const Invoice = () => {
  const route = all_routes;
  const [data, setData] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // Filters & search
  const [searchTerm, setSearchTerm] = useState("");
  const [customerFilter, setCustomerFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [saleStatusFilter, setSaleStatusFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");

  // Modals
  const [receiptSale, setReceiptSale] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState("");
  const voidingRef = useRef(false);
  const canVoidSale = canDeleteOrVoidSales(getCurrentUser());

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const fetchInvoices = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const [salesRes, custRes, settingsRes] = await Promise.all([
        apiClient.get("/sales", { params: { limit: 200 } }),
        apiClient.get("/customers", { params: { limit: 200 } }).catch(() => ({ data: { data: [] } })),
        apiClient.get("/settings").catch(() => ({ data: { data: null } })),
      ]);

      const rawCustomers = Array.isArray(custRes.data?.data)
        ? custRes.data.data
        : custRes.data?.data?.items || [];
      setCustomers(rawCustomers);

      const loadedSettings = settingsRes.data?.success ? settingsRes.data.data : null;
      if (loadedSettings) setSettings(loadedSettings);

      const dueDays = Number(loadedSettings?.invoice?.dueDays ?? 0);
      const salesArr = Array.isArray(salesRes.data?.data) ? salesRes.data.data : [];

      setData(
        salesArr.map((s) => {
          const totalNum = Number(s.totalAmount || 0);
          const paidNum = Number(s.paidAmount || 0);
          const dueNum = Number(s.dueAmount ?? Math.max(0, totalNum - paidNum));
          const created = s.createdAt ? new Date(s.createdAt) : null;
          const due = created
            ? new Date(created.getTime() + dueDays * 24 * 60 * 60 * 1000)
            : null;
          const rawStatus = String(s.status || "COMPLETED").toUpperCase();
          const rawPaymentStatus = String(s.paymentStatus || "PAID").toUpperCase();

          return {
            id: s.id,
            key: s.id,
            invoiceno: s.invoiceNumber,
            customerId: s.customerId || "WALK_IN",
            customer: s.customer?.name || "Walk-in Customer",
            channel: s.channel || "POS",
            createdAt: s.createdAt,
            invoiceDate: created ? created.toLocaleDateString("en-PK") : "—",
            duedate: due ? due.toLocaleDateString("en-PK") : "—",
            totalNum,
            paidNum,
            dueNum,
            amount: formatPkr(totalNum),
            paid: formatPkr(paidNum),
            amountdue: formatPkr(dueNum),
            rawPaymentStatus,
            status: mapPaymentStatus(rawPaymentStatus),
            rawStatus,
            lifecycleStatus: mapLifecycleStatus(rawStatus),
            biller: getCashierName(s) || "—",
            hasReturns: Array.isArray(s.returns) && s.returns.length > 0,
            shiftClosed: s.registerSession?.status === "CLOSED",
            rawSale: s,
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load invoices."));
      if (!silent) {
        setData([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchInvoices();
  }, [fetchInvoices]);

  const filteredData = (() => {
    const now = Date.now();
    const list = data.filter((row) => {
      const q = searchTerm.trim().toLowerCase();
      if (q) {
        const matches =
          (row.invoiceno || "").toLowerCase().includes(q) ||
          (row.customer || "").toLowerCase().includes(q) ||
          (row.biller || "").toLowerCase().includes(q) ||
          (row.channel || "").toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (customerFilter !== "ALL" && row.customerId !== customerFilter) return false;
      if (paymentFilter !== "ALL" && row.rawPaymentStatus !== paymentFilter) return false;
      if (saleStatusFilter !== "ALL" && row.rawStatus !== saleStatusFilter) return false;

      if (dateFilter === "LAST_7_DAYS") {
        if (now - new Date(row.createdAt || 0).getTime() > 7 * 24 * 60 * 60 * 1000) return false;
      } else if (dateFilter === "LAST_30_DAYS") {
        if (now - new Date(row.createdAt || 0).getTime() > 30 * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });

    if (dateFilter === "OLDEST") {
      return [...list].sort(
        (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
      );
    }
    return [...list].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  })();

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    customerFilter !== "ALL" ||
    paymentFilter !== "ALL" ||
    saleStatusFilter !== "ALL" ||
    dateFilter !== "ALL";

  const resetFilters = () => {
    setSearchTerm("");
    setCustomerFilter("ALL");
    setPaymentFilter("ALL");
    setSaleStatusFilter("ALL");
    setDateFilter("ALL");
  };

  const handleRefresh = () => {
    fetchInvoices({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching invoices available to export to PDF.");
      return;
    }
    try {
      const custLabel =
        customerFilter === "ALL"
          ? "ALL"
          : customerFilter === "WALK_IN"
            ? "Walk-in Customer"
            : customers.find((c) => c.id === customerFilter)?.name || customerFilter;
      exportInvoicesToPdf(filteredData, {
        search: searchTerm.trim(),
        customer: custLabel,
        paymentStatus: paymentFilter,
        saleStatus: saleStatusFilter,
        range: dateFilter,
      });
      showNotice("success", `Exported ${filteredData.length} invoice(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching invoices available to export to Excel.");
      return;
    }
    try {
      exportInvoicesToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} invoice(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const handleConfirmVoid = async (e) => {
    e.preventDefault();
    if (!voidTarget || voidingRef.current || voiding) return;
    if (!voidReason.trim() || voidReason.trim().length < 3) {
      setVoidError("Please enter a clear cancellation reason (at least 3 characters).");
      return;
    }
    voidingRef.current = true;
    setVoiding(true);
    setVoidError("");
    try {
      const res = await apiClient.post(`/sales/${voidTarget.id}/void`, {
        reason: voidReason.trim(),
      });
      setVoidTarget(null);
      setVoidReason("");
      showNotice("success", res.data?.message || "Invoice voided safely.");
      await fetchInvoices({ silent: true });
    } catch (err) {
      setVoidError(extractApiError(err, "Failed to void invoice."));
    } finally {
      voidingRef.current = false;
      setVoiding(false);
    }
  };

  const columns = [
    {
      title: "Invoice No",
      dataIndex: "invoiceno",
      sorter: (a, b) => a.invoiceno.localeCompare(b.invoiceno),
      render: (text, record) => (
        <div>
          <Link
            to={`${route.invoicedetails}?id=${encodeURIComponent(record.id)}`}
            className="fw-medium text-primary"
          >
            {text}
          </Link>
          <div className="small text-muted">{record.channel}</div>
        </div>
      ),
    },
    {
      title: "Customer",
      dataIndex: "customer",
      sorter: (a, b) => a.customer.localeCompare(b.customer),
      render: (text) => (
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-circle bg-light border d-inline-flex align-items-center justify-content-center text-muted"
            style={{ width: 28, height: 28 }}
          >
            <i className="ti ti-user fs-13" />
          </span>
          <span>{text}</span>
        </div>
      ),
    },
    {
      title: "Due Date",
      dataIndex: "duedate",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      sorter: (a, b) => a.totalNum - b.totalNum,
    },
    {
      title: "Paid",
      dataIndex: "paid",
      sorter: (a, b) => a.paidNum - b.paidNum,
    },
    {
      title: "Amount Due",
      dataIndex: "amountdue",
      sorter: (a, b) => a.dueNum - b.dueNum,
    },
    {
      title: "Payment Status",
      dataIndex: "status",
      sorter: (a, b) => a.status.localeCompare(b.status),
      render: (text, record) => {
        const payCls =
          text === "Paid"
            ? "badge-soft-success"
            : text === "Partial"
              ? "badge-soft-warning"
              : "badge-soft-danger";
        return (
          <div className="d-flex flex-column gap-1">
            <span className={`badge ${payCls} badge-xs shadow-none`}>
              <i className="ti ti-point-filled me-1"></i>
              {text}
            </span>
            {record.rawStatus !== "COMPLETED" && (
              <span className="badge bg-secondary fw-normal" style={{ fontSize: 10 }}>
                {record.lifecycleStatus}
              </span>
            )}
          </div>
        );
      },
    },
    {
      title: "",
      dataIndex: "action",
      key: "action",
      render: (_, record) => {
        const canVoid =
          record.rawStatus !== "VOIDED" &&
          record.rawStatus !== "CANCELLED" &&
          !record.hasReturns &&
          !record.shiftClosed;
        const voidTooltip =
          record.rawStatus === "VOIDED" || record.rawStatus === "CANCELLED"
            ? "Invoice already voided/cancelled"
            : record.hasReturns
              ? "Has linked returns — use Sales Return"
              : record.shiftClosed
                ? "Cash register shift closed — use Sales Return"
                : "Void / Cancel Invoice";

        return (
          <div className="edit-delete-action d-flex align-items-center justify-content-center gap-1">
            <Link
              className="p-2 d-flex align-items-center justify-content-center border rounded text-primary"
              to={`${route.invoicedetails}?id=${encodeURIComponent(record.id)}`}
              title="View Invoice"
            >
              <i className="ti ti-eye fs-15" />
            </Link>
            <button
              type="button"
              className="btn btn-link p-2 d-flex align-items-center justify-content-center border rounded text-dark bg-transparent"
              title="Download Invoice PDF"
              onClick={() => exportSingleInvoicePdf(record.rawSale, settings)}
            >
              <i className="ti ti-download fs-15" />
            </button>
            <button
              type="button"
              className="btn btn-link p-2 d-flex align-items-center justify-content-center border rounded text-secondary bg-transparent"
              title="Thermal Receipt Preview"
              onClick={() => setReceiptSale(record.rawSale)}
            >
              <i className="ti ti-printer fs-15" />
            </button>
            {canVoidSale && (
              <button
                type="button"
                className={`btn btn-link p-2 d-flex align-items-center justify-content-center border rounded bg-transparent ${
                  canVoid ? "text-danger" : "text-muted opacity-50"
                }`}
                title={voidTooltip}
                disabled={!canVoid}
                onClick={() => {
                  setVoidError("");
                  setVoidReason("");
                  setVoidTarget(record);
                }}
              >
                <i className="ti ti-ban fs-15" />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Invoices</h4>
                <h6>Manage and audit real POS &amp; Online invoices</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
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

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="search-set">
                <div className="search-input position-relative">
                  <input
                    type="text"
                    className="form-control form-control-sm pe-4"
                    placeholder="Search invoice #, customer, channel, or cashier..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search invoices"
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
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap gap-2">
                {refreshing && (
                  <span className="text-muted small me-1">
                    <span className="spinner-border spinner-border-sm me-1 text-primary" />
                    Refreshing...
                  </span>
                )}
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 145 }}
                  value={customerFilter}
                  onChange={(e) => setCustomerFilter(e.target.value)}
                  aria-label="Filter by customer"
                >
                  <option value="ALL">Customer: All</option>
                  <option value="WALK_IN">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 135 }}
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  aria-label="Filter by payment status"
                >
                  <option value="ALL">Payment: All</option>
                  <option value="PAID">Paid</option>
                  <option value="PARTIAL">Partially Paid</option>
                  <option value="UNPAID">Unpaid</option>
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 135 }}
                  value={saleStatusFilter}
                  onChange={(e) => setSaleStatusFilter(e.target.value)}
                  aria-label="Filter by invoice status"
                >
                  <option value="ALL">Status: All</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="PENDING">Pending</option>
                  <option value="VOIDED">Voided</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 145 }}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Sort or filter by date"
                >
                  <option value="ALL">Sort: Recently Added</option>
                  <option value="LAST_7_DAYS">Last 7 Days</option>
                  <option value="LAST_30_DAYS">Last 30 Days</option>
                  <option value="OLDEST">Oldest First</option>
                </select>
                {hasActiveFilters && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={resetFilters}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="text-muted mt-2">Loading invoices...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load invoices</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchInvoices()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && (
                  <Table columns={columns} dataSource={filteredData} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* Safe Void / Cancel Invoice Confirmation Modal */}
      {canVoidSale && voidTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title">
                  <h4 className="mb-0">Void / Cancel Invoice</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={voiding}
                  onClick={() => {
                    setVoidTarget(null);
                    setVoidError("");
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleConfirmVoid}>
                <div className="modal-body">
                  {voidError && <div className="alert alert-danger py-2 mb-3">{voidError}</div>}
                  <div className="alert alert-warning small mb-3">
                    <strong>Audit Trail Protection:</strong> Financial invoices are never permanently
                    deleted. Voiding <strong>{voidTarget.invoiceno}</strong> (Customer:{" "}
                    <strong>{voidTarget.customer}</strong>, Total:{" "}
                    <strong>{voidTarget.amount}</strong>, Paid:{" "}
                    <strong>{voidTarget.paid}</strong>, Due:{" "}
                    <strong>{voidTarget.amountdue}</strong>) requires ADMIN/SUPER_ADMIN permission,
                    preserves the original invoice and payment ledger, and blocks if returns exist or
                    its cash register shift is closed.
                  </div>
                  <div className="mb-0">
                    <label className="form-label">
                      Cancellation / Void Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Explain why this invoice is being voided..."
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={voiding}
                    onClick={() => {
                      setVoidTarget(null);
                      setVoidError("");
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-danger" disabled={voiding}>
                    {voiding ? "Voiding..." : "Confirm Void Invoice"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {receiptSale && (
        <ThermalReceiptModal saleData={receiptSale} onClose={() => setReceiptSale(null)} />
      )}
    </div>
  );
};

export default Invoice;
