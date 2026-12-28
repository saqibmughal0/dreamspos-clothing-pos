import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { Download } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../core/apiClient";
import { extractApiError, fetchBusinessSettings } from "../../core/utils/businessSettings";
import {
  getStockTransferPricingLabel,
  normalizeStockTransferPricingConfig,
  resolveProductTransferPriceClient,
  roundMoney2,
} from "../../core/utils/stockTransferPricing";
import StockTransferSlipModal from "./StockTransferSlipModal";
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
  canManageDraftTransfer,
  formatDateFilterLabel,
  formatDateKeyDDMMYYYY,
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
  matchesTransferDateFilter,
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
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateRangeError, setDateRangeError] = useState("");
  const [fromFilter, setFromFilter] = useState("ALL");
  const [toFilter, setToFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("NEWEST");

  const isDateFilterActive = Boolean(fromDate || toDate);

  const dateFilterLabel =
    fromDate && toDate
      ? fromDate === toDate
        ? `${formatDateKeyDDMMYYYY(fromDate)}`
        : `${formatDateKeyDDMMYYYY(fromDate)} to ${formatDateKeyDDMMYYYY(toDate)}`
      : fromDate
        ? `From ${formatDateKeyDDMMYYYY(fromDate)}`
        : toDate
          ? `Up to ${formatDateKeyDDMMYYYY(toDate)}`
          : "All Dates";

  const handleClearDateFilter = () => {
    setFromDate("");
    setToDate("");
    setDateRangeError("");
  };

  // Add / Edit Stock Transfer Modal (4 transfer combinations: WH↔WH, WH↔Store, Store↔WH, Store↔Store)
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingTransfer, setEditingTransfer] = useState(null);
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

  // Dispatch Draft Action & Draft Price-Change Review Modal
  const [dispatchingId, setDispatchingId] = useState(null);
  const [priceReviewTarget, setPriceReviewTarget] = useState(null);
  const [confirmingPriceReview, setConfirmingPriceReview] = useState(false);

  // Delete Draft Confirmation Modal
  const [deleteDraftTarget, setDeleteDraftTarget] = useState(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [deleteDraftError, setDeleteDraftError] = useState("");
  const deletingDraftRef = useRef(false);

  // Import Transfer Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRows, setImportRows] = useState([]);
  const [importFileName, setImportFileName] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState(null);

  // Stock Transfer Slip Preview Modal
  const [viewTarget, setViewTarget] = useState(null);
  const [businessSettings, setBusinessSettings] = useState(null);

  const transferPricingConfig = normalizeStockTransferPricingConfig(
    businessSettings?.stockTransferPricing
  );
  const transferPricingLabel = getStockTransferPricingLabel(
    transferPricingConfig.defaultPricingCategory
  );

  useEffect(() => {
    let active = true;
    fetchBusinessSettings({ forceRefresh: true })
      .then((settings) => {
        if (active && settings) {
          setBusinessSettings(settings);
        }
      })
      .catch(() => {
        // Non-blocking: slip falls back to official M. Bilal Collections defaults
      });
    return () => {
      active = false;
    };
  }, []);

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

  const buildTransferQueryParams = useCallback(
    ({ exportAll = false } = {}) => {
      const params = { limit: exportAll ? 5000 : 500, sortBy };
      if (exportAll) params.exportAll = "true";
      if (fromDate) params.fromDate = fromDate;
      if (toDate) params.toDate = toDate;
      if (searchTerm.trim()) params.search = searchTerm.trim();
      if (fromFilter && fromFilter !== "ALL") {
        if (fromFilter.startsWith("ST:")) params.fromStoreId = fromFilter.slice(3);
        else if (fromFilter.startsWith("WH:")) params.fromWarehouseId = fromFilter.slice(3);
      }
      if (toFilter && toFilter !== "ALL") {
        if (toFilter.startsWith("ST:")) params.toStoreId = toFilter.slice(3);
        else if (toFilter.startsWith("WH:")) params.toWarehouseId = toFilter.slice(3);
      }
      return params;
    },
    [fromDate, toDate, searchTerm, fromFilter, toFilter, sortBy]
  );

  const fetchData = useCallback(async ({ silent = false } = {}) => {
    if (fromDate && toDate && fromDate > toDate) {
      setDateRangeError("From Date cannot be later than To Date.");
      return;
    }
    setDateRangeError("");
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const transferParams = buildTransferQueryParams({ exportAll: false });
      const [trfRes, whRes, storeRes, valRes, freshSettings] = await Promise.all([
        apiClient.get("/inventory/transfers", { params: transferParams }),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/inventory/valuation").catch(() => ({ data: { data: { items: [] } } })),
        fetchBusinessSettings({ forceRefresh: true }).catch(() => null),
      ]);
      if (freshSettings) {
        setBusinessSettings(freshSettings);
      }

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
            pricingBasis: t.pricingBasis || null,
            pricingBasisLabel:
              t.pricingBasisLabel || getStockTransferPricingLabel(t.pricingBasis) || null,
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

      if (fromDate || toDate) {
        if (!matchesTransferDateFilter(item, { preset: "CUSTOM_RANGE", startDate: fromDate, endDate: toDate })) {
          return false;
        }
      }
      if (!matchesLocationFilter(item, fromFilter, "from")) return false;
      if (!matchesLocationFilter(item, toFilter, "to")) return false;
      return true;
    });

    if (sortBy === "OLDEST") {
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

  const fetchAllTransfersForExport = async () => {
    if (fromDate && toDate && fromDate > toDate) {
      throw new Error("From Date cannot be later than To Date.");
    }
    const res = await apiClient.get("/inventory/transfers", {
      params: buildTransferQueryParams({ exportAll: true }),
    });
    const rawItems = res.data?.data?.items || [];
    const mapped = rawItems.map((t) => {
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
        refNumber: t.transferNumber,
        transferNumber: t.transferNumber,
        fromLocationLabel: fromLabel,
        toLocationLabel: toLabel,
        fromWarehouse: fromLabel,
        toWarehouse: toLabel,
        noOfProducts: t.itemCount,
        totalQuantity: t.totalQuantity,
        status: t.status || "COMPLETED",
        createdByName: t.createdBy?.name || "System",
        notes: t.notes || "",
        dateTimeDisplay: tsInfo.displayWithLabel || tsInfo.combined,
        date: tsInfo.dateOnly,
        sortMs: tsInfo.sortMs,
      };
    });
    return sortBy === "OLDEST"
      ? mapped.sort((a, b) => (a.sortMs || 0) - (b.sortMs || 0))
      : mapped.sort((a, b) => (b.sortMs || 0) - (a.sortMs || 0));
  };

  const handleExportPdf = async () => {
    try {
      const rows = await fetchAllTransfersForExport();
      if (rows.length === 0) {
        showNotice("warning", "No matching stock transfers available to export to PDF.");
        return;
      }
      exportStockTransfersToPdf(rows, {
        search: searchTerm.trim(),
        fromWarehouse: resolveFilterLabel(fromFilter),
        toWarehouse: resolveFilterLabel(toFilter),
        range: isDateFilterActive ? dateFilterLabel : "All Dates",
      });
      showNotice("success", `Exported ${rows.length} stock transfer(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.response?.data?.message || err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = async () => {
    try {
      const rows = await fetchAllTransfersForExport();
      if (rows.length === 0) {
        showNotice("warning", "No matching stock transfers available to export to Excel.");
        return;
      }
      exportStockTransfersToExcel(rows, { fromDate, toDate });
      showNotice(
        "success",
        `Exported ${rows.length} stock transfer(s) to Excel (.xlsx).`
      );
    } catch (err) {
      showNotice("danger", err?.response?.data?.message || err?.message || "Failed to generate Excel export.");
    }
  };

  const openAddModal = () => {
    setAddError("");
    setEditingTransfer(null);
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

  const openEditDraftModal = (record) => {
    if (!record || record.status !== "DRAFT") return;
    setAddError("");
    setEditingTransfer(record);
    const nextFromType = record.fromLocationType === "STORE" ? "STORE" : "WAREHOUSE";
    const nextToType = record.toLocationType === "STORE" ? "STORE" : "WAREHOUSE";
    setFromLocationType(nextFromType);
    setToLocationType(nextToType);
    setFromWarehouseId(record.fromWarehouseId || "");
    setFromStoreId(nextFromType === "STORE" ? record.fromStoreId || "" : "");
    setToWarehouseId(record.toWarehouseId || "");
    setToStoreId(nextToType === "STORE" ? record.toStoreId || "" : "");
    setShippingCharge(Number(record.shippingCharge || 0));
    setNotes(record.notes || "");
    setProductQuery("");
    setSelectedProdId("");
    setLineQty(1);
    setBulkOpen(false);
    setBulkSelection({});

    const mappedLines = (record.items || []).map((item) => {
      const matchedProd = products.find((p) => p.id === item.productId) || null;
      const avail = matchedProd
        ? getAvailableSellableStockAtWarehouse(matchedProd, record.fromWarehouseId)
        : null;
      let resolvedPrice =
        item.unitPrice !== undefined && item.unitPrice !== null
          ? Number(item.unitPrice)
          : matchedProd?.sellingPrice !== undefined && matchedProd?.sellingPrice !== null
            ? Number(matchedProd.sellingPrice)
            : null;
      let priceError = null;
      if (transferPricingConfig.enabled && matchedProd) {
        const pr = resolveProductTransferPriceClient(matchedProd, transferPricingConfig);
        if (pr.valid) {
          resolvedPrice = pr.unitPrice;
        } else {
          resolvedPrice = null;
          priceError = pr.error;
        }
      }
      return {
        key: item.productId,
        productId: item.productId,
        productName: item.productName || matchedProd?.name || "—",
        productSku: item.productSku || matchedProd?.sku || "",
        articleCode: item.productArticleCode || matchedProd?.articleCode || item.productSku || "—",
        variantId: item.variantId || null,
        quantity: Number(item.quantity || 1),
        unitCost: Number(item.unitCost ?? matchedProd?.costPrice ?? 0),
        unitPrice: resolvedPrice,
        priceError,
        availableInSource: avail,
      };
    });
    setTransferLines(mappedLines);
    const missingLineErrors = mappedLines.filter((l) => l.priceError).map((l) => l.priceError);
    if (missingLineErrors.length > 0) {
      setAddError(missingLineErrors.join(" "));
    }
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
    if (!editingTransfer && transferLines.length > 0) {
      const confirmed = window.confirm(
        "You have unsaved transfer items. Discard them and close this modal?"
      );
      if (!confirmed) return;
    }
    setAddModalOpen(false);
    setEditingTransfer(null);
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
    const priceRes = resolveProductTransferPriceClient(activeProduct, transferPricingConfig);
    if (!priceRes.valid) {
      setAddError(priceRes.error);
      return;
    }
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
        unitPrice: priceRes.unitPrice,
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
    const missingPriceProducts = [];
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
      const priceRes = resolveProductTransferPriceClient(prod, transferPricingConfig);
      if (!priceRes.valid) {
        missingPriceProducts.push(priceRes.error);
        continue;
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
        unitPrice: priceRes.unitPrice,
        availableInSource: avail,
      });
    }
    if (missingPriceProducts.length > 0) {
      setAddError(missingPriceProducts.join(" "));
      return;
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

  const handleUpdateLineQty = (key, rawVal) => {
    setAddError("");
    setTransferLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, quantity: rawVal } : l))
    );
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

    const normalizedItems = [];
    const missingPriceErrors = [];
    for (const l of transferLines) {
      const qty = Number(l.quantity);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
        setAddError(
          `Transfer quantity for "${l.articleCode || l.productName}" must be a positive whole number.`
        );
        return;
      }
      const matchedProd = products.find((p) => p.id === l.productId);
      const currentAvail = matchedProd
        ? getAvailableSellableStockAtWarehouse(matchedProd, fromResolved.warehouseId)
        : l.availableInSource;
      if (
        currentAvail !== null &&
        currentAvail !== undefined &&
        Number.isFinite(Number(currentAvail)) &&
        qty > Number(currentAvail)
      ) {
        setAddError(
          `Insufficient available sellable stock for "${l.articleCode || l.productName}" at source (available: ${currentAvail}, requested: ${qty}).`
        );
        return;
      }
      let effectiveUnitPrice = l.unitPrice;
      if (transferPricingConfig.enabled && matchedProd) {
        const priceRes = resolveProductTransferPriceClient(matchedProd, transferPricingConfig);
        if (!priceRes.valid) {
          missingPriceErrors.push(priceRes.error);
          continue;
        }
        effectiveUnitPrice = priceRes.unitPrice;
      }
      normalizedItems.push({
        productId: l.productId,
        ...(l.variantId ? { variantId: l.variantId } : {}),
        quantity: qty,
        unitCost: l.unitCost,
        ...(!transferPricingConfig.enabled &&
        effectiveUnitPrice !== undefined &&
        effectiveUnitPrice !== null
          ? { unitPrice: effectiveUnitPrice }
          : {}),
      });
    }
    if (missingPriceErrors.length > 0) {
      setAddError(missingPriceErrors.join(" "));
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
        items: normalizedItems,
      };

      if (editingTransfer) {
        await apiClient.put(`/inventory/transfers/${editingTransfer.id}`, payload);
        setAddModalOpen(false);
        setEditingTransfer(null);
        setTransferLines([]);
        showNotice("success", "Draft stock transfer updated successfully.");
        await fetchData({ silent: true });
      } else {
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
            ? "Stock transfer saved as draft successfully."
            : "Stock transfer dispatched into In-Transit. Destination stock will update after Stock Receiving."
        );
        await fetchData({ silent: true });
      }
    } catch (err) {
      setAddError(
        extractApiError(
          err,
          editingTransfer
            ? "Failed to update draft stock transfer."
            : "Failed to save stock transfer."
        )
      );
      if (editingTransfer && err?.response?.status === 409) {
        await fetchData({ silent: true });
      }
    } finally {
      addSubmittingRef.current = false;
      setAddSubmitting(false);
    }
  };

  const handleCreateTransfer = (e) => {
    e.preventDefault();
    if (addSubmittingRef.current || addSubmitting) return;
    submitTransfer(editingTransfer ? "UPDATE_DRAFT" : "DRAFT");
  };

  const handleTransferFormKeyDown = (e) => {
    if (e.key !== "Enter") return;

    // Prevent duplicate draft creation from held or rapid repeated Enter presses
    if (e.repeat || addSubmittingRef.current || addSubmitting) {
      e.preventDefault();
      return;
    }

    const target = e.target;
    const tagName = String(target?.tagName || "").toUpperCase();

    // Allow Enter inside textarea for new lines
    if (tagName === "TEXTAREA") return;

    // Allow native Enter behavior on buttons (explicit activation) and dropdowns/comboboxes
    if (
      tagName === "BUTTON" ||
      tagName === "SELECT" ||
      target?.getAttribute?.("aria-expanded") === "true" ||
      target?.getAttribute?.("role") === "combobox" ||
      target?.getAttribute?.("role") === "listbox" ||
      target?.closest?.('[role="listbox"], [aria-expanded="true"]')
    ) {
      return;
    }

    // Do not submit the transfer when pressing Enter inside the product search input
    if (target?.getAttribute?.("data-transfer-product-search") === "true") {
      e.preventDefault();
      return;
    }
  };

  const handleConfirmDeleteDraft = async () => {
    if (!deleteDraftTarget || deletingDraftRef.current || deletingDraft) return;
    deletingDraftRef.current = true;
    setDeletingDraft(true);
    setDeleteDraftError("");
    try {
      await apiClient.delete(`/inventory/transfers/${deleteDraftTarget.id}`);
      setDeleteDraftTarget(null);
      showNotice("success", "Draft stock transfer deleted successfully.");
      await fetchData({ silent: true });
    } catch (err) {
      setDeleteDraftError(
        extractApiError(err, "Failed to delete draft stock transfer.")
      );
      if (err?.response?.status === 409) {
        await fetchData({ silent: true });
      }
    } finally {
      deletingDraftRef.current = false;
      setDeletingDraft(false);
    }
  };

  const handleDispatchDraft = async (record, { confirmUpdatedPrices = false } = {}) => {
    if (dispatchingId) return;
    setDispatchingId(record.id);
    try {
      await apiClient.post(
        `/inventory/transfers/${record.id}/dispatch`,
        confirmUpdatedPrices ? { confirmUpdatedPrices: true } : {}
      );
      setPriceReviewTarget(null);
      showNotice(
        "success",
        `Transfer ${record.refNumber} dispatched into In-Transit stock.`
      );
      await fetchData({ silent: true });
    } catch (err) {
      const respData = err?.response?.data;
      if (err?.response?.status === 409 && respData?.code === "DRAFT_PRICES_CHANGED") {
        setPriceReviewTarget({
          record,
          message: respData.message,
          pricingBasisLabel:
            respData.pricingBasisLabel ||
            getStockTransferPricingLabel(respData.pricingBasis) ||
            transferPricingLabel ||
            "Configured Pricing",
          changes: Array.isArray(respData.changes) ? respData.changes : [],
        });
      } else {
        showNotice("danger", extractApiError(err, "Failed to dispatch draft transfer."));
      }
    } finally {
      setDispatchingId(null);
      setConfirmingPriceReview(false);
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
        } else if (prod) {
          if (row.variantSku) {
            const hasVar = (prod.variants || []).some(
              (v) => v.sku?.toLowerCase() === row.variantSku.toLowerCase()
            );
            if (!hasVar) errs.push(`Variant SKU "${row.variantSku}" not found`);
          }
          if (transferPricingConfig.enabled) {
            const priceRes = resolveProductTransferPriceClient(prod, transferPricingConfig);
            if (!priceRes.valid) {
              errs.push(priceRes.error);
            }
          }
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
      title: "Quantity",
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
        const canManageDraft =
          isDraft && canManageDraftTransfer(currentUser, record, warehouses);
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
                className="stock-transfer-print-btn"
                title="Print Transfer Slip"
                aria-label="Print Transfer Slip"
                onClick={() => setViewTarget(record)}
              >
                <i className="ti ti-printer" aria-hidden="true" />
              </button>
              {canManageDraft && (
                <button
                  type="button"
                  className="stock-transfer-action-btn stock-transfer-edit-btn"
                  title="Edit Draft Transfer"
                  aria-label="Edit Draft Transfer"
                  onClick={() => openEditDraftModal(record)}
                >
                  <i className="ti ti-edit" aria-hidden="true" />
                </button>
              )}
              {canManageDraft && (
                <button
                  type="button"
                  className="stock-transfer-action-btn stock-transfer-delete-btn"
                  title="Delete Draft Transfer"
                  aria-label="Delete Draft Transfer"
                  onClick={() => {
                    setDeleteDraftError("");
                    setDeleteDraftTarget(record);
                  }}
                >
                  <i className="ti ti-trash" aria-hidden="true" />
                </button>
              )}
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
      <style>{`
        .stock-transfer-print-btn {
          width: 32px;
          height: 32px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background-color: #FFFFFF !important;
          color: #101E40 !important;
          border: 1px solid #E2E2E2 !important;
          border-radius: 8px !important;
          cursor: pointer;
          line-height: 1;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .stock-transfer-print-btn i {
          font-size: 16px;
          line-height: 1;
          color: #101E40 !important;
        }
        .stock-transfer-print-btn:hover,
        .stock-transfer-print-btn:focus-visible {
          background-color: #F3F4F6 !important;
          border-color: #D4D4D8 !important;
          color: #101E40 !important;
          outline: none;
        }
        .stock-transfer-print-btn:hover i,
        .stock-transfer-print-btn:focus-visible i {
          color: #101E40 !important;
        }
        .stock-transfer-action-btn {
          width: 32px;
          height: 32px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background-color: #FFFFFF !important;
          border: 1px solid #E2E2E2 !important;
          border-radius: 8px !important;
          cursor: pointer;
          line-height: 1;
          transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .stock-transfer-action-btn i {
          font-size: 16px;
          line-height: 1;
        }
        .stock-transfer-edit-btn,
        .stock-transfer-edit-btn i {
          color: #2563EB !important;
        }
        .stock-transfer-edit-btn:hover,
        .stock-transfer-edit-btn:focus-visible {
          background-color: #EFF6FF !important;
          border-color: #BFDBFE !important;
          outline: none;
        }
        .stock-transfer-delete-btn,
        .stock-transfer-delete-btn i {
          color: #DC2626 !important;
        }
        .stock-transfer-delete-btn:hover,
        .stock-transfer-delete-btn:focus-visible {
          background-color: #FEF2F2 !important;
          border-color: #FECACA !important;
          outline: none;
        }
        .stock-transfer-modal-close-btn {
          width: 28px;
          height: 28px;
          padding: 0;
          border: none;
          border-radius: 50%;
          background-color: #DC2626;
          color: #FFFFFF;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          line-height: 1;
          cursor: pointer;
          flex-shrink: 0;
          transition: background-color 0.15s ease;
        }
        .stock-transfer-modal-close-btn:hover:not(:disabled) {
          background-color: #B91C1C;
        }
        .stock-transfer-modal-close-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .stock-transfer-filter-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 10px;
        }
        .stock-transfer-filter-controls {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 10px;
          flex: 1 1 auto;
        }
        .stock-transfer-search-wrap {
          position: relative;
          flex: 1 1 230px;
          min-width: 210px;
          max-width: 300px;
        }
        .stock-transfer-search-icon {
          position: absolute;
          left: 11px;
          top: 50%;
          transform: translateY(-50%);
          color: #101E40;
          font-size: 15px;
          line-height: 1;
          pointer-events: none;
          z-index: 2;
        }
        .stock-transfer-search-input {
          height: 36px;
          padding-left: 34px !important;
          padding-right: 28px !important;
          border-color: #E2E2E2;
          border-radius: 6px;
        }
        .stock-transfer-filter-select {
          height: 36px;
          border-color: #E2E2E2;
          border-radius: 6px;
          min-width: 160px;
          width: auto;
        }
        .stock-transfer-date-wrap {
          position: relative;
          min-width: 185px;
        }
        .stock-transfer-date-trigger {
          height: 36px;
          min-width: 185px;
          padding: 0 10px;
          background-color: #FFFFFF;
          border: 1px solid #E2E2E2;
          border-radius: 6px;
          display: inline-flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 13px;
          color: #090d1a;
          cursor: pointer;
          white-space: nowrap;
        }
        .stock-transfer-date-trigger:hover {
          background-color: #F8FAFC;
          border-color: #CBD5E1;
        }
        .stock-transfer-date-trigger.active {
          border-color: #101E40;
          background-color: #F8FAFC;
        }
        .stock-transfer-date-popover {
          position: absolute;
          top: calc(100% + 6px);
          left: 0;
          z-index: 1050;
          width: 290px;
          background-color: #FFFFFF;
          border: 1px solid #E2E2E2;
          border-radius: 8px;
          box-shadow: 0 10px 25px rgba(16, 30, 64, 0.12);
          padding: 10px;
        }
        .stock-transfer-date-option {
          width: 100%;
          text-align: left;
          padding: 6px 10px;
          border: none;
          border-radius: 6px;
          background: transparent;
          font-size: 13px;
          color: #1e293b;
          display: flex;
          align-items: center;
          justify-content: space-between;
          cursor: pointer;
        }
        .stock-transfer-date-option:hover {
          background-color: #F1F5F9;
        }
        .stock-transfer-date-option.selected {
          background-color: #EEF2FF;
          color: #101E40;
          font-weight: 600;
        }
      `}</style>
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
            <div className="card-header stock-transfer-filter-bar">
              <div className="stock-transfer-filter-controls">
                {/* 1. Search Bar with Dark Navy Blue Magnifying Glass Icon */}
                <div className="stock-transfer-search-wrap">
                  <i className="ti ti-search stock-transfer-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="form-control form-control-sm stock-transfer-search-input"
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
                      aria-label="Clear search"
                      onClick={() => setSearchTerm("")}
                    >
                      <i className="ti ti-x" />
                    </button>
                  )}
                </div>

                {/* 2. Date Range Filter (From Date / To Date / Reset Dates — Asia/Karachi) */}
                <div className="d-flex flex-wrap align-items-center gap-2" style={{ flex: "0 0 auto" }}>
                  <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                    <label htmlFor="st-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                      From
                    </label>
                    <input
                      id="st-from-date"
                      type="date"
                      className="form-control form-control-sm"
                      style={{ minWidth: 148, height: 36 }}
                      aria-label="From Date"
                      title="From Date"
                      value={fromDate}
                      max={toDate || undefined}
                      onChange={(e) => setFromDate(e.target.value)}
                    />
                  </div>
                  <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                    <label htmlFor="st-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                      To
                    </label>
                    <input
                      id="st-to-date"
                      type="date"
                      className="form-control form-control-sm"
                      style={{ minWidth: 148, height: 36 }}
                      aria-label="To Date"
                      title="To Date"
                      value={toDate}
                      min={fromDate || undefined}
                      onChange={(e) => setToDate(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    style={{ height: 36, flex: "0 0 auto" }}
                    onClick={handleClearDateFilter}
                    disabled={!isDateFilterActive}
                    title="Reset Dates"
                  >
                    Reset Dates
                  </button>
                </div>

                {/* 3. From Location */}
                <select
                  className="form-select form-select-sm stock-transfer-filter-select"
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

                {/* 4. To Location */}
                <select
                  className="form-select form-select-sm stock-transfer-filter-select"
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

                {/* 5. Sort By */}
                <select
                  className="form-select form-select-sm stock-transfer-filter-select"
                  style={{ minWidth: 155 }}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Sort stock transfers"
                >
                  <option value="NEWEST">Sort By: Recently Added</option>
                  <option value="OLDEST">Sort By: Oldest First</option>
                </select>

                {refreshing && (
                  <span className="text-muted small ms-1">
                    <span className="spinner-border spinner-border-sm me-1 text-primary" />
                    Refreshing...
                  </span>
                )}
              </div>
            </div>
            <div className="card-body">
              {dateRangeError && (
                <div className="alert alert-warning py-2 fs-13 mb-3">{dateRangeError}</div>
              )}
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
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5 text-muted">
                    {isDateFilterActive || searchTerm.trim() || fromFilter !== "ALL" || toFilter !== "ALL"
                      ? "No stock transfers found for the selected filters."
                      : "No stock transfers recorded yet."}
                  </div>
                )}
                {!loading && !error && filteredData.length > 0 && (
                  <Table
                    props={`${fromFilter}|${toFilter}|${fromDate}|${toDate}|${sortBy}|${searchTerm.trim()}`}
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
                <div className="page-title d-flex align-items-center gap-2">
                  <h4 className="mb-0">
                    {editingTransfer ? "Edit Draft Stock Transfer" : "Add Stock Transfer"}
                  </h4>
                  {editingTransfer && (
                    <span className="badge bg-secondary fw-medium">
                      {editingTransfer.refNumber}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="stock-transfer-modal-close-btn"
                  aria-label="Close"
                  disabled={addSubmitting}
                  onClick={handleCloseAddModal}
                >
                  <i className="ti ti-x" aria-hidden="true" style={{ fontSize: "15px", lineHeight: 1 }} />
                </button>
              </div>
              <form onSubmit={handleCreateTransfer} onKeyDown={handleTransferFormKeyDown}>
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

                  {/* Read-Only Transfer Pricing Policy Banner (when Automatic Transfer Pricing is ON) */}
                  {transferPricingConfig.enabled && (
                    <div
                      id="stock-transfer-pricing-policy-banner"
                      className="d-flex align-items-center justify-content-between flex-wrap gap-2 px-3 py-2 mb-3 rounded border border-primary-subtle bg-primary-subtle"
                    >
                      <div className="d-flex align-items-center gap-2">
                        <i className="ti ti-lock text-primary fs-16" aria-hidden="true" />
                        <div>
                          <div className="fw-semibold small text-dark">
                            Transfer Pricing: {transferPricingLabel}
                          </div>
                          <div className="text-muted" style={{ fontSize: "12px" }}>
                            Automatically applied from POS Settings. Manual price overrides are disabled.
                          </div>
                        </div>
                      </div>
                      <span className="badge bg-primary">Locked</span>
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
                          data-transfer-product-search="true"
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

                  {/* Transfer Lines Table — Article Code | Qty | Price (Rs) | Amount (Rs) | Action */}
                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered mb-0 align-middle">
                      <thead>
                        <tr>
                          <th>Article Code</th>
                          <th className="text-end" style={{ width: 95 }}>
                            Qty
                          </th>
                          <th className="text-end" style={{ width: 135 }}>
                            Price (Rs)
                            {transferPricingConfig.enabled && (
                              <i
                                className="ti ti-lock ms-1 text-primary"
                                title={`Locked to ${transferPricingLabel}`}
                              />
                            )}
                          </th>
                          <th className="text-end" style={{ width: 140 }}>
                            Amount (Rs)
                          </th>
                          <th className="text-center" style={{ width: 65 }}>
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {transferLines.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="text-center text-muted py-3">
                              No items added yet. Select a product and click &ldquo;Add Line&rdquo;
                              or use &ldquo;Bulk Add Products&rdquo;.
                            </td>
                          </tr>
                        ) : (
                          transferLines.map((l) => {
                            const matchedProd = products.find((p) => p.id === l.productId);
                            const liveAvail = matchedProd
                              ? getAvailableSellableStockAtWarehouse(
                                  matchedProd,
                                  resolvedSourceWarehouseId
                                )
                              : l.availableInSource;
                            const numQty = Number(l.quantity || 0);
                            const hasPrice =
                              l.unitPrice !== undefined &&
                              l.unitPrice !== null &&
                              Number.isFinite(Number(l.unitPrice));
                            const lineAmount =
                              hasPrice && Number.isFinite(numQty) && numQty > 0
                                ? roundMoney2(numQty * Number(l.unitPrice))
                                : null;
                            return (
                              <tr key={l.key} className={l.priceError ? "table-danger" : ""}>
                                <td>
                                  <div className="fw-semibold">{l.articleCode || "—"}</div>
                                  {liveAvail !== null && liveAvail !== undefined && (
                                    <div className="small text-muted">
                                      Avail: {liveAvail} {matchedProd?.unit || "Pcs"}
                                    </div>
                                  )}
                                  {l.priceError && (
                                    <div className="small text-danger">{l.priceError}</div>
                                  )}
                                </td>
                                <td className="text-end fw-semibold">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    max={
                                      liveAvail !== null && liveAvail !== undefined
                                        ? liveAvail
                                        : undefined
                                    }
                                    aria-label={`Quantity for ${l.articleCode || l.productName}`}
                                    className="form-control form-control-sm text-end"
                                    value={l.quantity}
                                    onChange={(e) =>
                                      handleUpdateLineQty(l.key, e.target.value)
                                    }
                                  />
                                </td>
                                <td className="text-end">
                                  {hasPrice
                                    ? Number(l.unitPrice).toLocaleString("en-US", {
                                        maximumFractionDigits: 2,
                                      })
                                    : "—"}
                                </td>
                                <td className="text-end fw-semibold">
                                  {lineAmount !== null
                                    ? lineAmount.toLocaleString("en-US", {
                                        maximumFractionDigits: 2,
                                      })
                                    : "—"}
                                </td>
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
                            );
                          })
                        )}
                      </tbody>
                      {transferLines.length > 0 && (() => {
                        const allPriced = transferLines.every(
                          (l) =>
                            l.unitPrice !== undefined &&
                            l.unitPrice !== null &&
                            Number.isFinite(Number(l.unitPrice))
                        );
                        const subtotalAmt = allPriced
                          ? roundMoney2(
                              transferLines.reduce(
                                (sum, l) =>
                                  sum +
                                  Math.max(0, Number(l.quantity || 0)) * Number(l.unitPrice || 0),
                                0
                              )
                            )
                          : null;
                        return (
                          <tfoot className="table-light">
                            <tr>
                              <td colSpan={3} className="text-end fw-semibold small">
                                Total Amount (Rs)
                              </td>
                              <td className="text-end fw-semibold">
                                {subtotalAmt !== null
                                  ? subtotalAmt.toLocaleString("en-US", {
                                      maximumFractionDigits: 2,
                                    })
                                  : "—"}
                              </td>
                              <td />
                            </tr>
                          </tfoot>
                        );
                      })()}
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
                  {editingTransfer ? (
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={
                        addSubmitting ||
                        !endpointValidation.valid ||
                        transferLines.length === 0
                      }
                    >
                      {addSubmitting ? "Updating Draft..." : "Update Draft"}
                    </button>
                  ) : (
                    <>
                      <button
                        type="submit"
                        className="btn btn-outline-primary"
                        disabled={
                          addSubmitting ||
                          !endpointValidation.valid ||
                          transferLines.length === 0
                        }
                      >
                        {addSubmitting && addSubmitMode === "DRAFT"
                          ? "Saving Draft..."
                          : "Save as Draft"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={
                          addSubmitting ||
                          !endpointValidation.valid ||
                          transferLines.length === 0
                        }
                        onClick={() => submitTransfer("DISPATCH")}
                      >
                        {addSubmitting && addSubmitMode === "DISPATCH"
                          ? "Dispatching..."
                          : "Confirm Transfer"}
                      </button>
                    </>
                  )}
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
                {transferPricingConfig.enabled && (
                  <div className="alert alert-info py-2 small d-flex align-items-center gap-2">
                    <i className="ti ti-lock fs-16" aria-hidden="true" />
                    <span>
                      <strong>Automatic Transfer Pricing ({transferPricingLabel})</strong> is active.
                      Any prices supplied in the imported file will be replaced by each product&apos;s
                      configured <strong>{transferPricingLabel}</strong> from the product master.
                    </span>
                  </div>
                )}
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

      {/* Delete Draft Confirmation Modal */}
      {deleteDraftTarget && (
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
                  <h4 className="mb-0">Delete Draft Stock Transfer?</h4>
                </div>
                <button
                  type="button"
                  className="stock-transfer-modal-close-btn"
                  aria-label="Close"
                  disabled={deletingDraft}
                  onClick={() => {
                    setDeleteDraftTarget(null);
                    setDeleteDraftError("");
                  }}
                >
                  <i
                    className="ti ti-x"
                    aria-hidden="true"
                    style={{ fontSize: "15px", lineHeight: 1 }}
                  />
                </button>
              </div>
              <div className="modal-body">
                {deleteDraftError && (
                  <div className="alert alert-danger py-2 mb-3">{deleteDraftError}</div>
                )}
                <p className="mb-2">
                  Are you sure you want to delete this draft stock transfer? This action cannot
                  be undone.
                </p>
                <div className="border rounded p-2 bg-light small">
                  <div>
                    <strong>Transfer Reference:</strong> {deleteDraftTarget.refNumber}
                  </div>
                  <div>
                    <strong>Route:</strong> {deleteDraftTarget.fromLocationLabel} &rarr;{" "}
                    {deleteDraftTarget.toLocationLabel}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deletingDraft}
                  onClick={() => {
                    setDeleteDraftTarget(null);
                    setDeleteDraftError("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deletingDraft}
                  onClick={handleConfirmDeleteDraft}
                >
                  {deletingDraft ? "Deleting Draft..." : "Yes, Delete Draft"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable Stock Transfer Slip Modal */}
      {viewTarget && (
        <StockTransferSlipModal
          transfer={viewTarget}
          products={products}
          businessSettings={businessSettings}
          onClose={() => setViewTarget(null)}
        />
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

      {/* Review Updated Draft Transfer Prices Modal */}
      {priceReviewTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header bg-warning-subtle">
                <div className="d-flex align-items-center gap-2">
                  <i className="ti ti-alert-triangle text-warning fs-18" />
                  <h5 className="modal-title mb-0">
                    Review Updated Transfer Prices — {priceReviewTarget.record?.refNumber}
                  </h5>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={confirmingPriceReview}
                  onClick={() => setPriceReviewTarget(null)}
                />
              </div>
              <div className="modal-body">
                <div className="alert alert-warning py-2 small mb-3">
                  {priceReviewTarget.message ||
                    `Product prices or the active pricing basis (${priceReviewTarget.pricingBasisLabel}) changed since this draft was saved. Review the updated prices before confirming dispatch.`}
                </div>
                <div className="small mb-2">
                  <strong>Active Pricing Basis:</strong>{" "}
                  <span className="badge bg-primary">{priceReviewTarget.pricingBasisLabel}</span>
                </div>
                <div className="table-responsive">
                  <table className="table table-sm table-bordered mb-0 align-middle small">
                    <thead className="table-light">
                      <tr>
                        <th>Article / Product</th>
                        <th className="text-end">Qty</th>
                        <th className="text-end">Saved Draft Price (Rs)</th>
                        <th className="text-end">Updated Price (Rs)</th>
                        <th className="text-end">Updated Amount (Rs)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(priceReviewTarget.changes || []).map((ch) => (
                        <tr key={ch.productId}>
                          <td>
                            <div className="fw-semibold">{ch.articleCode || ch.productName}</div>
                            {ch.articleCode && ch.productName && (
                              <div className="text-muted">{ch.productName}</div>
                            )}
                          </td>
                          <td className="text-end">{Number(ch.quantity || 0).toLocaleString("en-US")}</td>
                          <td className="text-end text-muted">
                            {ch.previousPrice !== null && ch.previousPrice !== undefined
                              ? Number(ch.previousPrice).toLocaleString("en-US", {
                                  maximumFractionDigits: 2,
                                })
                              : "—"}
                          </td>
                          <td className="text-end fw-bold text-primary">
                            {ch.updatedPrice !== null && ch.updatedPrice !== undefined
                              ? Number(ch.updatedPrice).toLocaleString("en-US", {
                                  maximumFractionDigits: 2,
                                })
                              : "—"}
                          </td>
                          <td className="text-end fw-semibold">
                            {ch.updatedPrice !== null && ch.updatedPrice !== undefined
                              ? roundMoney2(
                                  Number(ch.quantity || 0) * Number(ch.updatedPrice)
                                ).toLocaleString("en-US", { maximumFractionDigits: 2 })
                              : "—"}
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
                  disabled={confirmingPriceReview}
                  onClick={() => setPriceReviewTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={confirmingPriceReview}
                  onClick={() => {
                    setConfirmingPriceReview(true);
                    handleDispatchDraft(priceReviewTarget.record, {
                      confirmUpdatedPrices: true,
                    });
                  }}
                >
                  {confirmingPriceReview
                    ? "Confirming..."
                    : "Confirm Transfer with Updated Prices"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default StockTransfer;
