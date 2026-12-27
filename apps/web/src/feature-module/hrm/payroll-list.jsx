import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../core/apiClient";
import { isSuperAdminUser } from "../../core/utils/rbac";

const PayrollList = () => {
  const isSuperAdmin = isSuperAdminUser();
  const [dataSource, setDataSource] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const now = new Date();
  const [form, setForm] = useState({ employeeId: "", month: String(now.getMonth() + 1), year: String(now.getFullYear()), basicSalary: "0", allowances: "0", deductions: "0" });
  const [submitting, setSubmitting] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ month: "", year: "", basicSalary: "0", allowances: "0", deductions: "0" });
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [notice, setNotice] = useState("");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [payRes, empRes] = await Promise.all([
        apiClient.get("/hrm/payrolls"),
        apiClient.get("/hrm/employees"),
      ]);
      const items = payRes.data?.data?.items || [];
      setEmployees(empRes.data?.data?.items || []);
      setDataSource(items.map((p) => ({
        id: p.id,
        key: p.id,
        name: p.employee ? `${p.employee.firstName} ${p.employee.lastName}` : "—",
        month: p.month,
        year: p.year,
        period: `${p.month}/${p.year}`,
        basicSalaryNum: Number(p.basicSalary),
        allowancesNum: Number(p.allowances),
        deductionsNum: Number(p.deductions),
        salary: `Rs ${Number(p.basicSalary).toLocaleString()}`,
        allowances: `Rs ${Number(p.allowances).toLocaleString()}`,
        deductions: `Rs ${Number(p.deductions).toLocaleString()}`,
        netSalary: `Rs ${Number(p.netSalary).toLocaleString()}`,
        status: p.status,
      })));
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load payroll");
      setDataSource([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.employeeId) return;
    setSubmitting(true);
    try {
      await apiClient.post("/hrm/payrolls", {
        employeeId: form.employeeId,
        month: Number(form.month),
        year: Number(form.year),
        basicSalary: Number(form.basicSalary || 0),
        allowances: Number(form.allowances || 0),
        deductions: Number(form.deductions || 0),
      });
      document.querySelector("#add-payroll .btn-close")?.click();
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to create payroll");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkPaid = async (id) => {
    try {
      await apiClient.patch(`/hrm/payrolls/${id}/pay`);
      setNotice("Payroll marked as PAID.");
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to mark payroll paid");
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.put(`/hrm/payrolls/${editTarget.id}`, {
        month: Number(editForm.month),
        year: Number(editForm.year),
        basicSalary: Number(editForm.basicSalary || 0),
        allowances: Number(editForm.allowances || 0),
        deductions: Number(editForm.deductions || 0),
      });
      setNotice(`Payroll for ${editTarget.name} (${editTarget.period}) updated.`);
      setEditTarget(null);
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to update payroll.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.delete(`/hrm/payrolls/${deleteTarget.id}`);
      setNotice(res.data?.message || "Pending payroll deleted.");
      setDeleteTarget(null);
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete payroll.");
      setDeleteTarget(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmVoid = async (e) => {
    e.preventDefault();
    if (!voidTarget || voidReason.trim().length < 3) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.post(`/hrm/payrolls/${voidTarget.id}/void`, {
        reason: voidReason.trim(),
      });
      setNotice(res.data?.message || "Payroll voided safely.");
      setVoidTarget(null);
      setVoidReason("");
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to void payroll.");
      setVoidTarget(null);
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    { title: "Employee", dataIndex: "name" },
    { title: "Month/Year", dataIndex: "period" },
    { title: "Basic Salary", dataIndex: "salary" },
    { title: "Allowances", dataIndex: "allowances" },
    { title: "Deductions", dataIndex: "deductions" },
    { title: "Net Salary", dataIndex: "netSalary" },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span className={`badge ${text === "PAID" ? "bg-success" : text === "VOIDED" ? "bg-secondary" : "bg-warning"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <div className="d-inline-flex align-items-center gap-1 flex-wrap">
          <Link
            to={`/payslip?id=${encodeURIComponent(record.id)}`}
            className="btn btn-sm btn-outline-secondary"
            title="View / Print Payslip"
          >
            <i className="ti ti-printer" />
          </Link>
          {record.status !== "PAID" && record.status !== "VOIDED" && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-outline-success"
                title="Mark Paid"
                onClick={() => handleMarkPaid(record.id)}
              >
                Mark Paid
              </button>
              {isSuperAdmin && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    title="Edit Unpaid Payroll (Super Admin)"
                    onClick={() => {
                      setEditTarget(record);
                      setEditForm({
                        month: String(record.month),
                        year: String(record.year),
                        basicSalary: String(record.basicSalaryNum),
                        allowances: String(record.allowancesNum),
                        deductions: String(record.deductionsNum),
                      });
                    }}
                  >
                    <i className="ti ti-edit" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    title="Delete Pending Payroll (Super Admin)"
                    onClick={() => setDeleteTarget(record)}
                  >
                    <i className="ti ti-trash" />
                  </button>
                </>
              )}
            </>
          )}
          {isSuperAdmin && record.status === "PAID" && (
            <button
              type="button"
              className="btn btn-sm btn-outline-danger"
              title="Void Paid Payroll (Requires Reason)"
              onClick={() => {
                setVoidReason("");
                setVoidTarget(record);
              }}
            >
              <i className="ti ti-ban me-1" /> Void
            </button>
          )}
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
              <h4>Employee Salary / Payroll</h4>
              <h6>Manage monthly staff payroll and salary disbursements</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons />
            <RefreshIcon onClick={fetchData} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-payroll">
              <PlusCircle className="me-2" /> Generate Payroll
            </Link>
          </div>
        </div>

        <div className="card table-list-card">
          <div className="card-body">
            {notice && <div className="alert alert-success py-2 fs-13">{notice}</div>}
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && dataSource.length === 0 && <div className="text-center py-5 text-muted">No payroll records generated yet.</div>}
              {!loading && !error && dataSource.length > 0 && <Table columns={columns} dataSource={dataSource} />}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      <div className="modal fade" id="add-payroll">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Generate Payroll</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                <div className="mb-3">
                  <label className="form-label">Employee<span className="text-danger ms-1">*</span></label>
                  <select
                    className="form-select"
                    value={form.employeeId}
                    onChange={(e) => {
                      const emp = employees.find((x) => x.id === e.target.value);
                      setForm({ ...form, employeeId: e.target.value, basicSalary: String(emp?.basicSalary || 0) });
                    }}
                    required
                  >
                    <option value="">Select Employee</option>
                    {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.firstName} {emp.lastName}</option>)}
                  </select>
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Month (1-12)</label>
                    <input type="number" min="1" max="12" className="form-control" value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} required />
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">Year</label>
                    <input type="number" min="2020" max="2100" className="form-control" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} required />
                  </div>
                </div>
                <div className="row">
                  <div className="col-4 mb-3">
                    <label className="form-label">Basic (Rs)</label>
                    <input type="number" min="0" className="form-control" value={form.basicSalary} onChange={(e) => setForm({ ...form, basicSalary: e.target.value })} />
                  </div>
                  <div className="col-4 mb-3">
                    <label className="form-label">Allowances</label>
                    <input type="number" min="0" className="form-control" value={form.allowances} onChange={(e) => setForm({ ...form, allowances: e.target.value })} />
                  </div>
                  <div className="col-4 mb-3">
                    <label className="form-label">Deductions</label>
                    <input type="number" min="0" className="form-control" value={form.deductions} onChange={(e) => setForm({ ...form, deductions: e.target.value })} />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Generate"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {editTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Edit Payroll — {editTarget.name}</h5>
                <button type="button" className="btn-close" onClick={() => setEditTarget(null)} />
              </div>
              <form onSubmit={handleSaveEdit}>
                <div className="modal-body">
                  <div className="row mb-3">
                    <div className="col-6">
                      <label className="form-label">Month (1-12)</label>
                      <input type="number" min="1" max="12" className="form-control" value={editForm.month} onChange={(e) => setEditForm({ ...editForm, month: e.target.value })} required />
                    </div>
                    <div className="col-6">
                      <label className="form-label">Year</label>
                      <input type="number" min="2020" max="2100" className="form-control" value={editForm.year} onChange={(e) => setEditForm({ ...editForm, year: e.target.value })} required />
                    </div>
                  </div>
                  <div className="row">
                    <div className="col-4">
                      <label className="form-label">Basic (Rs)</label>
                      <input type="number" min="0" className="form-control" value={editForm.basicSalary} onChange={(e) => setEditForm({ ...editForm, basicSalary: e.target.value })} />
                    </div>
                    <div className="col-4">
                      <label className="form-label">Allowances</label>
                      <input type="number" min="0" className="form-control" value={editForm.allowances} onChange={(e) => setEditForm({ ...editForm, allowances: e.target.value })} />
                    </div>
                    <div className="col-4">
                      <label className="form-label">Deductions</label>
                      <input type="number" min="0" className="form-control" value={editForm.deductions} onChange={(e) => setEditForm({ ...editForm, deductions: e.target.value })} />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditTarget(null)} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>{submitting ? "Saving..." : "Save Changes"}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">Delete Pending Payroll</h5>
                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
              </div>
              <div className="modal-body fs-13">
                Are you sure you want to permanently delete the pending payroll record for <strong>{deleteTarget.name}</strong> ({deleteTarget.period})?
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteTarget(null)} disabled={submitting}>Cancel</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={handleConfirmDelete} disabled={submitting}>{submitting ? "Deleting..." : "Confirm Delete"}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {voidTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold text-danger">Void Paid Payroll — {voidTarget.name}</h5>
                <button type="button" className="btn-close" onClick={() => setVoidTarget(null)} />
              </div>
              <form onSubmit={handleConfirmVoid}>
                <div className="modal-body fs-13">
                  <p>Paid payroll records are preserved for audit compliance. Voiding will mark <strong>{voidTarget.period}</strong> ({voidTarget.netSalary}) as <strong>VOIDED</strong> and record the reason in the audit log.</p>
                  <label className="form-label fw-medium">Mandatory Void Reason *</label>
                  <input type="text" className="form-control" minLength={3} placeholder="Enter reason (min 3 characters)" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} required />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setVoidTarget(null)} disabled={submitting}>Cancel</button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={submitting || voidReason.trim().length < 3}>{submitting ? "Voiding..." : "Confirm Void"}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PayrollList;
