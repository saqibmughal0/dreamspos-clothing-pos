import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import AddSalesReturns from "../../core/modals/sales/addsalesreturns";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportSalesReturnsToExcel,
  exportSalesReturnsToPdf,
} from "../../core/utils/productExport";

const formatPkr = (val) =>
  `Rs ${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const mapReturnStatus = (status) => {
  const s = String(status || "COMPLETED").toUpperCase();
  if (s === "COMPLETED") return "Completed";
  if (s === "PENDING") return "Pending";
  if (s === "REVERSED") return "Reversed";
  if (s === "CANCELLED") return "Cancelled";
  return status || "Completed";
};

const mapPaymentStatusFromReturn = (status) => {
  const s = String(status || "COMPLETED").toUpperCase();
  if (s === "COMPLETED") return "Paid";
  if (s === "PENDING") return "Unpaid";
  if (s === "REVERSED" || s === "CANCELLED") return "Reversed";
  return "Paid";
};

const getTimezoneDayBounds = (timezone, daysAgo = 0) => {
  const tz = timezone || "Asia/Karachi";
  try {
    const now = new Date();
    const target = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(target); // YYYY-MM-DD in business timezone
  } catch {
    const target = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    return target.toISOString().slice(0, 10);
  }
};

const toBusinessDayStr = (isoDate, timezone) => {
  const d = isoDate ? new Date(isoDate) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
};

const SalesReturn = () => {
  const [dataSource, setDataSource] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // Filters & Search
  const [searchTerm, setSearchTerm] = useState("");
  const [customerFilter, setCustomerFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [dateSortFilter, setDateSortFilter] = useState("ALL");

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [viewReturn, setViewReturn] = useState(null);
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseConfirmed, setReverseConfirmed] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState("");
  const reversingRef = useRef(false);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const fetchReturns = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const [retRes, custRes, settingsRes] = await Promise.all([
        apiClient.get("/sales/returns", { params: { limit: 200 } }),
        apiClient.get("/customers", { params: { limit: 200 } }).catch(() => ({ data: { data: [] } })),
        apiClient.get("/settings").catch(() => ({ data: { data: null } })),
      ]);

      const rawCustomers = Array.isArray(custRes.data?.data)
        ? custRes.data.data
        : custRes.data?.data?.items || [];
      setCustomers(rawCustomers);

      const loadedSettings = settingsRes.data?.success ? settingsRes.data.data : null;
      if (loadedSettings) setSettings(loadedSettings);

      const timezone = loadedSettings?.timezone || "Asia/Karachi";
      const rows = Array.isArray(retRes.data?.data) ? retRes.data.data : [];

      setDataSource(
        rows.map((r) => {
          const items = Array.isArray(r.items) ? r.items : [];
          const totalQty = items.reduce((s, it) => s + Number(it.quantity || 0), 0);
          const firstItem = items[0];
          const firstProdName = firstItem?.product?.name || r.returnNumber;
          const firstVariant = [
            firstItem?.saleItem?.color || firstItem?.saleItem?.variant?.color,
            firstItem?.saleItem?.size || firstItem?.saleItem?.variant?.size,
          ]
            .filter(Boolean)
            .join(" / ");
          const extraCount = items.length > 1 ? ` +${items.length - 1} more` : "";
          const productSummary = items
            .map((it) => {
              const nm = it.product?.name || "Item";
              const vr = [
                it.saleItem?.color || it.saleItem?.variant?.color,
                it.saleItem?.size || it.saleItem?.variant?.size,
              ]
                .filter(Boolean)
                .join("/");
              return vr ? `${nm} (${vr} x${Number(it.quantity)})` : `${nm} (x${Number(it.quantity)})`;
            })
            .join(", ");

          const rawStatus = String(r.status || "COMPLETED").toUpperCase();
          const statusLabel = mapReturnStatus(rawStatus);
          const paymentStatusLabel = mapPaymentStatusFromReturn(rawStatus);

          const refundNum = Number(r.refundAmount || 0);
          const paidNum = rawStatus === "COMPLETED" ? refundNum : 0;
          const dueNum = rawStatus === "PENDING" ? refundNum : 0;

          const createdDate = r.createdAt ? new Date(r.createdAt) : null;
          let dateDisplay = "—";
          if (createdDate && !Number.isNaN(createdDate.getTime())) {
            try {
              dateDisplay = createdDate.toLocaleDateString("en-PK", { timeZone: timezone });
            } catch {
              dateDisplay = createdDate.toLocaleDateString("en-PK");
            }
          }

          const shiftClosed =
            rawStatus === "COMPLETED" &&
            String(r.refundMethod || "").toUpperCase() === "CASH" &&
            r.sale?.registerSession?.status === "CLOSED";

          const customerName = r.sale?.customer?.name || "Walk-in Customer";

          return {
            id: r.id,
            key: r.id,
            returnNumber: r.returnNumber,
            saleId: r.saleId,
            invoiceNumber: r.sale?.invoiceNumber || "—",
            productname: firstVariant ? `${firstProdName} (${firstVariant})${extraCount}` : `${firstProdName}${extraCount}`,
            productSummary: productSummary || firstProdName,
            itemSkus: items.map((it) => it.product?.sku || "").filter(Boolean).join(" "),
            img: firstItem?.product?.image || "/assets/img/products/no-product-image.svg",
            createdAt: r.createdAt,
            createdDay: toBusinessDayStr(r.createdAt, timezone),
            date: dateDisplay,
            customerId: r.sale?.customerId || "WALK_IN",
            customer: customerName,
            customerPhone: r.sale?.customer?.phone || "",
            rawStatus,
            status: statusLabel,
            totalQty,
            refundNum,
            paidNum,
            dueNum,
            grandtotal: formatPkr(refundNum),
            paid: formatPkr(paidNum),
            due: formatPkr(dueNum),
            refundMethod: r.refundMethod || "CASH",
            paymentstatus: paymentStatusLabel,
            reason: r.reason || "",
            storeName: r.store?.name || "",
            createdByName: r.createdBy?.name || r.createdBy?.email || "",
            reversedByName: r.reversedBy?.name || r.reversedBy?.email || "",
            shiftClosed,
            restockedItemsCount: items.filter((it) => it.isRestocked).length,
            rawReturn: r,
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load sales returns."));
      if (!silent) {
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchReturns();
  }, [fetchReturns]);

  useEffect(() => {
    const handler = () => fetchReturns({ silent: true });
    window.addEventListener("pos:financial-updated", handler);
    return () => window.removeEventListener("pos:financial-updated", handler);
  }, [fetchReturns]);

  const timezone = settings?.timezone || "Asia/Karachi";

  const filteredData = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const todayStr = getTimezoneDayBounds(timezone, 0);
    const sevenDaysAgoStr = getTimezoneDayBounds(timezone, 7);
    const thirtyDaysAgoStr = getTimezoneDayBounds(timezone, 30);

    const list = dataSource.filter((row) => {
      if (q) {
        const hay = [
          row.returnNumber,
          row.invoiceNumber,
          row.productSummary,
          row.itemSkus,
          row.customer,
          row.customerPhone,
          row.refundMethod,
          row.reason,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (customerFilter !== "ALL" && row.customerId !== customerFilter) {
        return false;
      }

      if (statusFilter !== "ALL" && row.rawStatus !== statusFilter) {
        return false;
      }

      if (paymentFilter !== "ALL" && row.paymentstatus.toUpperCase() !== paymentFilter) {
        return false;
      }

      if (dateSortFilter === "TODAY" && row.createdDay !== todayStr) {
        return false;
      }
      if (dateSortFilter === "LAST_7_DAYS" && row.createdDay && row.createdDay < sevenDaysAgoStr) {
        return false;
      }
      if (dateSortFilter === "LAST_MONTH" && row.createdDay && row.createdDay < thirtyDaysAgoStr) {
        return false;
      }

      return true;
    });

    if (dateSortFilter === "ASCENDING") {
      return [...list].sort((a, b) => a.refundNum - b.refundNum);
    }
    if (dateSortFilter === "DESCENDING") {
      return [...list].sort((a, b) => b.refundNum - a.refundNum);
    }
    return [...list].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  }, [
    dataSource,
    searchTerm,
    customerFilter,
    statusFilter,
    paymentFilter,
    dateSortFilter,
    timezone,
  ]);

  const selectedCustomerLabel = useMemo(() => {
    if (customerFilter === "ALL") return "Customer";
    if (customerFilter === "WALK_IN") return "Walk-in Customer";
    const match = customers.find((c) => c.id === customerFilter);
    return match ? match.name : "Customer";
  }, [customerFilter, customers]);

  const selectedStatusLabel = useMemo(() => {
    if (statusFilter === "ALL") return "Status";
    return mapReturnStatus(statusFilter);
  }, [statusFilter]);

  const selectedPaymentLabel = useMemo(() => {
    if (paymentFilter === "ALL") return "Payment Status";
    if (paymentFilter === "PAID") return "Paid";
    if (paymentFilter === "UNPAID") return "Unpaid";
    if (paymentFilter === "REVERSED") return "Reversed";
    return "Payment Status";
  }, [paymentFilter]);

  const selectedDateSortLabel = useMemo(() => {
    const labels = {
      ALL: "Sort By : All Dates",
      RECENT: "Sort By : Recently Added",
      LAST_7_DAYS: "Sort By : Last 7 Days",
      LAST_MONTH: "Sort By : Last 30 Days",
      TODAY: "Sort By : Today",
      ASCENDING: "Sort By : Amount Low-High",
      DESCENDING: "Sort By : Amount High-Low",
    };
    return labels[dateSortFilter] || "Sort By : All Dates";
  }, [dateSortFilter]);

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    customerFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    paymentFilter !== "ALL" ||
    dateSortFilter !== "ALL";

  const handleResetFilters = () => {
    setSearchTerm("");
    setCustomerFilter("ALL");
    setStatusFilter("ALL");
    setPaymentFilter("ALL");
    setDateSortFilter("ALL");
  };

  const handleRefresh = () => {
    fetchReturns({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching sales return records found to export as PDF.");
      return;
    }
    exportSalesReturnsToPdf(filteredData, {
      search: searchTerm.trim(),
      customer: customerFilter === "ALL" ? "ALL" : selectedCustomerLabel,
      status: statusFilter === "ALL" ? "ALL" : selectedStatusLabel,
      paymentStatus: paymentFilter === "ALL" ? "ALL" : selectedPaymentLabel,
      range: selectedDateSortLabel,
    });
    showNotice("success", `Exported ${filteredData.length} sales return record(s) to PDF.`);
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching sales return records found to export to Excel.");
      return;
    }
    exportSalesReturnsToExcel(filteredData);
    showNotice("success", `Exported ${filteredData.length} sales return record(s) to Excel.`);
  };

  const handleConfirmReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget || reversingRef.current) return;

    const cleanReason = reverseReason.trim();
    if (cleanReason.length < 3) {
      setReverseError("Please enter a clear cancellation/reversal reason (at least 3 characters).");
      return;
    }
    if (!reverseConfirmed) {
      setReverseError("Please confirm the audit and stock reversal impact before proceeding.");
      return;
    }

    reversingRef.current = true;
    setReversing(true);
    setReverseError("");

    try {
      const res = await apiClient.post(`/sales/returns/${reverseTarget.id}/reverse`, {
        reason: cleanReason,
      });
      if (res.data?.success) {
        showNotice(
          "success",
          res.data.message || `Sales return "${reverseTarget.returnNumber}" reversed safely.`
        );
        setReverseTarget(null);
        setReverseReason("");
        setReverseConfirmed(false);
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        await fetchReturns({ silent: true });
      } else {
        setReverseError(res.data?.message || "Could not reverse sales return.");
      }
    } catch (err) {
      setReverseError(extractApiError(err, "Could not reverse sales return."));
    } finally {
      reversingRef.current = false;
      setReversing(false);
    }
  };

  const columns = [
    {
      title: "Return / Product",
      dataIndex: "productname",
      render: (text, record) => (
        <div className="d-flex align-items-center">
          <div className="avatar avatar-md me-2 bg-light rounded overflow-hidden flex-shrink-0">
            <img
              src={
                record.img && record.img.startsWith("http")
                  ? record.img
                  : record.img || "/assets/img/products/no-product-image.svg"
              }
              alt={text}
              className="w-100 h-100 object-fit-cover"
              onError={(e) => {
                e.currentTarget.src = "/assets/img/products/no-product-image.svg";
              }}
            />
          </div>
          <div>
            <button
              type="button"
              className="btn btn-link p-0 fw-semibold text-primary text-start text-decoration-none"
              onClick={() => setViewReturn(record)}
            >
              {record.returnNumber}
            </button>
            <div className="small text-dark">{text}</div>
            <div className="small text-muted">
              Invoice:{" "}
              <Link
                to={`/invoice-details?id=${encodeURIComponent(record.saleId)}`}
                className="text-decoration-underline"
              >
                {record.invoiceNumber}
              </Link>
              {" · "}Qty: {record.totalQty}
            </div>
          </div>
        </div>
      ),
      sorter: (a, b) => a.returnNumber.localeCompare(b.returnNumber),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Customer",
      dataIndex: "customer",
      render: (text) => {
        const initials = String(text || "W")
          .split(" ")
          .map((w) => w[0])
          .slice(0, 2)
          .join("")
          .toUpperCase();
        return (
          <div className="d-flex align-items-center">
            <span
              className="avatar avatar-sm me-2 rounded-circle bg-primary-subtle text-primary fw-bold d-inline-flex align-items-center justify-content-center"
              style={{ width: 28, height: 28, fontSize: 11 }}
            >
              {initials}
            </span>
            <span>{text}</span>
          </div>
        );
      },
      sorter: (a, b) => a.customer.localeCompare(b.customer),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <div>
          {text === "Completed" && (
            <span className="badge badge-success shadow-none">{text}</span>
          )}
          {text === "Pending" && (
            <span className="badge badge-cyan shadow-none">{text}</span>
          )}
          {text === "Reversed" && (
            <span className="badge badge-warning shadow-none text-dark">{text}</span>
          )}
          {text === "Cancelled" && (
            <span className="badge badge-danger shadow-none">{text}</span>
          )}
        </div>
      ),
      sorter: (a, b) => a.status.localeCompare(b.status),
    },
    {
      title: "Grand Total (Rs)",
      dataIndex: "grandtotal",
      sorter: (a, b) => a.refundNum - b.refundNum,
    },
    {
      title: "Paid",
      dataIndex: "paid",
      sorter: (a, b) => a.paidNum - b.paidNum,
    },
    {
      title: "Due (Rs)",
      dataIndex: "due",
      sorter: (a, b) => a.dueNum - b.dueNum,
    },
    {
      title: "Payment Status",
      dataIndex: "paymentstatus",
      render: (text, record) => (
        <div>
          {text === "Paid" && (
            <span className="badge badge-soft-success badge-xs shadow-none">
              <i className="ti ti-point-filled me-1"></i>
              {text}
            </span>
          )}
          {text === "Unpaid" && (
            <span className="badge badge-soft-danger badge-xs shadow-none">
              <i className="ti ti-point-filled me-1"></i>
              {text}
            </span>
          )}
          {text === "Reversed" && (
            <span className="badge badge-soft-warning badge-xs shadow-none">
              <i className="ti ti-point-filled me-1"></i>
              {text}
            </span>
          )}
          <div className="small text-muted mt-1">{record.refundMethod}</div>
        </div>
      ),
      sorter: (a, b) => a.paymentstatus.localeCompare(b.paymentstatus),
    },
    {
      title: "Actions",
      dataIndex: "actions",
      key: "actions",
      render: (_, record) => {
        const isClosedStatus =
          record.rawStatus === "REVERSED" || record.rawStatus === "CANCELLED";
        const canReverse = !isClosedStatus && !record.shiftClosed;
        const reverseTooltip = isClosedStatus
          ? `Already ${record.status.toLowerCase()}`
          : record.shiftClosed
            ? "Cash register shift closed — cannot alter cash refund"
            : record.rawStatus === "PENDING"
              ? "Cancel Pending Return"
              : "Reverse Sales Return";

        return (
          <div className="action-table-data">
            <div className="edit-delete-action d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-link p-2 d-flex align-items-center justify-content-center border rounded text-primary bg-transparent"
                title="View Return Details"
                onClick={() => setViewReturn(record)}
              >
                <i className="ti ti-eye fs-15" />
              </button>
              <button
                type="button"
                className={`btn btn-link p-2 d-flex align-items-center justify-content-center border rounded bg-transparent ${
                  canReverse ? "text-danger" : "text-muted opacity-50"
                }`}
                title={reverseTooltip}
                disabled={!canReverse}
                onClick={() => {
                  setReverseError("");
                  setReverseReason("");
                  setReverseConfirmed(false);
                  setReverseTarget(record);
                }}
              >
                <i className="ti ti-ban fs-15" />
              </button>
            </div>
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
                <h4>Sales Return</h4>
                <h6>Manage your returns</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setAddModalOpen(true)}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Sales Return
              </button>
            </div>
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
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-3 px-4 py-3 border-bottom">
              <div
                className="search-set d-flex flex-grow-1 flex-sm-grow-0"
                style={{ minWidth: "240px", maxWidth: "340px" }}
              >
                <div className="search-input position-relative w-100">
                  <button
                    type="button"
                    className="btn btn-searchset"
                    aria-label="Search"
                    onClick={() => {}}
                  >
                    <i className="ti ti-search fs-14 feather-search" />
                  </button>
                  <input
                    type="search"
                    className="form-control form-control-sm pe-4 w-100"
                    placeholder="Search return #, invoice #, product, SKU, or customer..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search sales returns"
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
                {/* Customer Filter */}
                <div className="dropdown">
                  <button
                    type="button"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedCustomerLabel}
                  </button>
                  <ul
                    className="dropdown-menu dropdown-menu-end p-2"
                    style={{ maxHeight: 280, overflowY: "auto" }}
                  >
                    <li>
                      <button
                        type="button"
                        className={`dropdown-item rounded-1 ${customerFilter === "ALL" ? "active" : ""}`}
                        onClick={() => setCustomerFilter("ALL")}
                      >
                        All Customers
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        className={`dropdown-item rounded-1 ${customerFilter === "WALK_IN" ? "active" : ""}`}
                        onClick={() => setCustomerFilter("WALK_IN")}
                      >
                        Walk-in Customer
                      </button>
                    </li>
                    {customers.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className={`dropdown-item rounded-1 ${customerFilter === c.id ? "active" : ""}`}
                          onClick={() => setCustomerFilter(c.id)}
                        >
                          {c.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Return Status Filter */}
                <div className="dropdown">
                  <button
                    type="button"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedStatusLabel}
                  </button>
                  <ul className="dropdown-menu dropdown-menu-end p-2">
                    {[
                      { val: "ALL", label: "All Statuses" },
                      { val: "COMPLETED", label: "Completed" },
                      { val: "PENDING", label: "Pending" },
                      { val: "REVERSED", label: "Reversed" },
                      { val: "CANCELLED", label: "Cancelled" },
                    ].map((opt) => (
                      <li key={opt.val}>
                        <button
                          type="button"
                          className={`dropdown-item rounded-1 ${statusFilter === opt.val ? "active" : ""}`}
                          onClick={() => setStatusFilter(opt.val)}
                        >
                          {opt.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Payment Status Filter */}
                <div className="dropdown">
                  <button
                    type="button"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedPaymentLabel}
                  </button>
                  <ul className="dropdown-menu dropdown-menu-end p-2">
                    {[
                      { val: "ALL", label: "All Payment Statuses" },
                      { val: "PAID", label: "Paid (Refunded)" },
                      { val: "UNPAID", label: "Unpaid (Pending)" },
                      { val: "REVERSED", label: "Reversed" },
                    ].map((opt) => (
                      <li key={opt.val}>
                        <button
                          type="button"
                          className={`dropdown-item rounded-1 ${paymentFilter === opt.val ? "active" : ""}`}
                          onClick={() => setPaymentFilter(opt.val)}
                        >
                          {opt.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Sort / Date Filter */}
                <div className="dropdown">
                  <button
                    type="button"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedDateSortLabel}
                  </button>
                  <ul className="dropdown-menu dropdown-menu-end p-2">
                    {[
                      { val: "ALL", label: "All Dates (Newest)" },
                      { val: "RECENT", label: "Recently Added" },
                      { val: "TODAY", label: "Today" },
                      { val: "LAST_7_DAYS", label: "Last 7 Days" },
                      { val: "LAST_MONTH", label: "Last 30 Days" },
                      { val: "ASCENDING", label: "Amount: Low to High" },
                      { val: "DESCENDING", label: "Amount: High to Low" },
                    ].map((opt) => (
                      <li key={opt.val}>
                        <button
                          type="button"
                          className={`dropdown-item rounded-1 ${dateSortFilter === opt.val ? "active" : ""}`}
                          onClick={() => setDateSortFilter(opt.val)}
                        >
                          {opt.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-md"
                    onClick={handleResetFilters}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="card-body pt-3">
              <div className="custom-datatable-filter table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary mb-2" role="status" />
                    <div className="text-muted">Loading sales returns...</div>
                  </div>
                )}

                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load sales returns</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchReturns()}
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

      {/* Add Sales Return Modal */}
      <AddSalesReturns
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSuccess={(created) => {
          showNotice(
            "success",
            `Sales return ${created?.returnNumber || ""} processed (${formatPkr(created?.refundAmount)}).`
          );
          fetchReturns({ silent: true });
        }}
      />

      {/* View Return Details Modal */}
      {viewReturn && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header border-bottom">
                <div className="page-title">
                  <h4 className="mb-0">Sales Return Details — {viewReturn.returnNumber}</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  onClick={() => setViewReturn(null)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                <div className="row g-3 mb-3 small">
                  <div className="col-md-4">
                    <span className="text-muted d-block">Return Reference</span>
                    <strong>{viewReturn.returnNumber}</strong>
                  </div>
                  <div className="col-md-4">
                    <span className="text-muted d-block">Original Invoice</span>
                    <Link
                      to={`/invoice-details?id=${encodeURIComponent(viewReturn.saleId)}`}
                      className="fw-bold text-primary"
                    >
                      {viewReturn.invoiceNumber}
                    </Link>
                  </div>
                  <div className="col-md-4">
                    <span className="text-muted d-block">Return Date</span>
                    <strong>
                      {viewReturn.createdAt
                        ? new Date(viewReturn.createdAt).toLocaleString("en-PK")
                        : viewReturn.date}
                    </strong>
                  </div>
                  <div className="col-md-4">
                    <span className="text-muted d-block">Customer</span>
                    <strong>{viewReturn.customer}</strong>
                    {viewReturn.customerPhone && (
                      <span className="d-block text-muted">{viewReturn.customerPhone}</span>
                    )}
                  </div>
                  <div className="col-md-4">
                    <span className="text-muted d-block">Return Status</span>
                    <strong>{viewReturn.status}</strong>
                  </div>
                  <div className="col-md-4">
                    <span className="text-muted d-block">Refund Method</span>
                    <strong>{viewReturn.refundMethod}</strong>
                  </div>
                  {viewReturn.storeName && (
                    <div className="col-md-4">
                      <span className="text-muted d-block">Store</span>
                      <strong>{viewReturn.storeName}</strong>
                    </div>
                  )}
                  {viewReturn.createdByName && (
                    <div className="col-md-4">
                      <span className="text-muted d-block">Processed By</span>
                      <strong>{viewReturn.createdByName}</strong>
                    </div>
                  )}
                  {viewReturn.reversedByName && (
                    <div className="col-md-4">
                      <span className="text-muted d-block">Reversed / Cancelled By</span>
                      <strong className="text-danger">{viewReturn.reversedByName}</strong>
                    </div>
                  )}
                  <div className="col-12">
                    <span className="text-muted d-block">Return Reason / Audit Notes</span>
                    <strong>{viewReturn.reason || "—"}</strong>
                  </div>
                </div>

                <div className="table-responsive border rounded">
                  <table className="table table-sm align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>Product / Variant</th>
                        <th className="text-end">Returned Qty</th>
                        <th className="text-center">Inventory Impact</th>
                        <th className="text-end">Refund Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewReturn.rawReturn?.items || []).map((it) => {
                        const vr = [
                          it.saleItem?.color || it.saleItem?.variant?.color,
                          it.saleItem?.size || it.saleItem?.variant?.size,
                        ]
                          .filter(Boolean)
                          .join(" / ");
                        return (
                          <tr key={it.id}>
                            <td>
                              <div className="fw-semibold">
                                {it.product?.name || "Product"}
                              </div>
                              <div className="small text-muted">
                                {vr ? `${vr} · ` : ""}
                                {it.product?.sku ? `SKU: ${it.product.sku}` : ""}
                              </div>
                            </td>
                            <td className="text-end">{Number(it.quantity || 0)}</td>
                            <td className="text-center">
                              {it.isRestocked ? (
                                <span className="badge bg-success-subtle text-success">
                                  Restocked
                                </span>
                              ) : (
                                <span className="badge bg-secondary-subtle text-secondary">
                                  Not Restocked
                                </span>
                              )}
                            </td>
                            <td className="text-end fw-semibold">
                              {formatPkr(it.refundAmount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="table-light">
                      <tr>
                        <th colSpan={3} className="text-end">
                          Total Refund Amount
                        </th>
                        <th className="text-end text-primary">{viewReturn.grandtotal}</th>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
              <div className="modal-footer border-top">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setViewReturn(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Safe Cancel / Reverse Return Confirmation Modal */}
      {reverseTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header border-bottom">
                <div className="page-title">
                  <h4 className="mb-0">
                    {reverseTarget.rawStatus === "PENDING"
                      ? "Cancel Pending Return"
                      : "Reverse Sales Return"}
                  </h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={reversing}
                  onClick={() => {
                    setReverseTarget(null);
                    setReverseError("");
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>

              <form onSubmit={handleConfirmReverse}>
                <div className="modal-body">
                  {reverseError && (
                    <div className="alert alert-danger py-2 mb-3 small">{reverseError}</div>
                  )}

                  <div className="alert alert-warning small mb-3">
                    <strong>Audit History Preserved:</strong> Completed returns are never hard-deleted.
                    Reversing return <strong>{reverseTarget.returnNumber}</strong> (Invoice:{" "}
                    <strong>{reverseTarget.invoiceNumber}</strong>, Refund:{" "}
                    <strong>{reverseTarget.grandtotal}</strong> via{" "}
                    <strong>{reverseTarget.refundMethod}</strong>) will mark it{" "}
                    <strong>
                      {reverseTarget.rawStatus === "PENDING" ? "CANCELLED" : "REVERSED"}
                    </strong>{" "}
                    and{" "}
                    {reverseTarget.restockedItemsCount > 0
                      ? `reverse ${reverseTarget.restockedItemsCount} restocked item(s) back out of warehouse/variant stock.`
                      : "preserve historical records cleanly."}
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-semibold">
                      Reversal / Cancellation Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={3}
                      placeholder="Enter reason (e.g. Entered against wrong invoice, customer kept item)..."
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      disabled={reversing}
                      required
                    />
                  </div>

                  <div className="form-check">
                    <input
                      id="confirmReturnReverse"
                      type="checkbox"
                      className="form-check-input"
                      checked={reverseConfirmed}
                      onChange={(e) => setReverseConfirmed(e.target.checked)}
                      disabled={reversing}
                    />
                    <label htmlFor="confirmReturnReverse" className="form-check-label small">
                      I confirm reversal of return <strong>{reverseTarget.returnNumber}</strong>{" "}
                      with full inventory &amp; financial ledger reconciliation.
                    </label>
                  </div>
                </div>

                <div className="modal-footer border-top">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={reversing}
                    onClick={() => {
                      setReverseTarget(null);
                      setReverseError("");
                    }}
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="btn btn-danger"
                    disabled={reversing || !reverseConfirmed}
                  >
                    {reversing
                      ? "Reversing..."
                      : reverseTarget.rawStatus === "PENDING"
                        ? "Confirm Cancel Return"
                        : "Confirm Reverse Return"}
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

export default SalesReturn;
