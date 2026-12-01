import React, { useState, useEffect, useCallback, useRef } from "react";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  exportStockAdjustmentsToExcel,
  exportStockAdjustmentsToPdf,
} from "../../core/utils/productExport";

const TYPE_LABELS = {
  ADDITION: "Addition",
  SUBTRACTION: "Subtraction",
  PHYSICAL_COUNT: "Physical Count",
  DAMAGED: "Damaged",
  REVERSAL: "Reversal",
};

const StockAdjustment = () => {
  const [dataSource, setDataSource] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedWarehouse, setSelectedWarehouse] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");

  // Controlled Add Adjustment Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    warehouseId: "",
    productId: "",
    variantId: "",
    direction: "ADD",
    type: "ADDITION",
    quantity: 1,
    referenceNo: "",
    reason: "",
  });
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addError, setAddError] = useState("");
  const addSubmittingRef = useRef(false);

  // Controlled View Details Modal
  const [viewTarget, setViewTarget] = useState(null);

  // Controlled Reverse Adjustment Modal (audit-preserving alternative to hard delete)
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState("");
  const reversingRef = useRef(false);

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
      const [adjRes, whRes, valRes] = await Promise.all([
        apiClient.get("/inventory/adjustments", { params: { limit: 200 } }),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/inventory/valuation").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      const whList = whRes.data?.data?.items || [];
      const prodList = valRes.data?.data?.items || [];
      setWarehouses(whList);
      setProducts(prodList);

      const items = adjRes.data?.data?.items || [];
      setDataSource(
        items.map((adj) => {
          const firstItem = adj.items?.[0] || null;
          const totalQty = (adj.items || []).reduce(
            (sum, i) => sum + Number(i.quantity || 0),
            0
          );
          const signedQty = (adj.items || []).reduce(
            (sum, i) => sum + (i.type === "SUBTRACT" ? -Number(i.quantity || 0) : Number(i.quantity || 0)),
            0
          );
          const signedQtyDisplay = `${signedQty > 0 ? "+" : ""}${signedQty} Pcs`;
          const variantDisplay = firstItem
            ? [firstItem.variantSku || firstItem.productSku, firstItem.color, firstItem.size]
                .filter(Boolean)
                .join(" • ")
            : "—";

          return {
            id: adj.id,
            key: adj.id,
            adjustmentNumber: adj.adjustmentNumber,
            referenceNo: adj.referenceNo || "",
            warehouseId: adj.warehouseId,
            warehouseName: adj.warehouseName || "—",
            type: adj.type,
            typeLabel: TYPE_LABELS[adj.type] || adj.type,
            status: adj.status || "COMPLETED",
            reason: adj.reason || "",
            totalAmount: Number(adj.totalAmount || 0),
            createdAt: adj.createdAt,
            dateFormatted: adj.createdAt
              ? new Date(adj.createdAt).toLocaleDateString("en-PK")
              : "—",
            productName: firstItem?.productName || "—",
            productSku: firstItem?.productSku || "",
            productImage: firstItem?.productImage || "",
            variantDisplay: variantDisplay || "—",
            totalQty,
            signedQty,
            signedQtyDisplay,
            createdByName: adj.createdBy?.name || "—",
            createdByAvatar: adj.createdBy?.avatar || null,
            items: adj.items || [],
          };
        })
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load stock adjustments."));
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

  const filteredData = (() => {
    const now = Date.now();
    const list = dataSource.filter((item) => {
      const q = searchTerm.trim().toLowerCase();
      if (q) {
        const matches =
          (item.adjustmentNumber || "").toLowerCase().includes(q) ||
          (item.referenceNo || "").toLowerCase().includes(q) ||
          (item.productName || "").toLowerCase().includes(q) ||
          (item.productSku || "").toLowerCase().includes(q) ||
          (item.variantDisplay || "").toLowerCase().includes(q) ||
          (item.warehouseName || "").toLowerCase().includes(q) ||
          (item.reason || "").toLowerCase().includes(q) ||
          (item.createdByName || "").toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (selectedWarehouse !== "ALL" && item.warehouseId !== selectedWarehouse) {
        return false;
      }

      if (dateFilter === "LAST_7_DAYS") {
        const ageMs = now - new Date(item.createdAt || 0).getTime();
        if (ageMs > 7 * 24 * 60 * 60 * 1000) return false;
      } else if (dateFilter === "LAST_30_DAYS") {
        const ageMs = now - new Date(item.createdAt || 0).getTime();
        if (ageMs > 30 * 24 * 60 * 60 * 1000) return false;
      }

      return true;
    });

    if (dateFilter === "OLDEST") {
      return [...list].sort(
        (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
      );
    }
    return [...list].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  })();

  const handleRefresh = () => {
    fetchData({ silent: true });
  };

  const handleExportPdf = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching stock adjustments available to export to PDF.");
      return;
    }
    try {
      const whLabel =
        selectedWarehouse === "ALL"
          ? "ALL"
          : warehouses.find((w) => w.id === selectedWarehouse)?.name || selectedWarehouse;
      exportStockAdjustmentsToPdf(filteredData, {
        search: searchTerm.trim(),
        warehouse: whLabel,
        range: dateFilter,
      });
      showNotice("success", `Exported ${filteredData.length} stock adjustment(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching stock adjustments available to export to Excel.");
      return;
    }
    try {
      exportStockAdjustmentsToExcel(filteredData);
      showNotice(
        "success",
        `Exported ${filteredData.length} stock adjustment(s) to Excel (.xlsx).`
      );
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const openAddModal = () => {
    setAddError("");
    const firstProd = products[0] || null;
    setAddForm({
      warehouseId: warehouses[0]?.id || "",
      productId: firstProd?.id || "",
      variantId: firstProd?.variants?.[0]?.id || "",
      direction: "ADD",
      type: "ADDITION",
      quantity: 1,
      referenceNo: "",
      reason: "",
    });
    setAddModalOpen(true);
  };

  const selectedProduct = products.find((p) => p.id === addForm.productId) || null;
  const selectedVariant =
    selectedProduct?.variants?.find((v) => v.id === addForm.variantId) || null;
  const selectedWarehouseStock = selectedProduct
    ? Number(
        selectedProduct.warehouses?.find((w) => w.warehouseId === addForm.warehouseId)
          ?.quantity ?? 0
      )
    : 0;

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (addSubmittingRef.current || addSubmitting) return;

    if (!addForm.warehouseId || !addForm.productId) {
      setAddError("Warehouse and product are required.");
      return;
    }
    const qtyNum = Number(addForm.quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setAddError("Adjustment quantity must be greater than zero.");
      return;
    }
    if (!addForm.reason.trim() || addForm.reason.trim().length < 3) {
      setAddError("Please enter a meaningful reason (at least 3 characters).");
      return;
    }
    if (addForm.direction === "SUBTRACT") {
      if (selectedWarehouseStock < qtyNum) {
        setAddError(
          `Insufficient warehouse stock (${selectedWarehouseStock}) for deduction of ${qtyNum}.`
        );
        return;
      }
      if (selectedVariant && Number(selectedVariant.stockQty) < qtyNum) {
        setAddError(
          `Insufficient variant stock (${selectedVariant.stockQty}) for deduction of ${qtyNum}.`
        );
        return;
      }
    }

    addSubmittingRef.current = true;
    setAddSubmitting(true);
    setAddError("");
    try {
      await apiClient.post("/inventory/adjustments", {
        warehouseId: addForm.warehouseId,
        type: addForm.type,
        referenceNo: addForm.referenceNo.trim() || undefined,
        reason: addForm.reason.trim(),
        items: [
          {
            productId: addForm.productId,
            ...(addForm.variantId ? { variantId: addForm.variantId } : {}),
            type: addForm.direction,
            quantity: qtyNum,
          },
        ],
      });
      setAddModalOpen(false);
      showNotice("success", "Stock adjustment posted and inventory updated.");
      await fetchData({ silent: true });
    } catch (err) {
      setAddError(extractApiError(err, "Failed to post stock adjustment."));
    } finally {
      addSubmittingRef.current = false;
      setAddSubmitting(false);
    }
  };

  const handleConfirmReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget || reversingRef.current || reversing) return;
    if (!reverseReason.trim() || reverseReason.trim().length < 3) {
      setReverseError("Please provide a clear reversal reason (at least 3 characters).");
      return;
    }

    reversingRef.current = true;
    setReversing(true);
    setReverseError("");
    try {
      const res = await apiClient.post(
        `/inventory/adjustments/${reverseTarget.id}/reverse`,
        { reason: reverseReason.trim() }
      );
      setReverseTarget(null);
      setReverseReason("");
      showNotice(
        "success",
        res.data?.message || "Stock adjustment reversed safely."
      );
      await fetchData({ silent: true });
    } catch (err) {
      setReverseError(extractApiError(err, "Failed to reverse stock adjustment."));
    } finally {
      reversingRef.current = false;
      setReversing(false);
    }
  };

  const columns = [
    {
      title: "Ref #",
      dataIndex: "adjustmentNumber",
      sorter: (a, b) => a.adjustmentNumber.localeCompare(b.adjustmentNumber),
      render: (text, record) => (
        <div>
          <div className="fw-medium text-dark">{text}</div>
          {record.referenceNo && (
            <div className="small text-muted">Ref: {record.referenceNo}</div>
          )}
        </div>
      ),
    },
    {
      title: "Warehouse",
      dataIndex: "warehouseName",
      sorter: (a, b) => a.warehouseName.localeCompare(b.warehouseName),
    },
    {
      title: "Product",
      dataIndex: "productName",
      sorter: (a, b) => a.productName.localeCompare(b.productName),
      render: (_, record) => (
        <div className="d-flex align-items-center">
          <div className="me-2">
            {record.productImage ? (
              <img
                src={record.productImage}
                alt={record.productName}
                className="rounded"
                style={{ width: 34, height: 34, objectFit: "cover" }}
              />
            ) : (
              <span
                className="rounded bg-light border d-inline-flex align-items-center justify-content-center text-muted"
                style={{ width: 34, height: 34 }}
              >
                <i className="ti ti-package" />
              </span>
            )}
          </div>
          <div>
            <div className="fw-medium text-dark">{record.productName}</div>
            <div className="small text-muted">{record.variantDisplay}</div>
          </div>
        </div>
      ),
    },
    {
      title: "Date",
      dataIndex: "dateFormatted",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Recorded By",
      dataIndex: "createdByName",
      sorter: (a, b) => a.createdByName.localeCompare(b.createdByName),
      render: (_, record) => (
        <div className="d-flex align-items-center gap-2">
          {record.createdByAvatar ? (
            <img
              src={record.createdByAvatar}
              alt={record.createdByName}
              className="rounded-circle"
              style={{ width: 26, height: 26, objectFit: "cover" }}
            />
          ) : (
            <span
              className="rounded-circle bg-light border d-inline-flex align-items-center justify-content-center text-muted"
              style={{ width: 26, height: 26 }}
            >
              <i className="ti ti-user fs-12" />
            </span>
          )}
          <span>{record.createdByName}</span>
        </div>
      ),
    },
    {
      title: "Qty",
      dataIndex: "signedQtyDisplay",
      sorter: (a, b) => a.signedQty - b.signedQty,
      render: (text, record) => (
        <span
          className={`fw-semibold ${
            record.signedQty < 0 ? "text-danger" : "text-success"
          }`}
        >
          {text}
        </span>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (status, record) => {
        const cls =
          status === "REVERSED"
            ? "bg-secondary"
            : record.type === "REVERSAL"
              ? "bg-info"
              : "bg-success";
        return (
          <span className={`badge ${cls} fw-medium fs-10`}>
            {record.type === "REVERSAL" ? "Reversal" : status}
          </span>
        );
      },
    },
    {
      title: "",
      dataIndex: "action",
      key: "action",
      render: (_, record) => {
        const canReverse = record.status !== "REVERSED" && record.type !== "REVERSAL";
        return (
          <div className="action-table-data">
            <div className="edit-delete-action d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-link p-2 text-primary border-0 bg-transparent"
                title="View Adjustment Details"
                onClick={() => setViewTarget(record)}
              >
                <i className="ti ti-file-text fs-16" />
              </button>
              <button
                type="button"
                className={`btn btn-link p-2 border-0 bg-transparent ${
                  canReverse ? "text-danger" : "text-muted opacity-50"
                }`}
                title={
                  canReverse
                    ? "Reverse Adjustment (Safe Audit Reversal)"
                    : "Already reversed or reversal entry"
                }
                disabled={!canReverse}
                onClick={() => {
                  setReverseError("");
                  setReverseReason("");
                  setReverseTarget(record);
                }}
              >
                <i className="ti ti-rotate-2 fs-16" />
              </button>
            </div>
          </div>
        );
      },
    },
  ];

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Stock Adjustment</h4>
                <h6>Record and audit real warehouse stock adjustments</h6>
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
                onClick={openAddModal}
                disabled={warehouses.length === 0 || products.length === 0}
              >
                <i className="ti ti-circle-plus me-1"></i>
                Add Adjustment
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
                    placeholder="Search ref #, product, SKU, warehouse, or reason..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search stock adjustments"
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
                  style={{ width: "auto", minWidth: 155 }}
                  value={selectedWarehouse}
                  onChange={(e) => setSelectedWarehouse(e.target.value)}
                  aria-label="Filter by warehouse"
                >
                  <option value="ALL">All Warehouses</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 155 }}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Filter or sort by date"
                >
                  <option value="ALL">Sort By: Recently Added</option>
                  <option value="LAST_7_DAYS">Last 7 Days</option>
                  <option value="LAST_30_DAYS">Last 30 Days</option>
                  <option value="OLDEST">Oldest First</option>
                </select>
              </div>
            </div>
            <div className="card-body">
              <div className="custom-datatable-filter table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status" />
                    <p className="text-muted mt-2">Loading stock adjustments...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load stock adjustments</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchData()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5">
                    <i className="ti ti-stairs-up fs-40 text-muted d-block mb-2" />
                    <h5 className="text-muted">No stock adjustments found</h5>
                    <p className="text-muted">
                      {searchTerm.trim() || selectedWarehouse !== "ALL" || dateFilter !== "ALL"
                        ? "Try clearing your search or filter selections."
                        : 'Click "Add Adjustment" to record your first inventory adjustment.'}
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

      {/* Add Stock Adjustment Modal */}
      {addModalOpen && (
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
                  <h4 className="mb-0">Add Stock Adjustment</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={addSubmitting}
                  onClick={() => setAddModalOpen(false)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleAddSubmit}>
                <div className="modal-body">
                  {addError && <div className="alert alert-danger py-2">{addError}</div>}
                  <div className="mb-3">
                    <label className="form-label">
                      Warehouse <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={addForm.warehouseId}
                      onChange={(e) => setAddForm({ ...addForm, warehouseId: e.target.value })}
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
                  <div className="mb-3">
                    <label className="form-label">
                      Product <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={addForm.productId}
                      onChange={(e) => {
                        const nextProd = products.find((p) => p.id === e.target.value);
                        setAddForm({
                          ...addForm,
                          productId: e.target.value,
                          variantId: nextProd?.variants?.[0]?.id || "",
                        });
                      }}
                      required
                    >
                      <option value="">Select Product</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedProduct?.variants?.length > 0 && (
                    <div className="mb-3">
                      <label className="form-label">Variant (Color / Size)</label>
                      <select
                        className="form-select"
                        value={addForm.variantId}
                        onChange={(e) => setAddForm({ ...addForm, variantId: e.target.value })}
                      >
                        {selectedProduct.variants.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.color} / {v.size} ({v.sku}) — Variant Stock: {v.stockQty}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {selectedProduct && (
                    <div className="alert alert-light border py-2 px-3 small mb-3">
                      <strong>Current Warehouse Stock:</strong> {selectedWarehouseStock}{" "}
                      {selectedProduct.unit || "Pcs"}
                      {selectedVariant && (
                        <>
                          {" • "}
                          <strong>Selected Variant Stock:</strong> {selectedVariant.stockQty}{" "}
                          {selectedProduct.unit || "Pcs"}
                        </>
                      )}
                    </div>
                  )}
                  <div className="row g-3 mb-3">
                    <div className="col-6">
                      <label className="form-label">Direction</label>
                      <select
                        className="form-select"
                        value={addForm.direction}
                        onChange={(e) => {
                          const dir = e.target.value;
                          setAddForm({
                            ...addForm,
                            direction: dir,
                            type: dir === "ADD" ? "ADDITION" : "SUBTRACTION",
                          });
                        }}
                      >
                        <option value="ADD">Increase (+)</option>
                        <option value="SUBTRACT">Decrease (-)</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label">Category / Type</label>
                      <select
                        className="form-select"
                        value={addForm.type}
                        onChange={(e) => setAddForm({ ...addForm, type: e.target.value })}
                      >
                        <option value="ADDITION">Addition</option>
                        <option value="SUBTRACTION">Subtraction</option>
                        <option value="PHYSICAL_COUNT">Physical Count</option>
                        <option value="DAMAGED">Damaged</option>
                      </select>
                    </div>
                  </div>
                  <div className="row g-3 mb-3">
                    <div className="col-6">
                      <label className="form-label">
                        Quantity <span className="text-danger">*</span>
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        className="form-control"
                        value={addForm.quantity}
                        onChange={(e) => setAddForm({ ...addForm, quantity: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label">Reference No (Optional)</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g., COUNT-2026-01"
                        value={addForm.referenceNo}
                        onChange={(e) => setAddForm({ ...addForm, referenceNo: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="mb-0">
                    <label className="form-label">
                      Reason / Notes <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Explain why this stock adjustment is being made..."
                      value={addForm.reason}
                      onChange={(e) => setAddForm({ ...addForm, reason: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={addSubmitting}
                    onClick={() => setAddModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={addSubmitting}>
                    {addSubmitting ? "Posting..." : "Post Adjustment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* View Adjustment Details Modal */}
      {viewTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <div className="page-title">
                  <h4 className="mb-0">Adjustment Details — {viewTarget.adjustmentNumber}</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  onClick={() => setViewTarget(null)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                <div className="row g-2 mb-3 small">
                  <div className="col-md-4">
                    <strong>Warehouse:</strong> {viewTarget.warehouseName}
                  </div>
                  <div className="col-md-4">
                    <strong>Date:</strong> {viewTarget.dateFormatted}
                  </div>
                  <div className="col-md-4">
                    <strong>Status:</strong> {viewTarget.status}
                  </div>
                  <div className="col-md-4">
                    <strong>Type:</strong> {viewTarget.typeLabel}
                  </div>
                  <div className="col-md-4">
                    <strong>Recorded By:</strong> {viewTarget.createdByName}
                  </div>
                  <div className="col-md-4">
                    <strong>Reference:</strong> {viewTarget.referenceNo || "—"}
                  </div>
                </div>
                <div className="alert alert-light border small mb-3">
                  <strong>Reason / Notes:</strong> {viewTarget.reason || "No notes recorded."}
                </div>
                <div className="table-responsive">
                  <table className="table table-sm table-bordered mb-0">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>SKU / Variant</th>
                        <th>Direction</th>
                        <th className="text-end">Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewTarget.items.map((item, idx) => (
                        <tr key={item.id || idx}>
                          <td>{item.productName}</td>
                          <td>
                            {[item.variantSku || item.productSku, item.color, item.size]
                              .filter(Boolean)
                              .join(" • ") || "—"}
                          </td>
                          <td>{item.type}</td>
                          <td className="text-end fw-semibold">
                            {item.type === "SUBTRACT" ? "-" : "+"}
                            {item.quantity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setViewTarget(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Safe Reverse Adjustment Modal */}
      {reverseTarget && (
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
                  <h4 className="mb-0">Reverse Stock Adjustment</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={reversing}
                  onClick={() => {
                    setReverseTarget(null);
                    setReverseError("");
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleConfirmReverse}>
                <div className="modal-body">
                  {reverseError && (
                    <div className="alert alert-danger py-2 mb-3">{reverseError}</div>
                  )}
                  <div className="alert alert-warning small mb-3">
                    <strong>Audit Trail Protection:</strong> Posted stock adjustments are never
                    hard-deleted. Reversing <strong>{reverseTarget.adjustmentNumber}</strong> will
                    keep this original record intact and create a compensating reversal entry (
                    <strong>
                      {reverseTarget.signedQty > 0
                        ? `-${reverseTarget.totalQty}`
                        : `+${reverseTarget.totalQty}`}{" "}
                      Pcs
                    </strong>
                    ) for <strong>{reverseTarget.productName}</strong> in{" "}
                    <strong>{reverseTarget.warehouseName}</strong>.
                  </div>
                  <div className="mb-0">
                    <label className="form-label">
                      Reversal Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Explain why this adjustment is being reversed..."
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={reversing}
                    onClick={() => {
                      setReverseTarget(null);
                      setReverseError("");
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-danger" disabled={reversing}>
                    {reversing ? "Reversing..." : "Confirm Reversal"}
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

export default StockAdjustment;
