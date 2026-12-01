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
  exportSubCategoriesToExcel,
  exportSubCategoriesToPdf,
} from "../../core/utils/productExport";

const SubCategories = () => {
  const [dataSource, setDataSource] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [formState, setFormState] = useState({
    id: null,
    categoryId: "",
    name: "",
    code: "",
    description: "",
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

  const fetchData = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [subRes, catRes] = await Promise.all([
        apiClient.get("/catalog/subcategories"),
        apiClient.get("/catalog/categories"),
      ]);
      const items = subRes.data?.data?.items || [];
      setCategories(catRes.data?.data?.items || []);
      setDataSource(
        items.map((s) => ({
          id: s.id,
          key: s.id,
          categoryId: s.categoryId,
          category: s.category?.name || "—",
          parentcategory: s.category?.name || "—",
          subcategory: s.name,
          categorycode: s.code || "—",
          description: s.description || "—",
          status: "Active",
        }))
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load sub-categories."));
      if (!silent) {
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filteredData = dataSource.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (item.category || "").toLowerCase().includes(q) ||
      (item.subcategory || "").toLowerCase().includes(q) ||
      (item.categorycode || "").toLowerCase().includes(q) ||
      (item.description || "").toLowerCase().includes(q)
    );
  });

  const handleRefresh = () => {
    fetchData({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching sub-categories available to export to PDF.");
      return;
    }
    try {
      exportSubCategoriesToPdf(filteredData, { search: searchTerm.trim() });
      showNotice("success", `Exported ${filteredData.length} sub-category(ies) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching sub-categories available to export to Excel.");
      return;
    }
    try {
      exportSubCategoriesToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} sub-category(ies) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const handleSave = async (e, isEdit = false) => {
    e.preventDefault();
    if (!formState.categoryId || !formState.name.trim()) {
      setFormError("Parent category and sub-category name are required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        categoryId: formState.categoryId,
        name: formState.name.trim(),
        code: formState.code ? formState.code.trim() : undefined,
        description: formState.description ? formState.description.trim() : "",
      };
      if (isEdit && formState.id) {
        await apiClient.put(`/catalog/subcategories/${formState.id}`, payload);
        showNotice("success", `Sub-category "${payload.name}" updated successfully.`);
      } else {
        await apiClient.post("/catalog/subcategories", payload);
        showNotice("success", `Sub-category "${payload.name}" created successfully.`);
      }
      setFormState({ id: null, categoryId: "", name: "", code: "", description: "" });
      document
        .querySelector(isEdit ? "#edit-subcategory .btn-close" : "#add-subcategory .btn-close")
        ?.click();
      await fetchData({ silent: true });
    } catch (err) {
      setFormError(extractApiError(err, "Failed to save sub-category."));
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
      const res = await apiClient.delete(`/catalog/subcategories/${deleteTarget.id}`);
      const msg =
        res.data?.message || `Sub-category "${deleteTarget.subcategory}" deleted successfully.`;
      setDeleteTarget(null);
      showNotice("success", msg);
      await fetchData({ silent: true });
    } catch (err) {
      setDeleteError(
        extractApiError(
          err,
          "Cannot delete this sub-category because it is referenced by existing records."
        )
      );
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
      title: "Sub Category",
      dataIndex: "subcategory",
      sorter: (a, b) => a.subcategory.localeCompare(b.subcategory),
    },
    {
      title: "Category Code",
      dataIndex: "categorycode",
      sorter: (a, b) => (a.categorycode || "").localeCompare(b.categorycode || ""),
    },
    {
      title: "Description",
      dataIndex: "description",
      sorter: (a, b) => (a.description || "").localeCompare(b.description || ""),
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
              title="Edit Sub Category"
              data-bs-toggle="modal"
              data-bs-target="#edit-subcategory"
              onClick={() => {
                setFormError(null);
                setFormState({
                  id: record.id,
                  categoryId: record.categoryId,
                  name: record.subcategory,
                  code: record.categorycode === "—" ? "" : record.categorycode || "",
                  description: record.description === "—" ? "" : record.description,
                });
              }}
            >
              <i data-feather="edit" className="feather-edit" />
            </Link>
            <button
              type="button"
              className="btn btn-link p-2 text-danger border-0 bg-transparent"
              title="Delete Sub Category"
              onClick={() => {
                setDeleteError("");
                setDeleteTarget(record);
              }}
            >
              <i data-feather="trash-2" className="feather-trash-2" />
            </button>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Sub Category</h4>
                <h6>Manage your clothing sub-categories</h6>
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
                data-bs-target="#add-subcategory"
                onClick={() => {
                  setFormError(null);
                  setFormState({
                    id: null,
                    categoryId: categories[0]?.id || "",
                    name: "",
                    code: "",
                    description: "",
                  });
                }}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Sub Category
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
                    placeholder="Search parent category, sub-category, code, or description..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search sub-categories"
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
                  Refreshing sub-categories...
                </div>
              )}
            </div>
            <div className="card-body">
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="mt-2 text-muted">Loading sub-categories...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger mb-2 d-block" />
                    <h5 className="text-danger">Could not load sub-categories</h5>
                    <p className="text-muted">{error}</p>
                    <button className="btn btn-primary btn-sm" onClick={() => fetchData()}>
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-category-2 fs-40 text-muted mb-2 d-block" />
                    <h5 className="text-muted">No sub-categories found</h5>
                    <p className="text-muted">
                      {searchTerm.trim()
                        ? `No sub-categories match "${searchTerm.trim()}".`
                        : "Create a category first, then add sub-categories here."}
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

      {/* Add SubCategory Modal */}
      <div className="modal fade" id="add-subcategory">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Add Sub Category</h4>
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
                    Parent Category<span className="text-danger ms-1">*</span>
                  </label>
                  <select
                    className="form-select"
                    value={formState.categoryId}
                    onChange={(e) => setFormState({ ...formState, categoryId: e.target.value })}
                    required
                  >
                    <option value="">Select Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">
                    Sub Category Name<span className="text-danger ms-1">*</span>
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
                  <label className="form-label">Code</label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.code}
                    onChange={(e) => setFormState({ ...formState, code: e.target.value })}
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Description</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    value={formState.description}
                    onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? "Saving..." : "Add Sub Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit SubCategory Modal */}
      <div className="modal fade" id="edit-subcategory">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title">
                <h4>Edit Sub Category</h4>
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
                    Parent Category<span className="text-danger ms-1">*</span>
                  </label>
                  <select
                    className="form-select"
                    value={formState.categoryId}
                    onChange={(e) => setFormState({ ...formState, categoryId: e.target.value })}
                    required
                  >
                    <option value="">Select Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">
                    Sub Category Name<span className="text-danger ms-1">*</span>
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
                  <label className="form-label">Code</label>
                  <input
                    type="text"
                    className="form-control"
                    value={formState.code}
                    onChange={(e) => setFormState({ ...formState, code: e.target.value })}
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label">Description</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    value={formState.description}
                    onChange={(e) => setFormState({ ...formState, description: e.target.value })}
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

      {/* Safe Delete SubCategory Confirmation Modal */}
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
                  <h4 className="mb-0">Delete Sub Category</h4>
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
                <div className="d-flex align-items-start gap-3 mb-3">
                  <span
                    className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 bg-danger-subtle text-danger"
                    style={{ width: 42, height: 42 }}
                  >
                    <i className="ti ti-trash fs-20" />
                  </span>
                  <div>
                    <p className="mb-1">
                      Are you sure you want to permanently delete sub-category{" "}
                      <strong>{deleteTarget.subcategory}</strong>?
                    </p>
                    <div className="small text-muted">
                      <div>
                        Parent Category: <strong>{deleteTarget.category}</strong>
                      </div>
                      {deleteTarget.categorycode && deleteTarget.categorycode !== "—" && (
                        <div>
                          Category Code: <strong>{deleteTarget.categorycode}</strong>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="alert alert-light border small mb-0">
                  The parent category <strong>{deleteTarget.category}</strong> and existing
                  products will not be deleted or modified.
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
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                >
                  {deleting ? "Deleting..." : "Delete Permanently"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SubCategories;
