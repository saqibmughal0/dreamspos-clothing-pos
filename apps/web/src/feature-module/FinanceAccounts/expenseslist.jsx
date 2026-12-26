import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../core/apiClient";
import { canDeleteOperationalRecords, canEditOperationalRecords } from "../../core/utils/rbac";
import {
  exportExpensesToPdf,
  exportExpensesToExcel,
} from "../../core/utils/productExport";

const STATUS_OPTIONS = [
  { key: "ALL", label: "All Statuses" },
  { key: "Recorded", label: "Recorded" },
  { key: "Posted", label: "Posted" },
  { key: "Cancelled", label: "Cancelled" },
];

const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK_TRANSFER", label: "Bank Transfer" },
  { value: "CARD", label: "Card" },
  { value: "JAZZCASH", label: "JazzCash" },
  { value: "EASYPAISA", label: "Easypaisa" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "SPLIT", label: "Split Payment" },
  { value: "UNPAID", label: "Unpaid" },
];

function isCashDrawerEligibleMethod(method) {
  const m = String(method || "").toUpperCase();
  return m === "CASH" || m === "SPLIT";
}

function formatPaymentMethodLabel(method) {
  const found = PAYMENT_METHODS.find((p) => p.value === String(method || "").toUpperCase());
  return found ? found.label : method || "Cash";
}

function formatPaymentSourceSummary(e) {
  if (e.paymentSource === "POS_CASH_REGISTER") {
    const branch = e.storeName ? `${e.storeName} — ` : "";
    const reg = e.registerReference || e.registerName || "POS Register";
    const splitNote =
      String(e.paymentMethod || "").toUpperCase() === "SPLIT" && Number(e.cashRegisterAmount || 0) > 0
        ? ` (Drawer: ${formatPkr(e.cashRegisterAmount)})`
        : "";
    return `POS Register: ${branch}${reg}${splitNote}`;
  }
  if (e.paymentSource === "CASH_ACCOUNT") {
    return e.accountName ? `Cash Account: ${e.accountName}` : "Another Cash Account (Non-POS)";
  }
  return formatPaymentMethodLabel(e.paymentMethod);
}

