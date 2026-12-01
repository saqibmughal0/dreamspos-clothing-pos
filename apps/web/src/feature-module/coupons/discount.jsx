import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import {
  exportDiscountsToPdf,
  exportDiscountsToExcel,
} from "../../core/utils/productExport";

function mapDiscountRow(d) {
  const numVal = Number(d.value ?? 0);
  const formattedValue =
    d.type === "PERCENTAGE"
      ? `${numVal}%`
      : `Rs ${numVal.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  return {
    id: d.id,
    key: d.id,
    Name: d.name,
    type: d.type || "PERCENTAGE",
    rawValue: numVal,
    Value: formattedValue,
    planId: d.planId || null,
    DiscountPlan: d.plan?.name || "General",
    ValidFrom: d.validFrom ? new Date(d.validFrom).toLocaleDateString("en-PK") : "",
    Validity: d.validUntil ? new Date(d.validUntil).toLocaleDateString("en-PK") : "No Expiry",
    validUntilRaw: d.validUntil || null,
    Status: d.effectiveStatus ?? (d.isActive ? "Active" : "Inactive"),
    createdAt: d.createdAt,
  };
}

const STATUS_BADGE_MAP = {
  Active: "bg-success",
  Scheduled: "bg-info",
  Expired: "bg-danger",
  Inactive: "bg-secondary",
};

const EMPTY_FORM = {
  name: "",
  planId: "",
  type: "PERCENTAGE",
  value: "",
  validFrom: "",
  validUntil: "",
};

const Discount = () => {
  const [dataSource, setDataSource] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null); // { type: "success"|"warning"|"danger", text }

  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const isFetchingRef = useRef(false);

  const fetchData = useCallback(async ({ isRefresh = false } = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setNotice(null);

    try {
      const [discRes, planRes] = await Promise.all([
        apiClient.get("/promotions/discounts"),
        apiClient.get("/promotions/discount-plans"),
      ]);
      const items = discRes.data?.data?.items || [];
      setPlans(planRes.data?.data?.items || []);
      setDataSource(items.map(mapDiscountRow));
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to load discounts";
      setNotice({ type: "danger", text: msg });
      setDataSource([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = useCallback(() => {
    fetchData({ isRefresh: true });
  }, [fetchData]);

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const res = await apiClient.get("/promotions/discounts");
      const rows = (res.data?.data?.items || []).map(mapDiscountRow);
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No discounts available to export." });
        return;
      }
      exportDiscountsToPdf(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const res = await apiClient.get("/promotions/discounts");
      const rows = (res.data?.data?.items || []).map(mapDiscountRow);
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No discounts available to export." });
        return;
      }
      exportDiscountsToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedName = form.name.trim();
    const numValue = Number(form.value);
    if (!trimmedName) {
      setFormError("Discount name is required.");
      return;
    }
    if (!Number.isFinite(numValue) || numValue <= 0) {
      setFormError("Discount value must be greater than 0.");
      return;
    }
    if (form.type === "PERCENTAGE" && numValue > 100) {
      setFormError("Percentage discount cannot exceed 100%.");
      return;
    }
    if (form.validFrom && form.validUntil && form.validUntil < form.validFrom) {
      setFormError("Valid Until date cannot be before Valid From date.");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await apiClient.post("/promotions/discounts", {
        name: trimmedName,
        planId: form.planId || null,
        type: form.type,
        value: numValue,
        validFrom: form.validFrom || null,
        validUntil: form.validUntil || null,
      });
      setForm(EMPTY_FORM);
      document.querySelector("#add-discount .btn-close")?.click();
      await fetchData({ isRefresh: true });
      setNotice({ type: "success", text: `Discount "${trimmedName}" created successfully.` });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to create discount");
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await apiClient.delete(`/promotions/discounts/${deleteTarget.id}`);
      const data = res.data;
      const targetName = deleteTarget.Name;
      setDeleteTarget(null);
      await fetchData({ isRefresh: true });
      if (data?.deactivated) {
        setNotice({
          type: "warning",
          text: `"${targetName}" is linked to a discount plan and has been deactivated instead of deleted.`,
        });
      } else {
        setNotice({ type: "success", text: `"${targetName}" deleted successfully.` });
      }
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Failed to delete discount",
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Name",
      dataIndex: "Name",
      sorter: (a, b) => (a.Name || "").localeCompare(b.Name || ""),
    },
    {
      title: "Value",
      dataIndex: "Value",
      sorter: (a, b) => (a.rawValue || 0) - (b.rawValue || 0),
    },
    {
      title: "Discount Plan",
      dataIndex: "DiscountPlan",
      sorter: (a, b) => (a.DiscountPlan || "").localeCompare(b.DiscountPlan || ""),
    },
    {
      title: "Validity",
      dataIndex: "Validity",
      sorter: (a, b) => new Date(a.validUntilRaw || 0) - new Date(b.validUntilRaw || 0),
    },
    {
      title: "Status",
      dataIndex: "Status",
      sorter: (a, b) => (a.Status || "").localeCompare(b.Status || ""),
      render: (text) => (
        <span className={`badge ${STATUS_BADGE_MAP[text] || "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "Action",
      key: "actions",
      render: (_, record) => (
        <Link
          className="p-2 text-danger"
          to="#"
          title="Delete"
          onClick={(e) => {
            e.preventDefault();
            setDeleteTarget(record);
          }}
        >
          <i data-feather="trash-2" className="feather-trash-2" />
        </Link>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Discounts</h4>
              <h6>Manage store discounts and seasonal offers</h6>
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
              data-bs-target="#add-discount"
              onClick={() => {
                setForm(EMPTY_FORM);
                setFormError(null);
              }}
            >
              <i className="ti ti-circle-plus me-1" /> Add Discount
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
          <div className="card-body">
            <div className="table-responsive">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                </div>
              )}
              {!loading && dataSource.length === 0 && !notice && (
                <div className="text-center py-5 text-muted">No discounts found.</div>
              )}
              {!loading && dataSource.length > 0 && (
                <Table columns={columns} dataSource={dataSource} />
              )}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* ── Add Discount Modal ── */}
      <div className="modal fade" id="add-discount" tabIndex={-1} aria-modal="true" role="dialog">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Discount</h4>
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
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">
                    Discount Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Discount Plan</label>
                  <select
                    className="form-select"
                    value={form.planId}
                    onChange={(e) => setForm({ ...form, planId: e.target.value })}
                  >
                    <option value="">None</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Type</label>
                    <select
                      className="form-select"
                      value={form.type}
                      onChange={(e) => setForm({ ...form, type: e.target.value })}
                    >
                      <option value="PERCENTAGE">Percentage (%)</option>
                      <option value="FIXED">Fixed (Rs)</option>
                    </select>
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">
                      Value<span className="text-danger ms-1">*</span>
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      className="form-control"
                      value={form.value}
                      onChange={(e) => setForm({ ...form, value: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Valid From</label>
                    <input
                      type="date"
                      className="form-control"
                      value={form.validFrom}
                      onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
                    />
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">Valid Until</label>
                    <input
                      type="date"
                      className="form-control"
                      value={form.validUntil}
                      onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                    />
                  </div>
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
                    "Add Discount"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* ── Safe Delete Confirmation Modal ── */}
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
                  Delete Discount
                </h5>
              </div>
              <div className="modal-body">
                <p>
                  Are you sure you want to delete{" "}
                  <strong>&ldquo;{deleteTarget.Name}&rdquo;</strong> ({deleteTarget.Value})?
                </p>
                <p className="text-muted small mb-0">
                  If this discount is linked to a discount plan, it will be{" "}
                  <strong>deactivated</strong> rather than permanently deleted.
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

export default Discount;
