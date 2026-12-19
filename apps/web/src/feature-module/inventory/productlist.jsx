import {
  ChevronUp,
  Edit,
  Eye,
  RotateCcw,
  Trash2,
} from "feather-icons-react/build/IconComponents";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link } from "react-router-dom";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import ImportProductModal from "../../core/modals/inventory/ImportProductModal";
import { all_routes } from "../../Router/all_routes";
import { OverlayTrigger, Tooltip } from "react-bootstrap";
import Table from "../../core/pagination/datatable";
import { setToogleHeader } from "../../core/redux/action";
import { Download } from "react-feather";
import { apiClient } from "../../core/apiClient";
import { NO_PRODUCT_IMAGE, resolveMediaUrl } from "../../core/utils/mediaUrl";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportProductsToExcel,
  exportProductsToPdf,
} from "../../core/utils/productExport";
import { canDeleteOperationalRecords } from "../../core/utils/rbac";

const CreatorAvatar = ({ creator }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const avatarSrc = !imgFailed && creator?.avatar ? resolveMediaUrl(creator.avatar) : null;
  const initials = creator?.name
    ? creator.name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0].toUpperCase())
        .join("")
    : "";

  return (
    <span className="d-inline-flex align-items-center gap-2">
      <span
        className="rounded-circle border bg-light d-inline-flex align-items-center justify-content-center overflow-hidden flex-shrink-0"
        style={{ width: "30px", height: "30px" }}
      >
        {avatarSrc ? (
          <img
            src={avatarSrc}
            alt={creator?.name || "User"}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
            onError={() => setImgFailed(true)}
          />
        ) : initials ? (
          <span className="fw-semibold text-primary" style={{ fontSize: "11px" }}>
            {initials}
          </span>
        ) : (
          <i className="ti ti-user text-muted fs-14" />
        )}
      </span>
      <span className="text-dark">{creator?.name || "—"}</span>
    </span>
  );
};

