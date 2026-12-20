import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Select from "react-select";
import { PlusCircle, Eye, Edit, Trash2 } from "feather-icons-react/build/IconComponents";
import Table from "../../core/pagination/datatable";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";

const CENTRAL_ELIGIBLE_ROLES = new Set(["INVENTORY", "ACCOUNTANT"]);
const isCentralEligibleRole = (role) =>
  CENTRAL_ELIGIBLE_ROLES.has(String(role || "").trim().toUpperCase());

const ASSIGNABLE_ROLE_OPTIONS = [
  { value: "ADMIN", label: "Admin" },
  { value: "CASHIER", label: "Cashier" },
  { value: "ACCOUNTANT", label: "Accountant" },
  { value: "INVENTORY", label: "Inventory" },
  { value: "SUPERVISOR", label: "Supervisor" },
];

const STATUS_FILTER_OPTIONS = [
  { value: "", label: "All Statuses" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

function resolveAvatarUrl(avatar) {
  if (!avatar) return "/assets/img/customer/customer15.jpg";
  if (avatar.startsWith("http://") || avatar.startsWith("https://") || avatar.startsWith("blob:")) {
    return avatar;
  }
  const apiUrl = import.meta.env.VITE_API_URL || "";
  const backendOrigin = apiUrl.replace(/\/api\/?$/, "");
  return `${backendOrigin}${avatar}`;
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" });
}

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join(" | ");
  }
  return resp?.message || err?.message || "Operation failed.";
}

function getRoleBadgeClass(role) {
  if (role === "SUPER_ADMIN") return "bg-primary";
  if (role === "ADMIN") return "bg-info";
  if (role === "CASHIER") return "bg-warning text-dark";
  if (role === "ACCOUNTANT") return "bg-success";
  if (role === "INVENTORY") return "bg-dark";
  if (role === "SUPERVISOR") return "bg-secondary";
  return "bg-secondary";
}

function formatRoleLabel(role) {
  if (role === "SUPER_ADMIN") return "Super Admin";
  if (role === "ADMIN") return "Admin";
  if (role === "CASHIER") return "Cashier";
  if (role === "ACCOUNTANT") return "Accountant";
  if (role === "INVENTORY") return "Inventory";
  if (role === "SUPERVISOR") return "Supervisor";
  return role || "—";
}

