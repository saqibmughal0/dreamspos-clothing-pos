import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { canDeleteOperationalRecords, canEditOperationalRecords } from "../../core/utils/rbac";
import {
  exportCustomersToPdf,
  exportCustomersToExcel,
} from "../../core/utils/productExport";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_RE = /^\+?[\d\s()-]{7,20}$/;

const CUSTOMER_TYPE_OPTIONS = [
  { value: "SUPER_WHOLESALE", label: "Super Wholesale" },
  { value: "WHOLESALE", label: "Wholesale" },
  { value: "WALK_IN", label: "Retail / Walk-in" },
];

const CUSTOMER_TYPE_LABELS = {
  SUPER_WHOLESALE: "Super Wholesale",
  WHOLESALE: "Wholesale",
  WALK_IN: "Retail / Walk-in",
};

function formatCustomerType(val) {
  return CUSTOMER_TYPE_LABELS[val] || "Retail / Walk-in";
}

function getCustomerTypeBadgeClass(val) {
  if (val === "SUPER_WHOLESALE") return "badge-soft-primary";
  if (val === "WHOLESALE") return "badge-soft-info";
  if (val === "WALK_IN") return "badge-soft-success";
  return "badge-soft-secondary";
}

function normalizePhone(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function isValidPhone(phone) {
  if (!PHONE_CHARS_RE.test(phone)) return false;
  const digitsOnly = phone.replace(/\D/g, "");
  if (digitsOnly.startsWith("03")) return digitsOnly.length === 11;
  if (digitsOnly.startsWith("923")) return digitsOnly.length === 12;
  return digitsOnly.length >= 7 && digitsOnly.length <= 15;
}

const DISCOUNT_DECIMALS_RE = /^\d+(\.\d{1,2})?$/;

const DISCOUNT_TYPE_OPTIONS = [
  { value: "PERCENTAGE", label: "Percentage (%)" },
  { value: "FIXED", label: "Fixed (Rs)" },
];

function validateDiscountValue(raw, discountType = "PERCENTAGE") {
  const str = String(raw ?? "").trim();
  if (!str) return { value: 0 };
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) {
    return {
      error:
        discountType === "FIXED"
          ? "Fixed discount value cannot be negative."
          : "Percentage discount must be between 0% and 100%.",
    };
  }
  if (discountType === "PERCENTAGE" && num > 100) {
    return { error: "Percentage discount must be between 0% and 100%." };
  }
  if (!DISCOUNT_DECIMALS_RE.test(str)) {
    return { error: "Discount value can have at most two decimal places." };
  }
  return { value: Math.round(num * 100) / 100 };
}

