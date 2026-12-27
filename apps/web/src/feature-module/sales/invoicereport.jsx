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
import {
  formatDateToDDMMYYYY,
  formatIsoToDDMMYYYY,
} from "../../core/utils/dateRangePresets";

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
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [customerFilter, setCustomerFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [saleStatusFilter, setSaleStatusFilter] = useState("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState("NEWEST");
  const [totalCount, setTotalCount] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const isInvalidDateRange = Boolean(fromDate && toDate && fromDate > toDate);
  const dateRangeLabel =
    fromDate && toDate
      ? `${formatIsoToDDMMYYYY(fromDate)} – ${formatIsoToDDMMYYYY(toDate)}`
      : fromDate
        ? `From ${formatIsoToDDMMYYYY(fromDate)}`
        : toDate
          ? `Up to ${formatIsoToDDMMYYYY(toDate)}`
          : "All Dates";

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

  const mapSaleRows = useCallback((salesArr, dueDays) => {
    return salesArr.map((s) => {
      const totalNum = Number(s.totalAmount || 0);
      const paidNum = Number(s.paidAmount || 0);
      const dueNum = Number(s.dueAmount ?? Math.max(0, totalNum - paidNum));
      const businessDateRaw = s.saleDate || s.createdAt;
      const created = businessDateRaw ? new Date(businessDateRaw) : null;
      const due = s.dueDate
        ? new Date(s.dueDate)
        : created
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
        saleDate: s.saleDate || s.createdAt,
        createdAt: s.createdAt,
        invoiceDate: formatDateToDDMMYYYY(businessDateRaw),
        duedate: due ? formatDateToDDMMYYYY(due) : "—",
        dueTimestamp: due ? due.getTime() : 0,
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
    });
  }, []);

  const buildFilterParams = useCallback(
    ({ exportAll = false } = {}) => {
      const params = {
        limit: exportAll ? 5000 : 500,
        sortBy,
      };
      if (exportAll) params.exportAll = "true";
      if (debouncedSearch) params.search = debouncedSearch;
      if (customerFilter !== "ALL") params.customerId = customerFilter;
      if (paymentFilter !== "ALL") params.paymentStatus = paymentFilter;
      if (saleStatusFilter !== "ALL") params.status = saleStatusFilter;
      if (fromDate) params.fromDate = fromDate;
      if (toDate) params.toDate = toDate;
      return params;
    },
    [
      sortBy,
      debouncedSearch,
      customerFilter,
      paymentFilter,
      saleStatusFilter,
      fromDate,
      toDate,
    ]
  );

  useEffect(() => {
    Promise.all([
      apiClient.get("/customers", { params: { limit: 200 } }).catch(() => ({ data: { data: [] } })),
      apiClient.get("/settings").catch(() => ({ data: { data: null } })),
    ]).then(([custRes, settingsRes]) => {
      const rawCustomers = Array.isArray(custRes.data?.data)
        ? custRes.data.data
        : custRes.data?.data?.items || [];
      setCustomers(rawCustomers);
      const loadedSettings = settingsRes.data?.success ? settingsRes.data.data : null;
      if (loadedSettings) setSettings(loadedSettings);
    });
  }, []);

  const fetchInvoices = useCallback(
    async ({ silent = false } = {}) => {
      if (isInvalidDateRange) {
        setError("From Date cannot be later than To Date.");
        return;
      }
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const salesRes = await apiClient.get("/sales", { params: buildFilterParams() });
        const dueDays = Number(settings?.invoice?.dueDays ?? 0);
        const salesArr = Array.isArray(salesRes.data?.data) ? salesRes.data.data : [];
        const total = Number(salesRes.data?.meta?.total ?? salesArr.length);
        setTotalCount(total);
        setData(mapSaleRows(salesArr, dueDays));
      } catch (err) {
        setError(extractApiError(err, "Failed to load invoices."));
        if (!silent) {
          setData([]);
          setTotalCount(0);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [buildFilterParams, isInvalidDateRange, mapSaleRows, settings?.invoice?.dueDays]
  );

  useEffect(() => {
    fetchInvoices();
  }, [fetchInvoices]);

  const filteredData = data;
  const filterKey = `${debouncedSearch}|${customerFilter}|${paymentFilter}|${saleStatusFilter}|${fromDate}|${toDate}|${sortBy}`;

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    customerFilter !== "ALL" ||
    paymentFilter !== "ALL" ||
    saleStatusFilter !== "ALL" ||
    Boolean(fromDate) ||
    Boolean(toDate) ||
    sortBy !== "NEWEST";

  const resetFilters = () => {
    setSearchTerm("");
    setDebouncedSearch("");
    setCustomerFilter("ALL");
    setPaymentFilter("ALL");
    setSaleStatusFilter("ALL");
    setFromDate("");
    setToDate("");
    setSortBy("NEWEST");
  };

  const handleRefresh = () => {
    fetchInvoices({ silent: true });
  };

  const handleExportPdf = async () => {
    if (isInvalidDateRange) {
      showNotice("warning", "From Date cannot be later than To Date.");
      return;
    }
    try {
      const res = await apiClient.get("/sales", { params: buildFilterParams({ exportAll: true }) });
      const dueDays = Number(settings?.invoice?.dueDays ?? 0);
      const exportRows = mapSaleRows(Array.isArray(res.data?.data) ? res.data.data : [], dueDays);
      if (exportRows.length === 0) {
        showNotice("warning", "No matching invoices available to export to PDF.");
        return;
      }
      const custLabel =
        customerFilter === "ALL"
          ? "ALL"
          : customerFilter === "WALK_IN"
            ? "Walk-in Customer"
            : customers.find((c) => c.id === customerFilter)?.name || customerFilter;
      exportInvoicesToPdf(exportRows, {
        search: debouncedSearch,
        customer: custLabel,
        paymentStatus: paymentFilter,
        saleStatus: saleStatusFilter,
        range: dateRangeLabel,
      });
      showNotice("success", `Exported ${exportRows.length} invoice(s) to PDF.`);
    } catch (err) {
      showNotice("danger", extractApiError(err, "Failed to generate PDF export."));
    }
  };

  const handleExportExcel = async () => {
    if (isInvalidDateRange) {
      showNotice("warning", "From Date cannot be later than To Date.");
      return;
    }
    try {
      const res = await apiClient.get("/sales", { params: buildFilterParams({ exportAll: true }) });
      const dueDays = Number(settings?.invoice?.dueDays ?? 0);
      const exportRows = mapSaleRows(Array.isArray(res.data?.data) ? res.data.data : [], dueDays);
      if (exportRows.length === 0) {
        showNotice("warning", "No matching invoices available to export to Excel.");
        return;
      }
      exportInvoicesToExcel(exportRows);
      showNotice("success", `Exported ${exportRows.length} invoice(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", extractApiError(err, "Failed to generate Excel export."));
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
      title: "Invoice Date",
      dataIndex: "invoiceDate",
      sorter: (a, b) =>
        new Date(a.saleDate || a.createdAt || 0).getTime() -
        new Date(b.saleDate || b.createdAt || 0).getTime(),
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
      sorter: (a, b) => Number(a.dueTimestamp || 0) - Number(b.dueTimestamp || 0),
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
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="invoice-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                    From
                  </label>
                  <input
                    id="invoice-from-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 145, height: 34 }}
                    aria-label="From Date"
                    title="From Date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => setFromDate(e.target.value)}
                  />
                </div>
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="invoice-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                    To
                  </label>
                  <input
                    id="invoice-to-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 145, height: 34 }}
                    aria-label="To Date"
                    title="To Date"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(e) => setToDate(e.target.value)}
                  />
                </div>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 135 }}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Sort invoices"
                >
                  <option value="NEWEST">Sort: Newest</option>
                  <option value="OLDEST">Sort: Oldest</option>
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
                  <>
                    <div className="d-flex justify-content-between align-items-center mb-2 fs-12 text-muted">
                      <span>
                        Showing <strong>{filteredData.length}</strong> of <strong>{totalCount}</strong> invoice(s)
                        {(fromDate || toDate) ? ` • ${dateRangeLabel}` : ""}
                      </span>
                    </div>
                    <Table
                      columns={columns}
                      dataSource={filteredData}
                      props={filterKey}
                      hideSearch
                    />
                  </>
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