const Users = () => {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState({ type: "", msg: "" });

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState(STATUS_FILTER_OPTIONS[0]);
  const [stores, setStores] = useState([]);

  // Add User modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    name: "",
    phone: "",
    email: "",
    role: null,
    storeId: "",
    registerId: "",
    password: "",
    confirmPassword: "",
    description: "",
  });
  const [addAvatarFile, setAddAvatarFile] = useState(null);
  const [addAvatarPreview, setAddAvatarPreview] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [addErrors, setAddErrors] = useState({});
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // View User modal state
  const [viewUser, setViewUser] = useState(null);

  // Edit User modal state
  const [editUser, setEditUser] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    phone: "",
    role: null,
    storeId: "",
    registerId: "",
    isActive: true,
    description: "",
  });
  const [editAvatarFile, setEditAvatarFile] = useState(null);
  const [editAvatarPreview, setEditAvatarPreview] = useState("");
  const [editError, setEditError] = useState("");
  const [submittingEdit, setSubmittingEdit] = useState(false);

  // Deactivate modal state
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [submittingDeactivate, setSubmittingDeactivate] = useState(false);

  const reqSeqRef = useRef(0);

  const fetchUsers = useCallback(
    async ({ isRefresh = false, search = searchText, status = statusFilter?.value || "" } = {}) => {
      const seq = ++reqSeqRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");

      try {
        const params = {};
        if (search && search.trim()) params.search = search.trim();
        if (status) params.status = status;

        const res = await apiClient.get("/users", { params });
        if (seq !== reqSeqRef.current) return;

        const items = res.data?.data?.items || [];
        setUsers(
          items.map((u) => ({
            ...u,
            key: u.id,
            createdon: fmtDate(u.createdAt),
          }))
        );
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setError(extractApiError(err));
        setUsers([]);
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [searchText, statusFilter]
  );

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    apiClient
      .get("/catalog/stores")
      .then((res) => {
        if (res.data?.success && Array.isArray(res.data.data?.items)) {
          setStores(res.data.data.items.filter((s) => s.isActive !== false));
        }
      })
      .catch(() => {});
  }, []);

  const getRegistersForStore = (storeId) => {
    const st = stores.find((s) => s.id === storeId);
    return Array.isArray(st?.registers) ? st.registers : [];
  };

  const handleOpenAddModal = () => {
    const defaultStore = stores[0] || null;
    const defaultRegs = defaultStore ? getRegistersForStore(defaultStore.id) : [];
    setAddForm({
      name: "",
      phone: "",
      email: "",
      role: null,
      storeId: defaultStore?.id || "",
      registerId: defaultRegs.length === 1 ? defaultRegs[0].id : "",
      password: "",
      confirmPassword: "",
      description: "",
    });
    setAddAvatarFile(null);
    setAddAvatarPreview("");
    setAddErrors({});
    setShowPass(false);
    setShowConfirmPass(false);
    setShowAddModal(true);
  };

  const handleAddAvatarChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!allowed.includes(file.type.toLowerCase())) {
      setAddErrors((prev) => ({ ...prev, avatar: "Only JPEG, PNG, and WebP images are allowed." }));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setAddErrors((prev) => ({ ...prev, avatar: "Profile photo must be 2MB or smaller." }));
      return;
    }
    setAddAvatarFile(file);
    setAddAvatarPreview(URL.createObjectURL(file));
    setAddErrors((prev) => ({ ...prev, avatar: "" }));
  };

  const validateAddForm = () => {
    const errs = {};
    if (!addAvatarFile) errs.avatar = "Profile Photo (Avatar) is required.";
    const trimmedName = addForm.name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      errs.name = "User Name is required (2 to 100 characters).";
    }
    const cleanedPhone = addForm.phone.replace(/[\s\-()]/g, "").trim();
    if (!cleanedPhone || !/^((\+?92|0092|0)3\d{9}|\+?\d{10,15})$/.test(cleanedPhone)) {
      errs.phone = "Valid Pakistani/international phone number is required (e.g. 03001234567).";
    }
    const email = addForm.email.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errs.email = "A valid Email address is required.";
    }
    if (!addForm.role || !["ADMIN", "CASHIER", "ACCOUNTANT", "INVENTORY", "SUPERVISOR"].includes(addForm.role.value)) {
      errs.role = "Please select Admin, Cashier, Accountant, Inventory, or Supervisor role.";
    }
    if (!addForm.password || addForm.password.length < 8) {
      errs.password = "Password is required (minimum 8 characters).";
    }
    if (!addForm.confirmPassword) {
      errs.confirmPassword = "Confirm Password is required.";
    } else if (addForm.password !== addForm.confirmPassword) {
      errs.confirmPassword = "Passwords do not match.";
    }
    const desc = addForm.description.trim();
    if (!desc) {
      errs.description = "Description is required.";
    } else if (desc.length > 600) {
      errs.description = "Description cannot exceed 600 characters.";
    }
    return errs;
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (submittingAdd) return;

    const errs = validateAddForm();
    setAddErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmittingAdd(true);
    try {
      const fd = new FormData();
      fd.append("avatar", addAvatarFile);
      fd.append("name", addForm.name.trim());
      fd.append("phone", addForm.phone.trim());
      fd.append("email", addForm.email.trim().toLowerCase());
      fd.append("role", addForm.role.value);
      const isCentralAdd =
        isCentralEligibleRole(addForm.role.value) && addForm.storeId === "CENTRAL";
      fd.append("branchScope", isCentralAdd ? "CENTRAL" : "SINGLE_STORE");
      fd.append("storeId", isCentralAdd ? "" : addForm.storeId || "");
      if (!isCentralAdd && addForm.registerId) fd.append("registerId", addForm.registerId);
      fd.append("password", addForm.password);
      fd.append("description", addForm.description.trim());

      await apiClient.post("/users", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      setShowAddModal(false);
      setNotice({
        type: "success",
        msg: `User "${addForm.name.trim()}" created with role ${addForm.role.label}.`,
      });
      fetchUsers({ isRefresh: true });
    } catch (err) {
      setAddErrors({ general: extractApiError(err) });
    } finally {
      setSubmittingAdd(false);
    }
  };

  const handleOpenEditModal = (record) => {
    setEditUser(record);
    const isCentralRecord = isCentralEligibleRole(record.role) && record.branchScope === "CENTRAL";
    const storeRegs = !isCentralRecord && record.storeId ? getRegistersForStore(record.storeId) : [];
    const autoRegId = isCentralRecord
      ? ""
      : record.registerId || (storeRegs.length === 1 ? storeRegs[0].id : "");
    setEditForm({
      name: record.name || "",
      phone: record.phone || "",
      role:
        ASSIGNABLE_ROLE_OPTIONS.find((o) => o.value === record.role) || {
          value: record.role,
          label: formatRoleLabel(record.role),
        },
      storeId: isCentralRecord ? "CENTRAL" : (record.storeId || ""),
      registerId: autoRegId,
      isActive: Boolean(record.isActive),
      description: record.description || "",
    });
    setEditAvatarFile(null);
    setEditAvatarPreview(resolveAvatarUrl(record.avatar));
    setEditError("");
  };

  const handleEditAvatarChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (!allowed.includes(file.type.toLowerCase())) {
      setEditError("Only JPEG, PNG, and WebP images are allowed.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setEditError("Profile photo must be 2MB or smaller.");
      return;
    }
    setEditAvatarFile(file);
    setEditAvatarPreview(URL.createObjectURL(file));
    setEditError("");
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editUser || submittingEdit) return;

    setSubmittingEdit(true);
    setEditError("");
    try {
      const fd = new FormData();
      fd.append("name", editForm.name.trim());
      fd.append("phone", editForm.phone.trim());
      fd.append("description", editForm.description.trim());
      const effectiveEditRole = editForm.role?.value || editUser.role;
      const isCentralEdit = isCentralEligibleRole(effectiveEditRole) && editForm.storeId === "CENTRAL";
      fd.append("branchScope", isCentralEdit ? "CENTRAL" : "SINGLE_STORE");
      fd.append("storeId", isCentralEdit ? "" : editForm.storeId || "");
      fd.append("registerId", isCentralEdit ? "" : editForm.registerId || "");
      if (!editUser.isPrimarySuperAdmin && editUser.role !== "SUPER_ADMIN") {
        if (editForm.role?.value) fd.append("role", editForm.role.value);
        fd.append("isActive", String(editForm.isActive));
      }
      if (editAvatarFile) {
        fd.append("avatar", editAvatarFile);
      }

      await apiClient.put(`/users/${editUser.id}`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      setEditUser(null);
      setNotice({ type: "success", msg: `User "${editForm.name.trim()}" updated successfully.` });
      fetchUsers({ isRefresh: true });
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget || submittingDeactivate) return;
    setSubmittingDeactivate(true);
    try {
      await apiClient.delete(`/users/${deactivateTarget.id}`);
      setDeactivateTarget(null);
      setNotice({
        type: "success",
        msg: `User "${deactivateTarget.name}" removed from Users List and active sessions revoked.`,
      });
      fetchUsers({ isRefresh: true });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
      setDeactivateTarget(null);
    } finally {
      setSubmittingDeactivate(false);
    }
  };

  const columns = [
    {
      title: "User Name",
      dataIndex: "name",
      render: (text, record) => (
        <span className="userimgname d-flex align-items-center gap-2">
          <img
            src={resolveAvatarUrl(record.avatar)}
            alt={text}
            className="rounded-circle"
            style={{ width: 36, height: 36, objectFit: "cover", border: "1px solid #e5e7eb" }}
          />
          <div>
            <span className="fw-medium">{text}</span>
            {record.isPrimarySuperAdmin && (
              <span className="badge bg-dark ms-2 badge-xs">Owner</span>
            )}
          </div>
        </span>
      ),
      sorter: (a, b) => (a.name || "").localeCompare(b.name || ""),
    },
    {
      title: "Phone",
      dataIndex: "phone",
      render: (text) => text || "—",
      sorter: (a, b) => (a.phone || "").localeCompare(b.phone || ""),
    },
    {
      title: "Email",
      dataIndex: "email",
      sorter: (a, b) => (a.email || "").localeCompare(b.email || ""),
    },
    {
      title: "Role",
      dataIndex: "role",
      render: (role) => (
        <span className={`badge ${getRoleBadgeClass(role)} badge-xs`}>
          {formatRoleLabel(role)}
        </span>
      ),
      sorter: (a, b) => (a.role || "").localeCompare(b.role || ""),
    },
    {
      title: "Branch / Register",
      dataIndex: "storeName",
      render: (_text, record) => {
        const isCentral = isCentralEligibleRole(record.role) && record.branchScope === "CENTRAL";
        return (
          <div>
            {isCentral ? (
              <div className="d-flex flex-column align-items-start gap-1">
                <span className="badge bg-info-subtle text-info border border-info-subtle fs-12">
                  Central (All Stores)
                </span>
                <small className="text-muted fs-11">Register: Not Required</small>
              </div>
            ) : (
              <span className="fw-medium text-dark fs-13">
                {record.storeName || "—"}
                {record.registerReference ? ` — ${record.registerReference}` : ""}
              </span>
            )}
          </div>
        );
      },
      sorter: (a, b) => (a.storeName || "").localeCompare(b.storeName || ""),
    },
    {
      title: "Created On",
      dataIndex: "createdon",
      sorter: (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`d-inline-flex align-items-center p-1 pe-2 rounded-1 text-white ${
            text === "Active" ? "bg-success" : "bg-danger"
          } fs-10`}
        >
          <i className="ti ti-point-filled me-1 fs-11" />
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    {
      title: "Actions",
      dataIndex: "actions",
      key: "actions",
      render: (_text, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action d-flex align-items-center gap-1">
            <Link
              className="p-2"
              to="#"
              title="View User"
              onClick={(e) => {
                e.preventDefault();
                setViewUser(record);
              }}
            >
              <Eye className="feather-eye action-eye" size={16} />
            </Link>
            <Link
              className="p-2"
              to="#"
              title="Edit User"
              onClick={(e) => {
                e.preventDefault();
                handleOpenEditModal(record);
              }}
            >
              <Edit className="feather-edit" size={16} />
            </Link>
            {!record.isPrimarySuperAdmin && (
              <Link
                className="confirm-text p-2 text-danger"
                to="#"
                title="Delete User"
                onClick={(e) => {
                  e.preventDefault();
                  setDeactivateTarget(record);
                }}
              >
                <Trash2 className="feather-trash-2" size={16} />
              </Link>
            )}
          </div>
        </div>
      ),
    },
  ];

  const portalProps = {
    menuPortalTarget: typeof document !== "undefined" ? document.body : null,
    styles: { menuPortal: (base) => ({ ...base, zIndex: 10050 }) },
  };

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>User List</h4>
                <h6>Manage Your Users</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <RefreshIcon onClick={() => fetchUsers({ isRefresh: true })} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <button
                type="button"
                className="btn btn-primary d-inline-flex align-items-center"
                onClick={handleOpenAddModal}
              >
                <PlusCircle className="me-2" size={16} />
                Add New User
              </button>
            </div>
          </div>

          {notice.msg && (
            <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`}>
              {notice.msg}
              <button
                type="button"
                className="btn-close"
                onClick={() => setNotice({ type: "", msg: "" })}
                aria-label="Close"
              />
            </div>
          )}

          <div className="card table-list-card hide-search">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-3">
              <div style={{ minWidth: 260, flex: "1 1 260px", maxWidth: 380 }}>
                <input
                  type="text"
                  className="form-control"
                  style={{ height: 42 }}
                  placeholder="Search by name, email, or phone..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
              <div style={{ minWidth: 180 }}>
                <Select
                  classNamePrefix="react-select"
                  options={STATUS_FILTER_OPTIONS}
                  value={statusFilter}
                  onChange={(opt) => setStatusFilter(opt || STATUS_FILTER_OPTIONS[0])}
                  placeholder="Status"
                  {...portalProps}
                />
              </div>
            </div>

            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" />
                  </div>
                )}
                {!loading && error && <div className="alert alert-danger">{error}</div>}
                {!loading && !error && users.length === 0 && (
                  <div className="text-center py-5 text-muted">
                    No users found matching the selected filters.
                  </div>
                )}
                <div className={loading || error || users.length === 0 ? "d-none" : ""}>
                  <Table columns={columns} dataSource={users} hideSearch />
                </div>
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* ── ADD NEW USER MODAL ── */}
      {showAddModal && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Add New User</h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setShowAddModal(false)}
                  aria-label="Close"
                />
              </div>
              <form onSubmit={handleAddSubmit}>
                <div className="modal-body">
                  {addErrors.general && (
                    <div className="alert alert-danger py-2">{addErrors.general}</div>
                  )}
                  <div className="row g-3">
                    <div className="col-12">
                      <label className="form-label fw-medium">
                        Avatar / Profile Photo <span className="text-danger">*</span>
                      </label>
                      <div className="d-flex align-items-center gap-3">
                        <div
                          className="rounded-circle border d-flex align-items-center justify-content-center overflow-hidden bg-light"
                          style={{ width: 68, height: 68 }}
                        >
                          {addAvatarPreview ? (
                            <img
                              src={addAvatarPreview}
                              alt="Preview"
                              style={{ width: "100%", height: "100%", objectFit: "cover" }}
                            />
                          ) : (
                            <PlusCircle size={22} className="text-muted" />
                          )}
                        </div>
                        <div>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="form-control form-control-sm"
                            onChange={handleAddAvatarChange}
                          />
                          <small className="text-muted d-block mt-1">
                            JPEG, PNG, or WebP (max 2MB)
                          </small>
                          {addErrors.avatar && (
                            <div className="text-danger small mt-1">{addErrors.avatar}</div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        User Name <span className="text-danger">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={addForm.name}
                        onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                        placeholder="Full name"
                      />
                      {addErrors.name && <div className="text-danger small">{addErrors.name}</div>}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Phone <span className="text-danger">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={addForm.phone}
                        onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                        placeholder="03001234567 or +923001234567"
                      />
                      {addErrors.phone && (
                        <div className="text-danger small">{addErrors.phone}</div>
                      )}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Email <span className="text-danger">*</span>
                      </label>
                      <input
                        type="email"
                        className="form-control"
                        value={addForm.email}
                        onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                        placeholder="user@example.com"
                      />
                      {addErrors.email && (
                        <div className="text-danger small">{addErrors.email}</div>
                      )}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Role <span className="text-danger">*</span>
                      </label>
                      <Select
                        classNamePrefix="react-select"
                        options={ASSIGNABLE_ROLE_OPTIONS}
                        value={addForm.role}
                        onChange={(opt) => {
                          const nextRoleVal = opt?.value || "";
                          const shouldResetCentral =
                            addForm.storeId === "CENTRAL" && !isCentralEligibleRole(nextRoleVal);
                          setAddForm({
                            ...addForm,
                            role: opt,
                            storeId: shouldResetCentral ? "" : addForm.storeId,
                            registerId: shouldResetCentral ? "" : addForm.registerId,
                          });
                        }}
                        placeholder="Select Role"
                        {...portalProps}
                      />
                      {addErrors.role && <div className="text-danger small">{addErrors.role}</div>}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Assigned Store / Branch
                      </label>
                      <select
                        className="form-select"
                        value={addForm.storeId}
                        onChange={(e) => {
                          const nextStoreId = e.target.value;
                          if (nextStoreId === "CENTRAL") {
                            setAddForm({
                              ...addForm,
                              storeId: "CENTRAL",
                              registerId: "",
                            });
                            return;
                          }
                          const regs = getRegistersForStore(nextStoreId);
                          setAddForm({
                            ...addForm,
                            storeId: nextStoreId,
                            registerId: regs.length === 1 ? regs[0].id : "",
                          });
                        }}
                      >
                        <option value="">Unassigned</option>
                        {isCentralEligibleRole(addForm.role?.value) && (
                          <option value="CENTRAL">Central (All Stores)</option>
                        )}
                        {stores.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Assigned Cash Register</label>
                      <select
                        className="form-select"
                        value={addForm.storeId === "CENTRAL" ? "" : addForm.registerId}
                        onChange={(e) => setAddForm({ ...addForm, registerId: e.target.value })}
                        disabled={!addForm.storeId || addForm.storeId === "CENTRAL"}
                      >
                        {addForm.storeId === "CENTRAL" ? (
                          <option value="">Not Required — Central User</option>
                        ) : (
                          <>
                            <option value="">Auto-select branch register</option>
                            {getRegistersForStore(addForm.storeId).map((reg) => (
                              <option key={reg.id} value={reg.id}>
                                {reg.name} ({reg.terminalId})
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      {addForm.storeId && addForm.storeId !== "CENTRAL" && getRegistersForStore(addForm.storeId).length === 0 && (
                        <small className="text-warning d-block mt-1">
                          No active cash register configured for this branch yet. Configure one in Settings → App Settings → POS.
                        </small>
                      )}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Password <span className="text-danger">*</span>
                      </label>
                      <div className="input-group">
                        <input
                          type={showPass ? "text" : "password"}
                          className="form-control"
                          value={addForm.password}
                          onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                          placeholder="Minimum 8 characters"
                        />
                        <button
                          type="button"
                          className="btn btn-outline-secondary"
                          onClick={() => setShowPass((v) => !v)}
                        >
                          <i className={`ti ${showPass ? "ti-eye" : "ti-eye-off"}`} />
                        </button>
                      </div>
                      {addErrors.password && (
                        <div className="text-danger small">{addErrors.password}</div>
                      )}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">
                        Confirm Password <span className="text-danger">*</span>
                      </label>
                      <div className="input-group">
                        <input
                          type={showConfirmPass ? "text" : "password"}
                          className="form-control"
                          value={addForm.confirmPassword}
                          onChange={(e) =>
                            setAddForm({ ...addForm, confirmPassword: e.target.value })
                          }
                          placeholder="Re-enter password"
                        />
                        <button
                          type="button"
                          className="btn btn-outline-secondary"
                          onClick={() => setShowConfirmPass((v) => !v)}
                        >
                          <i className={`ti ${showConfirmPass ? "ti-eye" : "ti-eye-off"}`} />
                        </button>
                      </div>
                      {addErrors.confirmPassword && (
                        <div className="text-danger small">{addErrors.confirmPassword}</div>
                      )}
                    </div>

                    <div className="col-12">
                      <label className="form-label fw-medium">
                        Description <span className="text-danger">*</span>
                      </label>
                      <textarea
                        className="form-control"
                        rows={3}
                        maxLength={600}
                        value={addForm.description}
                        onChange={(e) => setAddForm({ ...addForm, description: e.target.value })}
                        placeholder="Brief role responsibilities or notes (max 600 chars)"
                      />
                      <div className="d-flex justify-content-between mt-1">
                        <span className="text-danger small">{addErrors.description || ""}</span>
                        <small className="text-muted">{addForm.description.length}/600</small>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowAddModal(false)}
                    disabled={submittingAdd}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submittingAdd}>
                    {submittingAdd ? "Creating User…" : "Submit"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── VIEW USER MODAL ── */}
      {viewUser && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">User Details</h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setViewUser(null)}
                  aria-label="Close"
                />
              </div>
              <div className="modal-body">
                <div className="text-center mb-3">
                  <img
                    src={resolveAvatarUrl(viewUser.avatar)}
                    alt={viewUser.name}
                    className="rounded-circle border"
                    style={{ width: 84, height: 84, objectFit: "cover" }}
                  />
                  <h5 className="mt-2 mb-1">{viewUser.name}</h5>
                  <span className={`badge ${getRoleBadgeClass(viewUser.role)}`}>
                    {formatRoleLabel(viewUser.role)}
                  </span>
                </div>
                <table className="table table-sm mb-0">
                  <tbody>
                    <tr>
                      <th style={{ width: "36%" }}>Email</th>
                      <td>{viewUser.email}</td>
                    </tr>
                    <tr>
                      <th>Phone</th>
                      <td>{viewUser.phone || "—"}</td>
                    </tr>
                    <tr>
                      <th>Branch / Store</th>
                      <td>
                        {isCentralEligibleRole(viewUser.role) && viewUser.branchScope === "CENTRAL" ? (
                          <span className="badge bg-info-subtle text-info border border-info-subtle">
                            Central (All Stores)
                          </span>
                        ) : (
                          <>
                            {viewUser.storeName || "—"}
                            {viewUser.registerReference ? ` (${viewUser.registerReference})` : ""}
                          </>
                        )}
                      </td>
                    </tr>
                    {isCentralEligibleRole(viewUser.role) && viewUser.branchScope === "CENTRAL" && (
                      <tr>
                        <th>Cash Register</th>
                        <td className="text-muted">Not Required — Central User</td>
                      </tr>
                    )}
                    <tr>
                      <th>Status</th>
                      <td>{viewUser.status}</td>
                    </tr>
                    <tr>
                      <th>Created On</th>
                      <td>{viewUser.createdon}</td>
                    </tr>
                    <tr>
                      <th>Description</th>
                      <td>{viewUser.description || "—"}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setViewUser(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── EDIT USER MODAL ── */}
      {editUser && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Edit User — {editUser.name}</h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setEditUser(null)}
                  aria-label="Close"
                />
              </div>
              <form onSubmit={handleEditSubmit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row g-3">
                    <div className="col-12">
                      <label className="form-label fw-medium">Avatar</label>
                      <div className="d-flex align-items-center gap-3">
                        <img
                          src={editAvatarPreview}
                          alt="Avatar"
                          className="rounded-circle border"
                          style={{ width: 64, height: 64, objectFit: "cover" }}
                        />
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="form-control form-control-sm"
                          onChange={handleEditAvatarChange}
                        />
                      </div>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">User Name</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        required
                      />
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Phone</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.phone}
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                        required
                      />
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Role</label>
                      <Select
                        classNamePrefix="react-select"
                        options={ASSIGNABLE_ROLE_OPTIONS}
                        value={editForm.role}
                        onChange={(opt) => {
                          const nextRoleVal = opt?.value || "";
                          const shouldResetCentral =
                            editForm.storeId === "CENTRAL" && !isCentralEligibleRole(nextRoleVal);
                          setEditForm({
                            ...editForm,
                            role: opt,
                            storeId: shouldResetCentral ? "" : editForm.storeId,
                            registerId: shouldResetCentral ? "" : editForm.registerId,
                          });
                        }}
                        isDisabled={editUser.isPrimarySuperAdmin || editUser.role === "SUPER_ADMIN"}
                        {...portalProps}
                      />
                      {(editUser.isPrimarySuperAdmin || editUser.role === "SUPER_ADMIN") && (
                        <small className="text-muted">
                          Protected Super Admin role cannot be changed here.
                        </small>
                      )}
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Status</label>
                      <select
                        className="form-select"
                        value={editForm.isActive ? "active" : "inactive"}
                        onChange={(e) =>
                          setEditForm({ ...editForm, isActive: e.target.value === "active" })
                        }
                        disabled={editUser.isPrimarySuperAdmin}
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Assigned Store / Branch</label>
                      <select
                        className="form-select"
                        value={editForm.storeId}
                        onChange={(e) => {
                          const nextStoreId = e.target.value;
                          if (nextStoreId === "CENTRAL") {
                            setEditForm({
                              ...editForm,
                              storeId: "CENTRAL",
                              registerId: "",
                            });
                            return;
                          }
                          const regs = getRegistersForStore(nextStoreId);
                          setEditForm({
                            ...editForm,
                            storeId: nextStoreId,
                            registerId: regs.length === 1 ? regs[0].id : "",
                          });
                        }}
                      >
                        <option value="">Unassigned</option>
                        {isCentralEligibleRole(editForm.role?.value) && (
                          <option value="CENTRAL">Central (All Stores)</option>
                        )}
                        {stores.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-md-6">
                      <label className="form-label fw-medium">Assigned Cash Register</label>
                      <select
                        className="form-select"
                        value={editForm.storeId === "CENTRAL" ? "" : editForm.registerId}
                        onChange={(e) => setEditForm({ ...editForm, registerId: e.target.value })}
                        disabled={!editForm.storeId || editForm.storeId === "CENTRAL"}
                      >
                        {editForm.storeId === "CENTRAL" ? (
                          <option value="">Not Required — Central User</option>
                        ) : (
                          <>
                            <option value="">Auto-select branch register</option>
                            {getRegistersForStore(editForm.storeId).map((reg) => (
                              <option key={reg.id} value={reg.id}>
                                {reg.name} ({reg.terminalId})
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      {editForm.storeId && editForm.storeId !== "CENTRAL" && getRegistersForStore(editForm.storeId).length === 0 && (
                        <small className="text-warning d-block mt-1">
                          No active cash register configured for this branch yet. Configure one in Settings → App Settings → POS.
                        </small>
                      )}
                    </div>

                    <div className="col-12">
                      <label className="form-label fw-medium">Description</label>
                      <textarea
                        className="form-control"
                        rows={3}
                        maxLength={600}
                        value={editForm.description}
                        onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                      />
                      <small className="text-muted">{editForm.description.length}/600</small>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setEditUser(null)}
                    disabled={submittingEdit}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submittingEdit}>
                    {submittingEdit ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── DEACTIVATE CONFIRMATION MODAL ── */}
      {deactivateTarget && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-body text-center p-4">
                <div className="mb-3 text-danger">
                  <Trash2 size={36} />
                </div>
                <h5 className="mb-2">Delete User</h5>
                <p className="text-muted mb-4">
                  Are you sure you want to remove <strong>{deactivateTarget.name}</strong> (
                  {deactivateTarget.email}) from the Users List? Active sessions will be revoked
                  immediately while preserving historical business records.
                </p>
                <div className="d-flex justify-content-center gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setDeactivateTarget(null)}
                    disabled={submittingDeactivate}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={handleConfirmDeactivate}
                    disabled={submittingDeactivate}
                  >
                    {submittingDeactivate ? "Removing…" : "Yes, Delete"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Users;
