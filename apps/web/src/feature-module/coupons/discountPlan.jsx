import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import {
  exportDiscountPlansToPdf,
  exportDiscountPlansToExcel,
} from "../../core/utils/productExport";

const TARGET_CUSTOMER_OPTIONS = [
  { value: "ALL", label: "All Customers" },
  { value: "WHOLESALE", label: "Wholesale" },
  { value: "SUPER_WHOLESALE", label: "Super Wholesale" },
  { value: "RETAIL", label: "Retail" },
];

const TARGET_CUSTOMER_LABELS = {
  ALL: "All Customers",
  WHOLESALE: "Wholesale",
  SUPER_WHOLESALE: "Super Wholesale",
  RETAIL: "Retail",
  VIP: "VIP / Members",
};

function mapDiscountPlanRow(p) {
  const rawTarget = p.targetCustomers || "ALL";
  return {
    id: p.id,
    key: p.id,
    PlanName: p.name,
    Customers: TARGET_CUSTOMER_LABELS[rawTarget] || rawTarget,
    targetCustomers: rawTarget,
    Status: p.effectiveStatus ?? (p.isActive ? "Active" : "Inactive"),
    createdAt: p.createdAt,
  };
}

const EMPTY_FORM = { name: "", targetCustomers: "ALL" };

const DiscountPlan = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null); // { type: "success"|"warning"|"danger", text }
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  // Delete confirm state
  const [deleteTarget, setDeleteTarget] = useState(null); // { id, PlanName }
  const [deleting, setDeleting] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchPlans = useCallback(async ({ isRefresh = false } = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setNotice(null);

    try {
      const res = await apiClient.get("/promotions/discount-plans");
      const items = res.data?.data?.items || [];
      setDataSource(items.map(mapDiscountPlanRow));
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to load discount plans";
      setNotice({ type: "danger", text: msg });
      setDataSource([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  const handleRefresh = useCallback(() => {
    fetchPlans({ isRefresh: true });
  }, [fetchPlans]);

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const res = await apiClient.get("/promotions/discount-plans");
      const rows = (res.data?.data?.items || []).map(mapDiscountPlanRow);
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No discount plans to export." });
        return;
      }
      exportDiscountPlansToPdf(rows);
    } catch (err) {
      setNotice({ type: "danger", text: err?.response?.data?.message || err?.message || "PDF export failed" });
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const res = await apiClient.get("/promotions/discount-plans");
      const rows = (res.data?.data?.items || []).map(mapDiscountPlanRow);
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No discount plans to export." });
        return;
      }
      exportDiscountPlansToExcel(rows);
    } catch (err) {
      setNotice({ type: "danger", text: err?.response?.data?.message || err?.message || "Excel export failed" });
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError("Plan name is required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await apiClient.post("/promotions/discount-plans", form);
      setForm(EMPTY_FORM);
      document.querySelector("#add-discount-plan .btn-close")?.click();
      await fetchPlans({ isRefresh: true });
      setNotice({ type: "success", text: "Discount plan created successfully." });
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to create discount plan";
      setFormError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = (record) => {
    setDeleteTarget(record);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiClient.delete(`/promotions/discount-plans/${deleteTarget.id}`);
      const data = res.data;
      setDeleteTarget(null);
      await fetchPlans({ isRefresh: true });
      if (data?.deactivated) {
        setNotice({ type: "warning", text: `"${deleteTarget.PlanName}" has linked discounts — it has been deactivated instead of deleted.` });
      } else {
        setNotice({ type: "success", text: `"${deleteTarget.PlanName}" deleted successfully.` });
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to delete discount plan";
      setNotice({ type: "danger", text: msg });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Plan Name",
      dataIndex: "PlanName",
      sorter: (a, b) => (a.PlanName || "").localeCompare(b.PlanName || ""),
    },
    {
      title: "Customer Group",
      dataIndex: "Customers",
      sorter: (a, b) => (a.Customers || "").localeCompare(b.Customers || ""),
      render: (text) => {
        const opt = TARGET_CUSTOMER_OPTIONS.find((o) => o.value === text);
        return opt ? opt.label : text;
      },
    },
    {
      title: "Status",
      dataIndex: "Status",
      sorter: (a, b) => (a.Status || "").localeCompare(b.Status || ""),
      render: (text) => (
        <span className={`badge ${text === "Active" ? "bg-success" : "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "Created",
      dataIndex: "createdAt",
      sorter: (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0),
      render: (val) => (val ? new Date(val).toLocaleDateString("en-PK") : "—"),
    },
    {
      title: "Action",
      key: "actions",
      render: (_, record) => (
        <Link
          className="p-2 text-danger"
          to="#"
          title="Delete"
          onClick={(e) => { e.preventDefault(); handleDeleteClick(record); }}
        >
          <i data-feather="trash-2" className="feather-trash-2" />
        </Link>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        {/* Page Header */}
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Discount Plans</h4>
              <h6>Manage customer discount plans</h6>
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
              data-bs-target="#add-discount-plan"
              onClick={() => { setForm(EMPTY_FORM); setFormError(null); }}
            >
              <i className="ti ti-circle-plus me-1" />
              Add Discount Plan
            </Link>
          </div>
        </div>

        {/* Notice banner */}
        {notice && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show`} role="alert">
            {notice.text}
            <button type="button" className="btn-close" onClick={() => setNotice(null)} aria-label="Close" />
          </div>
        )}

        {/* Export spinner overlay */}
        {exporting && (
          <div className="text-center py-2">
            <span className="spinner-border spinner-border-sm text-primary me-2" />
            <span className="text-muted">Preparing export…</span>
          </div>
        )}

        {/* Table card */}
        <div className="card table-list-card">
          <div className="card-body">
            <div className="table-responsive">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                </div>
              )}
              {!loading && dataSource.length === 0 && !notice && (
                <div className="text-center py-5 text-muted">No discount plans found.</div>
              )}
              {!loading && dataSource.length > 0 && (
                <Table columns={columns} dataSource={dataSource} />
              )}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ── Add Discount Plan Modal ── */}
      <div className="modal fade" id="add-discount-plan" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Discount Plan</h4>
              </div>
              <button
                type="button"
                className="close bg-danger text-white fs-16 btn-close"
                data-bs-dismiss="modal"
                aria-label="Close"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                {formError && (
                  <div className="alert alert-danger py-2">{formError}</div>
                )}
                <div className="mb-3">
                  <label className="form-label">
                    Plan Name <span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Wholesale 10%"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Customer Group</label>
                  <select
                    className="form-select"
                    value={form.targetCustomers}
                    onChange={(e) => setForm({ ...form, targetCustomers: e.target.value })}
                  >
                    {TARGET_CUSTOMER_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" />
                      Saving…
                    </>
                  ) : (
                    "Add Plan"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── Delete Confirm Modal ── */}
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
                <h5 className="modal-title text-danger">
                  <i className="ti ti-alert-triangle me-1" />
                  Delete Discount Plan
                </h5>
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete{" "}
                  <strong>&ldquo;{deleteTarget.PlanName}&rdquo;</strong>?
                </p>
                <p className="text-muted small mb-0">
                  If this plan has linked discounts, it will be <strong>deactivated</strong> rather than deleted.
                </p>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={confirmDelete}
                  disabled={deleting}
                >
                  {deleting ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-1" />
                      Deleting…
                    </>
                  ) : (
                    "Delete"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DiscountPlan;
