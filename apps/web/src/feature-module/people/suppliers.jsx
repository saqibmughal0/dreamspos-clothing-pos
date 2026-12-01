import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import {
  exportSuppliersToPdf,
  exportSuppliersToExcel,
} from "../../core/utils/productExport";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;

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
  const parts = String(name || "S").trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name || "S").slice(0, 2).toUpperCase();
}

function mapSupplierRow(s, idx) {
  const isActive = s.isActive !== undefined ? Boolean(s.isActive) : true;
  return {
    id: s.id,
    key: s.id || idx,
    code: s.code || `SU${String(idx + 1).padStart(3, "0")}`,
    supplierName: s.name,
    name: s.name,
    email: s.email || "—",
    rawEmail: s.email || "",
    phone: s.phone || "—",
    rawPhone: s.phone || "",
    address: s.address || "—",
    rawAddress: s.address || "",
    country: s.country || "Pakistan",
    status: isActive ? "Active" : "Inactive",
    isActive,
    taxNumber: s.taxNumber || "",
    openingBalance: Number(s.openingBalance ?? 0),
    currentBalance: Number(s.currentBalance ?? 0),
    totalPurchases: Number(s.totalPurchases ?? 0),
    totalOrders: Number(s.totalOrders ?? 0),
    returnsCount: Number(s.returnsCount ?? 0),
    paymentsCount: Number(s.paymentsCount ?? 0),
    createdAt: s.createdAt,
  };
}

const EMPTY_ADD_FORM = {
  name: "",
  email: "",
  phone: "",
  address: "",
  taxNumber: "",
  openingBalance: "",
};

