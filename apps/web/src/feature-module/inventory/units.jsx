import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportUnitsToExcel,
  exportUnitsToPdf,
} from "../../core/utils/productExport";
import { canDeleteOperationalRecords } from "../../core/utils/rbac";

export const Units = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [formState, setFormState] = useState({
    id: null,
    name: "",
    shortName: "",
    allowDecimal: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deletingRef = useRef(false);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const fetchUnits = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiClient.get("/catalog/units");
      const items = res.data?.data?.items || [];
      setDataSource(
        items.map((u) => {
          const count = Number(u._count?.products || 0);
          return {
            id: u.id,
            key: u.id,
            unit: u.name,
            shortname: u.shortName,
            allowDecimal: Boolean(u.allowDecimal),
            productCount: count,
            noofproducts: count,
            createdAt: u.createdAt,
            createdon: u.createdAt
              ? new Date(u.createdAt).toLocaleDateString("en-PK")
              : "—",
            status: "Active",
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load units."));
      if (!silent) {
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchUnits();
  }, [fetchUnits]);

  const filteredData = dataSource.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (item.unit || "").toLowerCase().includes(q) ||
      (item.shortname || "").toLowerCase().includes(q) ||
      (item.status || "").toLowerCase().includes(q)
    );
  });

  const handleRefresh = () => {
    fetchUnits({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching units available to export to PDF.");
      return;
    }
    try {
      exportUnitsToPdf(filteredData, { search: searchTerm.trim() });
      showNotice("success", `Exported ${filteredData.length} unit(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching units available to export to Excel.");
      return;
    }
    try {
      exportUnitsToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} unit(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const handleSave = async (e, isEdit = false) => {
    e.preventDefault();
    if (!formState.name.trim() || !formState.shortName.trim()) {
      setFormError("Unit name and short name are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        name: formState.name.trim(),
        shortName: formState.shortName.trim(),
        allowDecimal: Boolean(formState.allowDecimal),
      };
      if (isEdit && formState.id) {
        await apiClient.put(`/catalog/units/${formState.id}`, payload);
        showNotice("success", `Unit "${payload.name}" updated successfully.`);
      } else {
        await apiClient.post("/catalog/units", payload);
        showNotice("success", `Unit "${payload.name}" created successfully.`);
      }
      setFormState({ id: null, name: "", shortName: "", allowDecimal: false });
      document
        .querySelector(isEdit ? "#edit-units .btn-close" : "#add-units .btn-close")
        ?.click();
      await fetchUnits({ silent: true });
    } catch (err) {
      setFormError(extractApiError(err, "Failed to save unit."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await apiClient.delete(`/catalog/units/${deleteTarget.id}`);
      const msg =
        res.data?.message || `Unit "${deleteTarget.unit}" deleted successfully.`;
      setDeleteTarget(null);
      showNotice("success", msg);
      await fetchUnits({ silent: true });
    } catch (err) {
      setDeleteError(
        extractApiError(
          err,
          "Cannot delete this unit because it is currently used by existing products."
        )
      );
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Unit",
      dataIndex: "unit",
      sorter: (a, b) => a.unit.localeCompare(b.unit),
    },
    {
      title: "Short Name",
      dataIndex: "shortname",
      sorter: (a, b) => a.shortname.localeCompare(b.shortname),
    },
    {
      title: "No of Products",
      dataIndex: "noofproducts",
      sorter: (a, b) => a.productCount - b.productCount,
    },
    {
      title: "Created Date",
      dataIndex: "createdon",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span className="badge table-badge bg-success fw-medium fs-10">{text}</span>
      ),
    },
    {
      title: "",
      dataIndex: "actions",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to="#"
              title="Edit Unit"
              data-bs-toggle="modal"
              data-bs-target="#edit-units"
              onClick={() => {
                setFormError(null);
                setFormState({
                  id: record.id,
                  name: record.unit,
                  shortName: record.shortname,
                  allowDecimal: Boolean(record.allowDecimal),
                });
              }}
            >
              <i data-feather="edit" className="feather-edit"></i>
            </Link>
            {canDeleteOperationalRecords() && (
              <button
                type="button"
                className="btn btn-link p-2 text-danger border-0 bg-transparent"
                title="Delete Unit"
                onClick={() => {
                  setDeleteError("");
                  setDeleteTarget(record);
                }}
              >
                <i data-feather="trash-2" className="feather-trash-2"></i>
              </button>
            )}
          </div>
        </div>
      ),
    },
  ];

  const hasLinkedProducts = deleteTarget && deleteTarget.productCount > 0;

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Units</h4>
                <h6>Manage your measurement units (Piece, Suit, Meter, etc.)</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <Link
                to="#"
                className="btn btn-primary"
                data-bs-toggle="modal"
                data-bs-target="#add-units"
                onClick={() => {
                  setFormError(null);
                  setFormState({ id: null, name: "", shortName: "", allowDecimal: false });
                }}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Unit
              </Link>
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
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="search-set">
                <div className="search-input position-relative">
                  <input
                    type="text"
                    className="form-control form-control-sm pe-4"
                    placeholder="Search unit name or short name..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search units"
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
              {refreshing && (
                <div className="d-flex align-items-center text-muted small">
                  <span className="spinner-border spinner-border-sm me-2 text-primary" />
                  Refreshing units...
                </div>
              )}
            </div>
            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="mt-2 text-muted">Loading units...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger mb-2 d-block" />
                    <h5 className="text-danger">Could not load units</h5>
                    <p className="text-muted">{error}</p>
                    <button className="btn btn-primary btn-sm" onClick={() => fetchUnits()}>
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-ruler fs-40 text-muted mb-2 d-block" />
                    <h5 className="text-muted">No units found</h5>
                    <p className="text-muted">
                      {searchTerm.trim()
                        ? `No units match "${searchTerm.trim()}".`
                        : "Add units such as Piece (Pc), Suit (Suit), or Meter (m)."}
                    </p>
                  </div>
                )}
                {!loading && !error && filteredData.length > 0 && (
                  <Table columns={columns} dataSource={filteredData} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* Add Unit Modal */}
      <div className="modal fade" id="add-units">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Unit</h4>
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
            <form onSubmit={(e) => handleSave(e, false)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">
                    Unit Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Piece"
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">
                    Short Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Pc"
                    value={formState.shortName}
                    onChange={(e) => setFormState({ ...formState, shortName: e.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? "Saving..." : "Add Unit"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit Unit Modal */}
      <div className="modal fade" id="edit-units">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Edit Unit</h4>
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
            <form onSubmit={(e) => handleSave(e, true)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">
                    Unit Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">
                    Short Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.shortName}
                    onChange={(e) => setFormState({ ...formState, shortName: e.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Safe Delete Unit Confirmation Modal */}
      {deleteTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title">
                  <h4 className="mb-0">Delete Unit</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError("");
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                {deleteError && (
                  <div className="alert alert-danger py-2 mb-3">{deleteError}</div>
                )}
                {hasLinkedProducts ? (
                  <>
                    <div className="alert alert-warning mb-3">
                      <strong>Cannot delete this unit because it is currently used by existing products.</strong>
                      <p className="mb-0 mt-1 small">
                        Unit <strong>{deleteTarget.unit}</strong> ({deleteTarget.shortname}) is
                        linked to <strong>{deleteTarget.productCount}</strong> active product(s).
                        Associated products, variants, stock balances, and sales/purchase history
                        will not be automatically deleted or reassigned.
                      </p>
                    </div>
                    <p className="text-muted small mb-0">
                      To delete this unit, first reassign or update its linked products.
                    </p>
                  </>
                ) : (
                  <div className="d-flex align-items-start gap-3">
                    <span
                      className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 bg-danger-subtle text-danger"
                      style={{ width: 42, height: 42 }}
                    >
                      <i className="ti ti-trash fs-20" />
                    </span>
                    <div>
                      <p className="mb-1">
                        Are you sure you want to permanently delete unit{" "}
                        <strong>{deleteTarget.unit}</strong> ({deleteTarget.shortname})?
                      </p>
                      <p className="small text-muted mb-0">
                        This unit has no linked products. This action cannot be undone.
                      </p>
                    </div>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError("");
                  }}
                >
                  Cancel
                </button>
                {!hasLinkedProducts && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deleting}
                    onClick={handleConfirmDelete}
                  >
                    {deleting ? "Deleting..." : "Delete Permanently"}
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
export default Units;
