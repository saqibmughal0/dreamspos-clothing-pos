import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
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
import {
  canDeleteOperationalRecords,
  isInventoryUser,
} from "../../core/utils/rbac";
import {
  formatTransferLocationLabel,
  getActiveStores,
  getActiveWarehouses,
  getAvailableSellableStockAtWarehouse,
  getCurrentUserFromStorage,
  getEligibleSourceStores,
  getEligibleSourceWarehouses,
  getIndependentWarehouses,
  getTransferableProducts,
  matchesLocationFilter,
  resolveEndpointWarehouse,
  resolveTransferTimestamp,
  validateTransferEndpoints,
} from "./stockTransferHelpers";

const TRANSFER_STATUS_BADGE = {
  DRAFT: "bg-secondary",
  PENDING: "bg-warning text-dark",
  DISPATCHED: "bg-info",
  IN_TRANSIT: "bg-primary",
  PARTIALLY_RECEIVED: "bg-warning text-dark",
  RECEIVING_DISCREPANCY: "bg-danger",
  COMPLETED: "bg-success",
  REVERSED: "bg-secondary",
  CANCELLED: "bg-dark",
};

const StockTransfer = () => {
  const navigate = useNavigate();
  const currentUser = getCurrentUserFromStorage();

  const [dataSource, setDataSource] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [fromFilter, setFromFilter] = useState("ALL");
  const [toFilter, setToFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");

  // Add New Transfer Modal (4 transfer combinations: WH↔WH, WH↔Store, Store↔WH, Store↔Store)
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [fromLocationType, setFromLocationType] = useState("WAREHOUSE");
  const [fromWarehouseId, setFromWarehouseId] = useState("");
  const [fromStoreId, setFromStoreId] = useState("");
  const [toLocationType, setToLocationType] = useState("WAREHOUSE");
  const [toWarehouseId, setToWarehouseId] = useState("");
  const [toStoreId, setToStoreId] = useState("");
  const [shippingCharge, setShippingCharge] = useState(0);
  const [notes, setNotes] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [selectedProdId, setSelectedProdId] = useState("");
  const [lineQty, setLineQty] = useState(1);
  const [transferLines, setTransferLines] = useState([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkSelection, setBulkSelection] = useState({});
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addSubmitMode, setAddSubmitMode] = useState("DISPATCH");
  const [addError, setAddError] = useState("");
  const [configuringStoreId, setConfiguringStoreId] = useState(null);
  const addSubmittingRef = useRef(false);

  // Dispatch Draft Action
  const [dispatchingId, setDispatchingId] = useState(null);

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
      const [trfRes, whRes, storeRes, valRes] = await Promise.all([
        apiClient.get("/inventory/transfers", { params: { limit: 200 } }),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/inventory/valuation").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      const whList = whRes.data?.data?.items || [];
      const storeList = storeRes.data?.data?.items || [];
      const prodList = valRes.data?.data?.items || [];
      setWarehouses(whList);
      setStores(storeList);
      setProducts(prodList);

      const items = trfRes.data?.data?.items || [];
      setDataSource(
        items.map((t) => {
          const fromType = t.fromLocationType || "WAREHOUSE";
          const toType = t.toLocationType || "WAREHOUSE";
          const fromLabel =
            t.fromLocationLabel ||
            formatTransferLocationLabel(t.fromLocationName || t.fromWarehouseName, fromType);
          const toLabel =
            t.toLocationLabel ||
            formatTransferLocationLabel(t.toLocationName || t.toWarehouseName, toType);

          const tsInfo = resolveTransferTimestamp(t);

          return {
            id: t.id,
            key: t.id,
            fromWarehouseId: t.fromWarehouseId,
            toWarehouseId: t.toWarehouseId,
            fromStoreId: t.fromStoreId || null,
            toStoreId: t.toStoreId || null,
            fromLocationType: fromType,
            toLocationType: toType,
            fromWarehouse: t.fromWarehouseName || "—",
            toWarehouse: t.toWarehouseName || "—",
            fromLocationLabel: fromLabel,
            toLocationLabel: toLabel,
            noOfProducts: Number(t.itemCount || t.items?.length || 0),
            totalQuantity: Number(
              t.totalQuantity ??
                (t.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0)
            ),
            refNumber: t.transferNumber,
            transferNumber: t.transferNumber,
            dispatchedAt: t.dispatchedAt || null,
            completedAt: t.completedAt || null,
            createdAt: t.createdAt,
            date: tsInfo.date,
            time: tsInfo.time,
            dateTimeCombined: tsInfo.combined,
            dateTimeLabel: tsInfo.label,
            dateTimeDisplay: tsInfo.displayWithLabel,
            sortMs: tsInfo.sortMs,
            notes: t.notes || "",
            status: t.status || "COMPLETED",
            shippingCharge: Number(t.shippingCharge || 0),
            createdByName: t.createdBy?.name || "—",
            items: t.items || [],
          };
        })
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

  // Derived active & authorized location pools
  const activeWarehouses = getActiveWarehouses(warehouses);
  const independentActiveWarehouses = getIndependentWarehouses(warehouses);
  const activeStores = getActiveStores(stores);
  const eligibleSourceWarehouses = getEligibleSourceWarehouses(warehouses, currentUser);
  const eligibleIndependentSourceWarehouses = getIndependentWarehouses(eligibleSourceWarehouses);
  const eligibleSourceStores = getEligibleSourceStores(stores, currentUser);

  // Dynamic endpoint resolution for Add Transfer modal
  const fromResolved = resolveEndpointWarehouse({
    locationType: fromLocationType,
    warehouseId: fromWarehouseId,
    storeId: fromStoreId,
    warehouses: eligibleSourceWarehouses,
    stores: eligibleSourceStores,
  });

  const toResolved = resolveEndpointWarehouse({
    locationType: toLocationType,
    warehouseId: toWarehouseId,
    storeId: toStoreId,
    warehouses: activeWarehouses,
    stores: activeStores,
  });

  const endpointValidation = validateTransferEndpoints(
    fromResolved,
    toResolved,
    activeWarehouses
  );

  const resolvedSourceWarehouseId = fromResolved.warehouseId;

  const transferableProducts = getTransferableProducts(
    products,
    resolvedSourceWarehouseId,
    productQuery
  );

  const activeProduct =
    transferableProducts.find((p) => p.id === selectedProdId) || null;
  const activeSourceStock = getAvailableSellableStockAtWarehouse(
    activeProduct,
    resolvedSourceWarehouseId
  );

  // Filter label helper for PDF export
  const resolveFilterLabel = (val) => {
    if (!val || val === "ALL") return "ALL";
    if (val.startsWith("ST:")) {
      const s = stores.find((item) => item.id === val.slice(3));
      return s ? `${s.name} (Store)` : val.slice(3);
    }
    if (val.startsWith("WH:")) {
      const w = warehouses.find((item) => item.id === val.slice(3));
      return w ? `${w.name} (Warehouse)` : val.slice(3);
    }
    const w = warehouses.find((item) => item.id === val);
    return w ? `${w.name} (Warehouse)` : val;
  };

  const filteredData = (() => {
    const now = Date.now();
    const list = dataSource.filter((item) => {
      const q = searchTerm.trim().toLowerCase();
      if (q) {
        const matchesItems = (item.items || []).some(
          (i) =>
            (i.productName || "").toLowerCase().includes(q) ||
            (i.productSku || "").toLowerCase().includes(q) ||
            (i.productArticleCode || "").toLowerCase().includes(q)
        );
        const matches =
          (item.refNumber || "").toLowerCase().includes(q) ||
          (item.fromLocationLabel || "").toLowerCase().includes(q) ||
          (item.toLocationLabel || "").toLowerCase().includes(q) ||
          (item.fromWarehouse || "").toLowerCase().includes(q) ||
          (item.toWarehouse || "").toLowerCase().includes(q) ||
          (item.notes || "").toLowerCase().includes(q) ||
          matchesItems;
        if (!matches) return false;
      }

      if (!matchesLocationFilter(item, fromFilter, "from")) return false;
      if (!matchesLocationFilter(item, toFilter, "to")) return false;

      if (dateFilter === "LAST_7_DAYS") {
        if (now - (item.sortMs || new Date(item.createdAt || 0).getTime()) > 7 * 24 * 60 * 60 * 1000) return false;
      } else if (dateFilter === "LAST_30_DAYS") {
        if (now - (item.sortMs || new Date(item.createdAt || 0).getTime()) > 30 * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });

    if (dateFilter === "OLDEST") {
      return [...list].sort(
        (a, b) => (a.sortMs || 0) - (b.sortMs || 0)
      );
    }
    return [...list].sort(
      (a, b) => (b.sortMs || 0) - (a.sortMs || 0)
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
        fromWarehouse: resolveFilterLabel(fromFilter),
        toWarehouse: resolveFilterLabel(toFilter),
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
    // Preserve Warehouse to Warehouse as default transfer type
    setFromLocationType("WAREHOUSE");
    setToLocationType("WAREHOUSE");
    const defaultFromWh = eligibleIndependentSourceWarehouses[0]?.id || "";
    const defaultToWh =
      independentActiveWarehouses.find((w) => w.id !== defaultFromWh)?.id || "";
    setFromWarehouseId(defaultFromWh);
    setFromStoreId("");
    setToWarehouseId(defaultToWh);
    setToStoreId("");
    setShippingCharge(0);
    setNotes("");
    setProductQuery("");
    setSelectedProdId("");
    setLineQty(1);
    setTransferLines([]);
    setBulkOpen(false);
    setBulkSelection({});
    setAddModalOpen(true);
  };

  const handleConfigureStoreInventory = async (targetStoreId) => {
    if (!targetStoreId || configuringStoreId) return;
    setConfiguringStoreId(targetStoreId);
    setAddError("");
    try {
      const res = await apiClient.post(`/catalog/stores/${targetStoreId}/configure-inventory`);
      showNotice(
        "success",
        res.data?.message || "Dedicated store inventory location configured successfully."
      );
      await fetchData({ silent: true });
    } catch (err) {
      setAddError(extractApiError(err, "Failed to configure store inventory location."));
    } finally {
      setConfiguringStoreId(null);
    }
  };

  const handleCloseAddModal = () => {
    if (addSubmitting) return;
    if (transferLines.length > 0) {
      const confirmed = window.confirm(
        "You have unsaved transfer items. Discard them and close this modal?"
      );
      if (!confirmed) return;
    }
    setAddModalOpen(false);
    setAddError("");
    setBulkOpen(false);
    setBulkSelection({});
  };

  const resetSourceDependentLines = () => {
    setTransferLines([]);
    setSelectedProdId("");
    setBulkSelection({});
    setAddError("");
  };

  const handleAddLine = () => {
    setAddError("");
    if (!resolvedSourceWarehouseId) {
      setAddError("Select a valid source location with an active inventory warehouse first.");
      return;
    }
    if (!activeProduct) {
      setAddError("Select a product with available stock to add.");
      return;
    }
    const qty = Number(lineQty);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
      setAddError("Transfer quantity must be a positive whole number.");
      return;
    }
    if (transferLines.some((l) => l.productId === activeProduct.id)) {
      setAddError("This product is already in the transfer list.");
      return;
    }
    if (qty > activeSourceStock) {
      setAddError(
        `Insufficient available sellable stock at source (available: ${activeSourceStock}, requested: ${qty}).`
      );
      return;
    }

    const internalVariantId = activeProduct.variants?.[0]?.id || null;
    setTransferLines((prev) => [
      ...prev,
      {
        key: activeProduct.id,
        productId: activeProduct.id,
        productName: activeProduct.name,
        productSku: activeProduct.sku || "",
        articleCode: activeProduct.articleCode || "—",
        variantId: internalVariantId,
        quantity: qty,
        unitCost: Number(activeProduct.costPrice || 0),
        availableInSource: activeSourceStock,
      },
    ]);
    setSelectedProdId("");
    setLineQty(1);
  };

  const handleToggleBulkProduct = (prod, checked) => {
    setBulkSelection((prev) => {
      const next = { ...prev };
      if (checked) {
        next[prod.id] = prev[prod.id] || 1;
      } else {
        delete next[prod.id];
      }
      return next;
    });
  };

  const handleBulkQtyChange = (prodId, val) => {
    setBulkSelection((prev) => ({ ...prev, [prodId]: val }));
  };

  const handleApplyBulkAdd = () => {
    setAddError("");
    const entries = Object.entries(bulkSelection);
    if (entries.length === 0) {
      setAddError("Select at least one product to bulk add.");
      return;
    }
    const newLines = [];
    for (const [prodId, rawQty] of entries) {
      if (transferLines.some((l) => l.productId === prodId)) continue;
      const prod = transferableProducts.find((p) => p.id === prodId);
      if (!prod) continue;
      const avail = getAvailableSellableStockAtWarehouse(prod, resolvedSourceWarehouseId);
      const qty = Number(rawQty);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
        setAddError(`Enter a valid positive whole quantity for "${prod.name}".`);
        return;
      }
      if (qty > avail) {
        setAddError(
          `Quantity for "${prod.name}" (${qty}) exceeds available sellable stock (${avail}).`
        );
        return;
      }
      newLines.push({
        key: prod.id,
        productId: prod.id,
        productName: prod.name,
        productSku: prod.sku || "",
        articleCode: prod.articleCode || "—",
        variantId: prod.variants?.[0]?.id || null,
        quantity: qty,
        unitCost: Number(prod.costPrice || 0),
        availableInSource: avail,
      });
    }
    if (newLines.length === 0) {
      setAddError("All selected products are already in the transfer list.");
      return;
    }
    setTransferLines((prev) => [...prev, ...newLines]);
    setBulkSelection({});
    setBulkOpen(false);
  };

  const handleRemoveLine = (key) => {
    setTransferLines((prev) => prev.filter((l) => l.key !== key));
  };

  const submitTransfer = async (mode) => {
    if (addSubmittingRef.current || addSubmitting) return;

    if (!endpointValidation.valid) {
      setAddError(endpointValidation.error);
      return;
    }
    if (transferLines.length === 0) {
      setAddError("Add at least one product line item to transfer.");
      return;
    }

    addSubmittingRef.current = true;
    setAddSubmitMode(mode);
    setAddSubmitting(true);
    setAddError("");
    try {
      const payload = {
        fromLocationType,
        fromWarehouseId: fromResolved.warehouseId,
        ...(fromLocationType === "STORE" ? { fromStoreId } : {}),
        toLocationType,
        toWarehouseId: toResolved.warehouseId,
        ...(toLocationType === "STORE" ? { toStoreId } : {}),
        shippingCharge: Number(shippingCharge) || 0,
        notes: notes.trim() || undefined,
        items: transferLines.map((l) => ({
          productId: l.productId,
          ...(l.variantId ? { variantId: l.variantId } : {}),
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      };

      const endpoint =
        mode === "DRAFT"
          ? "/inventory/transfers/draft"
          : "/inventory/transfers/dispatch-new";

      await apiClient.post(endpoint, payload);
      setAddModalOpen(false);
      setTransferLines([]);
      showNotice(
        "success",
        mode === "DRAFT"
          ? "Draft stock transfer saved (no inventory deducted until dispatched)."
          : "Stock transfer dispatched into In-Transit. Destination stock will update after Stock Receiving."
      );
      await fetchData({ silent: true });
    } catch (err) {
      setAddError(extractApiError(err, "Failed to save stock transfer."));
    } finally {
      addSubmittingRef.current = false;
      setAddSubmitting(false);
    }
  };

  const handleCreateTransfer = (e) => {
    e.preventDefault();
    submitTransfer("DISPATCH");
  };

  const handleDispatchDraft = async (record) => {
    if (dispatchingId) return;
    setDispatchingId(record.id);
    try {
      await apiClient.post(`/inventory/transfers/${record.id}/dispatch`);
      showNotice(
        "success",
        `Transfer ${record.refNumber} dispatched into In-Transit stock.`
      );
      await fetchData({ silent: true });
    } catch (err) {
      showNotice("danger", extractApiError(err, "Failed to dispatch draft transfer."));
    } finally {
      setDispatchingId(null);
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
      title: "From Location",
      dataIndex: "fromLocationLabel",
      sorter: (a, b) => a.fromLocationLabel.localeCompare(b.fromLocationLabel),
      render: (_, record) => <span>{record.fromLocationLabel}</span>,
    },
    {
      title: "To Location",
      dataIndex: "toLocationLabel",
      sorter: (a, b) => a.toLocationLabel.localeCompare(b.toLocationLabel),
      render: (_, record) => <span>{record.toLocationLabel}</span>,
    },
    {
      title: "Products",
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
      title: "Date & Time",
      dataIndex: "dateTimeDisplay",
      sorter: (a, b) => (a.sortMs || 0) - (b.sortMs || 0),
      render: (_, record) => (
        <div className="lh-sm">
          <div>{record.date}</div>
          {record.time && (
            <div className="small text-muted">{record.time}</div>
          )}
          {record.dateTimeLabel && (
            <div className="small text-muted" style={{ fontSize: "0.72rem" }}>
              {record.dateTimeLabel}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (status, record) => {
        const isReversal = (record.refNumber || "").startsWith("REV-TRF-");
        const cls = isReversal
          ? "bg-info"
          : TRANSFER_STATUS_BADGE[status] || "bg-success";
        return (
          <span className={`badge ${cls} fw-medium fs-10`}>
            {isReversal ? "Reversal" : String(status || "COMPLETED").replace(/_/g, " ")}
          </span>
        );
      },
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      render: (_, record) => {
        const isDraft = record.status === "DRAFT";
        const isReceivable = [
          "DISPATCHED",
          "IN_TRANSIT",
          "PARTIALLY_RECEIVED",
          "RECEIVING_DISCREPANCY",
        ].includes(record.status);
        const canReverse =
          canDeleteOperationalRecords(currentUser) &&
          record.status !== "REVERSED" &&
          record.status !== "CANCELLED" &&
          !isReceivable &&
          !isDraft &&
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
              {isDraft && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-primary py-0 px-2"
                  title="Dispatch Draft into In-Transit"
                  disabled={dispatchingId === record.id}
                  onClick={() => handleDispatchDraft(record)}
                >
                  {dispatchingId === record.id ? "..." : "Dispatch"}
                </button>
              )}
              {isReceivable && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-success py-0 px-2"
                  title="Receive In-Transit Stock"
                  onClick={() => navigate(`/stock-receiving?transferId=${record.id}`)}
                >
                  Receive
                </button>
              )}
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
                    : isReceivable
                      ? "Receive or resolve in-transit shipment in Stock Receiving"
                      : "Not reversible in current status"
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
                <h6>Transfer real inventory safely between warehouses and stores</h6>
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
                    placeholder="Search ref #, location, article code, SKU..."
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
                  style={{ width: "auto", minWidth: 165 }}
                  value={fromFilter}
                  onChange={(e) => setFromFilter(e.target.value)}
                  aria-label="Filter by From Location"
                >
                  <option value="ALL">From Location: All</option>
                  {independentActiveWarehouses.length > 0 && (
                    <optgroup label="Warehouses">
                      {independentActiveWarehouses.map((w) => (
                        <option key={`wh-${w.id}`} value={`WH:${w.id}`}>
                          {w.name} (Warehouse)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {stores.length > 0 && (
                    <optgroup label="Stores">
                      {stores.map((s) => (
                        <option key={`st-${s.id}`} value={`ST:${s.id}`}>
                          {s.name} (Store)
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 165 }}
                  value={toFilter}
                  onChange={(e) => setToFilter(e.target.value)}
                  aria-label="Filter by To Location"
                >
                  <option value="ALL">To Location: All</option>
                  {independentActiveWarehouses.length > 0 && (
                    <optgroup label="Warehouses">
                      {independentActiveWarehouses.map((w) => (
                        <option key={`wh-${w.id}`} value={`WH:${w.id}`}>
                          {w.name} (Warehouse)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {stores.length > 0 && (
                    <optgroup label="Stores">
                      {stores.map((s) => (
                        <option key={`st-${s.id}`} value={`ST:${s.id}`}>
                          {s.name} (Store)
                        </option>
                      ))}
                    </optgroup>
                  )}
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
                  <Table
                    props={`${fromFilter}|${toFilter}|${dateFilter}|${searchTerm.trim()}`}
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

      {/* Add New Stock Transfer Modal */}
      {addModalOpen && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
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
                  onClick={handleCloseAddModal}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleCreateTransfer}>
                <div className="modal-body" style={{ maxHeight: "72dvh", overflowY: "auto" }}>
                  {addError && <div className="alert alert-danger py-2">{addError}</div>}

                  {activeWarehouses.length < 2 && (
                    <div className="alert alert-warning small">
                      At least <strong>two distinct active inventory locations</strong> are
                      required to perform a stock transfer. Please ensure at least two active
                      warehouses are configured.
                    </div>
                  )}

                  {/* Source & Destination Dynamic Location Selection */}
                  <div className="row g-3 mb-3">
                    {/* Source Column */}
                    <div className="col-md-6">
                      <div className="border rounded p-3 h-100 bg-light-subtle">
                        <div className="mb-2">
                          <label className="form-label fw-semibold small mb-1">
                            From Location Type <span className="text-danger">*</span>
                          </label>
                          <select
                            className="form-select form-select-sm"
                            aria-label="From Location Type"
                            value={fromLocationType}
                            onChange={(e) => {
                              const nextType = e.target.value;
                              setFromLocationType(nextType);
                              setFromWarehouseId("");
                              setFromStoreId("");
                              resetSourceDependentLines();
                            }}
                          >
                            <option value="WAREHOUSE">Warehouse</option>
                            <option value="STORE">Store</option>
                          </select>
                        </div>

                        {fromLocationType === "WAREHOUSE" ? (
                          <div>
                            <label className="form-label small mb-1">
                              From Warehouse <span className="text-danger">*</span>
                            </label>
                            <select
                              className="form-select form-select-sm"
                              aria-label="From Warehouse"
                              value={fromWarehouseId}
                              onChange={(e) => {
                                setFromWarehouseId(e.target.value);
                                resetSourceDependentLines();
                              }}
                              required
                            >
                              <option value="">Select Source Warehouse</option>
                              {eligibleIndependentSourceWarehouses.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name} ({w.code})
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <label className="form-label small mb-1">
                              From Store <span className="text-danger">*</span>
                            </label>
                            <select
                              className="form-select form-select-sm"
                              aria-label="From Store"
                              value={fromStoreId}
                              onChange={(e) => {
                                setFromStoreId(e.target.value);
                                setFromWarehouseId("");
                                resetSourceDependentLines();
                              }}
                              required
                            >
                              <option value="">Select Source Store</option>
                              {eligibleSourceStores.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.code})
                                </option>
                              ))}
                            </select>

                            {fromResolved.status === "RESOLVED" && fromResolved.warehouse && (
                              <div className="small text-muted mt-1">
                                Inventory warehouse:{" "}
                                <strong>
                                  {fromResolved.warehouse.name} ({fromResolved.warehouse.code})
                                </strong>
                              </div>
                            )}

                            {fromResolved.linkedWarehouses.length > 1 && (
                              <div className="mt-2">
                                <label className="form-label small mb-1">
                                  Source Warehouse (for Store) <span className="text-danger">*</span>
                                </label>
                                <select
                                  className="form-select form-select-sm"
                                  aria-label="Source Store Warehouse"
                                  value={fromWarehouseId}
                                  onChange={(e) => {
                                    setFromWarehouseId(e.target.value);
                                    resetSourceDependentLines();
                                  }}
                                  required
                                >
                                  <option value="">Select Store Warehouse</option>
                                  {fromResolved.linkedWarehouses.map((w) => (
                                    <option key={w.id} value={w.id}>
                                      {w.name} ({w.code})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {fromResolved.status === "NO_LINKED_WAREHOUSE" && (
                              <div className="alert alert-warning py-1 px-2 small mt-2 mb-0">
                                <div>{fromResolved.error}</div>
                                {fromStoreId && !isInventoryUser(currentUser) ? (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-dark mt-1 py-0 px-2"
                                    disabled={configuringStoreId === fromStoreId}
                                    onClick={() => handleConfigureStoreInventory(fromStoreId)}
                                  >
                                    {configuringStoreId === fromStoreId
                                      ? "Configuring..."
                                      : "Configure Store Inventory"}
                                  </button>
                                ) : fromStoreId ? (
                                  <div className="mt-1 text-muted">
                                    Please ask an authorized administrator to configure this store&apos;s inventory location.
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Destination Column */}
                    <div className="col-md-6">
                      <div className="border rounded p-3 h-100 bg-light-subtle">
                        <div className="mb-2">
                          <label className="form-label fw-semibold small mb-1">
                            To Location Type <span className="text-danger">*</span>
                          </label>
                          <select
                            className="form-select form-select-sm"
                            aria-label="To Location Type"
                            value={toLocationType}
                            onChange={(e) => {
                              const nextType = e.target.value;
                              setToLocationType(nextType);
                              setToWarehouseId("");
                              setToStoreId("");
                              setAddError("");
                            }}
                          >
                            <option value="WAREHOUSE">Warehouse</option>
                            <option value="STORE">Store</option>
                          </select>
                        </div>

                        {toLocationType === "WAREHOUSE" ? (
                          <div>
                            <label className="form-label small mb-1">
                              To Warehouse <span className="text-danger">*</span>
                            </label>
                            <select
                              className="form-select form-select-sm"
                              aria-label="To Warehouse"
                              value={toWarehouseId}
                              onChange={(e) => {
                                setToWarehouseId(e.target.value);
                                setAddError("");
                              }}
                              required
                            >
                              <option value="">Select Destination Warehouse</option>
                              {independentActiveWarehouses.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name} ({w.code})
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <label className="form-label small mb-1">
                              To Store <span className="text-danger">*</span>
                            </label>
                            <select
                              className="form-select form-select-sm"
                              aria-label="To Store"
                              value={toStoreId}
                              onChange={(e) => {
                                setToStoreId(e.target.value);
                                setToWarehouseId("");
                                setAddError("");
                              }}
                              required
                            >
                              <option value="">Select Destination Store</option>
                              {activeStores.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.code})
                                </option>
                              ))}
                            </select>

                            {toResolved.status === "RESOLVED" && toResolved.warehouse && (
                              <div className="small text-muted mt-1">
                                Inventory warehouse:{" "}
                                <strong>
                                  {toResolved.warehouse.name} ({toResolved.warehouse.code})
                                </strong>
                              </div>
                            )}

                            {toResolved.linkedWarehouses.length > 1 && (
                              <div className="mt-2">
                                <label className="form-label small mb-1">
                                  Destination Warehouse (for Store){" "}
                                  <span className="text-danger">*</span>
                                </label>
                                <select
                                  className="form-select form-select-sm"
                                  aria-label="Destination Store Warehouse"
                                  value={toWarehouseId}
                                  onChange={(e) => {
                                    setToWarehouseId(e.target.value);
                                    setAddError("");
                                  }}
                                  required
                                >
                                  <option value="">Select Store Warehouse</option>
                                  {toResolved.linkedWarehouses.map((w) => (
                                    <option key={w.id} value={w.id}>
                                      {w.name} ({w.code})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {toResolved.status === "NO_LINKED_WAREHOUSE" && (
                              <div className="alert alert-warning py-1 px-2 small mt-2 mb-0">
                                <div>{toResolved.error}</div>
                                {toStoreId && !isInventoryUser(currentUser) ? (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-dark mt-1 py-0 px-2"
                                    disabled={configuringStoreId === toStoreId}
                                    onClick={() => handleConfigureStoreInventory(toStoreId)}
                                  >
                                    {configuringStoreId === toStoreId
                                      ? "Configuring..."
                                      : "Configure Store Inventory"}
                                  </button>
                                ) : toStoreId ? (
                                  <div className="mt-1 text-muted">
                                    Please ask an authorized administrator to configure this store&apos;s inventory location.
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {fromResolved.warehouseId &&
                    toResolved.warehouseId &&
                    fromResolved.warehouseId === toResolved.warehouseId && (
                      <div className="alert alert-danger py-2 small mb-3">
                        Source and destination resolve to the same underlying inventory
                        warehouse. Please select two distinct locations.
                      </div>
                    )}

                  {/* Product Picker (Available Sellable Stock Only, No Variants Column) */}
                  <div className="border rounded p-3 mb-3 bg-light">
                    <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                      <span className="fw-semibold small">Add Transfer Products</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        disabled={!resolvedSourceWarehouseId || transferableProducts.length === 0}
                        onClick={() => setBulkOpen((prev) => !prev)}
                      >
                        <i className="ti ti-list-check me-1" />
                        {bulkOpen ? "Hide Bulk Add" : "Bulk Add Products"}
                      </button>
                    </div>

                    <div className="row g-2 align-items-end">
                      <div className="col-md-4">
                        <label className="form-label small mb-1">
                          Search (Name / SKU / Article / Barcode)
                        </label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Search product, SKU, article code..."
                          value={productQuery}
                          onChange={(e) => setProductQuery(e.target.value)}
                          disabled={!resolvedSourceWarehouseId}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small mb-1">Product</label>
                        <select
                          className="form-select form-select-sm"
                          aria-label="Select product to transfer"
                          value={selectedProdId}
                          onChange={(e) => setSelectedProdId(e.target.value)}
                          disabled={!resolvedSourceWarehouseId}
                        >
                          <option value="">
                            {!resolvedSourceWarehouseId
                              ? "Select source location first"
                              : transferableProducts.length === 0
                                ? "No available stock at source"
                                : "Select Product"}
                          </option>
                          {transferableProducts.map((p) => {
                            const avail = getAvailableSellableStockAtWarehouse(
                              p,
                              resolvedSourceWarehouseId
                            );
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.articleCode || p.sku}) — Avail: {avail}{" "}
                                {p.unit || "Pcs"}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div className="col-md-2">
                        <label className="form-label small mb-1">Qty</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          max={activeSourceStock || undefined}
                          className="form-control form-control-sm"
                          value={lineQty}
                          onChange={(e) => setLineQty(e.target.value)}
                          disabled={!resolvedSourceWarehouseId}
                        />
                      </div>
                      <div className="col-md-2">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary w-100"
                          onClick={handleAddLine}
                          disabled={!resolvedSourceWarehouseId || !activeProduct}
                        >
                          Add Line
                        </button>
                      </div>
                    </div>

                    {activeProduct && resolvedSourceWarehouseId && (
                      <div className="small text-muted mt-2">
                        Available sellable stock (excluding reserved, damaged &amp; in-transit):{" "}
                        <strong>{activeSourceStock}</strong> {activeProduct.unit || "Pcs"}
                        {activeProduct.articleCode ? ` • Article: ${activeProduct.articleCode}` : ""}
                        {activeProduct.sku ? ` • SKU: ${activeProduct.sku}` : ""}
                      </div>
                    )}

                    {/* Bulk Add Products Panel */}
                    {bulkOpen && resolvedSourceWarehouseId && (
                      <div className="mt-3 pt-2 border-top">
                        <div
                          className="table-responsive bg-white border rounded"
                          style={{ maxHeight: 190 }}
                        >
                          <table className="table table-sm mb-0 align-middle small">
                            <thead className="table-light">
                              <tr>
                                <th style={{ width: 32 }} />
                                <th>Product</th>
                                <th>Article Code</th>
                                <th className="text-end">Available</th>
                                <th style={{ width: 90 }}>Qty</th>
                              </tr>
                            </thead>
                            <tbody>
                              {transferableProducts.map((p) => {
                                const avail = getAvailableSellableStockAtWarehouse(
                                  p,
                                  resolvedSourceWarehouseId
                                );
                                const alreadyAdded = transferLines.some(
                                  (l) => l.productId === p.id
                                );
                                const checked = Object.prototype.hasOwnProperty.call(
                                  bulkSelection,
                                  p.id
                                );
                                return (
                                  <tr key={p.id} className={alreadyAdded ? "table-light text-muted" : ""}>
                                    <td>
                                      <input
                                        type="checkbox"
                                        className="form-check-input"
                                        disabled={alreadyAdded}
                                        checked={checked}
                                        onChange={(e) =>
                                          handleToggleBulkProduct(p, e.target.checked)
                                        }
                                      />
                                    </td>
                                    <td>
                                      {p.name}{" "}
                                      <span className="text-muted">({p.sku || "—"})</span>
                                    </td>
                                    <td>{p.articleCode || "—"}</td>
                                    <td className="text-end fw-semibold">
                                      {avail} {p.unit || "Pcs"}
                                    </td>
                                    <td>
                                      <input
                                        type="number"
                                        min="1"
                                        max={avail}
                                        step="1"
                                        className="form-control form-control-sm"
                                        disabled={!checked || alreadyAdded}
                                        value={checked ? bulkSelection[p.id] : ""}
                                        onChange={(e) =>
                                          handleBulkQtyChange(p.id, e.target.value)
                                        }
                                      />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div className="d-flex justify-content-end mt-2">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={handleApplyBulkAdd}
                            disabled={Object.keys(bulkSelection).length === 0}
                          >
                            Add Selected Products ({Object.keys(bulkSelection).length})
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Transfer Lines Table — Product | Article Code | Qty | Action */}
                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered mb-0">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Article Code</th>
                          <th className="text-end">Qty</th>
                          <th className="text-center" style={{ width: 70 }}>
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {transferLines.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="text-center text-muted py-3">
                              No items added yet. Select a product and click &ldquo;Add Line&rdquo;
                              or use &ldquo;Bulk Add Products&rdquo;.
                            </td>
                          </tr>
                        ) : (
                          transferLines.map((l) => (
                            <tr key={l.key}>
                              <td>
                                {l.productName}{" "}
                                <span className="text-muted small">({l.productSku})</span>
                              </td>
                              <td>{l.articleCode}</td>
                              <td className="text-end fw-semibold">{l.quantity}</td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm text-danger p-0"
                                  title="Remove item"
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
                      <label className="form-label">Shipping Charge (Rs)</label>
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
                    onClick={handleCloseAddModal}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    disabled={
                      addSubmitting ||
                      !endpointValidation.valid ||
                      transferLines.length === 0
                    }
                    onClick={() => submitTransfer("DRAFT")}
                  >
                    {addSubmitting && addSubmitMode === "DRAFT"
                      ? "Saving Draft..."
                      : "Save as Draft"}
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={
                      addSubmitting ||
                      !endpointValidation.valid ||
                      transferLines.length === 0
                    }
                  >
                    {addSubmitting && addSubmitMode === "DISPATCH"
                      ? "Dispatching..."
                      : "Confirm Transfer"}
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
                    <strong>From:</strong> {viewTarget.fromLocationLabel}
                  </div>
                  <div className="col-md-4">
                    <strong>To:</strong> {viewTarget.toLocationLabel}
                  </div>
                  <div className="col-md-4">
                    <strong>Date &amp; Time:</strong> {viewTarget.dateTimeDisplay}
                  </div>
                  <div className="col-md-4">
                    <strong>Status:</strong> {String(viewTarget.status || "").replace(/_/g, " ")}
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
                        <th>Article Code</th>
                        <th>SKU</th>
                        <th className="text-end">Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewTarget.items || []).map((item, idx) => (
                        <tr key={item.id || idx}>
                          <td>{item.productName}</td>
                          <td>{item.productArticleCode || "—"}</td>
                          <td>{item.productSku || "—"}</td>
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
                      : `Reversing it will move ${reverseTarget.totalQuantity} Pcs back from ${reverseTarget.toLocationLabel} to ${reverseTarget.fromLocationLabel} in a single transaction if destination stock is available.`}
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
