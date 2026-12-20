import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportManageStockToExcel,
  exportManageStockToPdf,
} from "../../core/utils/productExport";
import {
  deriveRowStoreDisplay,
  filterManageStockRows,
  formatStoreOptionLabel,
  getAuthorizedStores,
  getCurrentUserFromStorage,
  getWarehousesForStore,
  isMultiBranchUser,
  resolveWarehouseAfterStoreChange,
} from "./manageStockFilters";

const Managestock = () => {
  const [dataSource, setDataSource] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStore, setSelectedStore] = useState("ALL");
  const [selectedWarehouse, setSelectedWarehouse] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const currentUser = getCurrentUserFromStorage();

  // Controlled Add / Adjust Stock Modal
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState({
    warehouseId: "",
    productId: "",
    variantId: "",
    actionType: "ADD",
    quantity: 1,
    reason: "",
  });
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);
  const [adjustError, setAdjustError] = useState("");
  const [multiBranchAllocMode, setMultiBranchAllocMode] = useState(false);
  const [branchAllocations, setBranchAllocations] = useState({});
  const canMultiBranchAllocate = isMultiBranchUser(currentUser);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const fetchStockData = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const valuationParams = {};
      if (selectedStore !== "ALL") {
        valuationParams.storeId = selectedStore;
      }
      if (selectedWarehouse !== "ALL") {
        valuationParams.warehouseId = selectedWarehouse;
      }

      const [valRes, whRes, storeRes] = await Promise.all([
        apiClient.get(
          "/inventory/valuation",
          Object.keys(valuationParams).length > 0 ? { params: valuationParams } : undefined
        ),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      const whList = whRes.data?.data?.items || [];
      const storeList = storeRes.data?.data?.items || [];
      setWarehouses(whList);
      setStores(storeList);

      const items = valRes.data?.data?.items || [];

      setDataSource(
        items.map((item, idx) => {
          const itemWarehouses = Array.isArray(item.warehouses) ? item.warehouses : [];
          const itemVariants = Array.isArray(item.variants) ? item.variants : [];
          const warehouseDisplay =
            itemWarehouses.length > 0
              ? itemWarehouses.map((w) => w.warehouseName).join(", ")
              : whList[0]?.name || "Unassigned";
          const storeDisplay = deriveRowStoreDisplay(itemWarehouses);

          const qty = Number(item.physicalStock ?? item.quantity ?? 0);
          const reservedStock = Number(item.reservedStock ?? 0);
          const availableStock = Number(
            item.availableStock ?? Math.max(0, qty - reservedStock)
          );
          const inTransitStock = Number(item.inTransitStock ?? 0);
          const damagedStock = Number(item.damagedStock ?? 0);
          const consolidatedAccountedStock = Number(
            item.consolidatedAccountedStock ?? qty + inTransitStock + damagedStock
          );
          const alertQty = Number(item.alertQuantity ?? 10);
          const stockStatus =
            item.stockStatus ||
            (availableStock <= 0
              ? "Out of Stock"
              : availableStock <= alertQty
                ? "Low Stock"
                : "In Stock");

          return {
            id: item.id || String(idx),
            key: item.id || String(idx),
            productName: item.name || "—",
            sku: item.sku || "",
            articleCode: item.articleCode || "",
            barcode: item.barcode || "",
            image: item.image || "",
            category: item.category || "—",
            unit: item.unit || "Pcs",
            quantity: qty,
            physicalStock: qty,
            reservedStock,
            availableStock,
            inTransitStock,
            damagedStock,
            consolidatedAccountedStock,
            warehouseStock: Number(item.warehouseStock ?? qty),
            variantStock: Number(item.variantStock ?? qty),
            stockMismatch: Boolean(item.stockMismatch),
            stockStatus,
            warehouses: itemWarehouses,
            warehouseDisplay,
            storeDisplay,
            variants: itemVariants,
            costPrice: Number(item.costPrice || 0),
            sellingPrice: Number(item.sellingPrice || 0),
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load inventory data."));
      if (!silent) {
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedStore, selectedWarehouse]);

  useEffect(() => {
    fetchStockData();
  }, [fetchStockData]);

  const authorizedStores = getAuthorizedStores(stores, currentUser);
  const visibleWarehouses = getWarehousesForStore(warehouses, selectedStore, currentUser);

  const handleStoreChange = (nextStoreId) => {
    setSelectedStore(nextStoreId);
    setSelectedWarehouse((currWh) =>
      resolveWarehouseAfterStoreChange(warehouses, nextStoreId, currWh)
    );
  };

  const filteredData = filterManageStockRows(dataSource, {
    searchTerm,
    selectedStore,
    selectedWarehouse,
    selectedStatus,
  });

  const handleRefresh = () => {
    fetchStockData({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching stock records available to export to PDF.");
      return;
    }
    try {
      const matchedStore = stores.find((s) => s.id === selectedStore);
      const storeLabel =
        selectedStore === "ALL"
          ? "ALL"
          : matchedStore
            ? formatStoreOptionLabel(matchedStore)
            : selectedStore;
      const whLabel =
        selectedWarehouse === "ALL"
          ? "ALL"
          : warehouses.find((w) => w.id === selectedWarehouse)?.name || selectedWarehouse;
      exportManageStockToPdf(filteredData, {
        search: searchTerm.trim(),
        store: storeLabel,
        warehouse: whLabel,
        status: selectedStatus,
      });
      showNotice("success", `Exported ${filteredData.length} stock record(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching stock records available to export to Excel.");
      return;
    }
    try {
      exportManageStockToExcel(filteredData);
      showNotice("success", `Exported ${filteredData.length} stock record(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const openAdjustModal = (record = null) => {
    setAdjustError("");
    const targetProduct = record || dataSource[0] || null;
    const defaultWhId =
      targetProduct?.warehouses?.[0]?.warehouseId || warehouses[0]?.id || "";
    const defaultVariantId = targetProduct?.variants?.[0]?.id || "";
    setMultiBranchAllocMode(false);
    setBranchAllocations({});
    setAdjustForm({
      warehouseId: defaultWhId,
      productId: targetProduct?.id || "",
      variantId: defaultVariantId,
      actionType: "ADD",
      quantity: 1,
      reason: "",
    });
    setAdjustModalOpen(true);
  };

  const selectedProductForAdjust = dataSource.find((p) => p.id === adjustForm.productId);

  const totalAllocatedQty = Object.values(branchAllocations).reduce((sum, raw) => {
    const n = Number.parseInt(String(raw || "0"), 10);
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);

  const handleAdjustSubmit = async (e) => {
    e.preventDefault();
    if (!adjustForm.productId) {
      setAdjustError("Product is required.");
      return;
    }

    if (canMultiBranchAllocate && multiBranchAllocMode) {
      const allocations = warehouses
        .map((w) => ({
          warehouseId: w.id,
          quantity: Number.parseInt(String(branchAllocations[w.id] || "0"), 10) || 0,
        }))
        .filter((a) => a.quantity > 0);

      if (allocations.length === 0) {
        setAdjustError("Enter a positive whole-number quantity for at least one store/warehouse.");
        return;
      }

      setAdjustSubmitting(true);
      setAdjustError("");
      try {
        await apiClient.post("/inventory/adjustments/allocate", {
          productId: adjustForm.productId,
          ...(adjustForm.variantId ? { variantId: adjustForm.variantId } : {}),
          actionType: adjustForm.actionType,
          reason:
            adjustForm.reason.trim() ||
            "Central multi-branch stock allocation from Manage Stock",
          allocations,
        });
        setAdjustModalOpen(false);
        showNotice(
          "success",
          `Allocated ${totalAllocatedQty} unit(s) across ${allocations.length} store/warehouse location(s).`
        );
        await fetchStockData({ silent: true });
      } catch (err) {
        setAdjustError(extractApiError(err, "Failed to allocate stock across branches."));
      } finally {
        setAdjustSubmitting(false);
      }
      return;
    }

    if (!adjustForm.warehouseId) {
      setAdjustError("Warehouse and product are required.");
      return;
    }
    const qtyNum = Number(adjustForm.quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setAdjustError("Quantity must be greater than zero.");
      return;
    }

    setAdjustSubmitting(true);
    setAdjustError("");
    try {
      await apiClient.post("/inventory/adjustments", {
        warehouseId: adjustForm.warehouseId,
        type: adjustForm.actionType === "ADD" ? "ADDITION" : "SUBTRACTION",
        reason: adjustForm.reason.trim() || "Manual stock update from Manage Stock",
        items: [
          {
            productId: adjustForm.productId,
            ...(adjustForm.variantId ? { variantId: adjustForm.variantId } : {}),
            type: adjustForm.actionType,
            quantity: qtyNum,
          },
        ],
      });
      setAdjustModalOpen(false);
      showNotice("success", "Stock adjustment saved successfully.");
      await fetchStockData({ silent: true });
    } catch (err) {
      setAdjustError(extractApiError(err, "Failed to update stock."));
    } finally {
      setAdjustSubmitting(false);
    }
  };

  const columns = [
    {
      title: "Product",
      dataIndex: "productName",
      sorter: (a, b) => a.productName.localeCompare(b.productName),
      render: (_, record) => (
        <div className="d-flex align-items-center">
          <div className="me-2">
            {record.image ? (
              <img
                src={record.image}
                alt={record.productName}
                className="rounded"
                style={{ width: 38, height: 38, objectFit: "cover" }}
              />
            ) : (
              <span
                className="rounded bg-light border d-inline-flex align-items-center justify-content-center text-muted"
                style={{ width: 38, height: 38 }}
              >
                <i className="ti ti-package" />
              </span>
            )}
          </div>
          <div>
            <div className="fw-medium text-dark">{record.productName}</div>
            <div className="small text-muted">
              {record.sku || "—"}
              {record.articleCode ? ` • ${record.articleCode}` : ""}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: "Warehouse / Store",
      dataIndex: "warehouseDisplay",
      sorter: (a, b) => a.warehouseDisplay.localeCompare(b.warehouseDisplay),
      render: (_, record) => (
        <div>
          <div>{record.warehouseDisplay}</div>
          {record.storeDisplay && record.storeDisplay !== "—" && (
            <div className="small text-muted">{record.storeDisplay}</div>
          )}
        </div>
      ),
    },
    {
      title: "Sellable / Available",
      dataIndex: "availableStock",
      sorter: (a, b) => a.availableStock - b.availableStock,
      render: (_, record) => {
        const whRow =
          selectedWarehouse !== "ALL"
            ? record.warehouses?.find((w) => w.warehouseId === selectedWarehouse)
            : null;
        const physical = whRow ? Number(whRow.quantity ?? 0) : Number(record.physicalStock ?? record.quantity ?? 0);
        const reserved = whRow ? Number(whRow.reservedQuantity ?? 0) : Number(record.reservedStock ?? 0);
        const available = Math.max(0, physical - reserved);
        return (
          <div>
            <div className={`fw-semibold ${available > 0 ? "text-success" : "text-danger"}`}>
              Avail: {available} {record.unit}
            </div>
            <div className="small text-muted">
              Physical: {physical} {record.unit}
              {reserved > 0 && (
                <span className="ms-1 badge bg-warning text-dark">
                  Reserved: {reserved}
                </span>
              )}
            </div>
            {record.stockMismatch && (
              <div
                className="small text-warning"
                title={`Warehouse balance: ${record.warehouseStock}, Variant sum: ${record.variantStock}`}
              >
                <i className="ti ti-alert-triangle me-1" />
                WH: {record.warehouseStock} / Var: {record.variantStock}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Stock Buckets",
      dataIndex: "consolidatedAccountedStock",
      render: (_, record) => (
        <div className="small">
          <div>
            <span className="text-muted">In-Transit:</span>{" "}
            <strong className={record.inTransitStock > 0 ? "text-info" : ""}>
              {record.inTransitStock}
            </strong>
            <span className="mx-1 text-muted">•</span>
            <span className="text-muted">Damaged:</span>{" "}
            <strong className={record.damagedStock > 0 ? "text-danger" : ""}>
              {record.damagedStock}
            </strong>
          </div>
          <div
            className="text-muted"
            title="Consolidated Accounted = Physical Sellable + In-Transit + Damaged (Reserved stock is already inside Physical Sellable)"
          >
            Accounted Total: <strong>{record.consolidatedAccountedStock} {record.unit}</strong>
          </div>
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "stockStatus",
      sorter: (a, b) => a.stockStatus.localeCompare(b.stockStatus),
      render: (status) => {
        const cls =
          status === "In Stock"
            ? "bg-success"
            : status === "Low Stock"
              ? "bg-warning text-dark"
              : "bg-danger";
        return <span className={`badge ${cls} fw-medium fs-10`}>{status}</span>;
      },
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              title="Adjust Stock"
              onClick={() => openAdjustModal(record)}
            >
              <i className="ti ti-adjustments-horizontal me-1" />
              Adjust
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
                <h4 className="fw-bold">Manage Stock</h4>
                <h6>View and adjust real warehouse stock</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => openAdjustModal(null)}
                disabled={dataSource.length === 0 || warehouses.length === 0}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Adjust Stock
              </button>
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

          <div className="card table-list-card manage-stock">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="search-set">
                <div className="search-input position-relative">
                  <input
                    type="text"
                    className="form-control form-control-sm pe-4"
                    placeholder="Search product, SKU, article code"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search stock"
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
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap gap-2">
                {refreshing && (
                  <span className="text-muted small me-2">
                    <span className="spinner-border spinner-border-sm me-1 text-primary" />
                    Refreshing...
                  </span>
                )}
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 150 }}
                  value={selectedStore}
                  onChange={(e) => handleStoreChange(e.target.value)}
                  aria-label="Filter by store"
                >
                  <option value="ALL">All Stores</option>
                  {authorizedStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {formatStoreOptionLabel(s)}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 150 }}
                  value={selectedWarehouse}
                  onChange={(e) => setSelectedWarehouse(e.target.value)}
                  aria-label="Filter by warehouse"
                >
                  <option value="ALL">All Warehouses</option>
                  {visibleWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 140 }}
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  aria-label="Filter by stock status"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="In Stock">In Stock</option>
                  <option value="Low Stock">Low Stock</option>
                  <option value="Out of Stock">Out of Stock</option>
                </select>
              </div>
            </div>

            <div className="card-body">
              <div className="custom-datatable-filter table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="text-muted mt-2">Loading inventory…</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-database-off fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load inventory</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchStockData()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-package-off fs-40 text-muted d-block mb-2" />
                    <h5 className="text-muted">No inventory records found</h5>
                    <p className="text-muted">
                      {searchTerm.trim() ||
                      selectedStore !== "ALL" ||
                      selectedWarehouse !== "ALL" ||
                      selectedStatus !== "ALL"
                        ? "Try clearing your search or filter selections."
                        : "Add products with opening stock to see inventory here."}
                    </p>
                  </div>
                )}
                {!loading && !error && filteredData.length > 0 && (
                  <Table
                    props={`${selectedStore}|${selectedWarehouse}|${selectedStatus}|${searchTerm.trim()}`}
                    columns={columns}
                    dataSource={filteredData}
                    hideSearch
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* Controlled Stock Adjustment Modal */}
      {adjustModalOpen && (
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
                  <h4 className="mb-0">Adjust Stock</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={adjustSubmitting}
                  onClick={() => setAdjustModalOpen(false)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleAdjustSubmit}>
                <div className="modal-body">
                  {adjustError && <div className="alert alert-danger py-2">{adjustError}</div>}
                  {canMultiBranchAllocate && warehouses.length > 1 && (
                    <div className="form-check form-switch mb-3">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="multi-branch-alloc-toggle"
                        checked={multiBranchAllocMode}
                        onChange={(e) => {
                          setMultiBranchAllocMode(e.target.checked);
                          setAdjustError("");
                        }}
                      />
                      <label className="form-check-label fw-medium" htmlFor="multi-branch-alloc-toggle">
                        Allocate across multiple stores / warehouses
                      </label>
                    </div>
                  )}
                  {(!canMultiBranchAllocate || !multiBranchAllocMode) && (
                    <div className="mb-3">
                      <label className="form-label">
                        Warehouse <span className="text-danger">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={adjustForm.warehouseId}
                        onChange={(e) =>
                          setAdjustForm({ ...adjustForm, warehouseId: e.target.value })
                        }
                        required
                      >
                        <option value="">Select Warehouse</option>
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label">
                      Product <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={adjustForm.productId}
                      onChange={(e) => {
                        const nextProd = dataSource.find((p) => p.id === e.target.value);
                        setAdjustForm({
                          ...adjustForm,
                          productId: e.target.value,
                          variantId: nextProd?.variants?.[0]?.id || "",
                        });
                      }}
                      required
                    >
                      <option value="">Select Product</option>
                      {dataSource.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.productName} ({p.sku}) — Stock: {p.quantity}
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedProductForAdjust?.variants?.length > 0 && (
                    <div className="mb-3">
                      <label className="form-label">Variant (Color / Size)</label>
                      <select
                        className="form-select"
                        value={adjustForm.variantId}
                        onChange={(e) =>
                          setAdjustForm({ ...adjustForm, variantId: e.target.value })
                        }
                      >
                        {selectedProductForAdjust.variants.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.color} / {v.size} ({v.sku}) — Qty: {v.stockQty}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {canMultiBranchAllocate && multiBranchAllocMode ? (
                    <>
                      <div className="mb-3">
                        <label className="form-label">Action</label>
                        <select
                          className="form-select"
                          value={adjustForm.actionType}
                          onChange={(e) =>
                            setAdjustForm({ ...adjustForm, actionType: e.target.value })
                          }
                        >
                          <option value="ADD">Add Stock (+)</option>
                          <option value="SUBTRACT">Subtract Stock (-)</option>
                        </select>
                      </div>
                      <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <label className="form-label mb-0">
                            Store / Warehouse Quantities <span className="text-danger">*</span>
                          </label>
                          <span className="badge bg-primary-subtle text-primary">
                            Total Allocated: {totalAllocatedQty} Pcs
                          </span>
                        </div>
                        <div className="border rounded p-2" style={{ maxHeight: 200, overflowY: "auto" }}>
                          {warehouses.map((w) => (
                            <div
                              key={w.id}
                              className="d-flex align-items-center justify-content-between gap-2 py-1"
                            >
                              <span className="fs-13 fw-medium text-truncate">{w.name}</span>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                className="form-control form-control-sm"
                                style={{ width: 100 }}
                                placeholder="0"
                                value={branchAllocations[w.id] ?? ""}
                                onChange={(e) =>
                                  setBranchAllocations((prev) => ({
                                    ...prev,
                                    [w.id]: e.target.value,
                                  }))
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="row g-3 mb-3">
                      <div className="col-6">
                        <label className="form-label">Action</label>
                        <select
                          className="form-select"
                          value={adjustForm.actionType}
                          onChange={(e) =>
                            setAdjustForm({ ...adjustForm, actionType: e.target.value })
                          }
                        >
                          <option value="ADD">Add Stock (+)</option>
                          <option value="SUBTRACT">Subtract Stock (-)</option>
                        </select>
                      </div>
                      <div className="col-6">
                        <label className="form-label">
                          Quantity <span className="text-danger">*</span>
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="form-control"
                          value={adjustForm.quantity}
                          onChange={(e) =>
                            setAdjustForm({ ...adjustForm, quantity: e.target.value })
                          }
                          required
                        />
                      </div>
                    </div>
                  )}
                  <div className="mb-0">
                    <label className="form-label">Reason / Notes</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g., Restock shipment or physical count adjustment"
                      value={adjustForm.reason}
                      onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={adjustSubmitting}
                    onClick={() => setAdjustModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={adjustSubmitting}>
                    {adjustSubmitting ? "Saving..." : "Save Adjustment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Managestock;