const Suppliers = () => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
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
    email: "",
    phone: "",
    address: "",
    taxNumber: "",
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
  const fetchSuppliers = useCallback(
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

        const res = await apiClient.get("/suppliers", { params });
        const items = res.data?.data?.items || [];
        setData(items.map(mapSupplierRow));
      } catch (err) {
        setNotice({ type: "danger", msg: extractApiError(err) });
        setData([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, statusFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSuppliers();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchSuppliers]);

  const handleRefresh = () => fetchSuppliers({ refresh: true });

  const handleStatusChange = (nextStatus) => {
    setStatusFilter(nextStatus);
    setTableResetKey((k) => k + 1);
  };

  // ── exports ────────────────────────────────────────────────────────────────
  const fetchAllMatchingForExport = async () => {
    const params = { limit: 1000 };
    if (searchQuery.trim()) params.search = searchQuery.trim();
    if (statusFilter !== "ALL") params.status = statusFilter;
    const res = await apiClient.get("/suppliers", { params });
    return (res.data?.data?.items || []).map(mapSupplierRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No suppliers match the current filters to export." });
        return;
      }
      exportSuppliersToPdf(rows, { search: searchQuery.trim(), status: statusFilter });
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
        setNotice({ type: "warning", msg: "No suppliers match the current filters to export." });
        return;
      }
      exportSuppliersToExcel(rows);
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
      setAddError("Supplier name must be at least 2 characters.");
      return;
    }
    const trimmedEmail = addForm.email.trim();
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setAddError("Please enter a valid email address.");
      return;
    }
    const trimmedPhone = addForm.phone.trim();
    if (trimmedPhone && !PHONE_RE.test(trimmedPhone)) {
      setAddError("Please enter a valid phone number (7-20 digits).");
      return;
    }
    if (addForm.openingBalance !== "" && Number(addForm.openingBalance) < 0) {
      setAddError("Opening balance cannot be negative.");
      return;
    }

    setAdding(true);
    setAddError("");
    try {
      await apiClient.post("/suppliers", {
        name: trimmedName,
        email: trimmedEmail || undefined,
        phone: trimmedPhone || undefined,
        address: addForm.address.trim() || undefined,
        taxNumber: addForm.taxNumber.trim() || undefined,
        openingBalance: addForm.openingBalance !== "" ? Number(addForm.openingBalance) : 0,
      });
      setAddOpen(false);
      setAddForm(EMPTY_ADD_FORM);
      await fetchSuppliers({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Supplier "${trimmedName}" added successfully.` });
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
    setViewOpen(true);
    if (!record?.id) {
      setViewError("Invalid supplier record ID.");
      setViewLoading(false);
      return;
    }
    setViewLoading(true);
    try {
      const res = await apiClient.get(`/suppliers/${record.id}`);
      const d = res.data?.data;
      setViewTarget(d ? { ...d, code: record.code } : null);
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
      email: record.rawEmail || "",
      phone: record.rawPhone || "",
      address: record.rawAddress || "",
      taxNumber: record.taxNumber || "",
    });
    try {
      const res = await apiClient.get(`/suppliers/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setEditTarget({ ...d, code: record.code });
        setEditForm({
          name: d.name || "",
          email: d.email || "",
          phone: d.phone || "",
          address: d.address || "",
          taxNumber: d.taxNumber || "",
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
      setEditError("Supplier name must be at least 2 characters.");
      return;
    }
    const trimmedEmail = editForm.email.trim();
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      setEditError("Please enter a valid email address.");
      return;
    }
    const trimmedPhone = editForm.phone.trim();
    if (trimmedPhone && !PHONE_RE.test(trimmedPhone)) {
      setEditError("Please enter a valid phone number (7-20 digits).");
      return;
    }

    setEditing(true);
    setEditError("");
    try {
      await apiClient.put(`/suppliers/${editTarget.id}`, {
        name: trimmedName,
        email: trimmedEmail || null,
        phone: trimmedPhone || null,
        address: editForm.address.trim() || null,
        taxNumber: editForm.taxNumber.trim() || null,
      });
      setEditTarget(null);
      await fetchSuppliers({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Supplier "${trimmedName}" updated successfully.` });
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
      returnsCount: record.returnsCount ?? 0,
      paymentsCount: record.paymentsCount ?? 0,
    });
    setDeleteError("");
    setDeleteLoading(true);
    try {
      const res = await apiClient.get(`/suppliers/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setDeleteTarget({
          ...record,
          totalOrders: d.totalOrders ?? record.totalOrders ?? 0,
          returnsCount: d.returnsCount ?? 0,
          paymentsCount: d.paymentsCount ?? 0,
          currentBalance: Number(d.currentBalance ?? record.currentBalance ?? 0),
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
      const deletedName = deleteTarget.supplierName;
      await apiClient.delete(`/suppliers/${deleteTarget.id}`);
      setDeleteTarget(null);
      await fetchSuppliers({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Supplier "${deletedName}" deleted successfully.` });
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
      dataIndex: "code",
      sorter: (a, b) => (a.code || "").localeCompare(b.code || ""),
    },
    {
      title: "Supplier Name",
      dataIndex: "supplierName",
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
      sorter: (a, b) => (a.supplierName || "").localeCompare(b.supplierName || ""),
    },
    {
      title: "Email",
      dataIndex: "email",
      sorter: (a, b) => (a.email || "").localeCompare(b.email || ""),
    },
    {
      title: "Phone",
      dataIndex: "phone",
      sorter: (a, b) => (a.phone || "").localeCompare(b.phone || ""),
    },
    {
      title: "Country",
      dataIndex: "country",
      sorter: (a, b) => (a.country || "").localeCompare(b.country || ""),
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
              className="me-2 p-2"
              to="#"
              title="View Supplier"
              onClick={(e) => {
                e.preventDefault();
                openViewModal(record);
              }}
            >
              <i className="ti ti-eye" />
            </Link>
            <Link
              className="me-2 p-2"
              to="#"
              title="Edit Supplier"
              onClick={(e) => {
                e.preventDefault();
                openEditModal(record);
              }}
            >
              <i className="ti ti-edit" />
            </Link>
            <Link
              className="p-2 text-danger"
              to="#"
              title="Delete Supplier"
              onClick={(e) => {
                e.preventDefault();
                openDeleteModal(record);
              }}
            >
              <i className="ti ti-trash" />
            </Link>
          </div>
        </div>
      ),
    },
  ];

  const linkedCount =
    (deleteTarget?.totalOrders ?? 0) +
    (deleteTarget?.returnsCount ?? 0) +
    (deleteTarget?.paymentsCount ?? 0);
  const hasBalance = Number(deleteTarget?.currentBalance ?? 0) !== 0;
  const deleteBlocked = linkedCount > 0 || hasBalance;

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          {/* ── Page Header ── */}
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Suppliers</h4>
                <h6>Manage your suppliers</h6>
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
                Add Supplier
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

          {/* ── Supplier Table Card ── */}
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
                    placeholder="Search name, email, phone, or NTN..."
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
                    {statusFilter === "ALL"
                      ? "All Suppliers"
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
                        All Suppliers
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
                      ? "No inactive suppliers found."
                      : searchQuery
                      ? `No suppliers matched "${searchQuery}".`
                      : 'No suppliers found. Click "Add Supplier" to add one.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* ══ ADD SUPPLIER MODAL ════════════════════════════════════════════════ */}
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
                <div className="page-title"><h4>Add Supplier</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeAddModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleAddSubmit}>
                <div className="modal-body">
                  {addError && <div className="alert alert-danger py-2">{addError}</div>}
                  <div className="row">
                    <div className="col-12 mb-3">
                      <label className="form-label">
                        Supplier Name <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Al-Noor Textiles"
                        value={addForm.name}
                        onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Email <span className="text-muted">(optional)</span></label>
                      <input
                        type="email"
                        className="form-control"
                        placeholder="supplier@example.com"
                        value={addForm.email}
                        onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Phone <span className="text-muted">(optional)</span></label>
                      <input
                        type="tel"
                        className="form-control"
                        placeholder="0300-0000000"
                        value={addForm.phone}
                        onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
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
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Tax / NTN</label>
                      <input
                        type="text"
                        className="form-control"
                        value={addForm.taxNumber}
                        onChange={(e) => setAddForm({ ...addForm, taxNumber: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Opening Balance (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        placeholder="0"
                        value={addForm.openingBalance}
                        onChange={(e) => setAddForm({ ...addForm, openingBalance: e.target.value })}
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
                    ) : "Add Supplier"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ══ VIEW SUPPLIER MODAL ═══════════════════════════════════════════════ */}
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
                <div className="page-title"><h4>Supplier Details</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeViewModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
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
                      <tr><th className="text-muted" style={{ width: "40%" }}>Supplier Code</th><td>{viewTarget.code || "—"}</td></tr>
                      <tr><th className="text-muted">Supplier Name</th><td><strong>{viewTarget.name}</strong></td></tr>
                      <tr><th className="text-muted">Email</th><td>{viewTarget.email || "—"}</td></tr>
                      <tr><th className="text-muted">Phone</th><td>{viewTarget.phone || "—"}</td></tr>
                      <tr><th className="text-muted">Address</th><td>{viewTarget.address || "—"}</td></tr>
                      <tr><th className="text-muted">Country</th><td>{viewTarget.country || "Pakistan"}</td></tr>
                      <tr>
                        <th className="text-muted">Status</th>
                        <td>
                          <span className={`badge ${viewTarget.isActive !== false ? "badge-success" : "badge-danger"} d-inline-flex align-items-center badge-xs`}>
                            <i className="ti ti-point-filled me-1" />
                            {viewTarget.isActive !== false ? "Active" : "Inactive"}
                          </span>
                        </td>
                      </tr>
                      <tr><th className="text-muted">Tax / NTN</th><td>{viewTarget.taxNumber || "—"}</td></tr>
                      <tr><th className="text-muted">Opening Balance</th><td>{fmtPkr(viewTarget.openingBalance)}</td></tr>
                      <tr><th className="text-muted">Current Balance</th><td>{fmtPkr(viewTarget.currentBalance)}</td></tr>
                      <tr><th className="text-muted">Linked Purchases</th><td>{viewTarget.totalOrders ?? 0} ({fmtPkr(viewTarget.totalPurchases)})</td></tr>
                      <tr><th className="text-muted">Added Date</th><td>{fmtDate(viewTarget.createdAt)}</td></tr>
                    </tbody>
                  </table>
                ) : (
                  <div className="text-muted text-center py-3">No supplier details available.</div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeViewModal}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ EDIT SUPPLIER MODAL ═══════════════════════════════════════════════ */}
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
                <div className="page-title"><h4>Edit Supplier</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeEditModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editLoading && (
                    <div className="text-center py-2 mb-2">
                      <span className="spinner-border spinner-border-sm text-primary me-2" />
                      <span className="text-muted small">Loading latest details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row">
                    <div className="col-12 mb-3">
                      <label className="form-label">
                        Supplier Name <span className="text-danger ms-1">*</span>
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
                      <label className="form-label">Email <span className="text-muted">(optional)</span></label>
                      <input
                        type="email"
                        className="form-control"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Phone <span className="text-muted">(optional)</span></label>
                      <input
                        type="tel"
                        className="form-control"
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
                    <div className="col-12 mb-3">
                      <label className="form-label">Tax / NTN</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.taxNumber}
                        onChange={(e) => setEditForm({ ...editForm, taxNumber: e.target.value })}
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

      {/* ══ DELETE SUPPLIER CONFIRMATION MODAL ════════════════════════════════ */}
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
                <div className="page-title"><h4>Delete Supplier</h4></div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={closeDeleteModal}
                  aria-label="Close"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body text-center">
                <i className="ti ti-trash text-danger mb-2 d-inline-block" style={{ fontSize: 36 }} />
                <p className="mb-1">
                  Are you sure you want to delete <strong>{deleteTarget.supplierName}</strong>{" "}
                  (Code: <strong>{deleteTarget.code}</strong>)?
                </p>
                {deleteLoading ? (
                  <div className="py-2">
                    <span className="spinner-border spinner-border-sm text-primary me-2" />
                    <span className="text-muted small">Checking linked transactions…</span>
                  </div>
                ) : deleteBlocked ? (
                  <div className="alert alert-warning py-2 text-start mt-2 mb-0">
                    This supplier is linked to <strong>{linkedCount}</strong> historical record
                    {linkedCount !== 1 ? "s" : ""} ({deleteTarget.totalOrders ?? 0} purchase(s),{" "}
                    {deleteTarget.returnsCount ?? 0} return(s),{" "}
                    {deleteTarget.paymentsCount ?? 0} payment(s))
                    {hasBalance ? ` with a balance of ${fmtPkr(deleteTarget.currentBalance)}` : ""} and cannot be permanently deleted.
                  </div>
                ) : (
                  <p className="text-muted small mb-0">
                    This supplier has no linked transactions and can be safely deleted.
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

export default Suppliers;
