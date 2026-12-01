import React, { useState, useEffect, useCallback, useRef } from "react";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { Link } from "react-router-dom";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import Table from "../../core/pagination/datatable.jsx";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { checkRole } from "../../core/permissions";
import { UserRole } from "@dreamspos/shared";
import {
  exportEmployeesToPdf,
  exportEmployeesToExcel,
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

function mapEmployeeRow(e) {
  const hasSalary = e.basicSalary !== null && e.basicSalary !== undefined;
  const rawSalary = hasSalary ? Number(e.basicSalary) : null;
  return {
    id: e.id,
    key: e.id,
    ID: e.empCode,
    empCode: e.empCode,
    firstName: e.firstName,
    lastName: e.lastName,
    Employee: `${e.firstName} ${e.lastName}`.trim(),
    Designation: e.designation?.name || "—",
    Department: e.department?.name || "—",
    departmentId: e.departmentId || "",
    designationId: e.designationId || "",
    shiftId: e.shiftId || "",
    Email: e.email || "—",
    rawEmail: e.email || "",
    Phone: e.phone || "—",
    rawPhone: e.phone || "",
    Shift: e.shift?.name || "—",
    rawSalary,
    Salary: hasSalary
      ? `Rs ${rawSalary.toLocaleString("en-PK", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      : "Restricted",
    Status: e.status || "ACTIVE",
  };
}

const EMPTY_ADD_FORM = {
  firstName: "",
  lastName: "",
  empCode: "",
  email: "",
  phone: "",
  departmentId: "",
  designationId: "",
  shiftId: "",
  basicSalary: "0",
};

const EmployeesList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_ADD_FORM);
  const [submitting, setSubmitting] = useState(false);
  const isFetchingRef = useRef(false);

  // Edit Employee modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    firstName: "",
    lastName: "",
    empCode: "",
    email: "",
    phone: "",
    departmentId: "",
    designationId: "",
    shiftId: "",
    basicSalary: "0",
    status: "ACTIVE",
  });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState("");
  const [editing, setEditing] = useState(false);

  const canManageHr = checkRole([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.STORE_MANAGER,
  ]);

  const fetchData = useCallback(async (opts = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const isRefresh = opts.refresh === true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    if (!opts.keepNotice) setNotice({ type: "", msg: "" });

    try {
      const empRes = await apiClient.get("/hrm/employees");
      const items = empRes.data?.data?.items || [];
      setDataSource(items.map(mapEmployeeRow));

      const [depRes, desRes, shRes] = await Promise.allSettled([
        apiClient.get("/hrm/departments"),
        apiClient.get("/hrm/designations"),
        apiClient.get("/hrm/shifts"),
      ]);
      if (depRes.status === "fulfilled") {
        setDepartments(depRes.value.data?.data?.items || []);
      }
      if (desRes.status === "fulfilled") {
        setDesignations(desRes.value.data?.data?.items || []);
      }
      if (shRes.status === "fulfilled") {
        setShifts(shRes.value.data?.data?.items || []);
      }
    } catch (err) {
      const msg = extractApiError(err);
      if (isRefresh) {
        setNotice({ type: "danger", msg });
      } else {
        setError(msg);
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = () => fetchData({ refresh: true });

  // ── exports ────────────────────────────────────────────────────────────────
  const fetchEmployeesForExport = async () => {
    const res = await apiClient.get("/hrm/employees");
    return (res.data?.data?.items || []).map(mapEmployeeRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    if (!canManageHr) {
      setNotice({
        type: "warning",
        msg: "Forbidden: Only authorized HR or management roles can export employee salary reports.",
      });
      return;
    }
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchEmployeesForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No employee records available to export." });
        return;
      }
      exportEmployeesToPdf(rows, { includeSalary: canManageHr });
    } catch (err) {
      setNotice({ type: "danger", msg: `PDF export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    if (!canManageHr) {
      setNotice({
        type: "warning",
        msg: "Forbidden: Only authorized HR or management roles can export employee salary reports.",
      });
      return;
    }
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchEmployeesForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No employee records available to export." });
        return;
      }
      exportEmployeesToExcel(rows, { includeSalary: canManageHr });
    } catch (err) {
      setNotice({ type: "danger", msg: `Excel export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  // ── add employee ───────────────────────────────────────────────────────────
  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.firstName.trim() || !form.lastName.trim()) return;
    setSubmitting(true);
    try {
      await apiClient.post("/hrm/employees", {
        ...form,
        basicSalary: Number(form.basicSalary || 0),
        departmentId: form.departmentId || null,
        designationId: form.designationId || null,
        shiftId: form.shiftId || null,
      });
      setForm(EMPTY_ADD_FORM);
      document.querySelector("#add-employee .btn-close")?.click();
      await fetchData({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Employee added successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  // ── edit employee ──────────────────────────────────────────────────────────
  const openEditModal = async (record) => {
    setEditTarget(record);
    setEditError("");
    setEditLoading(true);
    setEditForm({
      firstName: record.firstName || "",
      lastName: record.lastName || "",
      empCode: record.empCode || "",
      email: record.rawEmail || "",
      phone: record.rawPhone || "",
      departmentId: record.departmentId || "",
      designationId: record.designationId || "",
      shiftId: record.shiftId || "",
      basicSalary: record.rawSalary !== null && record.rawSalary !== undefined ? String(record.rawSalary) : "0",
      status: record.Status || "ACTIVE",
    });

    try {
      const res = await apiClient.get(`/hrm/employees/${record.id}`);
      const d = res.data?.data;
      if (d) {
        setEditTarget(d);
        setEditForm({
          firstName: d.firstName || "",
          lastName: d.lastName || "",
          empCode: d.empCode || "",
          email: d.email || "",
          phone: d.phone || "",
          departmentId: d.departmentId || "",
          designationId: d.designationId || "",
          shiftId: d.shiftId || "",
          basicSalary: d.basicSalary !== null && d.basicSalary !== undefined ? String(d.basicSalary) : "0",
          status: d.status || "ACTIVE",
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

    const fName = editForm.firstName.trim();
    const lName = editForm.lastName.trim();
    if (!fName || !lName) {
      setEditError("First name and last name are required.");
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
    const salaryNum = editForm.basicSalary !== "" ? Number(editForm.basicSalary) : 0;
    if (Number.isNaN(salaryNum) || salaryNum < 0) {
      setEditError("Basic salary must be a valid number (0 or greater).");
      return;
    }

    setEditing(true);
    setEditError("");
    try {
      await apiClient.put(`/hrm/employees/${editTarget.id}`, {
        firstName: fName,
        lastName: lName,
        empCode: editForm.empCode.trim() || undefined,
        email: trimmedEmail || null,
        phone: trimmedPhone || null,
        departmentId: editForm.departmentId || null,
        designationId: editForm.designationId || null,
        shiftId: editForm.shiftId || null,
        basicSalary: salaryNum,
        status: editForm.status || "ACTIVE",
      });
      setEditTarget(null);
      await fetchData({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: `Employee "${fName} ${lName}" updated successfully.` });
    } catch (err) {
      setEditError(extractApiError(err));
    } finally {
      setEditing(false);
    }
  };

  // ── delete employee ────────────────────────────────────────────────────────
  const handleDelete = async (id) => {
    try {
      await apiClient.delete(`/hrm/employees/${id}`);
      await fetchData({ refresh: true, keepNotice: true });
      setNotice({ type: "success", msg: "Employee deleted successfully." });
    } catch (err) {
      setNotice({ type: "danger", msg: extractApiError(err) });
    }
  };

  const columns = [
    { title: "ID", dataIndex: "ID", sorter: (a, b) => (a.ID || "").localeCompare(b.ID || "") },
    { title: "Employee", dataIndex: "Employee", sorter: (a, b) => (a.Employee || "").localeCompare(b.Employee || "") },
    { title: "Designation", dataIndex: "Designation", sorter: (a, b) => (a.Designation || "").localeCompare(b.Designation || "") },
    { title: "Department", dataIndex: "Department", sorter: (a, b) => (a.Department || "").localeCompare(b.Department || "") },
    { title: "Phone", dataIndex: "Phone" },
    { title: "Basic Salary", dataIndex: "Salary" },
    {
      title: "Status",
      dataIndex: "Status",
      render: (text) => (
        <span className={`badge ${text === "ACTIVE" ? "bg-success" : "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to="#"
              title="Edit Employee"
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
              title="Delete Employee"
              onClick={(e) => {
                e.preventDefault();
                handleDelete(record.id);
              }}
            >
              <i className="ti ti-trash" />
            </Link>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Employees</h4>
              <h6>Manage your store staff and employees</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-employee">
              <PlusCircle className="me-2" /> Add Employee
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

        <div className="card table-list-card">
          <div className="card-body">
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && dataSource.length === 0 && (
                <div className="text-center py-5 text-muted">No employees added yet.</div>
              )}
              <div className={loading || error || dataSource.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={dataSource} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ══ ADD EMPLOYEE MODAL ════════════════════════════════════════════════ */}
      <div className="modal fade" id="add-employee">
        <div className="modal-dialog modal-dialog-centered modal-lg">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Employee</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                <div className="row">
                  <div className="col-md-6 mb-3">
                    <label className="form-label">First Name<span className="text-danger ms-1">*</span></label>
                    <input type="text" className="form-control" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
                  </div>
                  <div className="col-md-6 mb-3">
                    <label className="form-label">Last Name<span className="text-danger ms-1">*</span></label>
                    <input type="text" className="form-control" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
                  </div>
                  <div className="col-md-6 mb-3">
                    <label className="form-label">Phone</label>
                    <input type="text" className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                  </div>
                  <div className="col-md-6 mb-3">
                    <label className="form-label">Basic Salary (Rs)</label>
                    <input type="number" min="0" step="0.01" className="form-control" value={form.basicSalary} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} />
                  </div>
                  <div className="col-md-4 mb-3">
                    <label className="form-label">Department</label>
                    <select className="form-select" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                      <option value="">None</option>
                      {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </div>
                  <div className="col-md-4 mb-3">
                    <label className="form-label">Designation</label>
                    <select className="form-select" value={form.designationId} onChange={(e) => setForm({ ...form, designationId: e.target.value })}>
                      <option value="">None</option>
                      {designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </div>
                  <div className="col-md-4 mb-3">
                    <label className="form-label">Shift</label>
                    <select className="form-select" value={form.shiftId} onChange={(e) => setForm({ ...form, shiftId: e.target.value })}>
                      <option value="">None</option>
                      {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Employee"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ══ EDIT EMPLOYEE MODAL ═══════════════════════════════════════════════ */}
      {editTarget && (
        <div
          className="modal fade show d-block"
          style={{ background: "rgba(0,0,0,0.5)" }}
          tabIndex={-1}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title"><h4>Edit Employee</h4></div>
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
                      <span className="text-muted small">Loading latest employee details…</span>
                    </div>
                  )}
                  {editError && <div className="alert alert-danger py-2">{editError}</div>}
                  <div className="row">
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        First Name <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.firstName}
                        onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">
                        Last Name <span className="text-danger ms-1">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.lastName}
                        onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Employee ID</label>
                      <input
                        type="text"
                        className="form-control"
                        value={editForm.empCode}
                        onChange={(e) => setEditForm({ ...editForm, empCode: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Phone</label>
                      <input
                        type="tel"
                        className="form-control"
                        value={editForm.phone}
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Email <span className="text-muted">(optional)</span></label>
                      <input
                        type="email"
                        className="form-control"
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Department</label>
                      <select
                        className="form-select"
                        value={editForm.departmentId}
                        onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })}
                      >
                        <option value="">None</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Designation</label>
                      <select
                        className="form-select"
                        value={editForm.designationId}
                        onChange={(e) => setEditForm({ ...editForm, designationId: e.target.value })}
                      >
                        <option value="">None</option>
                        {designations.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-4 mb-3">
                      <label className="form-label">Shift</label>
                      <select
                        className="form-select"
                        value={editForm.shiftId}
                        onChange={(e) => setEditForm({ ...editForm, shiftId: e.target.value })}
                      >
                        <option value="">None</option>
                        {shifts.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Basic Salary (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={editForm.basicSalary}
                        onChange={(e) => setEditForm({ ...editForm, basicSalary: e.target.value })}
                      />
                      <small className="text-muted">
                        Applies to future payroll runs; historical payroll records remain unchanged.
                      </small>
                    </div>
                    <div className="col-md-6 mb-3">
                      <label className="form-label">Status</label>
                      <select
                        className="form-select"
                        value={editForm.status}
                        onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="INACTIVE">INACTIVE</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn me-2 btn-secondary"
                    onClick={closeEditModal}
                    disabled={editing}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={editing || editLoading}
                  >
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
    </div>
  );
};

export default EmployeesList;