function formatCustomerDiscount(value, type = "PERCENTAGE") {
  const num = Number(value || 0);
  if (num <= 0) return type === "FIXED" ? "Rs 0" : "0%";
  if (type === "FIXED") {
    return `Rs ${num.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }
  return `${num}%`;
}

const MODAL_CLOSE_BTN_STYLE = {
  width: 28,
  height: 28,
  padding: 0,
  borderRadius: "50%",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 18,
  lineHeight: 1,
  border: "none",
  backgroundImage: "none",
  flexShrink: 0,
};

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "An unexpected error occurred.";
}

function fmtDate(val) {
  if (!val) return "—";
  return new Date(val).toLocaleDateString("en-PK");
}

function fmtPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getInitials(name) {
  const parts = String(name || "C").trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name || "C").slice(0, 2).toUpperCase();
}

function mapCustomerRow(c, idx) {
  const isActive = c.isActive !== undefined ? Boolean(c.isActive) : true;
  return {
    id: c.id,
    key: c.id || idx,
    Code: c.code || `CU${String(idx + 1).padStart(3, "0")}`,
    CustomerName: c.name,
    name: c.name,
    customerType: c.customerType || null,
    CustomerTypeLabel: formatCustomerType(c.customerType),
    Email: c.email || "—",
    rawEmail: c.email || "",
    Phone: c.phone || "—",
    rawPhone: c.phone || "",
    Address: c.address || "—",
    rawAddress: c.address || "",
    Country: c.country || "Pakistan",
    status: isActive ? "Active" : "Inactive",
    isActive,
    taxNumber: c.taxNumber || "",
    loyaltyPoints: c.loyaltyPoints ?? 0,
    loyaltyTier: c.loyaltyTier || "BRONZE",
    creditLimit: Number(c.creditLimit ?? 0),
    currentBalance: Number(c.currentBalance ?? 0),
    discountType: c.discountType === "FIXED" ? "FIXED" : "PERCENTAGE",
    discountPercent: Number(c.discountValue ?? c.discountPercent ?? 0),
    totalPurchases: Number(c.totalPurchases ?? 0),
    totalOrders: Number(c.totalOrders ?? 0),
    createdAt: c.createdAt,
  };
}

const EMPTY_ADD_FORM = {
  name: "",
  customerType: "",
  email: "",
  phone: "",
  address: "",
  taxNumber: "",
  creditLimit: "",
  openingBalance: "",
  discountType: "PERCENTAGE",
  discountPercent: "0",
};

const Customers = () => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [customerTypeFilter, setCustomerTypeFilter] = useState("ALL");
  const [tableResetKey, setTableResetKey] = useState(0);
  const isFetchingRef = useRef(false);

  // Add modal state
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM);
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);

  // View modal state
  const [viewOpen, setViewOpen] = useState(false);
  const [viewTarget, setViewTarget] = useState(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState("");

  // Edit modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    customerType: "WALK_IN",
    email: "",
    phone: "",
    address: "",
    taxNumber: "",
    creditLimit: "",
    discountType: "PERCENTAGE",
    discountPercent: "0",
  });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState("");
  const [editing, setEditing] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);

  // ── fetch ──────────────────────────────────────────────────────────────────
  const fetchCustomers = useCallback(
    async (opts = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      const isRefresh = opts.refresh === true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      if (!opts.keepNotice) setNotice({ type: "", msg: "" });

      try {
        const params = { limit: 500 };
        if (searchQuery.trim()) params.search = searchQuery.trim();
        if (statusFilter !== "ALL") params.status = statusFilter;
        if (customerTypeFilter !== "ALL") params.customerType = customerTypeFilter;

        const res = await apiClient.get("/customers", { params });
        const items = res.data?.data?.items || [];
        setData(items.map(mapCustomerRow));
      } catch (err) {
        setNotice({ type: "danger", msg: extractApiError(err) });
        setData([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, statusFilter, customerTypeFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCustomers();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchCustomers]);

  const handleRefresh = () => fetchCustomers({ refresh: true });

  const handleStatusChange = (nextStatus) => {
    setStatusFilter(nextStatus);
    setTableResetKey((k) => k + 1);
  };

  const handleCustomerTypeFilterChange = (nextType) => {
    setCustomerTypeFilter(nextType);
    setTableResetKey((k) => k + 1);
  };

  // ── exports ────────────────────────────────────────────────────────────────
  const fetchAllMatchingForExport = async () => {
    const params = { limit: 1000 };
    if (searchQuery.trim()) params.search = searchQuery.trim();
    if (statusFilter !== "ALL") params.status = statusFilter;
    if (customerTypeFilter !== "ALL") params.customerType = customerTypeFilter;
    const res = await apiClient.get("/customers", { params });
    return (res.data?.data?.items || []).map(mapCustomerRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No customers match the current filters to export." });
        return;
      }
      exportCustomersToPdf(rows, {
        search: searchQuery.trim(),
        status: statusFilter,
        customerType: customerTypeFilter,
      });
    } catch (err) {
      setNotice({ type: "danger", msg: "PDF export failed: " + extractApiError(err) });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No customers match the current filters to export." });
        return;
      }
      exportCustomersToExcel(rows);
    } catch (err) {
      setNotice({ type: "danger", msg: "Excel export failed: " + extractApiError(err) });
    } finally {
      setExporting(false);
    }
  };

  // ── add modal ──────────────────────────────────────────────────────────────
  const openAddModal = () => {
    setAddForm(EMPTY_ADD_FORM);
    setAddError("");
    setAddOpen(true);
  };

  const closeAddModal = () => {
    if (adding) return;
    setAddOpen(false);
    setAddError("");
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (adding) return;
    const trimmedName = addForm.name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      setAddError("Customer name must be at least 2 characters.");
      return;
    }
    if (!addForm.customerType || !CUSTOMER_TYPE_LABELS[addForm.customerType]) {
      setAddError("Please select a valid customer type.");
      return;
    }
    const trimmedEmail = addForm.email.trim();
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setAddError("Please enter a valid email address.");
      return;
    }
    const trimmedPhone = normalizePhone(addForm.phone);
    if (!trimmedPhone) {
      setAddError("Phone number is required.");
      return;
    }
    if (!isValidPhone(trimmedPhone)) {
      setAddError("Please enter a valid phone number (e.g. 03001234567, +923001234567, or international format).");
      return;
    }
    if (addForm.creditLimit !== "" && Number(addForm.creditLimit) < 0) {
      setAddError("Credit limit cannot be negative.");
      return;
    }
    const discountType = addForm.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
    const parsedDiscount = validateDiscountValue(addForm.discountPercent, discountType);
    if (parsedDiscount.error) {
      setAddError(parsedDiscount.error);
      return;
    }

    setAdding(true);
    setAddError("");
    try {
      const res = await apiClient.post("/customers", {
        name: trimmedName,
        customerType: addForm.customerType,
        email: trimmedEmail || undefined,
        phone: trimmedPhone,
        address: addForm.address.trim() || undefined,
        taxNumber: addForm.taxNumber.trim() || undefined,
        creditLimit: addForm.creditLimit !== "" ? Number(addForm.creditLimit) : 0,
        openingBalance: addForm.openingBalance !== "" ? Number(addForm.openingBalance) : 0,
        discountType,
        discountValue: parsedDiscount.value,
        discountPercent: parsedDiscount.value,
      });
      const savedData = res.data?.data;
      const discountPersisted =
        parsedDiscount.value === 0 ||
        (savedData &&
          (savedData.discountValue !== undefined || savedData.discountPercent !== undefined) &&
          Number(savedData.discountValue ?? savedData.discountPercent) === parsedDiscount.value);
      setAddOpen(false);
      setAddForm(EMPTY_ADD_FORM);
      await fetchCustomers({ refresh: true, keepNotice: true });
      setNotice(
        discountPersisted
          ? { type: "success", msg: `Customer "${trimmedName}" added successfully.` }
          : {
              type: "warning",
              msg: `Customer "${trimmedName}" was created, but the running API server did not persist the discount. Please apply the pending Prisma migration and restart the backend API server.`,
            }
      );
    } catch (err) {
      setAddError(extractApiError(err));
    } finally {
      setAdding(false);
    }
  };

  // ── view modal ─────────────────────────────────────────────────────────────
  const openViewModal = async (record) => {
    setViewTarget(null);
    setViewError("");
    setViewLoading(true);
    setViewOpen(true);
    try {
      const res = await apiClient.get(`/customers/${record.id}`);
      const d = res.data?.data;
      setViewTarget(d ? { ...d, code: record.Code } : null);
    } catch (err) {
      setViewError(extractApiError(err));
    } finally {
      setViewLoading(false);
    }
  };

  const closeViewModal = () => {
    setViewOpen(false);
    setViewTarget(null);
    setViewError("");
  };

  // ── edit modal ─────────────────────────────────────────────────────────────
  const openEditModal = async (record) => {
    setEditTarget(record);
    setEditError("");
    setEditLoading(true);
    setEditForm({
      name: record.name || "",
      customerType: record.customerType || "",
      email: record.rawEmail || "",
      phone: record.rawPhone || "",
      address: record.rawAddress || "",
      taxNumber: record.taxNumber || "",
      creditLimit: String(record.creditLimit ?? 0),
      discountType: record.discountType === "FIXED" ? "FIXED" : "PERCENTAGE",
      discountPercent: String(record.discountPercent ?? 0),
    });
    try {
      const res = await apiClient.get(`/customers/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setEditTarget({ ...d, Code: record.Code });
        setEditForm({
          name: d.name || "",
          customerType: d.customerType || "",
          email: d.email || "",
          phone: d.phone || "",
          address: d.address || "",
          taxNumber: d.taxNumber || "",
          creditLimit: String(d.creditLimit ?? 0),
          discountType: d.discountType === "FIXED" ? "FIXED" : "PERCENTAGE",
          discountPercent: String(d.discountValue ?? d.discountPercent ?? 0),
        });
      }
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditLoading(false);
    }
  };

  const closeEditModal = () => {
    if (editing) return;
    setEditTarget(null);
    setEditError("");
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    const trimmedName = editForm.name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      setEditError("Customer name must be at least 2 characters.");
      return;
    }
    if (!editForm.customerType || !CUSTOMER_TYPE_LABELS[editForm.customerType]) {
      setEditError("Please select a customer type.");
      return;
    }
    const trimmedEmail = editForm.email.trim();
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setEditError("Please enter a valid email address.");
      return;
    }
    const trimmedPhone = normalizePhone(editForm.phone);
    if (!trimmedPhone && (editTarget.phone || editTarget.rawPhone)) {
      setEditError("Phone number is required.");
      return;
    }
    if (trimmedPhone && !isValidPhone(trimmedPhone)) {
      setEditError("Please enter a valid phone number (e.g. 03001234567, +923001234567, or international format).");
      return;
    }
    if (editForm.creditLimit !== "" && Number(editForm.creditLimit) < 0) {
      setEditError("Credit limit cannot be negative.");
      return;
    }
    const discountType = editForm.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
    const parsedDiscount = validateDiscountValue(editForm.discountPercent, discountType);
    if (parsedDiscount.error) {
      setEditError(parsedDiscount.error);
      return;
    }

    setEditing(true);
    setEditError("");
    try {
      const res = await apiClient.put(`/customers/${editTarget.id}`, {
        name: trimmedName,
        ...(editForm.customerType ? { customerType: editForm.customerType } : {}),
        email: trimmedEmail || null,
        phone: trimmedPhone || null,
        address: editForm.address.trim() || null,
        taxNumber: editForm.taxNumber.trim() || null,
        creditLimit: editForm.creditLimit !== "" ? Number(editForm.creditLimit) : 0,
        discountType,
        discountValue: parsedDiscount.value,
        discountPercent: parsedDiscount.value,
      });
      const savedData = res.data?.data;
      const discountPersisted =
        parsedDiscount.value === 0 ||
        (savedData &&
          (savedData.discountValue !== undefined || savedData.discountPercent !== undefined) &&
          Number(savedData.discountValue ?? savedData.discountPercent) === parsedDiscount.value);
      setEditTarget(null);
      await fetchCustomers({ refresh: true, keepNotice: true });
      setNotice(
        discountPersisted
          ? { type: "success", msg: `Customer "${trimmedName}" updated successfully.` }
          : {
              type: "warning",
              msg: `Customer "${trimmedName}" was saved, but the running API server did not persist the discount. Please apply the pending Prisma migration and restart the backend API server.`,
            }
      );
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditing(false);
    }
  };

  // ── delete modal ───────────────────────────────────────────────────────────
  const openDeleteModal = async (record) => {
    setDeleteTarget({
      ...record,
      quotationsCount: 0,
      giftCardsCount: 0,
    });
    setDeleteError("");
    setDeleteLoading(true);
    try {
      const res = await apiClient.get(`/customers/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setDeleteTarget({
          ...record,
          totalOrders: d.totalOrders ?? record.totalOrders ?? 0,
          quotationsCount: d.quotationsCount ?? 0,
          giftCardsCount: d.giftCardsCount ?? 0,
        });
      }
    } catch (err) {
      setDeleteError(extractApiError(err));
    } finally {
      setDeleteLoading(false);
    }
  };

  const closeDeleteModal = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError("");
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const deletedName = deleteTarget.CustomerName;
      await apiClient.delete(`/customers/${deleteTarget.id}`);
      setDeleteTarget(null);
      await fetchCustomers({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Customer "${deletedName}" deleted successfully.` });
    } catch (err) {
      setDeleteError(extractApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  // ── columns ────────────────────────────────────────────────────────────────
  const columns = [
    {
      title: "Code",
      dataIndex: "Code",
      sorter: (a, b) => (a.Code || "").localeCompare(b.Code || ""),
    },
    {
      title: "Customer",
      dataIndex: "CustomerName",
      render: (text) => (
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center fw-semibold text-white flex-shrink-0"
            style={{ width: 32, height: 32, fontSize: 12, backgroundColor: "#0E1B42" }}
          >
            {getInitials(text)}
          </span>
          <span className="fw-medium">{text}</span>
        </div>
      ),
      sorter: (a, b) => (a.CustomerName || "").localeCompare(b.CustomerName || ""),
    },
    {
      title: "Customer Type",
      dataIndex: "CustomerTypeLabel",
      render: (label, record) => (
        <span className={`badge ${getCustomerTypeBadgeClass(record.customerType)} badge-xs text-nowrap`}>
          {label}
        </span>
      ),
      sorter: (a, b) => (a.CustomerTypeLabel || "").localeCompare(b.CustomerTypeLabel || ""),
    },
    {
      title: "Email",
      dataIndex: "Email",
      sorter: (a, b) => (a.Email || "").localeCompare(b.Email || ""),
    },
    {
      title: "Phone",
      dataIndex: "Phone",
      sorter: (a, b) => (a.Phone || "").localeCompare(b.Phone || ""),
    },
    {
      title: "Discount",
      dataIndex: "discountPercent",
      render: (val, record) => {
        const num = Number(val || 0);
        const label = formatCustomerDiscount(num, record.discountType);
        return num > 0 ? (
          <span className="badge badge-soft-success badge-xs fw-semibold">{label}</span>
        ) : (
          <span className="text-muted">0%</span>
        );
      },
      sorter: (a, b) => Number(a.discountPercent || 0) - Number(b.discountPercent || 0),
    },
    {
      title: "Country",
      dataIndex: "Country",
      sorter: (a, b) => (a.Country || "").localeCompare(b.Country || ""),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (val) => (
        <span className={`badge ${val === "Active" ? "badge-success" : "badge-danger"} d-inline-flex align-items-center badge-xs`}>
          <i className="ti ti-point-filled me-1" />
          {val}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "Action",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2 text-primary"
              to={`/customers/${record.id}`}
              title="Credit & Lifetime Ledger"
            >
              <i className="ti ti-book" />
            </Link>
            <Link
              className="me-2 p-2"
              to="#"
              title="View Customer"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            {canEditOperationalRecords() && (
              <Link
                className="me-2 p-2"
                to="#"
                title="Edit Customer"
                onClick={(e) => {
                  e.preventDefault();
                  openEditModal(record);
                }}
              >
                <i className="ti ti-edit" />
              </Link>
            )}
            {canDeleteOperationalRecords() && (
              <Link
                className="p-2 text-danger"
                to="#"
                title="Delete Customer"
                onClick={(e) => {
                  e.preventDefault();
                  openDeleteModal(record);
                }}
              >
                <i className="ti ti-trash" />
              </Link>
            )}
          </div>
        </div>
      ),
    },
  ];

  const isLegacyWalkIn =
    deleteTarget?.CustomerName?.trim().toLowerCase() === "walk-in customer";
  const linkedCount =
    (deleteTarget?.totalOrders ?? 0) +
    (deleteTarget?.quotationsCount ?? 0) +
    (deleteTarget?.giftCardsCount ?? 0);
  const deleteBlocked = isLegacyWalkIn || linkedCount > 0;

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          {/* ── Page Header ── */}
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Customers</h4>
                <h6>Manage your customers</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons
                onPdf={handlePdfExport}
                onExcel={handleExcelExport}
              />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <Link
                to="#"
                className="btn btn-primary text-white"
                onClick={(e) => {
                  e.preventDefault();
                  openAddModal();
                }}
              >
                <i className="ti ti-circle-plus me-1" />
                Add Customer
              </Link>
            </div>
          </div>

          {notice.msg && (
            <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`} role="alert">
              {notice.msg}
              <button
                type="button"
                className="btn-close"
                onClick={() => setNotice({ type: "", msg: "" })}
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

          {/* ── Customer Table Card ── */}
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
                    placeholder="Search name, email, or phone..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setTableResetKey((k) => k + 1);
                    }}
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
                    {customerTypeFilter === "ALL"
                      ? "All Customer Types"
                      : formatCustomerType(customerTypeFilter)}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${customerTypeFilter === "ALL" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          handleCustomerTypeFilterChange("ALL");
                        }}
                      >
                        All Customer Types
                      </Link>
                    </li>
                    {CUSTOMER_TYPE_OPTIONS.map((opt) => (
                      <li key={opt.value}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${customerTypeFilter === opt.value ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            handleCustomerTypeFilterChange(opt.value);
                          }}
                        >
                          {opt.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="dropdown me-2">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {statusFilter === "ALL"
                      ? "All Customers"
                      : statusFilter === "ACTIVE"
                      ? "Active"
                      : "Inactive"}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${statusFilter === "ALL" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          handleStatusChange("ALL");
                        }}
                      >
                        All Customers
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${statusFilter === "ACTIVE" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          handleStatusChange("ACTIVE");
                        }}
                      >
                        Active
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${statusFilter === "INACTIVE" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          handleStatusChange("INACTIVE");
                        }}
                      >
                        Inactive
                      </Link>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="card-body">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" role="status" />
                </div>
              )}
              <div className={`table-responsive${loading ? " d-none" : ""}`}>
                <Table props={tableResetKey} columns={columns} dataSource={data} hideSearch />
                {!loading && data.length === 0 && (
                  <div className="text-center py-4 text-muted">
                    {statusFilter === "INACTIVE"
                      ? "No inactive customers found."
                      : customerTypeFilter !== "ALL"
                      ? `No ${formatCustomerType(customerTypeFilter)} customers found${searchQuery ? ` matching "${searchQuery}"` : ""}.`
                      : searchQuery
                      ? `No customers matched "${searchQuery}".`
                      : "No customers found."}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* ══ ADD CUSTOMER MODAL ════════════════════════════════════════════════ */}
      {addOpen && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4>Add Customer</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white"
                  style={MODAL_CLOSE_BTN_STYLE}
                  onClick={closeAddModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true" style={{ lineHeight: 1, display: "block", marginTop: -1 }}>×</span>
                </button>
              </div>
              <form onSubmit={handleAddSubmit} noValidate>
                <div className="modal-body">
                  {addError && <div className="alert alert-danger py-2">{addError}</div>}
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Customer Name <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Bilal Ahmed"
                        value={addForm.name}
                        onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Customer Category <span className="text-danger ms-1">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={addForm.customerType || "WALK_IN"}
                        disabled={(() => {
                          try {
                            const u = JSON.parse(localStorage.getItem("user") || "{}");
                            return String(u?.role || "").toUpperCase() === "CASHIER";
                          } catch {
                            return false;
                          }
                        })()}
                        onChange={(e) => setAddForm({ ...addForm, customerType: e.target.value })}
                        required
                      >
                        <option value="">Select Customer Category</option>
                        {CUSTOMER_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Email <span className="text-muted">(optional)</span></label>
                      <input
                        type="email"
                        className="form-control"
                        placeholder="customer@example.com"
                        value={addForm.email}
                        onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Phone Number <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="tel"
                        className="form-control"
                        placeholder="03001234567 or +923001234567"
                        value={addForm.phone}
                        onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-12 mb-3">
                      <label className="form-label">Address <span className="text-muted">(optional)</span></label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Street, City"
                        value={addForm.address}
                        onChange={(e) => setAddForm({ ...addForm, address: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Tax / NTN</label>
                      <input
                        type="text"
                        className="form-control"
                        value={addForm.taxNumber}
                        onChange={(e) => setAddForm({ ...addForm, taxNumber: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Credit Limit (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        placeholder="0"
                        value={addForm.creditLimit}
                        onChange={(e) => setAddForm({ ...addForm, creditLimit: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Opening Balance</label>
                      <input
                        type="number"
                        step="0.01"
                        className="form-control"
                        placeholder="0"
                        value={addForm.openingBalance}
                        onChange={(e) => setAddForm({ ...addForm, openingBalance: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Type</label>
                      <select
                        className="form-select"
                        value={addForm.discountType}
                        onChange={(e) => setAddForm({ ...addForm, discountType: e.target.value })}
                      >
                        {DISCOUNT_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Value <span className="text-danger">*</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={addForm.discountType === "PERCENTAGE" ? "100" : undefined}
                        step="0.01"
                        className="form-control"
                        placeholder="0"
                        value={addForm.discountPercent}
                        onChange={(e) => setAddForm({ ...addForm, discountPercent: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary me-2" onClick={closeAddModal} disabled={adding}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={adding}>
                    {adding ? (
                      <><span className="spinner-border spinner-border-sm me-1" /> Saving…</>
                    ) : "Add Customer"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ══ VIEW CUSTOMER MODAL ═══════════════════════════════════════════════ */}
      {viewOpen && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4>Customer Details</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white"
                  style={MODAL_CLOSE_BTN_STYLE}
                  onClick={closeViewModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true" style={{ lineHeight: 1, display: "block", marginTop: -1 }}>×</span>
                </button>
              </div>
              <div className="modal-body">
                {viewLoading ? (
                  <div className="text-center py-4"><div className="spinner-border text-primary" /></div>
                ) : viewError ? (
                  <div className="alert alert-danger py-2 mb-0">{viewError}</div>
                ) : viewTarget ? (
                  <table className="table table-sm table-bordered mb-0">
                    <tbody>
                      <tr><th className="text-muted" style={{ width: "40%" }}>Customer Code</th><td>{viewTarget.code || "—"}</td></tr>
                      <tr><th className="text-muted">Customer Name</th><td><strong>{viewTarget.name}</strong></td></tr>
                      <tr><th className="text-muted">Customer Type</th><td>{formatCustomerType(viewTarget.customerType)}</td></tr>
                      <tr><th className="text-muted">Email</th><td>{viewTarget.email || "—"}</td></tr>
                      <tr><th className="text-muted">Phone</th><td>{viewTarget.phone || "—"}</td></tr>
                      <tr><th className="text-muted">Address</th><td>{viewTarget.address || "—"}</td></tr>
                      <tr><th className="text-muted">Country</th><td>{viewTarget.country || "Pakistan"}</td></tr>
                      <tr><th className="text-muted">Status</th><td>{viewTarget.isActive === false ? "Inactive" : "Active"}</td></tr>
                      <tr><th className="text-muted">Tax / NTN</th><td>{viewTarget.taxNumber || "—"}</td></tr>
                      <tr><th className="text-muted">Loyalty</th><td>{viewTarget.loyaltyTier || "BRONZE"} ({viewTarget.loyaltyPoints ?? 0} pts)</td></tr>
                      <tr>
                        <th className="text-muted">Customer Discount</th>
                        <td>
                          <span className="fw-semibold">
                            {formatCustomerDiscount(viewTarget.discountValue ?? viewTarget.discountPercent, viewTarget.discountType)}
                          </span>{" "}
                          <span className="text-muted small">
                            ({viewTarget.discountType === "FIXED" ? "Fixed (Rs)" : "Percentage (%)"})
                          </span>
                        </td>
                      </tr>
                      <tr><th className="text-muted">Credit Limit</th><td>{fmtPkr(viewTarget.creditLimit)}</td></tr>
                      <tr><th className="text-muted">Current Balance</th><td>{fmtPkr(viewTarget.currentBalance)}</td></tr>
                      <tr><th className="text-muted">Linked Sales</th><td>{viewTarget.totalOrders ?? 0} ({fmtPkr(viewTarget.totalPurchases)})</td></tr>
                      <tr><th className="text-muted">Added Date</th><td>{fmtDate(viewTarget.createdAt)}</td></tr>
                    </tbody>
                  </table>
                ) : (
                  <div className="text-muted text-center py-3">No customer details available.</div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeViewModal}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ EDIT CUSTOMER MODAL ═══════════════════════════════════════════════ */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4>Edit Customer</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white"
                  style={MODAL_CLOSE_BTN_STYLE}
                  onClick={closeEditModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true" style={{ lineHeight: 1, display: "block", marginTop: -1 }}>×</span>
                </button>
              </div>
              <form onSubmit={handleEditSubmit} noValidate>
                <div className="modal-body">
                  {editLoading && (
                    <div className="text-center py-2 mb-2">
                      <span className="spinner-border spinner-border-sm text-primary me-2" />
                      <span className="text-muted small">Loading latest details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Customer Name <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Customer Type <span className="text-danger ms-1">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={editForm.customerType}
                        onChange={(e) => setEditForm({ ...editForm, customerType: e.target.value })}
                        required
                      >
                        {!editForm.customerType && <option value="">Not Assigned</option>}
                        {CUSTOMER_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Email <span className="text-muted">(optional)</span></label>
                      <input
                        type="email"
                        className="form-control"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Phone Number{" "}
                        {editTarget.phone || editTarget.rawPhone ? (
                          <span className="text-danger ms-1">*</span>
                        ) : (
                          <span className="text-muted">(optional)</span>
                        )}
                      </label>
                      <input
                        type="tel"
                        className="form-control"
                        placeholder="03001234567 or +923001234567"
                        value={editForm.phone}
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                      />
                    </div>
                    <div className="col-12 mb-3">
                      <label className="form-label">Address <span className="text-muted">(optional)</span></label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.address}
                        onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Tax / NTN</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.taxNumber}
                        onChange={(e) => setEditForm({ ...editForm, taxNumber: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Credit Limit (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={editForm.creditLimit}
                        onChange={(e) => setEditForm({ ...editForm, creditLimit: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Type</label>
                      <select
                        className="form-select"
                        value={editForm.discountType || "PERCENTAGE"}
                        onChange={(e) => setEditForm({ ...editForm, discountType: e.target.value })}
                      >
                        {DISCOUNT_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Value <span className="text-danger">*</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={(editForm.discountType || "PERCENTAGE") === "PERCENTAGE" ? "100" : undefined}
                        step="0.01"
                        className="form-control"
                        placeholder="0"
                        value={editForm.discountPercent}
                        onChange={(e) => setEditForm({ ...editForm, discountPercent: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary me-2" onClick={closeEditModal} disabled={editing}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={editing || editLoading}>
                    {editing ? (
                      <><span className="spinner-border spinner-border-sm me-1" /> Saving…</>
                    ) : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ══ DELETE CUSTOMER CONFIRMATION MODAL ════════════════════════════════ */}
      {deleteTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-sm">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4>Delete Customer</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white"
                  style={MODAL_CLOSE_BTN_STYLE}
                  onClick={closeDeleteModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true" style={{ lineHeight: 1, display: "block", marginTop: -1 }}>×</span>
                </button>
              </div>
              <div className="modal-body text-center">
                <i className="ti ti-trash text-danger mb-2 d-inline-block" style={{ fontSize: 36 }} />
                <p className="mb-1">
                  Are you sure you want to delete <strong>{deleteTarget.CustomerName}</strong>{" "}
                  (Code: <strong>{deleteTarget.Code}</strong>)?
                </p>
                {deleteLoading ? (
                  <div className="py-2">
                    <span className="spinner-border spinner-border-sm text-primary me-2" />
                    <span className="text-muted small">Checking linked transactions…</span>
                  </div>
                ) : isLegacyWalkIn ? (
                  <div className="alert alert-warning py-2 text-start mt-2 mb-0">
                    The legacy Walk-in Customer record is protected and cannot be deleted.
                  </div>
                ) : linkedCount > 0 ? (
                  <div className="alert alert-warning py-2 text-start mt-2 mb-0">
                    This customer is linked to <strong>{linkedCount}</strong> historical record
                    {linkedCount !== 1 ? "s" : ""} ({deleteTarget.totalOrders ?? 0} sale(s),{" "}
                    {deleteTarget.quotationsCount ?? 0} quotation(s),{" "}
                    {deleteTarget.giftCardsCount ?? 0} gift card(s)) and cannot be permanently deleted.
                  </div>
                ) : (
                  <p className="text-muted small mb-0">
                    This customer has no linked transactions and can be safely deleted.
                  </p>
                )}
                {deleteError && <div className="alert alert-danger py-2 mt-2 mb-0">{deleteError}</div>}
              </div>
              <div className="modal-footer justify-content-center">
                <button type="button" className="btn btn-secondary me-2" onClick={closeDeleteModal} disabled={deleting}>
                  Cancel
                </button>
                {!deleteBlocked && !deleteLoading && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deleting}
                    onClick={handleDeleteConfirm}
                  >
                    {deleting ? (
                      <><span className="spinner-border spinner-border-sm me-1" /> Deleting…</>
                    ) : "Yes, Delete"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Customers;
