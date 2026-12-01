import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import {
  exportCouponsToPdf,
  exportCouponsToExcel,
} from "../../core/utils/productExport";

const deriveCouponStatus = (c) => {
  if (c.effectiveStatus) return c.effectiveStatus;
  if (!c.isActive) return "Inactive";
  if (c.maxUses !== null && c.maxUses !== undefined && Number(c.usedCount || 0) >= Number(c.maxUses)) {
    return "Usage Limit Reached";
  }
  if (c.validUntil && new Date(c.validUntil).getTime() < Date.now() - 86400000) {
    return "Expired";
  }
  return "Active";
};

const mapCouponRow = (c) => ({
  id: c.id,
  key: c.id,
  Name: c.name,
  Code: c.code,
  Description: c.description || "—",
  Type: c.type,
  discountValueNum: Number(c.value || 0),
  Discount: c.type === "PERCENTAGE"
    ? `${Number(c.value || 0)}%`
    : `Rs ${Number(c.value || 0).toLocaleString("en-PK")}`,
  usedCount: Number(c.usedCount || 0),
  maxUses: c.maxUses !== null && c.maxUses !== undefined ? Number(c.maxUses) : null,
  Limit: c.maxUses !== null && c.maxUses !== undefined
    ? `${Number(c.usedCount || 0)}/${Number(c.maxUses)}`
    : `${Number(c.usedCount || 0)} / Unlimited`,
  validUntilMs: c.validUntil ? new Date(c.validUntil).getTime() : Number.MAX_SAFE_INTEGER,
  Valid: c.validUntil ? new Date(c.validUntil).toLocaleDateString("en-PK") : "No Expiry",
  Status: deriveCouponStatus(c),
});

const STATUS_BADGE_MAP = {
  Active: "bg-success",
  Inactive: "bg-secondary",
  Expired: "bg-danger",
  "Usage Limit Reached": "bg-warning text-dark",
};

