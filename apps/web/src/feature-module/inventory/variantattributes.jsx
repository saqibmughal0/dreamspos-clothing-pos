import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportVariantAttributesToExcel,
  exportVariantAttributesToPdf,
} from "../../core/utils/productExport";

const normalizeValuesDisplay = (raw) => {
  const parts = String(raw || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const seen = new Set();
  const unique = [];
  for (const p of parts) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(p);
    }
  }
  return unique.join(", ");
};

const VariantAttributes = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [formState, setFormState] = useState({
    id: null,
    name: "",
    values: "",
    isActive: true,
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBlockedByDeps, setDeleteBlockedByDeps] = useState(false);
  const deletingRef = useRef(false);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const fetchAttributes = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiClient.get("/catalog/variant-attributes");
      const items = res.data?.data?.items || [];
      setDataSource(
        items.map((a) => ({
          id: a.id,
          key: a.id,
          variant: a.name,
          values: a.values,
          createdAt: a.createdAt,
          createdon: a.createdAt
            ? new Date(a.createdAt).toLocaleDateString("en-PK")
            : "—",
          status: a.isActive ? "Active" : "Inactive",
          isActive: Boolean(a.isActive),
        }))
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load variant attributes."));
      if (!silent) {
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAttributes();
  }, [fetchAttributes]);

  const filteredData = dataSource.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (item.variant || "").toLowerCase().includes(q) ||
      (item.values || "").toLowerCase().includes(q) ||
      (item.status || "").toLowerCase().includes(q)
    );
  });

  const handleRefresh = () => {
    fetchAttributes({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching variant attributes available to export to PDF.");
      return;
    }
    try {
      exportVariantAttributesToPdf(filteredData, { search: searchTerm.trim() });
      showNotice("success", `Exported ${filteredData.length} variant attribute(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching variant attributes available to export to Excel.");
      return;
    }
    try {
      exportVariantAttributesToExcel(filteredData);
      showNotice(
        "success",
        `Exported ${filteredData.length} variant attribute(s) to Excel (.xlsx).`
      );
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const handleSave = async (e, isEdit = false) => {
    e.preventDefault();
    const cleanName = formState.name.trim();
    const cleanValues = normalizeValuesDisplay(formState.values);
    if (!cleanName || !cleanValues) {
      setFormError("Attribute name and at least one comma-separated value are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        name: cleanName,
        values: cleanValues,
        isActive: Boolean(formState.isActive),
      };
      if (isEdit && formState.id) {
        await apiClient.put(`/catalog/variant-attributes/${formState.id}`, payload);
        showNotice("success", `Variant attribute "${cleanName}" updated successfully.`);
      } else {
        await apiClient.post("/catalog/variant-attributes", payload);
        showNotice("success", `Variant attribute "${cleanName}" created successfully.`);
      }
      setFormState({ id: null, name: "", values: "", isActive: true });
      document
        .querySelector(
          isEdit ? "#edit-variant-attribute .btn-close" : "#add-variant-attribute .btn-close"
        )
        ?.click();
      await fetchAttributes({ silent: true });
    } catch (err) {
      setFormError(extractApiError(err, "Failed to save variant attribute."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");
    setDeleteBlockedByDeps(false);
    try {
      const res = await apiClient.delete(`/catalog/variant-attributes/${deleteTarget.id}`);
      const msg =
        res.data?.message ||
        `Variant attribute "${deleteTarget.variant}" deleted successfully.`;
      setDeleteTarget(null);
      showNotice("success", msg);
      await fetchAttributes({ silent: true });
    } catch (err) {
      if (err?.response?.status === 409) {
        setDeleteBlockedByDeps(true);
      }
      setDeleteError(
        extractApiError(
          err,
          "Cannot delete this variant attribute because it is referenced by existing products or variants."
        )
      );
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const handleDeactivateInstead = async () => {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      await apiClient.put(`/catalog/variant-attributes/${deleteTarget.id}`, {
        isActive: false,
      });
      const attrName = deleteTarget.variant;
      setDeleteTarget(null);
      setDeleteBlockedByDeps(false);
      showNotice("success", `Variant attribute "${attrName}" was deactivated safely.`);
      await fetchAttributes({ silent: true });
    } catch (err) {
      setDeleteError(extractApiError(err, "Failed to deactivate variant attribute."));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Variant",
      dataIndex: "variant",
      sorter: (a, b) => a.variant.localeCompare(b.variant),
    },
    {
      title: "Values",
      dataIndex: "values",
      sorter: (a, b) => (a.values || "").localeCompare(b.values || ""),
    },
    {
      title: "Created On",
      dataIndex: "createdon",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`badge table-badge ${
            text === "Active" ? "bg-success" : "bg-secondary"
          } fw-medium fs-10`}
        >
          {text}
        </span>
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
              title="Edit Variant Attribute"
              data-bs-toggle="modal"
              data-bs-target="#edit-variant-attribute"
              onClick={() => {
                setFormError(null);
                setFormState({
                  id: record.id,
                  name: record.variant,
                  values: record.values,
                  isActive: record.isActive,
                });
              }}
            >
              <i data-feather="edit" className="feather-edit"></i>
            </Link>
            <button
              type="button"
              className="btn btn-link p-2 text-danger border-0 bg-transparent"
              title="Delete Variant Attribute"
              onClick={() => {
                setDeleteError("");
                setDeleteBlockedByDeps(false);
                setDeleteTarget(record);
              }}
            >
              <i data-feather="trash-2" className="feather-trash-2"></i>
            </button>
          </div>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Variant Attributes</h4>
                <h6>Manage clothing sizes, colors, and fabric attributes</h6>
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
                data-bs-target="#add-variant-attribute"
                onClick={() => {
                  setFormError(null);
                  setFormState({ id: null, name: "", values: "", isActive: true });
                }}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Variant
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
                    placeholder="Search attribute name or values..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search variant attributes"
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
                  Refreshing variant attributes...
                </div>
              )}
            </div>
            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="mt-2 text-muted">Loading variant attributes...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger mb-2 d-block" />
                    <h5 className="text-danger">Could not load variant attributes</h5>
                    <p className="text-muted">{error}</p>
                    <button className="btn btn-primary btn-sm" onClick={() => fetchAttributes()}>
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-checklist fs-40 text-muted mb-2 d-block" />
                    <h5 className="text-muted">No variant attributes found</h5>
                    <p className="text-muted">
                      {searchTerm.trim()
                        ? `No attributes match "${searchTerm.trim()}".`
                        : "Add attributes like Size (S, M, L, XL) or Color (Black, White, Navy)."}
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

      {/* Add Variant Modal */}
      <div className="modal fade" id="add-variant-attribute">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Variant Attribute</h4>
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
                    Attribute Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Size, Color"
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">
                    Values (comma separated)<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., S, M, L, XL, XXL"
                    value={formState.values}
                    onChange={(e) => setFormState({ ...formState, values: e.target.value })}
                    required
                  />
                  <div className="form-text">Duplicate values are automatically removed on save.</div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? "Saving..." : "Add Variant"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit Variant Modal */}
      <div className="modal fade" id="edit-variant-attribute">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Edit Variant Attribute</h4>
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
                    Attribute Name<span className="text-danger ms-1">*</span>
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
                    Values (comma separated)<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.values}
                    onChange={(e) => setFormState({ ...formState, values: e.target.value })}
                    required
                  />
                </div>
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="edit-variant-active"
                    checked={Boolean(formState.isActive)}
                    onChange={(e) => setFormState({ ...formState, isActive: e.target.checked })}
                  />
                  <label className="form-check-label" htmlFor="edit-variant-active">
                    Active
                  </label>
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

      {/* Safe Delete Variant Attribute Confirmation Modal */}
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
                  <h4 className="mb-0">Delete Variant Attribute</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError("");
                    setDeleteBlockedByDeps(false);
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                {deleteError && (
                  <div className="alert alert-danger py-2 mb-3">{deleteError}</div>
                )}
                <div className="d-flex align-items-start gap-3 mb-3">
                  <span
                    className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 bg-danger-subtle text-danger"
                    style={{ width: 42, height: 42 }}
                  >
                    <i className="ti ti-trash fs-20" />
                  </span>
                  <div>
                    <p className="mb-1">
                      Are you sure you want to permanently delete variant attribute{" "}
                      <strong>{deleteTarget.variant}</strong>?
                    </p>
                    <div className="small text-muted">
                      Values: <strong>{deleteTarget.values || "—"}</strong>
                    </div>
                  </div>
                </div>
                <div className="alert alert-light border small mb-0">
                  The server will verify that none of these values are used by existing product
                  variants or products before deleting. Existing variants, stock, and sales history
                  will never be modified.
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError("");
                    setDeleteBlockedByDeps(false);
                  }}
                >
                  Cancel
                </button>
                {deleteBlockedByDeps && deleteTarget.isActive && (
                  <button
                    type="button"
                    className="btn btn-warning"
                    disabled={deleting}
                    onClick={handleDeactivateInstead}
                  >
                    {deleting ? "Deactivating..." : "Deactivate Attribute Instead"}
                  </button>
                )}
                {!deleteBlockedByDeps && (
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

export default VariantAttributes;
