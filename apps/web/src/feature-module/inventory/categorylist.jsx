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
  exportCategoriesToExcel,
  exportCategoriesToPdf,
} from "../../core/utils/productExport";
import { canDeleteOperationalRecords } from "../../core/utils/rbac";

const CategoryList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");

  const [formState, setFormState] = useState({
    id: null,
    name: "",
    code: "",
    slug: "",
    isActive: true,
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

  const fetchCategories = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiClient.get("/catalog/categories");
      const items = res.data?.data?.items || [];
      setDataSource(
        items.map((c) => ({
          id: c.id,
          key: c.id,
          category: c.name,
          code: c.code,
          categoryslug: c.slug,
          createdAt: c.createdAt,
          createdon: c.createdAt
            ? new Date(c.createdAt).toLocaleDateString("en-PK")
            : "—",
          status: c.isActive ? "Active" : "Inactive",
          isActive: c.isActive,
          productCount: Number(c._count?.products || 0),
          subCategoryCount: Number(c._count?.subCategories || 0),
        }))
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load categories."));
      setDataSource([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchCategories();
  }, [fetchCategories]);

  const filteredData = dataSource.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (item.category || "").toLowerCase().includes(q) ||
      (item.categoryslug || "").toLowerCase().includes(q) ||
      (item.code || "").toLowerCase().includes(q)
    );
  });

  const handleRefresh = () => {
    fetchCategories({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching categories available to export to PDF.");
      return;
    }
    try {
      exportCategoriesToPdf(filteredData, { search: searchTerm.trim() });
      showNotice("success", `Exported ${filteredData.length} category(ies) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching categories available to export to Excel.");
      return;
    }
    try {
      exportCategoriesToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} category(ies) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const handleSave = async (e, isEdit = false) => {
    e.preventDefault();
    if (!formState.name.trim()) {
      setFormError("Category name is required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      if (isEdit && formState.id) {
        await apiClient.put(`/catalog/categories/${formState.id}`, {
          name: formState.name,
          code: formState.code || undefined,
          slug: formState.slug || undefined,
          isActive: formState.isActive,
        });
        showNotice("success", `Category "${formState.name.trim()}" updated successfully.`);
      } else {
        await apiClient.post("/catalog/categories", {
          name: formState.name,
          code: formState.code || undefined,
          slug: formState.slug || undefined,
          isActive: formState.isActive,
        });
        showNotice("success", `Category "${formState.name.trim()}" created successfully.`);
      }
      setFormState({ id: null, name: "", code: "", slug: "", isActive: true });
      document
        .querySelector(isEdit ? "#edit-category .btn-close" : "#add-category .btn-close")
        ?.click();
      await fetchCategories({ silent: true });
    } catch (err) {
      setFormError(extractApiError(err, "Failed to save category."));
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
      const res = await apiClient.delete(`/catalog/categories/${deleteTarget.id}`);
      const msg =
        res.data?.message || `Category "${deleteTarget.category}" deleted successfully.`;
      setDeleteTarget(null);
      showNotice("success", msg);
      await fetchCategories({ silent: true });
    } catch (err) {
      setDeleteError(
        extractApiError(
          err,
          "Cannot delete this category because it has linked products or subcategories."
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
      await apiClient.put(`/catalog/categories/${deleteTarget.id}`, {
        isActive: false,
      });
      const catName = deleteTarget.category;
      setDeleteTarget(null);
      showNotice("success", `Category "${catName}" was deactivated safely.`);
      await fetchCategories({ silent: true });
    } catch (err) {
      setDeleteError(extractApiError(err, "Failed to deactivate category."));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Category",
      dataIndex: "category",
      sorter: (a, b) => a.category.localeCompare(b.category),
    },
    {
      title: "Category Slug",
      dataIndex: "categoryslug",
      sorter: (a, b) => (a.categoryslug || "").localeCompare(b.categoryslug || ""),
    },
    {
      title: "Products",
      dataIndex: "productCount",
      sorter: (a, b) => a.productCount - b.productCount,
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
          className={`badge ${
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
              data-bs-toggle="modal"
              data-bs-target="#edit-category"
              title="Edit Category"
              onClick={() => {
                setFormError(null);
                setFormState({
                  id: record.id,
                  name: record.category,
                  code: record.code || "",
                  slug: record.categoryslug || "",
                  isActive: record.isActive,
                });
              }}
            >
              <i data-feather="edit" className="feather-edit"></i>
            </Link>
            {canDeleteOperationalRecords() && (
              <button
                type="button"
                className="btn btn-link p-2 text-danger border-0"
                title="Delete Category"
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

  const hasDependencies =
    deleteTarget &&
    (deleteTarget.productCount > 0 || deleteTarget.subCategoryCount > 0);

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Category</h4>
                <h6>Manage your clothing categories</h6>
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
                data-bs-target="#add-category"
                onClick={() => {
                  setFormError(null);
                  setFormState({
                    id: null,
                    name: "",
                    code: "",
                    slug: "",
                    isActive: true,
                  });
                }}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Category
              </Link>
            </div>
          </div>

          {notice && (
            <div
              className={`alert alert-${notice.type} alert-dismissible fade show py-2 px-3 mb-3 fs-13`}
              role="alert"
            >
              {notice.text}
              <button
                type="button"
                className="btn-close py-2"
                onClick={() => setNotice(null)}
                aria-label="Close"
              />
            </div>
          )}

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="d-flex align-items-center gap-2 flex-grow-1" style={{ maxWidth: "340px" }}>
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-white border-end-0 text-muted">
                    <i className="ti ti-search" />
                  </span>
                  <input
                    type="text"
                    className="form-control border-start-0"
                    placeholder="Search categories..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      className="btn btn-outline-secondary"
                      onClick={() => setSearchTerm("")}
                      title="Clear search"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
              {refreshing && (
                <small className="text-muted">
                  <span className="spinner-border spinner-border-sm me-1" role="status" />
                  Refreshing...
                </small>
              )}
            </div>

            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="mt-2 text-muted">Loading categories...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger mb-2 d-block" />
                    <h5 className="text-danger">Could not load categories</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchCategories()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-category fs-40 text-muted mb-2 d-block" />
                    <h5 className="text-muted">
                      {searchTerm.trim() ? "No matching categories" : "No categories found"}
                    </h5>
                    <p className="text-muted mb-0">
                      {searchTerm.trim()
                        ? "Try a different search term or clear the search box."
                        : 'Click "Add Category" to create your first clothing category.'}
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

      {/* Add Category Modal */}
      <div className="modal fade" id="add-category">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Category</h4>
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
                    Category Name<span className="text-danger ms-1">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Shalwar Kameez, Kurtas, Trousers"
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    required
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Category Slug</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Auto-generated if left blank"
                    value={formState.slug}
                    onChange={(e) => setFormState({ ...formState, slug: e.target.value })}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn me-2 btn-secondary fs-13 fw-medium p-2 px-3 shadow-none"
                  data-bs-dismiss="modal"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary fs-13 fw-medium p-2 px-3"
                  disabled={submitting}
                >
                  {submitting ? "Saving..." : "Add Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit Category Modal */}
      <div className="modal fade" id="edit-category">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Edit Category</h4>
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
                    Category Name<span className="text-danger ms-1">*</span>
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
                  <label className="form-label">Category Slug</label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.slug}
                    onChange={(e) => setFormState({ ...formState, slug: e.target.value })}
                  />
                </div>
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="editCategoryStatus"
                    checked={Boolean(formState.isActive)}
                    onChange={(e) =>
                      setFormState({ ...formState, isActive: e.target.checked })
                    }
                  />
                  <label className="form-check-label" htmlFor="editCategoryStatus">
                    Active
                  </label>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn me-2 btn-secondary fs-13 fw-medium p-2 px-3 shadow-none"
                  data-bs-dismiss="modal"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary fs-13 fw-medium p-2 px-3"
                  disabled={submitting}
                >
                  {submitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Safe Category Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)" }}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content p-3">
              <div className="modal-body text-center">
                <span className="rounded-circle d-inline-flex p-2 bg-danger-transparent mb-2">
                  <i className="ti ti-trash fs-24 text-danger" />
                </span>
                <h4 className="fs-20 text-gray-9 fw-bold mb-2 mt-1">Delete Category</h4>
                <p className="text-gray-6 mb-2 fs-15">
                  Selected Category: <strong>{deleteTarget.category}</strong>
                </p>

                {hasDependencies ? (
                  <div className="alert alert-warning text-start fs-13 py-2 px-3 my-3">
                    <strong>Permanent deletion is blocked.</strong> This category is currently linked to{" "}
                    {deleteTarget.productCount > 0 && (
                      <span>
                        <strong>{deleteTarget.productCount}</strong> product(s)
                      </span>
                    )}
                    {deleteTarget.productCount > 0 && deleteTarget.subCategoryCount > 0 && " and "}
                    {deleteTarget.subCategoryCount > 0 && (
                      <span>
                        <strong>{deleteTarget.subCategoryCount}</strong> subcategory(ies)
                      </span>
                    )}
                    . Please reassign those items first, or deactivate the category instead.
                  </div>
                ) : (
                  <p className="text-muted fs-13 mb-3">
                    This category has no linked products or subcategories. Are you sure you want to
                    permanently delete it?
                  </p>
                )}

                {deleteError && (
                  <div className="alert alert-danger text-start fs-13 py-2 px-3 my-2">
                    {deleteError}
                  </div>
                )}

                <div className="d-flex justify-content-center flex-wrap gap-2 mt-3">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setDeleteTarget(null)}
                    disabled={deleting}
                  >
                    Cancel
                  </button>
                  {hasDependencies ? (
                    deleteTarget.isActive && (
                      <button
                        type="button"
                        className="btn btn-warning text-dark"
                        onClick={handleDeactivateInstead}
                        disabled={deleting}
                      >
                        {deleting ? "Deactivating..." : "Deactivate Category Instead"}
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={handleConfirmDelete}
                      disabled={deleting}
                    >
                      {deleting ? "Deleting..." : "Yes, Delete Category"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CategoryList;