function formatPkr(val) {
  return `Rs ${Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function mapExpenseRow(e, idx) {
  const amountNum = Number(e.amount ?? 0);
  const taxAmountNum = Number(e.taxAmount ?? 0);
  const totalAmountNum = Number(e.totalAmount ?? amountNum + taxAmountNum);
  return {
    id: e.id,
    key: e.id || idx,
    reference: e.expenseNumber,
    expenseNumber: e.expenseNumber,
    categoryId: e.categoryId,
    categoryName: e.categoryName || "",
    description: e.notes || "—",
    notes: e.notes || "",
    rawDate: e.date,
    date: e.date ? new Date(e.date).toLocaleDateString("en-PK") : "",
    amountNum,
    taxAmountNum,
    totalAmountNum,
    amount: formatPkr(totalAmountNum),
    paymentMethod: e.paymentMethod || "CASH",
    paymentSource: e.paymentSource || null,
    storeId: e.storeId || null,
    storeName: e.storeName || "",
    registerId: e.registerId || null,
    registerName: e.registerName || "",
    registerReference: e.registerReference || "",
    registerSessionId: e.registerSessionId || null,
    registerSessionStatus: e.registerSessionStatus || null,
    accountId: e.accountId || null,
    accountName: e.accountName || "",
    cashRegisterAmount: Number(e.cashRegisterAmount ?? 0),
    paymentSourceSummary: formatPaymentSourceSummary(e),
    referenceNumber: e.referenceNumber || "",
    isPosted: Boolean(e.isPosted),
    isCancelled: Boolean(e.isCancelled) || e.status === "Cancelled",
    isClosedShiftLocked: e.registerSessionStatus === "CLOSED",
    status: e.status || (e.isPosted ? "Posted" : "Recorded"),
  };
}

const EMPTY_FORM = {
  categoryId: "",
  date: new Date().toISOString().slice(0, 10),
  amount: "",
  taxAmount: "0",
  paymentMethod: "CASH",
  paymentSource: "CASH_ACCOUNT",
  registerSessionId: "",
  accountId: "",
  cashRegisterAmount: "",
  referenceNumber: "",
  notes: "",
};

const ExpensesList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [categories, setCategories] = useState([]);
  const [paymentSources, setPaymentSources] = useState({
    activeRegisterSessions: [],
    userActiveSessionId: null,
    cashAccounts: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateRangeError, setDateRangeError] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [tableResetKey, setTableResetKey] = useState(0);

  // Add modal state
  const [addForm, setAddForm] = useState(EMPTY_FORM);
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);

  // View modal state
  const [viewTarget, setViewTarget] = useState(null);

  // Edit modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [editError, setEditError] = useState(null);
  const [editing, setEditing] = useState(false);

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const isFetchingRef = useRef(false);

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiClient.get("/finance/expense-categories");
      const list = res.data?.data || [];
      setCategories(Array.isArray(list) ? list : []);
    } catch {
      setCategories([]);
    }
  }, []);

  const loadPaymentSources = useCallback(async () => {
    try {
      const res = await apiClient.get("/finance/expense-payment-sources");
      const data = res.data?.data || {};
      setPaymentSources({
        activeRegisterSessions: Array.isArray(data.activeRegisterSessions)
          ? data.activeRegisterSessions
          : [],
        userActiveSessionId: data.userActiveSessionId || null,
        cashAccounts: Array.isArray(data.cashAccounts) ? data.cashAccounts : [],
      });
    } catch {
      setPaymentSources({
        activeRegisterSessions: [],
        userActiveSessionId: null,
        cashAccounts: [],
      });
    }
  }, []);

  const fetchExpenses = useCallback(
    async ({
      isRefresh = false,
      search = searchQuery,
      categoryId = categoryFilter,
      status = statusFilter,
      from = fromDate,
      to = toDate,
    } = {}) => {
      if (from && to && from > to) {
        setDateRangeError("From Date cannot be later than To Date.");
        return;
      }
      setDateRangeError("");
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = { limit: 1000 };
        if (categoryId && categoryId !== "ALL") params.categoryId = categoryId;
        if (status && status !== "ALL") params.status = status;
        if (search && search.trim()) params.search = search.trim();
        if (from) params.fromDate = from;
        if (to) params.toDate = to;

        const res = await apiClient.get("/finance/expenses", { params });
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapExpenseRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load expenses",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, categoryFilter, statusFilter, fromDate, toDate]
  );

  useEffect(() => {
    loadCategories();
    loadPaymentSources();
  }, [loadCategories, loadPaymentSources]);

  useEffect(() => {
    if (fromDate && toDate && fromDate > toDate) {
      setDateRangeError("From Date cannot be later than To Date.");
      return;
    }
    setDateRangeError("");
    setTableResetKey((k) => k + 1);
    const timer = setTimeout(() => {
      fetchExpenses({
        search: searchQuery,
        categoryId: categoryFilter,
        status: statusFilter,
        from: fromDate,
        to: toDate,
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, categoryFilter, statusFilter, fromDate, toDate, fetchExpenses]);

  const handleRefresh = useCallback(() => {
    loadCategories();
    loadPaymentSources();
    fetchExpenses({
      isRefresh: true,
      search: searchQuery,
      categoryId: categoryFilter,
      status: statusFilter,
      from: fromDate,
      to: toDate,
    });
  }, [loadCategories, loadPaymentSources, fetchExpenses, searchQuery, categoryFilter, statusFilter, fromDate, toDate]);

  const fetchAllMatchingForExport = async () => {
    if (fromDate && toDate && fromDate > toDate) {
      throw new Error("From Date cannot be later than To Date.");
    }
    const params = { limit: 2000 };
    if (categoryFilter && categoryFilter !== "ALL") params.categoryId = categoryFilter;
    if (statusFilter && statusFilter !== "ALL") params.status = statusFilter;
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    if (fromDate) params.fromDate = fromDate;
    if (toDate) params.toDate = toDate;
    const res = await apiClient.get("/finance/expenses", { params });
    return (res.data?.data?.items || []).map(mapExpenseRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No expense records match the current filters to export." });
        return;
      }
      const catName =
        categoryFilter === "ALL"
          ? "ALL"
          : categories.find((c) => c.id === categoryFilter)?.name || "ALL";
      exportExpensesToPdf(rows, {
        categoryName: catName,
        status: statusFilter,
        search: searchQuery,
        fromDate,
        toDate,
      });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, categoryFilter, statusFilter, searchQuery, fromDate, toDate, categories]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No expense records match the current filters to export." });
        return;
      }
      exportExpensesToExcel(rows, { fromDate, toDate });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, categoryFilter, statusFilter, searchQuery, fromDate, toDate]);

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (adding) return;
    setAddError(null);

    if (!addForm.categoryId) {
      setAddError("Please select an expense category.");
      return;
    }
    const amt = Number(addForm.amount);
    const tax = Number(addForm.taxAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0) {
      setAddError("Expense amount must be greater than 0.");
      return;
    }
    if (!Number.isFinite(tax) || tax < 0) {
      setAddError("Tax amount cannot be negative.");
      return;
    }

    const method = addForm.paymentMethod || "CASH";
    const eligibleForDrawer = isCashDrawerEligibleMethod(method);
    const wantsPosDrawer = eligibleForDrawer && addForm.paymentSource === "POS_CASH_REGISTER";
    const totalAmt = Math.round((amt + tax) * 100) / 100;

    if (wantsPosDrawer && !addForm.registerSessionId) {
      setAddError("Please select an active POS cash register shift or choose another cash account.");
      return;
    }

    let splitCashDrawerAmt;
    if (wantsPosDrawer && method === "SPLIT") {
      const parsedSplit = Number(addForm.cashRegisterAmount);
      if (!Number.isFinite(parsedSplit) || parsedSplit <= 0) {
        setAddError("Enter the positive cash amount paid from the POS cash drawer for this split expense.");
        return;
      }
      if (parsedSplit > totalAmt) {
        setAddError("Cash paid from the POS drawer cannot exceed the total expense amount.");
        return;
      }
      splitCashDrawerAmt = parsedSplit;
    }

    setAdding(true);
    try {
      await apiClient.post("/finance/expenses", {
        categoryId: addForm.categoryId,
        amount: amt,
        taxAmount: tax,
        paymentMethod: method,
        paymentSource: eligibleForDrawer ? addForm.paymentSource : "OTHER",
        registerSessionId: wantsPosDrawer ? addForm.registerSessionId : null,
        accountId: !wantsPosDrawer && addForm.accountId ? addForm.accountId : null,
        cashRegisterAmount: wantsPosDrawer
          ? method === "SPLIT"
            ? splitCashDrawerAmt
            : totalAmt
          : 0,
        referenceNumber: addForm.referenceNumber.trim() || undefined,
        date: addForm.date ? new Date(addForm.date).toISOString() : undefined,
        notes: addForm.notes.trim() || undefined,
      });
      setAddForm(EMPTY_FORM);
      document.querySelector("#add-units .btn-close, #add-units .close")?.click();
      window.dispatchEvent(new CustomEvent("pos:financial-updated"));
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: "Expense recorded successfully." });
    } catch (err) {
      setAddError(err?.response?.data?.message || err?.message || "Failed to create expense");
    } finally {
      setAdding(false);
    }
  };

  const openViewModal = async (record) => {
    setViewTarget(record);
    try {
      const res = await apiClient.get(`/finance/expenses/${record.id}`);
      if (res.data?.data) {
        setViewTarget(mapExpenseRow(res.data.data));
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || "Expense record could not be loaded",
      });
    }
  };

  const openEditModal = async (record) => {
    setEditError(null);
    loadPaymentSources();
    let target = record;
    try {
      const res = await apiClient.get(`/finance/expenses/${record.id}`);
      if (res.data?.data) {
        target = mapExpenseRow(res.data.data);
      }
    } catch {
      // Fall back to row if needed
    }
    setEditTarget(target);
    setEditForm({
      categoryId: target.categoryId || "",
      date: target.rawDate ? new Date(target.rawDate).toISOString().slice(0, 10) : "",
      amount: String(target.amountNum ?? ""),
      taxAmount: String(target.taxAmountNum ?? 0),
      paymentMethod: target.paymentMethod || "CASH",
      paymentSource: target.paymentSource || "CASH_ACCOUNT",
      registerSessionId: target.registerSessionId || "",
      accountId: target.accountId || "",
      cashRegisterAmount: target.cashRegisterAmount > 0 ? String(target.cashRegisterAmount) : "",
      referenceNumber: target.referenceNumber || "",
      notes: target.notes || "",
    });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editTarget || editing) return;
    setEditError(null);

    if (editTarget.isPosted) {
      setEditError("Cannot edit an expense that has already been posted to a journal entry.");
      return;
    }
    if (editTarget.isClosedShiftLocked) {
      setEditError("Cannot edit an expense linked to a closed cash register shift.");
      return;
    }
    if (editTarget.isCancelled) {
      setEditError("Cannot edit a cancelled expense.");
      return;
    }
    const amt = Number(editForm.amount);
    const tax = Number(editForm.taxAmount || 0);
    if (!editForm.categoryId) {
      setEditError("Expense category is required.");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setEditError("Expense amount must be greater than 0.");
      return;
    }
    if (!Number.isFinite(tax) || tax < 0) {
      setEditError("Tax amount cannot be negative.");
      return;
    }

    const method = editForm.paymentMethod || "CASH";
    const eligibleForDrawer = isCashDrawerEligibleMethod(method);
    const wantsPosDrawer = eligibleForDrawer && editForm.paymentSource === "POS_CASH_REGISTER";
    const totalAmt = Math.round((amt + tax) * 100) / 100;

    if (wantsPosDrawer && !editForm.registerSessionId) {
      setEditError("Please select an active POS cash register shift or choose another cash account.");
      return;
    }

    let splitCashDrawerAmt;
    if (wantsPosDrawer && method === "SPLIT") {
      const parsedSplit = Number(editForm.cashRegisterAmount);
      if (!Number.isFinite(parsedSplit) || parsedSplit <= 0) {
        setEditError("Enter the positive cash amount paid from the POS cash drawer for this split expense.");
        return;
      }
      if (parsedSplit > totalAmt) {
        setEditError("Cash paid from the POS drawer cannot exceed the total expense amount.");
        return;
      }
      splitCashDrawerAmt = parsedSplit;
    }

    setEditing(true);
    try {
      await apiClient.put(`/finance/expenses/${editTarget.id}`, {
        categoryId: editForm.categoryId,
        amount: amt,
        taxAmount: tax,
        paymentMethod: method,
        paymentSource: eligibleForDrawer ? editForm.paymentSource : "OTHER",
        registerSessionId: wantsPosDrawer ? editForm.registerSessionId : null,
        accountId: !wantsPosDrawer && editForm.accountId ? editForm.accountId : null,
        cashRegisterAmount: wantsPosDrawer
          ? method === "SPLIT"
            ? splitCashDrawerAmt
            : totalAmt
          : 0,
        referenceNumber: editForm.referenceNumber.trim() || null,
        date: editForm.date ? new Date(editForm.date).toISOString() : undefined,
        notes: editForm.notes.trim() || null,
      });
      const ref = editTarget.reference;
      setEditTarget(null);
      window.dispatchEvent(new CustomEvent("pos:financial-updated"));
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: `Expense ${ref} updated successfully.` });
    } catch (err) {
      setEditError(err?.response?.data?.message || err?.message || "Failed to update expense");
    } finally {
      setEditing(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      await apiClient.post(`/finance/expenses/${cancelTarget.id}/cancel`);
      const ref = cancelTarget.reference;
      setCancelTarget(null);
      window.dispatchEvent(new CustomEvent("pos:financial-updated"));
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: `Expense ${ref} cancelled and drawer impact reversed.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to cancel expense",
      });
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/finance/expenses/${deleteTarget.id}`);
      const ref = deleteTarget.reference;
      setDeleteTarget(null);
      window.dispatchEvent(new CustomEvent("pos:financial-updated"));
      await fetchExpenses({ isRefresh: true });
      setNotice({ type: "success", text: `Expense ${ref} deleted successfully.` });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to delete expense",
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Reference",
      dataIndex: "reference",
      sorter: (a, b) => (a.reference || "").localeCompare(b.reference || ""),
    },
    {
      title: "Category Name",
      dataIndex: "categoryName",
      sorter: (a, b) => (a.categoryName || "").localeCompare(b.categoryName || ""),
    },
    {
      title: "Description",
      dataIndex: "description",
      sorter: (a, b) => (a.description || "").localeCompare(b.description || ""),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) => new Date(a.rawDate || 0) - new Date(b.rawDate || 0),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      sorter: (a, b) => (a.totalAmountNum || 0) - (b.totalAmountNum || 0),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`badge badge-xs ${
            text === "Cancelled"
              ? "bg-danger"
              : text === "Posted"
              ? "bg-primary"
              : "bg-success"
          }`}
        >
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2 mb-0"
              to="#"
              title="View Expense"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            {canEditOperationalRecords() && !record.isCancelled && !record.isClosedShiftLocked && (
              <Link
                className="me-2 p-2 mb-0"
                to="#"
                title="Edit Expense"
                onClick={(e) => {
                  e.preventDefault();
                  openEditModal(record);
                }}
              >
                <i className="ti ti-edit" />
              </Link>
            )}
            {canEditOperationalRecords() && !record.isCancelled && !record.isPosted && !record.isClosedShiftLocked && (
              <Link
                className="me-2 p-2 mb-0 text-warning"
                to="#"
                title="Cancel Expense"
                onClick={(e) => {
                  e.preventDefault();
                  setCancelTarget(record);
                }}
              >
                <i className="ti ti-ban" />
              </Link>
            )}
            {canDeleteOperationalRecords() && !record.isClosedShiftLocked && (
              <Link
                className="p-2 mb-0 text-danger"
                to="#"
                title="Delete Expense"
                onClick={(e) => {
                  e.preventDefault();
                  setDeleteTarget(record);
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

  const selectedCatLabel =
    categoryFilter === "ALL"
      ? "Category"
      : categories.find((c) => c.id === categoryFilter)?.name || "Category";

  const selectedStatusLabel =
    statusFilter === "ALL"
      ? "Status"
      : STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label || "Status";

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Expenses</h4>
                <h6>Manage your Expenses</h6>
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
                data-bs-toggle="modal"
                data-bs-target="#add-units"
                className="btn btn-primary"
                onClick={() => {
                  loadPaymentSources();
                  const defaultSessionId = paymentSources.userActiveSessionId || "";
                  setAddForm({
                    ...EMPTY_FORM,
                    paymentSource: defaultSessionId ? "POS_CASH_REGISTER" : "CASH_ACCOUNT",
                    registerSessionId: defaultSessionId,
                  });
                  setAddError(null);
                }}
              >
                <PlusCircle className="me-2" />
                Add Expenses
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
                    placeholder="Search reference, category, description, or amount..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap gap-2">
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="exp-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                    From
                  </label>
                  <input
                    id="exp-from-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 148, height: 36 }}
                    aria-label="From Date"
                    title="From Date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => setFromDate(e.target.value)}
                  />
                </div>
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="exp-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                    To
                  </label>
                  <input
                    id="exp-to-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 148, height: 36 }}
                    aria-label="To Date"
                    title="To Date"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(e) => setToDate(e.target.value)}
                  />
                </div>
                {(fromDate || toDate) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    style={{ height: 36, flex: "0 0 auto" }}
                    onClick={() => {
                      setFromDate("");
                      setToDate("");
                      setDateRangeError("");
                    }}
                    title="Reset Dates"
                  >
                    Reset Dates
                  </button>
                )}
                <div className="dropdown">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    {selectedCatLabel}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    <li>
                      <Link
                        to="#"
                        className={`dropdown-item rounded-1 ${categoryFilter === "ALL" ? "active" : ""}`}
                        onClick={(e) => {
                          e.preventDefault();
                          setCategoryFilter("ALL");
                        }}
                      >
                        All Categories
                      </Link>
                    </li>
                    {categories.map((cat) => (
                      <li key={cat.id}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${categoryFilter === cat.id ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setCategoryFilter(cat.id);
                          }}
                        >
                          {cat.name}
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
                    {selectedStatusLabel}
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
              </div>
            </div>
            <div className="card-body pb-0">
              {dateRangeError && (
                <div className="alert alert-warning py-2 fs-13 mb-3">{dateRangeError}</div>
              )}
              <div className="table-responsive">
                {loading ? (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" />
                  </div>
                ) : dataSource.length === 0 ? (
                  <div className="text-center py-5 text-muted">
                    No expenses found for the selected filters.
                  </div>
                ) : (
                  <Table key={tableResetKey} columns={columns} dataSource={dataSource} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* ── Add Expense Modal ── */}
      <div className="modal fade" id="add-units" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-lg modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Expense</h4>
              </div>
              <button
                type="button"
                className="close btn-close"
                data-bs-dismiss="modal"
                aria-label="Close"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={handleAddSubmit}>
              <div className="modal-body">
                {addError && <div className="alert alert-danger py-2">{addError}</div>}
                {categories.length === 0 && (
                  <div className="alert alert-warning py-2">
                    No expense categories found. Please create a category first under{" "}
                    <Link to="/expense-category">Expenses → Expense Category</Link>.
                  </div>
                )}
                <div className="row g-3">
                  <div className="col-md-6">
                    <label className="form-label">
                      Expense Category <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={addForm.categoryId}
                      onChange={(e) => setAddForm({ ...addForm, categoryId: e.target.value })}
                      required
                    >
                      <option value="">Select Category</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">
                      Expense Date <span className="text-danger">*</span>
                    </label>
                    <input
                      type="date"
                      className="form-control"
                      value={addForm.date}
                      onChange={(e) => setAddForm({ ...addForm, date: e.target.value })}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">
                      Amount (Rs) <span className="text-danger">*</span>
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      className="form-control"
                      value={addForm.amount}
                      onChange={(e) => setAddForm({ ...addForm, amount: e.target.value })}
                      required
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Tax Amount (Rs)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control"
                      value={addForm.taxAmount}
                      onChange={(e) => setAddForm({ ...addForm, taxAmount: e.target.value })}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Payment Method</label>
                    <select
                      className="form-select"
                      value={addForm.paymentMethod}
                      onChange={(e) => {
                        const nextMethod = e.target.value;
                        const eligible = isCashDrawerEligibleMethod(nextMethod);
                        setAddForm({
                          ...addForm,
                          paymentMethod: nextMethod,
                          paymentSource: eligible
                            ? addForm.paymentSource === "POS_CASH_REGISTER" || paymentSources.userActiveSessionId
                              ? "POS_CASH_REGISTER"
                              : "CASH_ACCOUNT"
                            : "OTHER",
                          registerSessionId:
                            eligible && !addForm.registerSessionId
                              ? paymentSources.userActiveSessionId || ""
                              : addForm.registerSessionId,
                        });
                      }}
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>
                          {pm.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {isCashDrawerEligibleMethod(addForm.paymentMethod) && (
                    <>
                      <div className="col-md-6">
                        <label className="form-label">
                          Payment Source <span className="text-danger">*</span>
                        </label>
                        <select
                          className="form-select"
                          value={addForm.paymentSource}
                          onChange={(e) =>
                            setAddForm({
                              ...addForm,
                              paymentSource: e.target.value,
                              registerSessionId:
                                e.target.value === "POS_CASH_REGISTER"
                                  ? addForm.registerSessionId ||
                                    paymentSources.userActiveSessionId ||
                                    paymentSources.activeRegisterSessions[0]?.sessionId ||
                                    ""
                                  : "",
                            })
                          }
                        >
                          <option value="POS_CASH_REGISTER">POS Cash Register (Active Shift)</option>
                          <option value="CASH_ACCOUNT">Another Cash Account (Non-POS Drawer)</option>
                        </select>
                      </div>
                      {addForm.paymentSource === "POS_CASH_REGISTER" ? (
                        <div className="col-md-6">
                          <label className="form-label">
                            Active Cash Register Shift <span className="text-danger">*</span>
                          </label>
                          <select
                            className="form-select"
                            value={addForm.registerSessionId}
                            onChange={(e) =>
                              setAddForm({ ...addForm, registerSessionId: e.target.value })
                            }
                            required
                          >
                            <option value="">Select Active Cash Register</option>
                            {paymentSources.activeRegisterSessions.map((s) => (
                              <option key={s.sessionId} value={s.sessionId}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                          {paymentSources.activeRegisterSessions.length === 0 && (
                            <div className="form-text text-warning">
                              No active open cash register shift found. Open a shift or select &quot;Another Cash Account&quot;.
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="col-md-6">
                          <label className="form-label">Cash Account (Optional)</label>
                          <select
                            className="form-select"
                            value={addForm.accountId}
                            onChange={(e) => setAddForm({ ...addForm, accountId: e.target.value })}
                          >
                            <option value="">Default Cash Account (Non-POS Drawer)</option>
                            {paymentSources.cashAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.accountNumber} — {acc.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {addForm.paymentMethod === "SPLIT" &&
                        addForm.paymentSource === "POS_CASH_REGISTER" && (
                          <div className="col-md-6">
                            <label className="form-label">
                              Cash Paid from POS Drawer (Rs) <span className="text-danger">*</span>
                            </label>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              className="form-control"
                              placeholder="Enter portion paid from POS cash drawer"
                              value={addForm.cashRegisterAmount}
                              onChange={(e) =>
                                setAddForm({ ...addForm, cashRegisterAmount: e.target.value })
                              }
                              required
                            />
                            <div className="form-text">
                              Only this portion is deducted from the selected POS cash register.
                            </div>
                          </div>
                        )}
                    </>
                  )}
                  <div className="col-md-6">
                    <label className="form-label">Reference Number (Optional)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Receipt / Bill No."
                      value={addForm.referenceNumber}
                      onChange={(e) => setAddForm({ ...addForm, referenceNumber: e.target.value })}
                    />
                  </div>
                  <div className="col-md-12">
                    <label className="form-label">Description / Notes</label>
                    <textarea
                      className="form-control"
                      rows={3}
                      placeholder="Enter expense details..."
                      value={addForm.notes}
                      onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={adding || categories.length === 0}
                >
                  {adding ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" />
                      Saving…
                    </>
                  ) : (
                    "Save Expense"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── View Expense Modal ── */}
      {viewTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Expense Details — {viewTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setViewTarget(null)} />
              </div>
              <div className="modal-body">
                <table className="table table-sm table-bordered mb-0">
                  <tbody>
                    <tr><th>Reference</th><td>{viewTarget.reference}</td></tr>
                    <tr><th>Category Name</th><td>{viewTarget.categoryName}</td></tr>
                    <tr><th>Date</th><td>{viewTarget.date}</td></tr>
                    <tr><th>Payment Method</th><td>{formatPaymentMethodLabel(viewTarget.paymentMethod)}</td></tr>
                    <tr><th>Payment Source</th><td>{viewTarget.paymentSourceSummary}</td></tr>
                    {viewTarget.paymentSource === "POS_CASH_REGISTER" && (
                      <tr><th>POS Drawer Deduction</th><td className="text-danger fw-semibold">-{formatPkr(viewTarget.cashRegisterAmount)}</td></tr>
                    )}
                    <tr><th>External Ref</th><td>{viewTarget.referenceNumber || "—"}</td></tr>
                    <tr><th>Amount</th><td>{formatPkr(viewTarget.amountNum)}</td></tr>
                    <tr><th>Tax</th><td>{formatPkr(viewTarget.taxAmountNum)}</td></tr>
                    <tr><th>Total</th><td className="fw-bold text-primary">{formatPkr(viewTarget.totalAmountNum)}</td></tr>
                    <tr><th>Status</th><td>{viewTarget.status}</td></tr>
                    <tr><th>Description</th><td>{viewTarget.description}</td></tr>
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewTarget(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Expense Modal ── */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Edit Expense — {editTarget.reference}</h5>
                <button type="button" className="btn-close" onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  {editTarget.isPosted && (
                    <div className="alert alert-warning py-2">
                      This expense is linked to a posted journal entry. Financial edits are blocked to preserve ledger integrity.
                    </div>
                  )}
                  {editTarget.isClosedShiftLocked && (
                    <div className="alert alert-warning py-2">
                      This expense is linked to a closed cash register shift. Edits are locked to preserve historical shift reconciliation.
                    </div>
                  )}
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label">Category Name</label>
                      <select
                        className="form-select"
                        value={editForm.categoryId}
                        onChange={(e) => setEditForm({ ...editForm, categoryId: e.target.value })}
                        disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                        required
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">Expense Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={editForm.date}
                        onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                        disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                        required
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Amount (Rs)</label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        className="form-control"
                        value={editForm.amount}
                        onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
                        disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                        required
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Tax (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={editForm.taxAmount}
                        onChange={(e) => setEditForm({ ...editForm, taxAmount: e.target.value })}
                        disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Payment Method</label>
                      <select
                        className="form-select"
                        value={editForm.paymentMethod}
                        onChange={(e) => {
                          const nextMethod = e.target.value;
                          const eligible = isCashDrawerEligibleMethod(nextMethod);
                          setEditForm({
                            ...editForm,
                            paymentMethod: nextMethod,
                            paymentSource: eligible ? editForm.paymentSource || "CASH_ACCOUNT" : "OTHER",
                          });
                        }}
                        disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                      >
                        {PAYMENT_METHODS.map((pm) => (
                          <option key={pm.value} value={pm.value}>
                            {pm.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {isCashDrawerEligibleMethod(editForm.paymentMethod) && (
                      <>
                        <div className="col-md-6">
                          <label className="form-label">Payment Source</label>
                          <select
                            className="form-select"
                            value={editForm.paymentSource}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                paymentSource: e.target.value,
                                registerSessionId:
                                  e.target.value === "POS_CASH_REGISTER"
                                    ? editForm.registerSessionId ||
                                      paymentSources.userActiveSessionId ||
                                      paymentSources.activeRegisterSessions[0]?.sessionId ||
                                      ""
                                    : "",
                              })
                            }
                            disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                          >
                            <option value="POS_CASH_REGISTER">POS Cash Register (Active Shift)</option>
                            <option value="CASH_ACCOUNT">Another Cash Account (Non-POS Drawer)</option>
                          </select>
                        </div>
                        {editForm.paymentSource === "POS_CASH_REGISTER" ? (
                          <div className="col-md-6">
                            <label className="form-label">Active Cash Register Shift</label>
                            <select
                              className="form-select"
                              value={editForm.registerSessionId}
                              onChange={(e) =>
                                setEditForm({ ...editForm, registerSessionId: e.target.value })
                              }
                              disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                              required
                            >
                              <option value="">Select Active Cash Register</option>
                              {paymentSources.activeRegisterSessions.map((s) => (
                                <option key={s.sessionId} value={s.sessionId}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div className="col-md-6">
                            <label className="form-label">Cash Account (Optional)</label>
                            <select
                              className="form-select"
                              value={editForm.accountId}
                              onChange={(e) => setEditForm({ ...editForm, accountId: e.target.value })}
                              disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                            >
                              <option value="">Default Cash Account (Non-POS Drawer)</option>
                              {paymentSources.cashAccounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.accountNumber} — {acc.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {editForm.paymentMethod === "SPLIT" &&
                          editForm.paymentSource === "POS_CASH_REGISTER" && (
                            <div className="col-md-6">
                              <label className="form-label">Cash Paid from POS Drawer (Rs)</label>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                className="form-control"
                                value={editForm.cashRegisterAmount}
                                onChange={(e) =>
                                  setEditForm({ ...editForm, cashRegisterAmount: e.target.value })
                                }
                                disabled={editTarget.isPosted || editTarget.isClosedShiftLocked}
                                required
                              />
                            </div>
                          )}
                      </>
                    )}
                    <div className="col-md-6">
                      <label className="form-label">Reference Number</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.referenceNumber}
                        onChange={(e) => setEditForm({ ...editForm, referenceNumber: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
                    <div className="col-md-12">
                      <label className="form-label">Description / Notes</label>
                      <textarea
                        className="form-control"
                        rows={3}
                        value={editForm.notes}
                        onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                        disabled={editTarget.isPosted}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditTarget(null)} disabled={editing}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={editing || editTarget.isPosted || editTarget.isClosedShiftLocked}>
                    {editing ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Safe Cancel Confirmation Modal ── */}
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
                <h5 className="modal-title text-warning">
                  <i className="ti ti-ban me-1" />
                  Cancel Expense
                </h5>
                <button type="button" className="btn-close" onClick={() => setCancelTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Cancel expense <strong>{cancelTarget.reference}</strong> ({cancelTarget.amount})?
                </p>
                <p className="text-muted small mb-0">
                  If paid from an open POS cash register shift, its automatic Cash Out deduction will be reversed immediately.
                </p>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                  Keep Expense
                </button>
                <button type="button" className="btn btn-warning btn-sm" onClick={confirmCancel} disabled={cancelling}>
                  {cancelling ? "Cancelling…" : "Confirm Cancel"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Safe Delete Confirmation Modal ── */}
      {deleteTarget && (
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
                  Delete Expense
                </h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete expense <strong>{deleteTarget.reference}</strong> ({deleteTarget.amount})?
                </p>
                <p className="text-muted small mb-0">
                  Only unposted expenses without linked journal entries can be deleted. Posted ledger entries are protected.
                </p>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={confirmDelete} disabled={deleting}>
                  {deleting ? "Deleting…" : "Confirm Delete"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ExpensesList;