const ProductList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [categories, setCategories] = useState([]);
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [selectedBrand, setSelectedBrand] = useState("ALL");

  const [showImportModal, setShowImportModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletePreview, setDeletePreview] = useState(null);
  const [deletePreviewLoading, setDeletePreviewLoading] = useState(false);
  const [deletePreviewError, setDeletePreviewError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const dispatch = useDispatch();
  const data = useSelector((state) => state.rootReducer.toggle_header);
  const route = all_routes;

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const loadFilters = useCallback(async () => {
    try {
      const [catRes, brandRes] = await Promise.all([
        apiClient.get("/catalog/categories"),
        apiClient.get("/catalog/brands"),
      ]);
      setCategories(catRes.data?.data?.items || []);
      setBrands(brandRes.data?.data?.items || []);
    } catch {
      // Keep existing filter lists if catalog endpoint fails transiently
    }
  }, []);

  const fetchProducts = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const params = { limit: 100 };
        if (searchTerm.trim()) params.search = searchTerm.trim();
        if (selectedCategory !== "ALL") params.categoryId = selectedCategory;
        if (selectedBrand !== "ALL") params.brandId = selectedBrand;

        const res = await apiClient.get("/products", { params });
        if (res.data?.success && Array.isArray(res.data.data?.items)) {
          const mapped = res.data.data.items.map((p, idx) => ({
            id: p.id,
            key: p.id || idx,
            sku: p.sku || "—",
            barcode: p.barcode || "",
            articleCode: p.articleCode || "",
            product: p.name,
            productImage: p.image || (Array.isArray(p.images) ? p.images[0] : "") || "",
            categoryId: p.categoryId || "",
            category: p.categoryName || "—",
            brandId: p.brandId || "",
            brand: p.brandName || "—",
            sellingPriceNum: Number(p.sellingPrice || 0),
            price: `Rs ${Number(p.sellingPrice || 0).toLocaleString("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`,
            unit: p.unitName || "Pc",
            stockNum: Number(p.stockQuantity ?? 0),
            qty: `${p.stockQuantity ?? 0} ${p.unitName || "Pcs"}`,
            createdBy: p.createdBy || null,
            createdby: p.createdBy?.name || "—",
          }));
          setDataSource(mapped);
        } else {
          setDataSource([]);
        }
      } catch (err) {
        setError(extractApiError(err, "Failed to load product list."));
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [searchTerm, selectedCategory, selectedBrand]
  );

  useEffect(() => {
    loadFilters();
  }, [loadFilters]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchProducts]);

  const handleRefresh = (e) => {
    e.preventDefault();
    loadFilters();
    fetchProducts({ silent: true });
  };

  const fetchAllFilteredForExport = async () => {
    const params = {};
    if (searchTerm.trim()) params.search = searchTerm.trim();
    if (selectedCategory !== "ALL") params.categoryId = selectedCategory;
    if (selectedBrand !== "ALL") params.brandId = selectedBrand;

    const res = await apiClient.get("/products/export", { params });
    if (res.data?.success && Array.isArray(res.data.data)) {
      return res.data.data;
    }
    return [];
  };

  const handleExportPdf = async (e) => {
    e.preventDefault();
    if (exporting) return;
    setExporting(true);
    try {
      const records = await fetchAllFilteredForExport();
      if (records.length === 0) {
        showNotice("warning", "No matching products available to export to PDF.");
        return;
      }
      const catObj = categories.find((c) => c.id === selectedCategory);
      const brandObj = brands.find((b) => b.id === selectedBrand);
      exportProductsToPdf(records, {
        search: searchTerm.trim(),
        categoryLabel: catObj ? catObj.name : "All Categories",
        brandLabel: brandObj ? brandObj.name : "All Brands",
      });
      showNotice("success", `Exported ${records.length} product(s) to PDF.`);
    } catch (err) {
      showNotice("danger", extractApiError(err, "Failed to export products to PDF."));
    } finally {
      setExporting(false);
    }
  };

  const handleExportExcel = async (e) => {
    e.preventDefault();
    if (exporting) return;
    setExporting(true);
    try {
      const records = await fetchAllFilteredForExport();
      if (records.length === 0) {
        showNotice("warning", "No matching products available to export to Excel.");
        return;
      }
      exportProductsToExcel(records);
      showNotice("success", `Exported ${records.length} product(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", extractApiError(err, "Failed to export products to Excel."));
    } finally {
      setExporting(false);
    }
  };

  const handleCloseDeleteModal = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeletePreview(null);
    setDeletePreviewError("");
    setDeletePreviewLoading(false);
  };

  const handleOpenDeleteModal = async (record) => {
    setDeleteTarget(record);
    setDeletePreview(null);
    setDeletePreviewError("");
    setDeletePreviewLoading(true);
    try {
      const res = await apiClient.get(`/products/${record.id}/delete-preview`);
      setDeletePreview(res.data?.data || null);
    } catch (err) {
      setDeletePreviewError(
        extractApiError(err, "Unable to verify product stock and transaction history.")
      );
    } finally {
      setDeletePreviewLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingRef.current || deleting || deletePreviewLoading) return;
    if (deletePreview?.status === "BLOCKED") return;
    deletingRef.current = true;
    setDeleting(true);

    try {
      const res = await apiClient.delete(`/products/${deleteTarget.id}`);
      const msg =
        res.data?.message ||
        res.data?.data?.message ||
        `"${deleteTarget.product}" was removed.`;
      setDeleteTarget(null);
      setDeletePreview(null);
      setDeletePreviewError("");
      showNotice("success", msg);
      await fetchProducts({ silent: true });
    } catch (err) {
      const errMsg = extractApiError(err, "Failed to delete product.");
      setDeletePreviewError(errMsg);
      showNotice("danger", errMsg);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "SKU",
      dataIndex: "sku",
      sorter: (a, b) => a.sku.localeCompare(b.sku),
    },
    {
      title: "Product",
      dataIndex: "product",
      render: (text, record) => (
        <div className="d-flex align-items-center">
          <Link to={`${route.productdetails}?id=${record.id}`} className="avatar avatar-md me-2">
            <img
              alt={text}
              src={resolveMediaUrl(record.productImage)}
              style={{ width: "40px", height: "40px", objectFit: "cover", borderRadius: "6px" }}
              onError={(e) => {
                e.currentTarget.src = NO_PRODUCT_IMAGE;
              }}
            />
          </Link>
          <Link to={`${route.productdetails}?id=${record.id}`}>{text}</Link>
        </div>
      ),
      sorter: (a, b) => a.product.localeCompare(b.product),
    },
    {
      title: "Category",
      dataIndex: "category",
      sorter: (a, b) => a.category.localeCompare(b.category),
    },
    {
      title: "Brand",
      dataIndex: "brand",
      sorter: (a, b) => a.brand.localeCompare(b.brand),
    },
    {
      title: "Price",
      dataIndex: "price",
      sorter: (a, b) => a.sellingPriceNum - b.sellingPriceNum,
    },
    {
      title: "Unit",
      dataIndex: "unit",
      sorter: (a, b) => a.unit.localeCompare(b.unit),
    },
    {
      title: "Qty",
      dataIndex: "qty",
      sorter: (a, b) => a.stockNum - b.stockNum,
    },
    {
      title: "Created By",
      dataIndex: "createdby",
      render: (_, record) => <CreatorAvatar creator={record.createdBy} />,
      sorter: (a, b) => a.createdby.localeCompare(b.createdby),
    },
    {
      title: "Action",
      dataIndex: "action",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to={`${route.productdetails}?id=${record.id}`}
              title="View Product"
            >
              <Eye className="feather-view" />
            </Link>
            <Link
              className="me-2 p-2"
              to={`${route.editproduct}?id=${record.id}`}
              title="Edit Product"
            >
              <Edit className="feather-edit" />
            </Link>
            {canDeleteOperationalRecords() && (
              <button
                type="button"
                className="btn btn-link confirm-text p-2 text-danger border-0"
                title="Delete Product"
                onClick={() => handleOpenDeleteModal(record)}
              >
                <Trash2 className="feather-trash-2" />
              </button>
            )}
          </div>
        </div>
      ),
    },
  ];

  const renderTooltip = (props) => (
    <Tooltip id="pdf-tooltip" {...props}>
      Export PDF
    </Tooltip>
  );
  const renderExcelTooltip = (props) => (
    <Tooltip id="excel-tooltip" {...props}>
      Export Excel (.xlsx)
    </Tooltip>
  );
  const renderRefreshTooltip = (props) => (
    <Tooltip id="refresh-tooltip" {...props}>
      Refresh Products
    </Tooltip>
  );
  const renderCollapseTooltip = (props) => (
    <Tooltip id="collapse-tooltip" {...props}>
      Collapse
    </Tooltip>
  );

  const hasActiveFilters =
    searchTerm.trim() !== "" || selectedCategory !== "ALL" || selectedBrand !== "ALL";

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Product List</h4>
                <h6>Manage your products</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <li>
                <OverlayTrigger placement="top" overlay={renderTooltip}>
                  <Link to="#" onClick={handleExportPdf} aria-label="Export PDF">
                    <ImageWithBasePath src="assets/img/icons/pdf.svg" alt="PDF Export" />
                  </Link>
                </OverlayTrigger>
              </li>
              <li>
                <OverlayTrigger placement="top" overlay={renderExcelTooltip}>
                  <Link to="#" onClick={handleExportExcel} aria-label="Export Excel">
                    <ImageWithBasePath src="assets/img/icons/excel.svg" alt="Excel Export" />
                  </Link>
                </OverlayTrigger>
              </li>
              <li>
                <OverlayTrigger placement="top" overlay={renderRefreshTooltip}>
                  <Link to="#" onClick={handleRefresh} aria-label="Refresh Products">
                    <RotateCcw className={refreshing ? "spin-icon" : ""} />
                  </Link>
                </OverlayTrigger>
              </li>
              <li>
                <OverlayTrigger placement="top" overlay={renderCollapseTooltip}>
                  <Link
                    to="#"
                    id="collapse-header"
                    className={data ? "active" : ""}
                    onClick={(e) => {
                      e.preventDefault();
                      dispatch(setToogleHeader(!data));
                    }}
                  >
                    <ChevronUp />
                  </Link>
                </OverlayTrigger>
              </li>
            </ul>
            <div className="page-btn">
              <Link to={route.addproduct} className="btn btn-primary">
                <i className="ti ti-circle-plus me-1"></i>
                Add New Product
              </Link>
            </div>
            <div className="page-btn import">
              <button
                type="button"
                className="btn btn-secondary color"
                onClick={() => setShowImportModal(true)}
              >
                <Download className="feather me-2" />
                Import Product
              </button>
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
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-3">
              {/* Single clean search bar (no duplicate Datatable overlay) */}
              <div className="d-flex align-items-center gap-2 flex-grow-1" style={{ maxWidth: "360px" }}>
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-white border-end-0 text-muted">
                    <i className="ti ti-search" />
                  </span>
                  <input
                    type="text"
                    placeholder="Search by Name, SKU, Barcode, or Article..."
                    className="form-control border-start-0"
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

              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap gap-2">
                <select
                  className="form-select form-select-sm w-auto"
                  style={{ minWidth: "160px" }}
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  aria-label="Filter by Category"
                >
                  <option value="ALL">All Categories</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm w-auto"
                  style={{ minWidth: "150px" }}
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                  aria-label="Filter by Brand"
                >
                  <option value="ALL">All Brands</option>
                  {brands.map((brand) => (
                    <option key={brand.id} value={brand.id}>
                      {brand.name}
                    </option>
                  ))}
                </select>
                {hasActiveFilters && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => {
                      setSearchTerm("");
                      setSelectedCategory("ALL");
                      setSelectedBrand("ALL");
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="card-body">
              <div className="table-responsive">
                {(loading || refreshing) && dataSource.length === 0 && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="mt-2 text-muted">Loading products...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger mb-2 d-block" />
                    <h5 className="text-danger">Could not load products</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => fetchProducts()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && dataSource.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-package-off fs-40 text-muted mb-2 d-block" />
                    <h5 className="text-muted">No matching products</h5>
                    <p className="text-muted mb-0">
                      {hasActiveFilters
                        ? "Try adjusting or clearing your search and filter selections."
                        : "No products have been added yet."}
                    </p>
                  </div>
                )}
                {!loading && !error && dataSource.length > 0 && (
                  <Table columns={columns} dataSource={dataSource} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Real CSV / Excel Product Import Modal */}
      <ImportProductModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImported={() => {
          loadFilters();
          fetchProducts({ silent: true });
        }}
      />

      {/* Safe Product Delete / Archive Confirmation Modal */}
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
                {deletePreviewLoading ? (
                  <>
                    <div className="spinner-border text-primary mb-3" role="status" />
                    <h4 className="fs-18 text-gray-9 fw-bold mb-2">Checking Product Eligibility</h4>
                    <p className="text-muted fs-14 mb-3">
                      Checking stock and transaction history across all branches for{" "}
                      <strong>{deleteTarget.product}</strong>...
                    </p>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleCloseDeleteModal}
                    >
                      Cancel
                    </button>
                  </>
                ) : deletePreviewError ? (
                  <>
                    <span className="rounded-circle d-inline-flex p-2 bg-danger-transparent mb-2">
                      <i className="ti ti-alert-circle fs-24 text-danger" />
                    </span>
                    <h4 className="fs-20 text-gray-9 fw-bold mb-2 mt-1">Cannot Delete Product</h4>
                    <div className="alert alert-danger text-start fs-13 mb-3">
                      {deletePreviewError}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleCloseDeleteModal}
                    >
                      Close
                    </button>
                  </>
                ) : deletePreview?.status === "BLOCKED" ? (
                  <>
                    <span className="rounded-circle d-inline-flex p-2 bg-warning-transparent mb-2">
                      <i className="ti ti-package fs-24 text-warning" />
                    </span>
                    <h4 className="fs-20 text-gray-9 fw-bold mb-2 mt-1">Cannot Delete Product</h4>
                    <p className="text-gray-6 mb-2 fs-14">
                      <strong>{deleteTarget.product}</strong> (SKU: <code>{deleteTarget.sku}</code>)
                    </p>
                    <div className="alert alert-warning text-start fs-13 mb-3">
                      {deletePreview.message}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleCloseDeleteModal}
                    >
                      Close
                    </button>
                  </>
                ) : deletePreview?.status === "ARCHIVE" ? (
                  <>
                    <span className="rounded-circle d-inline-flex p-2 bg-warning-transparent mb-2">
                      <i className="ti ti-archive fs-24 text-warning" />
                    </span>
                    <h4 className="fs-20 text-gray-9 fw-bold mb-2 mt-1">Archive Product</h4>
                    <p className="text-gray-6 mb-2 fs-15">
                      <strong>{deleteTarget.product}</strong> (SKU: <code>{deleteTarget.sku}</code>)
                    </p>
                    <p className="text-gray-6 mb-2 fs-14">
                      This product cannot be permanently deleted because it has transaction history.
                      Archiving it will remove it from active lists and prevent it from appearing in
                      new sales or purchases while preserving historical invoices and reports.
                    </p>
                    {Array.isArray(deletePreview.reasons) && deletePreview.reasons.length > 0 && (
                      <p className="text-muted fs-12 mb-3">
                        Linked history: {deletePreview.reasons.join(", ")}
                      </p>
                    )}
                    <div className="d-flex justify-content-center gap-2 mt-3">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleCloseDeleteModal}
                        disabled={deleting}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-warning"
                        onClick={handleConfirmDelete}
                        disabled={deleting}
                      >
                        {deleting ? "Archiving..." : "Yes, Archive Product"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="rounded-circle d-inline-flex p-2 bg-danger-transparent mb-2">
                      <i className="ti ti-trash fs-24 text-danger" />
                    </span>
                    <h4 className="fs-20 text-gray-9 fw-bold mb-2 mt-1">
                      Permanently Delete Product
                    </h4>
                    <p className="text-gray-6 mb-2 fs-15">
                      <strong>{deleteTarget.product}</strong> (SKU: <code>{deleteTarget.sku}</code>)
                    </p>
                    <p className="text-gray-6 mb-3 fs-14">
                      Are you sure you want to permanently delete this product? This action cannot
                      be undone. You will be able to reuse its SKU and Barcode after deletion.
                    </p>
                    <div className="d-flex justify-content-center gap-2 mt-3">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleCloseDeleteModal}
                        disabled={deleting}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={handleConfirmDelete}
                        disabled={deleting}
                      >
                        {deleting ? "Deleting..." : "Yes, Permanently Delete"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default ProductList;
