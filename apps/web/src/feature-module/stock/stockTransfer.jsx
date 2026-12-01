import React, { useState, useEffect, useCallback, useRef } from "react";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { Download } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import {
  downloadTransferImportTemplate,
  exportStockTransfersToExcel,
  exportStockTransfersToPdf,
  parseTransferImportFile,
} from "../../core/utils/productExport";

const StockTransfer = () => {
  const [dataSource, setDataSource] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [fromFilter, setFromFilter] = useState("ALL");
  const [toFilter, setToFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");

  // Add New Transfer Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [fromWarehouseId, setFromWarehouseId] = useState("");
  const [toWarehouseId, setToWarehouseId] = useState("");
  const [shippingCharge, setShippingCharge] = useState(0);
  const [notes, setNotes] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [selectedProdId, setSelectedProdId] = useState("");
  const [selectedVarId, setSelectedVarId] = useState("");
  const [lineQty, setLineQty] = useState(1);
  const [transferLines, setTransferLines] = useState([]);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addError, setAddError] = useState("");
  const addSubmittingRef = useRef(false);

  // Import Transfer Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRows, setImportRows] = useState([]);
  const [importFileName, setImportFileName] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState(null);

  // View Details Modal
  const [viewTarget, setViewTarget] = useState(null);

  // Safe Reverse / Cancel Modal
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
      const [trfRes, whRes, valRes] = await Promise.all([
        apiClient.get("/inventory/transfers", { params: { limit: 200 } }),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/inventory/valuation").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      const whList = whRes.data?.data?.items || [];
      const prodList = valRes.data?.data?.items || [];
      setWarehouses(whList);
      setProducts(prodList);

      const items = trfRes.data?.data?.items || [];
      setDataSource(
        items.map((t) => ({
          id: t.id,
          key: t.id,
          fromWarehouseId: t.fromWarehouseId,
          toWarehouseId: t.toWarehouseId,
          fromWarehouse: t.fromWarehouseName || "—",
          toWarehouse: t.toWarehouseName || "—",
          noOfProducts: Number(t.itemCount || t.items?.length || 0),
          totalQuantity: Number(
            t.totalQuantity ??
              (t.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0)
          ),
          refNumber: t.transferNumber,
          transferNumber: t.transferNumber,
          createdAt: t.createdAt,
          date: t.createdAt ? new Date(t.createdAt).toLocaleDateString("en-PK") : "—",
          notes: t.notes || "",
          status: t.status || "COMPLETED",
          shippingCharge: Number(t.shippingCharge || 0),
          createdByName: t.createdBy?.name || "—",
          items: t.items || [],
        }))
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to load stock transfers."));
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
        const matchesItems = (item.items || []).some(
          (i) =>
            (i.productName || "").toLowerCase().includes(q) ||
            (i.productSku || "").toLowerCase().includes(q) ||
            (i.variantSku || "").toLowerCase().includes(q)
        );
        const matches =
          (item.refNumber || "").toLowerCase().includes(q) ||
          (item.fromWarehouse || "").toLowerCase().includes(q) ||
          (item.toWarehouse || "").toLowerCase().includes(q) ||
          (item.notes || "").toLowerCase().includes(q) ||
          matchesItems;
        if (!matches) return false;
      }

      if (fromFilter !== "ALL" && item.fromWarehouseId !== fromFilter) return false;
      if (toFilter !== "ALL" && item.toWarehouseId !== toFilter) return false;

      if (dateFilter === "LAST_7_DAYS") {
        if (now - new Date(item.createdAt || 0).getTime() > 7 * 24 * 60 * 60 * 1000) return false;
      } else if (dateFilter === "LAST_30_DAYS") {
        if (now - new Date(item.createdAt || 0).getTime() > 30 * 24 * 60 * 60 * 1000) return false;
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
      showNotice("warning", "No matching stock transfers available to export to PDF.");
      return;
    }
    try {
      exportStockTransfersToPdf(filteredData, {
        search: searchTerm.trim(),
        fromWarehouse:
          fromFilter === "ALL"
            ? "ALL"
            : warehouses.find((w) => w.id === fromFilter)?.name || fromFilter,
        toWarehouse:
          toFilter === "ALL"
            ? "ALL"
            : warehouses.find((w) => w.id === toFilter)?.name || toFilter,
        range: dateFilter,
      });
      showNotice("success", `Exported ${filteredData.length} stock transfer(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      showNotice("warning", "No matching stock transfers available to export to Excel.");
      return;
    }
    try {
      exportStockTransfersToExcel(filteredData);
      showNotice(
        "success",
        `Exported ${filteredData.length} stock transfer(s) to Excel (.xlsx).`
      );
    } catch (err) {
      showNotice("danger", err?.message || "Failed to generate Excel export.");
    }
  };

  const openAddModal = () => {
    setAddError("");
    setFromWarehouseId(warehouses[0]?.id || "");
    setToWarehouseId(warehouses[1]?.id || "");
    setShippingCharge(0);
    setNotes("");
    setProductQuery("");
    const firstProd = products[0] || null;
    setSelectedProdId(firstProd?.id || "");
    setSelectedVarId(firstProd?.variants?.[0]?.id || "");
    setLineQty(1);
    setTransferLines([]);
    setAddModalOpen(true);
  };

  const getProductSourceStock = (product, whId) => {
    if (!product || !whId) return 0;
    const match = (product.warehouses || []).find((w) => w.warehouseId === whId);
    return Number(match?.quantity ?? 0);
  };

  const matchingProducts = products.filter((p) => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (p.name || "").toLowerCase().includes(q) ||
      (p.sku || "").toLowerCase().includes(q) ||
      (p.articleCode || "").toLowerCase().includes(q)
    );
  });

  const activeProduct = products.find((p) => p.id === selectedProdId) || null;
  const activeSourceStock = getProductSourceStock(activeProduct, fromWarehouseId);

  const handleAddLine = () => {
    setAddError("");
    if (!fromWarehouseId) {
      setAddError("Select a source warehouse first.");
      return;
    }
    if (!activeProduct) {
      setAddError("Select a product to add.");
      return;
    }
    const qty = Number(lineQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setAddError("Transfer quantity must be greater than zero.");
      return;
    }
    const lineKey = `${activeProduct.id}::${selectedVarId || ""}`;
    if (transferLines.some((l) => l.key === lineKey)) {
      setAddError("This product/variant is already in the transfer list.");
      return;
    }
    const alreadyAllocatedForProd = transferLines
      .filter((l) => l.productId === activeProduct.id)
      .reduce((s, l) => s + l.quantity, 0);
    if (alreadyAllocatedForProd + qty > activeSourceStock) {
      setAddError(
        `Insufficient stock in source warehouse (available: ${activeSourceStock}, requested total: ${
          alreadyAllocatedForProd + qty
        }).`
      );
      return;
    }

    const variant = activeProduct.variants?.find((v) => v.id === selectedVarId) || null;
    setTransferLines((prev) => [
      ...prev,
      {
        key: lineKey,
        productId: activeProduct.id,
        productName: activeProduct.name,
        productSku: activeProduct.sku,
        variantId: variant?.id || null,
        variantLabel: variant ? `${variant.color} / ${variant.size} (${variant.sku})` : "Standard",
        quantity: qty,
        unitCost: Number(activeProduct.costPrice || 0),
        availableInSource: activeSourceStock,
      },
    ]);
    setLineQty(1);
  };

  const handleRemoveLine = (key) => {
    setTransferLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleCreateTransfer = async (e) => {
    e.preventDefault();
    if (addSubmittingRef.current || addSubmitting) return;

    if (!fromWarehouseId || !toWarehouseId) {
      setAddError("Please select both source and destination warehouses.");
      return;
    }
    if (fromWarehouseId === toWarehouseId) {
      setAddError("Source and destination warehouses cannot be the same.");
      return;
    }
    if (transferLines.length === 0) {
      setAddError("Add at least one product line item to transfer.");
      return;
    }

    addSubmittingRef.current = true;
    setAddSubmitting(true);
    setAddError("");
    try {
      await apiClient.post("/inventory/transfers", {
        fromWarehouseId,
        toWarehouseId,
        shippingCharge: Number(shippingCharge) || 0,
        notes: notes.trim() || undefined,
        items: transferLines.map((l) => ({
          productId: l.productId,
          ...(l.variantId ? { variantId: l.variantId } : {}),
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      });
      setAddModalOpen(false);
      showNotice("success", "Stock transfer completed and warehouse balances updated.");
      await fetchData({ silent: true });
    } catch (err) {
      setAddError(extractApiError(err, "Failed to complete stock transfer."));
    } finally {
      addSubmittingRef.current = false;
      setAddSubmitting(false);
    }
  };

  const handleImportFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError("");
    setImportSummary(null);
    setImportFileName(file.name);
    try {
      const parsed = await parseTransferImportFile(file);
      // Enrich with client-side warehouse/SKU existence preview checks
      const whCodes = new Set(
        warehouses.flatMap((w) => [w.code?.toLowerCase(), w.name?.toLowerCase()]).filter(Boolean)
      );
      const prodMap = new Map(products.map((p) => [p.sku?.toLowerCase(), p]));
      const seenRefs = new Set();

      const validated = parsed.map((row) => {
        const errs = [...row.errors];
        if (row.fromWarehouseCode && !whCodes.has(row.fromWarehouseCode.toLowerCase())) {
          errs.push(`Warehouse "${row.fromWarehouseCode}" not found`);
        }
        if (row.toWarehouseCode && !whCodes.has(row.toWarehouseCode.toLowerCase())) {
          errs.push(`Warehouse "${row.toWarehouseCode}" not found`);
        }
        const prod = prodMap.get(row.productSku.toLowerCase());
        if (row.productSku && !prod) {
          errs.push(`SKU "${row.productSku}" not found`);
        } else if (prod && row.variantSku) {
          const hasVar = (prod.variants || []).some(
            (v) => v.sku?.toLowerCase() === row.variantSku.toLowerCase()
          );
          if (!hasVar) errs.push(`Variant SKU "${row.variantSku}" not found`);
        }
        if (row.transferReference) {
          const refKey = `${row.transferReference.toLowerCase()}::${row.productSku.toLowerCase()}::${row.variantSku.toLowerCase()}`;
          if (seenRefs.has(refKey)) errs.push("Duplicate line in same transfer reference");
          seenRefs.add(refKey);
        }
        return { ...row, errors: errs, isValid: errs.length === 0 };
      });
      setImportRows(validated);
    } catch (err) {
      setImportRows([]);
      setImportError(err?.message || "Could not parse the selected file.");
    }
  };

  const handleConfirmImport = async () => {
    const validRows = importRows.filter((r) => r.isValid);
    if (validRows.length === 0 || importing) return;
    setImporting(true);
    setImportError("");
    try {
      const res = await apiClient.post("/inventory/transfers/import", {
        rows: validRows.map((r) => ({
          transferReference: r.transferReference || undefined,
          fromWarehouseCode: r.fromWarehouseCode,
          toWarehouseCode: r.toWarehouseCode,
          productSku: r.productSku,
          variantSku: r.variantSku || undefined,
          quantity: r.quantity,
          notes: r.notes || undefined,
        })),
      });
      const summary = res.data?.data;
      setImportSummary(summary);
      if (summary?.imported > 0) {
        showNotice(
          "success",
          `Import complete: ${summary.imported} imported, ${summary.skipped} skipped, ${summary.failed} failed.`
        );
        await fetchData({ silent: true });
      }
    } catch (err) {
      setImportError(extractApiError(err, "Failed to import transfers."));
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget || reversingRef.current || reversing) return;
    if (!reverseReason.trim() || reverseReason.trim().length < 3) {
      setReverseError("Please enter a clear reason (at least 3 characters).");
      return;
    }
    reversingRef.current = true;
    setReversing(true);
    setReverseError("");
    try {
      const res = await apiClient.post(
        `/inventory/transfers/${reverseTarget.id}/reverse`,
        { reason: reverseReason.trim() }
      );
      setReverseTarget(null);
      setReverseReason("");
      showNotice("success", res.data?.message || "Stock transfer reversed safely.");
      await fetchData({ silent: true });
    } catch (err) {
      setReverseError(extractApiError(err, "Failed to reverse stock transfer."));
    } finally {
      reversingRef.current = false;
      setReversing(false);
    }
  };

  const columns = [
    {
      title: "From Warehouse",
      dataIndex: "fromWarehouse",
      sorter: (a, b) => a.fromWarehouse.localeCompare(b.fromWarehouse),
    },
    {
      title: "To Warehouse",
      dataIndex: "toWarehouse",
      sorter: (a, b) => a.toWarehouse.localeCompare(b.toWarehouse),
    },
    {
      title: "No Of Products",
      dataIndex: "noOfProducts",
      sorter: (a, b) => a.noOfProducts - b.noOfProducts,
    },
    {
      title: "Quantity Transferred",
      dataIndex: "totalQuantity",
      sorter: (a, b) => a.totalQuantity - b.totalQuantity,
      render: (qty) => <span className="fw-semibold">{qty} Pcs</span>,
    },
    {
      title: "Ref Number",
      dataIndex: "refNumber",
      sorter: (a, b) => a.refNumber.localeCompare(b.refNumber),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) =>
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (status, record) => {
        const isReversal = (record.refNumber || "").startsWith("REV-TRF-");
        const cls =
          status === "REVERSED" || status === "CANCELLED"
            ? "bg-secondary"
            : isReversal
              ? "bg-info"
              : status === "PENDING"
                ? "bg-warning text-dark"
                : "bg-success";
        return (
          <span className={`badge ${cls} fw-medium fs-10`}>
            {isReversal ? "Reversal" : status}
          </span>
        );
      },
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      render: (_, record) => {
        const canReverse =
          record.status !== "REVERSED" &&
          record.status !== "CANCELLED" &&
          !(record.refNumber || "").startsWith("REV-TRF-");
        return (
          <div className="action-table-data">
            <div className="edit-delete-action d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-link p-2 text-primary border-0 bg-transparent"
                title="View Transfer Details"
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
                    ? record.status === "PENDING"
                      ? "Cancel Pending Transfer"
                      : "Reverse Completed Transfer"
                    : "Already reversed or cancelled"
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

  const validImportCount = importRows.filter((r) => r.isValid).length;

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Stock Transfer</h4>
                <h6>Transfer real inventory safely between company warehouses</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <button type="button" className="btn btn-primary" onClick={openAddModal}>
                <i className="ti ti-circle-plus me-1"></i>
                Add New
              </button>
            </div>
            <div className="page-btn import">
              <button
                type="button"
                className="btn btn-secondary color"
                onClick={() => {
                  setImportRows([]);
                  setImportFileName("");
                  setImportError("");
                  setImportSummary(null);
                  setImportModalOpen(true);
                }}
              >
                <Download className="me-2" />
                Import Transfer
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
                    placeholder="Search ref #, warehouse, SKU, or product..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search stock transfers"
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
                  <span className="text-muted small me-1">
                    <span className="spinner-border spinner-border-sm me-1 text-primary" />
                    Refreshing...
                  </span>
                )}
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 150 }}
                  value={fromFilter}
                  onChange={(e) => setFromFilter(e.target.value)}
                  aria-label="Filter by From Warehouse"
                >
                  <option value="ALL">From Warehouse: All</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 150 }}
                  value={toFilter}
                  onChange={(e) => setToFilter(e.target.value)}
                  aria-label="Filter by To Warehouse"
                >
                  <option value="ALL">To Warehouse: All</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 150 }}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Sort or filter by date"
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
                    <p className="text-muted mt-2">Loading stock transfers...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load stock transfers</h5>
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
                {!loading && !error && (
                  <Table columns={columns} dataSource={filteredData} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* Add New Stock Transfer Modal */}
      {addModalOpen && (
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
                  <h4 className="mb-0">Add Stock Transfer</h4>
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
              <form onSubmit={handleCreateTransfer}>
                <div className="modal-body">
                  {addError && <div className="alert alert-danger py-2">{addError}</div>}
                  {warehouses.length < 2 && (
                    <div className="alert alert-warning small">
                      At least <strong>two warehouses</strong> are required to perform a stock
                      transfer. Please create a second warehouse first.
                    </div>
                  )}
                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label">
                        From Warehouse <span className="text-danger">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={fromWarehouseId}
                        onChange={(e) => {
                          setFromWarehouseId(e.target.value);
                          setTransferLines([]);
                        }}
                        required
                      >
                        <option value="">Select Source Warehouse</option>
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">
                        To Warehouse <span className="text-danger">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={toWarehouseId}
                        onChange={(e) => setToWarehouseId(e.target.value)}
                        required
                      >
                        <option value="">Select Destination Warehouse</option>
                        {warehouses
                          .filter((w) => w.id !== fromWarehouseId)
                          .map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} ({w.code})
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  {/* Product & Variant Line Picker */}
                  <div className="border rounded p-3 mb-3 bg-light">
                    <div className="row g-2 align-items-end">
                      <div className="col-md-4">
                        <label className="form-label small mb-1">Filter Product (SKU / Name)</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Type to filter..."
                          value={productQuery}
                          onChange={(e) => setProductQuery(e.target.value)}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small mb-1">Product</label>
                        <select
                          className="form-select form-select-sm"
                          value={selectedProdId}
                          onChange={(e) => {
                            const next = products.find((p) => p.id === e.target.value);
                            setSelectedProdId(e.target.value);
                            setSelectedVarId(next?.variants?.[0]?.id || "");
                          }}
                        >
                          <option value="">Select Product</option>
                          {matchingProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.sku}) — Avail: {getProductSourceStock(p, fromWarehouseId)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-md-2">
                        <label className="form-label small mb-1">Qty</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="form-control form-control-sm"
                          value={lineQty}
                          onChange={(e) => setLineQty(e.target.value)}
                        />
                      </div>
                      <div className="col-md-2">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary w-100"
                          onClick={handleAddLine}
                          disabled={warehouses.length < 2}
                        >
                          Add Line
                        </button>
                      </div>
                    </div>
                    {activeProduct?.variants?.length > 0 && (
                      <div className="mt-2">
                        <label className="form-label small mb-1">Variant (Color / Size)</label>
                        <select
                          className="form-select form-select-sm"
                          value={selectedVarId}
                          onChange={(e) => setSelectedVarId(e.target.value)}
                        >
                          {activeProduct.variants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.color} / {v.size} ({v.sku})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {activeProduct && fromWarehouseId && (
                      <div className="small text-muted mt-2">
                        Available in selected source warehouse:{" "}
                        <strong>{activeSourceStock}</strong> {activeProduct.unit || "Pcs"}
                      </div>
                    )}
                  </div>

                  {/* Transfer Lines Table */}
                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered mb-0">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Variant</th>
                          <th className="text-end">Qty</th>
                          <th style={{ width: 60 }} />
                        </tr>
                      </thead>
                      <tbody>
                        {transferLines.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="text-center text-muted py-3">
                              No items added yet. Select a product and click &ldquo;Add Line&rdquo;.
                            </td>
                          </tr>
                        ) : (
                          transferLines.map((l) => (
                            <tr key={l.key}>
                              <td>
                                {l.productName} <span className="text-muted small">({l.productSku})</span>
                              </td>
                              <td>{l.variantLabel}</td>
                              <td className="text-end fw-semibold">{l.quantity}</td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm text-danger p-0"
                                  onClick={() => handleRemoveLine(l.key)}
                                >
                                  <i className="ti ti-trash" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="row g-3">
                    <div className="col-md-4">
                      <label className="form-label">Shipping Charge (PKR)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={shippingCharge}
                        onChange={(e) => setShippingCharge(e.target.value)}
                      />
                    </div>
                    <div className="col-md-8">
                      <label className="form-label">Notes / Reason</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Optional transfer notes"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>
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
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={addSubmitting || warehouses.length < 2 || transferLines.length === 0}
                  >
                    {addSubmitting ? "Transferring..." : "Confirm Transfer"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Import Transfer Modal */}
      {importModalOpen && (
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
                  <h4 className="mb-0">Import Stock Transfers (CSV / Excel)</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={importing}
                  onClick={() => setImportModalOpen(false)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                {importError && <div className="alert alert-danger py-2">{importError}</div>}
                {importSummary && (
                  <div className="alert alert-info py-2 small">
                    <strong>Import Result:</strong> {importSummary.imported} imported,{" "}
                    {importSummary.skipped} skipped, {importSummary.failed} failed.
                  </div>
                )}
                <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                  <div className="small text-muted">
                    Upload a <code>.csv</code> or <code>.xlsx</code> file with warehouse codes,
                    product SKU, optional variant SKU, and quantity.
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    onClick={downloadTransferImportTemplate}
                  >
                    <i className="ti ti-download me-1" />
                    Download Template (.xlsx)
                  </button>
                </div>
                <div className="mb-3">
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    className="form-control"
                    onChange={handleImportFileChange}
                    disabled={importing}
                  />
                  {importFileName && (
                    <div className="form-text">
                      Selected: <strong>{importFileName}</strong> ({importRows.length} row(s),{" "}
                      {validImportCount} valid)
                    </div>
                  )}
                </div>

                {importRows.length > 0 && (
                  <div className="table-responsive" style={{ maxHeight: 260 }}>
                    <table className="table table-sm table-bordered mb-0 small">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Ref</th>
                          <th>From</th>
                          <th>To</th>
                          <th>SKU</th>
                          <th className="text-end">Qty</th>
                          <th>Validation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importRows.map((r) => (
                          <tr key={r.rowNumber} className={r.isValid ? "" : "table-danger"}>
                            <td>{r.rowNumber}</td>
                            <td>{r.transferReference || "Auto"}</td>
                            <td>{r.fromWarehouseCode}</td>
                            <td>{r.toWarehouseCode}</td>
                            <td>
                              {r.productSku}
                              {r.variantSku ? ` / ${r.variantSku}` : ""}
                            </td>
                            <td className="text-end">{r.quantity}</td>
                            <td>
                              {r.isValid ? (
                                <span className="badge bg-success">Valid</span>
                              ) : (
                                <span className="text-danger">{r.errors.join("; ")}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={importing}
                  onClick={() => setImportModalOpen(false)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={importing || validImportCount === 0}
                  onClick={handleConfirmImport}
                >
                  {importing
                    ? "Importing..."
                    : `Confirm Import (${validImportCount} valid row${validImportCount === 1 ? "" : "s"})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* View Transfer Details Modal */}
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
                  <h4 className="mb-0">Transfer Details — {viewTarget.refNumber}</h4>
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
                    <strong>From:</strong> {viewTarget.fromWarehouse}
                  </div>
                  <div className="col-md-4">
                    <strong>To:</strong> {viewTarget.toWarehouse}
                  </div>
                  <div className="col-md-4">
                    <strong>Date:</strong> {viewTarget.date}
                  </div>
                  <div className="col-md-4">
                    <strong>Status:</strong> {viewTarget.status}
                  </div>
                  <div className="col-md-4">
                    <strong>Created By:</strong> {viewTarget.createdByName}
                  </div>
                  <div className="col-md-4">
                    <strong>Total Qty:</strong> {viewTarget.totalQuantity} Pcs
                  </div>
                </div>
                {viewTarget.notes && (
                  <div className="alert alert-light border small mb-3">
                    <strong>Notes:</strong> {viewTarget.notes}
                  </div>
                )}
                <div className="table-responsive">
                  <table className="table table-sm table-bordered mb-0">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>SKU / Variant</th>
                        <th className="text-end">Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewTarget.items || []).map((item, idx) => (
                        <tr key={item.id || idx}>
                          <td>{item.productName}</td>
                          <td>
                            {[item.variantSku || item.productSku, item.color, item.size]
                              .filter(Boolean)
                              .join(" • ") || "—"}
                          </td>
                          <td className="text-end fw-semibold">{item.quantity}</td>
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

      {/* Safe Cancel / Reverse Transfer Modal */}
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
                  <h4 className="mb-0">
                    {reverseTarget.status === "PENDING"
                      ? "Cancel Pending Transfer"
                      : "Reverse Completed Transfer"}
                  </h4>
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
                    <strong>Audit Trail Protection:</strong> Transfer{" "}
                    <strong>{reverseTarget.refNumber}</strong> will not be permanently deleted.{" "}
                    {reverseTarget.status === "PENDING"
                      ? "It will be marked CANCELLED without moving stock."
                      : `Reversing it will move ${reverseTarget.totalQuantity} Pcs back from ${reverseTarget.toWarehouse} to ${reverseTarget.fromWarehouse} in a single transaction if destination stock is available.`}
                  </div>
                  <div className="mb-0">
                    <label className="form-label">
                      Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Explain why this transfer is being reversed/cancelled..."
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
                    {reversing
                      ? "Processing..."
                      : reverseTarget.status === "PENDING"
                        ? "Confirm Cancellation"
                        : "Confirm Reversal"}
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

export default StockTransfer;