const Coupons = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [form, setForm] = useState({ name: "", code: "", type: "PERCENTAGE", value: "", minPurchase: "0", maxUses: "", validUntil: "", description: "" });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const isFetchingRef = useRef(false);

  const fetchCoupons = useCallback(({ isRefresh = false } = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    setNotice(null);
    apiClient.get("/promotions/coupons")
      .then((res) => {
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapCouponRow));
      })
      .catch((err) => {
        setError(err?.response?.data?.message || err?.message || "Failed to load coupons");
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      });
  }, []);

  useEffect(() => {
    fetchCoupons();
  }, [fetchCoupons]);

  const handleRefresh = () => {
    fetchCoupons({ isRefresh: true });
  };

  const fetchMatchingForExport = async () => {
    const params = searchTerm.trim() ? { search: searchTerm.trim() } : {};
    const res = await apiClient.get("/promotions/coupons", { params });
    const items = res.data?.data?.items || [];
    return items.map(mapCouponRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchMatchingForExport();
      if (rows.length === 0) {
        setNotice("No matching coupons found to export.");
        return;
      }
      exportCouponsToPdf(rows, { search: searchTerm.trim() });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to export coupons to PDF");
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchMatchingForExport();
      if (rows.length === 0) {
        setNotice("No matching coupons found to export.");
        return;
      }
      exportCouponsToExcel(rows);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to export coupons to Excel");
    } finally {
      setExporting(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim() || !form.value) {
      setFormError("Name, code, and discount value are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await apiClient.post("/promotions/coupons", {
        name: form.name,
        code: form.code,
        type: form.type,
        value: Number(form.value),
        minPurchase: Number(form.minPurchase || 0),
        maxUses: form.maxUses ? Number(form.maxUses) : null,
        validUntil: form.validUntil || null,
        description: form.description || undefined,
      });
      setForm({ name: "", code: "", type: "PERCENTAGE", value: "", minPurchase: "0", maxUses: "", validUntil: "", description: "" });
      document.querySelector("#add-coupon .btn-close")?.click();
      fetchCoupons({ isRefresh: true });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to create coupon");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.delete(`/promotions/coupons/${deleteTarget.id}`);
      if (res.data?.archived) {
        setNotice(res.data?.message || `Coupon ${deleteTarget.Code} was deactivated to preserve usage history.`);
      }
      setDeleteTarget(null);
      fetchCoupons({ isRefresh: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to delete coupon");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const filtered = dataSource.filter((c) =>
    !searchTerm.trim() ||
    c.Name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.Code.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const columns = [
    { title: "Name", dataIndex: "Name", sorter: (a, b) => a.Name.localeCompare(b.Name) },
    { title: "Code", dataIndex: "Code", sorter: (a, b) => a.Code.localeCompare(b.Code), render: (text) => <span className="badge purple-badge">{text}</span> },
    { title: "Type", dataIndex: "Type", sorter: (a, b) => a.Type.localeCompare(b.Type) },
    { title: "Discount", dataIndex: "Discount", sorter: (a, b) => a.discountValueNum - b.discountValueNum },
    { title: "Limit", dataIndex: "Limit", sorter: (a, b) => a.usedCount - b.usedCount },
    { title: "Valid Until", dataIndex: "Valid", sorter: (a, b) => a.validUntilMs - b.validUntilMs },
    {
      title: "Status",
      dataIndex: "Status",
      sorter: (a, b) => a.Status.localeCompare(b.Status),
      render: (text) => (
        <span className={`badge ${STATUS_BADGE_MAP[text] || "bg-secondary"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "",
      key: "actions",
      render: (_, record) => (
        <Link
          className="p-2 text-danger"
          to="#"
          title={record.usedCount > 0 ? "Deactivate coupon" : "Delete coupon"}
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
              <h4>Coupons</h4>
              <h6>Manage promotional discount coupons</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link to="#" className="btn btn-primary" data-bs-toggle="modal" data-bs-target="#add-coupon">
              <i className="ti ti-circle-plus me-1"></i> Add Coupon
            </Link>
          </div>
        </div>

        <div className="card table-list-card">
          <div className="card-header d-flex align-items-center justify-content-between">
            <div className="search-set">
              <div className="search-input">
                <input type="text" className="form-control form-control-sm" placeholder="Search coupons..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
              </div>
            </div>
            {(refreshing || exporting) && (
              <div className="text-muted small d-flex align-items-center gap-2">
                <span className="spinner-border spinner-border-sm text-primary" role="status" />
                <span>{exporting ? "Exporting..." : "Refreshing..."}</span>
              </div>
            )}
          </div>
          <div className="card-body">
            {error && <div className="alert alert-danger">{error}</div>}
            {notice && <div className="alert alert-warning">{notice}</div>}
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && !error && filtered.length === 0 && <div className="text-center py-5 text-muted">No coupons found.</div>}
              {!loading && filtered.length > 0 && <Table columns={columns} dataSource={filtered} hideSearch />}
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {deleteTarget && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)" }} tabIndex="-1" role="dialog">
          <div className="modal-dialog modal-dialog-centered" role="document">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">
                  {deleteTarget.usedCount > 0 ? "Deactivate Coupon" : "Delete Coupon"}
                </h5>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  onClick={() => setDeleteTarget(null)}
                  aria-label="Close"
                  disabled={deleting}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                <p className="mb-2">
                  Are you sure you want to {deleteTarget.usedCount > 0 ? "deactivate" : "delete"} coupon{" "}
                  <strong>{deleteTarget.Name}</strong> (<code>{deleteTarget.Code}</code>)?
                </p>
                {deleteTarget.usedCount > 0 && (
                  <div className="alert alert-warning py-2 mb-0 small">
                    This coupon has been used {deleteTarget.usedCount} time(s). To preserve historical sales audit records, it will be deactivated instead of permanently deleted.
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary me-2" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger" onClick={handleConfirmDelete} disabled={deleting}>
                  {deleting ? "Processing..." : deleteTarget.usedCount > 0 ? "Deactivate Coupon" : "Delete Coupon"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="modal fade" id="add-coupon">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Coupon</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Coupon Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" placeholder="e.g., Eid Sale 10%" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Code<span className="text-danger ms-1">*</span></label>
                    <input type="text" className="form-control" placeholder="EID10" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} required />
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">Type</label>
                    <select className="form-select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                      <option value="PERCENTAGE">Percentage (%)</option>
                      <option value="FIXED">Fixed (Rs)</option>
                    </select>
                  </div>
                </div>
                <div className="row">
                  <div className="col-6 mb-3">
                    <label className="form-label">Discount Value<span className="text-danger ms-1">*</span></label>
                    <input type="number" min="1" step="0.01" className="form-control" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} required />
                  </div>
                  <div className="col-6 mb-3">
                    <label className="form-label">Max Uses</label>
                    <input type="number" min="1" className="form-control" placeholder="Unlimited" value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} />
                  </div>
                </div>
                <div className="mb-3">
                  <label className="form-label">Valid Until</label>
                  <input type="date" className="form-control" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Coupon"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Coupons;
