import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";
import { apiClient } from "../../core/apiClient";
import { extractApiError } from "../../core/utils/businessSettings";
import { exportSalesToExcel, exportSalesToPdf } from "../../core/utils/productExport";
import {
  canDeleteOrVoidSales,
  getCurrentUser,
  getEffectiveRole,
  isRouteAllowedForRole,
  isSuperAdminUser,
} from "../../core/utils/rbac";
import {
  CUSTOMER_PRICING_OPTIONS,
  formatPricingCategoryLabel,
  normalizePricingCategory,
} from "../../core/utils/customerPricing";
import { resolveCreateSaleProductRate } from "./createSale";

const formatPkr = (val) =>
  `Rs ${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const mapStatusLabel = (status) => {
  const s = String(status || "COMPLETED").toUpperCase();
  if (s === "COMPLETED") return "Completed";
  if (s === "PENDING") return "Pending";
  if (s === "DRAFT") return "Draft";
  if (s === "VOIDED") return "Voided";
  if (s === "CANCELLED") return "Cancelled";
  if (s === "ARCHIVED") return "Archived";
  return status;
};

const mapPaymentStatusLabel = (ps) => {
  const s = String(ps || "PAID").toUpperCase();
  if (s === "PAID") return "Paid";
  if (s === "PARTIAL") return "Partial";
  return "Unpaid";
};

export const SalesOrdersView = ({
  channel = "ONLINE",
  title = "Sales",
  subtitle = "Manage Your Sales",
}) => {
  const navigate = useNavigate();
  const isPosChannel = channel === "POS";
  const isAllChannels = channel === "ALL";
  const currentUser = getCurrentUser();
  const isSuperAdmin = isSuperAdminUser(currentUser);
  const effectiveRole = getEffectiveRole(currentUser);
  const canCreateSale = isPosChannel
    ? isRouteAllowedForRole("/pos", effectiveRole)
    : isRouteAllowedForRole("/create-sale", effectiveRole);
  const canVoidSale = canDeleteOrVoidSales(currentUser);
  const canFilterByStore =
    effectiveRole === "SUPER_ADMIN" ||
    effectiveRole === "ADMIN" ||
    (effectiveRole === "ACCOUNTANT" &&
      (String(currentUser?.branchScope || "").toUpperCase() === "CENTRAL" || !currentUser?.storeId)) ||
    (effectiveRole === "SUPERVISOR" && !currentUser?.storeId);

  const [dataSource, setDataSource] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [stores, setStores] = useState([]);
  const [products, setProducts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateRangeError, setDateRangeError] = useState("");
  const [storeFilter, setStoreFilter] = useState("ALL");
  const [customerFilter, setCustomerFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");
  const [tableResetKey, setTableResetKey] = useState(0);

  // Modals
  const [viewSale, setViewSale] = useState(null);
  const [receiptSale, setReceiptSale] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState("");
  const voidingRef = useRef(false);

  // Super Admin Exclusive Edit & Delete/Archive Modals
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    saleDate: "",
    customerId: "",
    notes: "",
    correctionReason: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // Create Online Sale Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [onlineSaleStores, setOnlineSaleStores] = useState([]);
  const [onlineSaleStoreId, setOnlineSaleStoreId] = useState("");
  const [onlineSaleUnrestricted, setOnlineSaleUnrestricted] = useState(false);
  const [onlineSaleScopeError, setOnlineSaleScopeError] = useState("");
  const [onlinePricingAccess, setOnlinePricingAccess] = useState({
    featureEnabled: false,
    restricted: false,
    allowedCategories: CUSTOMER_PRICING_OPTIONS.map((o) => o.value),
    defaultCategory: "WALK_IN",
    availableCategories: CUSTOMER_PRICING_OPTIONS.map((o) => ({ code: o.value, label: o.label })),
  });
  const [onlinePricingCategory, setOnlinePricingCategory] = useState("WALK_IN");
  const [selectedWarehouseId, setSelectedWarehouseId] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [selectedProdId, setSelectedProdId] = useState("");
  const [selectedVarId, setSelectedVarId] = useState("");
  const [lineQty, setLineQty] = useState(1);
  const [cartLines, setCartLines] = useState([]);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [shippingFee, setShippingFee] = useState(0);
  const [paymentMode, setPaymentMode] = useState("CASH"); // CASH | CARD | BANK_TRANSFER | SPLIT
  const [tenderedPrimary, setTenderedPrimary] = useState("");
  const [splitMethod2, setSplitMethod2] = useState("CARD");
  const [tenderedSecondary, setTenderedSecondary] = useState("");
  const [saleNotes, setSaleNotes] = useState("");
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState("");
  const createSubmittingRef = useRef(false);

  const showNotice = (type, text) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const mapSaleRecord = useCallback(
    (s) => {
      const totalNum = Number(s.totalAmount || 0);
      const paidNum = Number(s.paidAmount || 0);
      const dueNum = Number(s.dueAmount || 0);
      return {
        id: s.id,
        key: s.id,
        customerId: s.customerId || "WALK_IN",
        customer: s.customer?.name || "Walk-in Customer",
        reference: s.invoiceNumber,
        branch: s.store?.name || "—",
        registerRef: s.registerSession?.register?.terminalId || "",
        channel: s.channel || (isAllChannels ? "POS" : channel),
        saleDate: s.saleDate || s.createdAt,
        createdAt: s.createdAt,
        date: (s.saleDate || s.createdAt) ? new Date(s.saleDate || s.createdAt).toLocaleDateString("en-PK") : "—",
        rawStatus: String(s.status || "COMPLETED").toUpperCase(),
        status: mapStatusLabel(s.status),
        totalNum,
        paidNum,
        dueNum,
        total: formatPkr(totalNum),
        paid: formatPkr(paidNum),
        due: formatPkr(dueNum),
        rawPaymentStatus: String(s.paymentStatus || "PAID").toUpperCase(),
        paymentstatus: mapPaymentStatusLabel(s.paymentStatus),
        biller: s.cashier?.name || s.cashier?.email || "—",
        hasReturns: Array.isArray(s.returns) && s.returns.length > 0,
        shiftClosed: s.registerSession?.status === "CLOSED",
        rawSale: s,
      };
    },
    [channel, isAllChannels]
  );

  const buildSalesQueryParams = useCallback(
    ({ exportAll = false } = {}) => {
      const params = {
        limit: exportAll ? 5000 : 500,
        sortBy: dateFilter === "OLDEST" ? "OLDEST" : "NEWEST",
      };
      if (exportAll) params.exportAll = "true";
      if (!isAllChannels && channel) params.channel = channel;
      if (canFilterByStore && storeFilter !== "ALL") params.storeId = storeFilter;
      if (customerFilter !== "ALL") params.customerId = customerFilter;
      if (statusFilter !== "ALL") params.status = statusFilter;
      if (paymentFilter !== "ALL") params.paymentStatus = paymentFilter;
      if (searchTerm.trim()) params.search = searchTerm.trim();
      if (fromDate) params.fromDate = fromDate;
      if (toDate) params.toDate = toDate;
      return params;
    },
    [
      isAllChannels,
      channel,
      canFilterByStore,
      storeFilter,
      customerFilter,
      statusFilter,
      paymentFilter,
      searchTerm,
      fromDate,
      toDate,
      dateFilter,
    ]
  );

  const fetchSales = useCallback(
    async ({ silent = false } = {}) => {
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
        const salesParams = buildSalesQueryParams({ exportAll: false });

        const [salesRes, custRes, prodRes, whRes, storesRes] = await Promise.all([
          apiClient.get("/sales", { params: salesParams }),
          apiClient.get("/customers", { params: { limit: 200 } }).catch(() => ({ data: { data: [] } })),
          isPosChannel || isAllChannels || !canCreateSale
            ? Promise.resolve({ data: { data: { items: [] } } })
            : apiClient
                .get("/inventory/valuation")
                .catch(() => ({ data: { data: { items: [] } } })),
          isPosChannel || isAllChannels || !canCreateSale
            ? Promise.resolve({ data: { data: { items: [] } } })
            : apiClient
                .get("/catalog/warehouses")
                .catch(() => ({ data: { data: { items: [] } } })),
          canFilterByStore
            ? apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } }))
            : Promise.resolve({ data: { data: { items: [] } } }),
        ]);

        const rawCustomers = Array.isArray(custRes.data?.data)
          ? custRes.data.data
          : custRes.data?.data?.items || [];
        setCustomers(rawCustomers);

        if (canFilterByStore) {
          const rawStores = Array.isArray(storesRes.data?.data)
            ? storesRes.data.data
            : storesRes.data?.data?.items || [];
          setStores(rawStores);
        }

        if (!isPosChannel && !isAllChannels && canCreateSale) {
          setProducts(prodRes.data?.data?.items || []);
          setWarehouses(whRes.data?.data?.items || []);
        }

        const salesArr = Array.isArray(salesRes.data?.data)
          ? salesRes.data.data
          : Array.isArray(salesRes.data?.data?.items)
            ? salesRes.data.data.items
            : [];
        setDataSource(salesArr.map(mapSaleRecord));
      } catch (err) {
        setError(extractApiError(err, `Failed to load ${title.toLowerCase()}.`));
        if (!silent) {
          setDataSource([]);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      fromDate,
      toDate,
      buildSalesQueryParams,
      isPosChannel,
      isAllChannels,
      canCreateSale,
      canFilterByStore,
      mapSaleRecord,
      title,
    ]
  );

  useEffect(() => {
    setTableResetKey((k) => k + 1);
    fetchSales();
  }, [fetchSales]);

  const filteredData = (() => {
    const now = Date.now();
    const list = dataSource.filter((row) => {
      const q = searchTerm.trim().toLowerCase();
      if (q) {
        const matches =
          (row.reference || "").toLowerCase().includes(q) ||
          (row.customer || "").toLowerCase().includes(q) ||
          (row.biller || "").toLowerCase().includes(q) ||
          (row.rawSale?.notes || "").toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (customerFilter !== "ALL" && row.customerId !== customerFilter) return false;
      if (statusFilter !== "ALL" && row.rawStatus !== statusFilter) return false;
      if (paymentFilter !== "ALL" && row.rawPaymentStatus !== paymentFilter) return false;

      if (dateFilter === "LAST_7_DAYS") {
        if (now - new Date(row.saleDate || row.createdAt || 0).getTime() > 7 * 24 * 60 * 60 * 1000) return false;
      } else if (dateFilter === "LAST_30_DAYS") {
        if (now - new Date(row.saleDate || row.createdAt || 0).getTime() > 30 * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });

    if (dateFilter === "OLDEST") {
      return [...list].sort(
        (a, b) => new Date(a.saleDate || a.createdAt || 0).getTime() - new Date(b.saleDate || b.createdAt || 0).getTime()
      );
    }
    return [...list].sort(
      (a, b) => new Date(b.saleDate || b.createdAt || 0).getTime() - new Date(a.saleDate || a.createdAt || 0).getTime()
    );
  })();

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    Boolean(fromDate) ||
    Boolean(toDate) ||
    (canFilterByStore && storeFilter !== "ALL") ||
    customerFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    paymentFilter !== "ALL" ||
    dateFilter !== "ALL";

  const dateRangeLabel =
    fromDate && toDate
      ? fromDate === toDate
        ? fromDate
        : `${fromDate} to ${toDate}`
      : fromDate
        ? `From ${fromDate}`
        : toDate
          ? `Up to ${toDate}`
          : dateFilter !== "ALL"
            ? dateFilter
            : "All Dates";

  const resetDateFilters = () => {
    setFromDate("");
    setToDate("");
    setDateRangeError("");
  };

  const resetFilters = () => {
    setSearchTerm("");
    setFromDate("");
    setToDate("");
    setDateRangeError("");
    setStoreFilter("ALL");
    setCustomerFilter("ALL");
    setStatusFilter("ALL");
    setPaymentFilter("ALL");
    setDateFilter("ALL");
  };

  const handleRefresh = () => {
    fetchSales({ silent: true });
  };

  const fetchAllSalesForExport = async () => {
    if (fromDate && toDate && fromDate > toDate) {
      throw new Error("From Date cannot be later than To Date.");
    }
    const res = await apiClient.get("/sales", {
      params: buildSalesQueryParams({ exportAll: true }),
    });
    const rawArr = Array.isArray(res.data?.data)
      ? res.data.data
      : Array.isArray(res.data?.data?.items)
        ? res.data.data.items
        : [];
    return rawArr.map(mapSaleRecord);
  };

  const handleExportPdf = async () => {
    try {
      const rows = await fetchAllSalesForExport();
      if (rows.length === 0) {
        showNotice("warning", "No matching sales records available to export to PDF.");
        return;
      }
      const custLabel =
        customerFilter === "ALL"
          ? "ALL"
          : customerFilter === "WALK_IN"
            ? "Walk-in Customer"
            : customers.find((c) => c.id === customerFilter)?.name || customerFilter;
      exportSalesToPdf(rows, {
        title: `M. BILAL — ${title.toUpperCase()} REPORT`,
        filePrefix: isPosChannel ? "MR-BILAL-POS-Orders" : isAllChannels ? "MR-BILAL-Sales-List" : "MR-BILAL-Online-Orders",
        search: searchTerm.trim(),
        customer: custLabel,
        status: statusFilter,
        paymentStatus: paymentFilter,
        range: dateRangeLabel,
      });
      showNotice("success", `Exported ${rows.length} sale record(s) to PDF.`);
    } catch (err) {
      showNotice("danger", err?.response?.data?.message || err?.message || "Failed to generate PDF export.");
    }
  };

  const handleExportExcel = async () => {
    try {
      const rows = await fetchAllSalesForExport();
      if (rows.length === 0) {
        showNotice("warning", "No matching sales records available to export to Excel.");
        return;
      }
      exportSalesToExcel(rows, {
        sheetName: isPosChannel ? "POS Orders" : isAllChannels ? "Sales List" : "Online Orders",
        filePrefix: isPosChannel ? "MR-BILAL-POS-Orders" : isAllChannels ? "MR-BILAL-Sales-List" : "MR-BILAL-Online-Orders",
      });
      showNotice("success", `Exported ${rows.length} sale record(s) to Excel (.xlsx).`);
    } catch (err) {
      showNotice("danger", err?.response?.data?.message || err?.message || "Failed to generate Excel export.");
    }
  };

  const getWarehouseStockForProduct = (product, whId) => {
    if (!product) return 0;
    if (whId && Array.isArray(product.warehouses) && product.warehouses.length > 0) {
      const match = product.warehouses.find((w) => w.warehouseId === whId);
      return Number(match?.quantity ?? 0);
    }
    return Number(product.stockQuantity ?? product.warehouseStock ?? product.quantity ?? 0);
  };

  const getSellableStock = (product, variant, whId) => {
    if (!product) return 0;
    const whQty = getWarehouseStockForProduct(product, whId);
    if (variant) {
      return Math.min(Number(variant.stockQty || 0), whQty);
    }
    return whQty;
  };

  const selectedOnlineCustomer = customers.find((c) => c.id === selectedCustomerId) || null;
  const effectiveOnlinePricingCategory = selectedOnlineCustomer
    ? normalizePricingCategory(selectedOnlineCustomer.customerType)
    : onlinePricingCategory || onlinePricingAccess.defaultCategory || "WALK_IN";
  const onlineCustomerCategoryBlocked =
    Boolean(selectedOnlineCustomer) &&
    onlinePricingAccess.featureEnabled &&
    !onlinePricingAccess.allowedCategories.includes(effectiveOnlinePricingCategory);
  const isOnlineWarehouseLocked = !onlineSaleUnrestricted && warehouses.length <= 1;

  const fetchOnlineProductsForContext = async (stId, whId, pricingCat) => {
    if (!stId || !whId) {
      setProducts([]);
      return [];
    }
    try {
      const res = await apiClient.get("/products", {
        params: {
          storeId: stId,
          warehouseId: whId,
          customerCategory: pricingCat || "WALK_IN",
          limit: 200,
        },
      });
      const items = res.data?.data?.items || [];
      setProducts(items);
      return items;
    } catch {
      return [];
    }
  };

  const handleAddSalesClick = async () => {
    if (!canCreateSale) return;
    if (isPosChannel) {
      navigate("/pos");
      return;
    }
    setCreateError("");
    setOnlineSaleScopeError("");
    setSelectedCustomerId("");
    setProductQuery("");
    setLineQty(1);
    setCartLines([]);
    setDiscountAmount(0);
    setShippingFee(0);
    setPaymentMode("CASH");
    setTenderedPrimary("");
    setSplitMethod2("CARD");
    setTenderedSecondary("");
    setSaleNotes("");

    // Reuse authoritative /sales/create-context (same strict branch & warehouse isolation as /create-sale)
    let latestStores = [];
    let latestWarehouses = [];
    let unrestricted = false;
    let scopeErr = "";
    try {
      const ctxRes = await apiClient.get("/sales/create-context");
      const ctx = ctxRes.data?.data || {};
      latestStores = Array.isArray(ctx.stores) ? ctx.stores : [];
      latestWarehouses = Array.isArray(ctx.warehouses) ? ctx.warehouses : [];
      unrestricted = Boolean(ctx.isUnrestricted);
      scopeErr = ctx.configError || "";
    } catch (err) {
      scopeErr = extractApiError(err, "Failed to load authorized branch and warehouse configuration.");
    }

    setOnlineSaleStores(latestStores);
    setWarehouses(latestWarehouses);
    setOnlineSaleUnrestricted(unrestricted);
    setOnlineSaleScopeError(scopeErr);

    const initialStoreId = latestStores[0]?.id || "";
    setOnlineSaleStoreId(initialStoreId);

    const defaultWh =
      latestWarehouses.find((w) => w.storeId === initialStoreId) ||
      latestWarehouses[0] ||
      null;
    const defaultWhId = defaultWh?.id || "";
    setSelectedWarehouseId(defaultWhId);

    // Resolve authoritative branch/role pricing category access
    let effectiveDefaultCat = "WALK_IN";
    if (initialStoreId) {
      try {
        const prAccessRes = await apiClient.get("/settings/branch-pricing-access/effective", {
          params: { storeId: initialStoreId },
        });
        const data = prAccessRes.data?.data;
        if (data) {
          const allowed = Array.isArray(data.allowedCategories) ? data.allowedCategories : [];
          const available = Array.isArray(data.availableCategories)
            ? data.availableCategories
            : CUSTOMER_PRICING_OPTIONS.filter((o) => allowed.includes(o.value)).map((o) => ({
                code: o.value,
                label: o.label,
              }));
          effectiveDefaultCat =
            data.defaultCategory && allowed.includes(data.defaultCategory)
              ? data.defaultCategory
              : allowed[0] || "WALK_IN";
          setOnlinePricingAccess({
            featureEnabled: Boolean(data.featureEnabled),
            restricted: Boolean(data.restricted),
            allowedCategories: allowed,
            defaultCategory: effectiveDefaultCat,
            availableCategories: available,
          });
          setOnlinePricingCategory(effectiveDefaultCat);
        }
      } catch {
        // fallback handled by backend on submit
      }
    }

    const latestProducts =
      initialStoreId && defaultWhId
        ? await fetchOnlineProductsForContext(initialStoreId, defaultWhId, effectiveDefaultCat)
        : [];
    const firstProd =
      latestProducts.find((p) => getWarehouseStockForProduct(p, defaultWhId) > 0) ||
      latestProducts[0] ||
      null;
    setSelectedProdId(firstProd?.id || "");
    setSelectedVarId(firstProd?.variants?.[0]?.id || "");
    setCreateOpen(true);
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
  const activeVariant =
    activeProduct?.variants?.find((v) => v.id === selectedVarId) || null;
  const activeWarehouseStock = getWarehouseStockForProduct(activeProduct, selectedWarehouseId);
  const alreadyInCartForProduct = activeProduct
    ? cartLines
        .filter((l) => l.productId === activeProduct.id)
        .reduce((s, l) => s + Number(l.quantity || 0), 0)
    : 0;
  const activeAvailableStock = Math.max(
    0,
    Math.min(
      getSellableStock(activeProduct, activeVariant, selectedWarehouseId),
      activeWarehouseStock - alreadyInCartForProduct
    )
  );
  const selectedWarehouseName =
    warehouses.find((w) => w.id === selectedWarehouseId)?.name || "the selected warehouse";

  const handleAddCartLine = () => {
    setCreateError("");
    if (!activeProduct) {
      setCreateError("Select a product first.");
      return;
    }
    const qty = Number(lineQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setCreateError("Quantity must be greater than zero.");
      return;
    }
    if (activeAvailableStock <= 0) {
      setCreateError(`"${activeProduct.name}" is out of stock in ${selectedWarehouseName}.`);
      return;
    }
    if (qty > activeAvailableStock) {
      setCreateError(
        `Only ${activeAvailableStock} pcs are available in ${selectedWarehouseName}. Please reduce the quantity.`
      );
      return;
    }
    const key = `${activeProduct.id}::${activeVariant?.id || ""}`;
    if (cartLines.some((l) => l.key === key)) {
      setCreateError("This product/variant is already in the order.");
      return;
    }

    setCartLines((prev) => [
      ...prev,
      {
        key,
        productId: activeProduct.id,
        productName: activeProduct.name,
        sku: activeVariant?.sku || activeProduct.sku,
        variantId: activeVariant?.id || undefined,
        variantLabel: activeVariant ? `${activeVariant.color} / ${activeVariant.size}` : "Standard",
        unitPrice: resolveCreateSaleProductRate(activeProduct, effectiveOnlinePricingCategory),
        taxRate: Number(activeProduct.taxRate || 0),
        taxType: activeProduct.taxType || "EXCLUSIVE",
        quantity: qty,
        discount: 0,
      },
    ]);
    setLineQty(1);
  };

  const cartSubtotal = cartLines.reduce(
    (sum, l) => sum + Math.max(0, l.unitPrice * l.quantity - Number(l.discount || 0)),
    0
  );
  const cartTax = cartLines.reduce((sum, l) => {
    const net = Math.max(0, l.unitPrice * l.quantity - Number(l.discount || 0));
    const isInc = String(l.taxType || "EXCLUSIVE").toUpperCase() === "INCLUSIVE";
    return sum + (isInc ? 0 : (net * Number(l.taxRate || 0)) / 100);
  }, 0);
  const grandTotal = Math.max(
    0,
    cartSubtotal - Number(discountAmount || 0) + cartTax + Number(shippingFee || 0)
  );
  const primaryAmt =
    tenderedPrimary === "" ? grandTotal : Math.max(0, Number(tenderedPrimary || 0));
  const secondaryAmt =
    paymentMode === "SPLIT" ? Math.max(0, Number(tenderedSecondary || 0)) : 0;
  const totalTendered = primaryAmt + secondaryAmt;
  const duePreview = Math.max(0, grandTotal - totalTendered);
  const cashChange = Math.max(0, totalTendered - grandTotal);

  const handleCreateOnlineSale = async (e) => {
    e.preventDefault();
    if (createSubmittingRef.current || createSubmitting) return;
    if (cartLines.length === 0) {
      setCreateError("Add at least one product to the sale.");
      return;
    }
    if (totalTendered <= 0 && grandTotal > 0) {
      setCreateError("Enter a valid payment amount.");
      return;
    }

    const payments =
      paymentMode === "SPLIT"
        ? [
            ...(primaryAmt > 0 ? [{ method: "CASH", amount: primaryAmt }] : []),
            ...(secondaryAmt > 0 ? [{ method: splitMethod2, amount: secondaryAmt }] : []),
          ]
        : [{ method: paymentMode, amount: primaryAmt }];

    if (payments.length === 0) {
      setCreateError("At least one payment entry with amount > 0 is required.");
      return;
    }

    if (onlineSaleScopeError || !selectedWarehouseId) {
      setCreateError(
        onlineSaleScopeError ||
          "No authorized inventory warehouse is configured for your assigned branch."
      );
      return;
    }
    if (onlineCustomerCategoryBlocked) {
      setCreateError("This customer pricing category is not permitted for your branch.");
      return;
    }

    createSubmittingRef.current = true;
    setCreateSubmitting(true);
    setCreateError("");
    try {
      const activeWhObj = warehouses.find((w) => w.id === selectedWarehouseId);
      const effectiveSubmitStoreId = activeWhObj?.storeId || onlineSaleStoreId || undefined;
      const payload = {
        channel: "ONLINE",
        ...(effectiveSubmitStoreId ? { storeId: effectiveSubmitStoreId } : {}),
        ...(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : {}),
        ...(selectedCustomerId ? { customerId: selectedCustomerId } : {}),
        pricingCategory: effectiveOnlinePricingCategory,
        orderDiscount: Number(discountAmount || 0),
        shippingFee: Number(shippingFee || 0),
        notes: saleNotes.trim() || undefined,
        items: cartLines.map((l) => ({
          productId: l.productId,
          ...(l.variantId ? { variantId: l.variantId } : {}),
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountAmount: Number(l.discount || 0),
          taxAmount: 0,
        })),
        payments,
      };
      const res = await apiClient.post("/sales", payload);
      const created = res.data?.data;
      setCreateOpen(false);
      showNotice(
        "success",
        `Online sale ${created?.invoiceNumber || ""} created successfully.`
      );
      if (created) {
        setReceiptSale(created);
      }
      await fetchSales({ silent: true });
    } catch (err) {
      setCreateError(extractApiError(err, "Failed to create online sale."));
    } finally {
      createSubmittingRef.current = false;
      setCreateSubmitting(false);
    }
  };

  const handleConfirmVoid = async (e) => {
    e.preventDefault();
    if (!voidTarget || voidingRef.current || voiding) return;
    if (!voidReason.trim() || voidReason.trim().length < 3) {
      setVoidError("Please enter a clear void/cancellation reason (at least 3 characters).");
      return;
    }
    voidingRef.current = true;
    setVoiding(true);
    setVoidError("");
    try {
      const res = await apiClient.post(`/sales/${voidTarget.id}/void`, {
        reason: voidReason.trim(),
      });
      setVoidTarget(null);
      setVoidReason("");
      showNotice("success", res.data?.message || "Sale voided safely.");
      await fetchSales({ silent: true });
    } catch (err) {
      setVoidError(extractApiError(err, "Failed to void sale."));
    } finally {
      voidingRef.current = false;
      setVoiding(false);
    }
  };

  const openEditSale = (record) => {
    const raw = record?.rawSale || {};
    const dt = raw.saleDate || raw.createdAt || "";
    const isoDate = dt ? new Date(dt).toISOString().slice(0, 10) : "";
    setEditError("");
    setEditTarget(record);
    setEditForm({
      saleDate: isoDate,
      customerId: raw.customerId || "",
      notes: raw.notes || "",
      correctionReason: "",
    });
  };

  const handleSaveEditSale = async (e) => {
    e.preventDefault();
    if (!editTarget || savingEdit) return;
    if (editForm.correctionReason.trim().length < 3) {
      setEditError("Please enter a mandatory correction reason (at least 3 characters).");
      return;
    }
    setSavingEdit(true);
    setEditError("");
    try {
      const res = await apiClient.put(`/sales/${editTarget.id}`, {
        saleDate: editForm.saleDate || undefined,
        customerId: editForm.customerId || null,
        notes: editForm.notes,
        correctionReason: editForm.correctionReason.trim(),
      });
      setEditTarget(null);
      showNotice("success", res.data?.message || `Sale ${editTarget.reference} updated.`);
      await fetchSales();
    } catch (err) {
      setEditError(extractApiError(err, "Failed to update sale."));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteSale = async (e) => {
    e.preventDefault();
    if (!deleteTarget || deleting) return;
    if (deleteReason.trim().length < 3) {
      setDeleteError("A mandatory reason (at least 3 characters) is required.");
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await apiClient.delete(`/sales/${deleteTarget.id}`, {
        data: { reason: deleteReason.trim() },
      });
      setDeleteTarget(null);
      setDeleteReason("");
      showNotice("success", res.data?.message || `Sale ${deleteTarget.reference} processed safely.`);
      await fetchSales();
    } catch (err) {
      setDeleteError(extractApiError(err, "Failed to delete/archive sale."));
    } finally {
      setDeleting(false);
    }
  };

  const columns = [
    {
      title: "Customer Name",
      dataIndex: "customer",
      sorter: (a, b) => a.customer.localeCompare(b.customer),
      render: (text) => (
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-circle bg-light border d-inline-flex align-items-center justify-content-center text-muted"
            style={{ width: 30, height: 30 }}
          >
            <i className="ti ti-user fs-14" />
          </span>
          <span className="fw-medium text-dark">{text}</span>
        </div>
      ),
    },
    {
      title: "Reference",
      dataIndex: "reference",
      sorter: (a, b) => a.reference.localeCompare(b.reference),
    },
    {
      title: "Date",
      dataIndex: "date",
      sorter: (a, b) =>
        new Date(a.saleDate || a.createdAt || 0).getTime() - new Date(b.saleDate || b.createdAt || 0).getTime(),
    },
    {
      title: "Status",
      dataIndex: "status",
      sorter: (a, b) => a.status.localeCompare(b.status),
      render: (status) => {
        const cls =
          status === "Completed"
            ? "bg-success"
            : status === "Pending"
              ? "bg-warning text-dark"
              : "bg-secondary";
        return <span className={`badge ${cls} fw-medium fs-10`}>{status}</span>;
      },
    },
    {
      title: "Grand Total",
      dataIndex: "total",
      sorter: (a, b) => a.totalNum - b.totalNum,
    },
    {
      title: "Paid",
      dataIndex: "paid",
      sorter: (a, b) => a.paidNum - b.paidNum,
    },
    {
      title: "Due",
      dataIndex: "due",
      sorter: (a, b) => a.dueNum - b.dueNum,
    },
    {
      title: "Payment Status",
      dataIndex: "paymentstatus",
      sorter: (a, b) => a.paymentstatus.localeCompare(b.paymentstatus),
      render: (ps, record) => {
        const isVoidOrArchived = ["VOIDED", "CANCELLED", "ARCHIVED"].includes(record?.rawStatus);
        const cls =
          ps === "Paid"
            ? "badge-soft-success"
            : ps === "Partial"
              ? "badge-soft-warning"
              : "badge-soft-danger";
        return (
          <span
            className={`badge badge-xs shadow-none ${cls}`}
            title={
              isVoidOrArchived
                ? `Historical payment state at time of sale (Sale is ${record.status})`
                : undefined
            }
          >
            <i className="ti ti-point-filled me-1"></i>
            {ps}
            {isVoidOrArchived ? " (Hist.)" : ""}
          </span>
        );
      },
    },
    {
      title: "Biller",
      dataIndex: "biller",
      sorter: (a, b) => a.biller.localeCompare(b.biller),
    },
    {
      title: "",
      dataIndex: "action",
      key: "action",
      render: (_, record) => {
        const canVoid =
          record.rawStatus !== "VOIDED" &&
          record.rawStatus !== "CANCELLED" &&
          record.rawStatus !== "ARCHIVED" &&
          !record.hasReturns &&
          !record.shiftClosed;
        const voidTooltip =
          record.rawStatus === "VOIDED" || record.rawStatus === "CANCELLED" || record.rawStatus === "ARCHIVED"
            ? "Already voided/archived"
            : record.hasReturns
              ? "Has linked returns — use Sales Return"
              : record.shiftClosed
                ? "Shift closed — use Sales Return"
                : "Void / Cancel Sale";

        return (
          <div className="action-table-data">
            <div className="edit-delete-action d-flex align-items-center gap-1 flex-nowrap">
              <button
                type="button"
                className="btn btn-link p-2 text-primary border-0 bg-transparent"
                title="Sale Details"
                onClick={() => setViewSale(record)}
              >
                <i className="ti ti-eye fs-16" />
              </button>
              <button
                type="button"
                className="btn btn-link p-2 text-dark border-0 bg-transparent"
                title="Print Thermal Receipt"
                onClick={() => setReceiptSale(record.rawSale)}
              >
                <i className="ti ti-printer fs-16" />
              </button>
              {isSuperAdmin && (
                <>
                  <button
                    type="button"
                    className="btn btn-link p-2 text-primary border-0 bg-transparent"
                    title="Edit Sale (Super Admin)"
                    aria-label="Edit Sale"
                    onClick={() => openEditSale(record)}
                  >
                    <i className="ti ti-edit fs-16" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-link p-2 text-danger border-0 bg-transparent"
                    title={
                      record.rawStatus === "VOIDED" || record.rawStatus === "CANCELLED"
                        ? "Archive Voided Sale (Super Admin)"
                        : "Delete / Archive Sale (Super Admin)"
                    }
                    aria-label="Delete Sale"
                    disabled={record.rawStatus === "ARCHIVED"}
                    onClick={() => {
                      setDeleteError("");
                      setDeleteReason("");
                      setDeleteTarget(record);
                    }}
                  >
                    <i className="ti ti-trash fs-16" aria-hidden="true" />
                  </button>
                </>
              )}
              {canVoidSale && (
                <button
                  type="button"
                  className={`btn btn-link p-2 border-0 bg-transparent ${
                    canVoid ? "text-danger" : "text-muted opacity-50"
                  }`}
                  title={voidTooltip}
                  disabled={!canVoid}
                  onClick={() => {
                    setVoidError("");
                    setVoidReason("");
                    setVoidTarget(record);
                  }}
                >
                  <i className="ti ti-ban fs-16" />
                </button>
              )}
            </div>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">{title}</h4>
                <h6>{subtitle}</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handleExportPdf} onExcel={handleExportExcel} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            {canCreateSale && (
              <div className="page-btn">
                <button type="button" className="btn btn-primary" onClick={handleAddSalesClick}>
                  <i className="ti ti-circle-plus me-1"></i>
                  {isPosChannel ? "New POS Sale" : "Add Sales"}
                </button>
              </div>
            )}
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
                    placeholder="Search invoice #, customer, or biller..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    aria-label="Search sales"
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
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="sales-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                    From
                  </label>
                  <input
                    id="sales-from-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 148, height: 34 }}
                    aria-label="From Date"
                    title="From Date"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => setFromDate(e.target.value)}
                  />
                </div>
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="sales-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                    To
                  </label>
                  <input
                    id="sales-to-date"
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minWidth: 148, height: 34 }}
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
                  style={{ height: 34, flex: "0 0 auto" }}
                  onClick={resetDateFilters}
                  disabled={!fromDate && !toDate}
                  title="Reset Dates"
                >
                  Reset Dates
                </button>
                {canFilterByStore && stores.length > 0 && (
                  <select
                    className="form-select form-select-sm"
                    style={{ width: "auto", minWidth: 155 }}
                    value={storeFilter}
                    onChange={(e) => setStoreFilter(e.target.value)}
                    aria-label="Filter by store or branch"
                  >
                    <option value="ALL">Store: All Stores</option>
                    {stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 145 }}
                  value={customerFilter}
                  onChange={(e) => setCustomerFilter(e.target.value)}
                  aria-label="Filter by customer"
                >
                  <option value="ALL">Customer: All</option>
                  <option value="WALK_IN">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 125 }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                >
                  <option value="ALL">Status: All</option>
                  {isSuperAdmin && <option value="ARCHIVED">Archived (Super Admin)</option>}
                  <option value="COMPLETED">Completed</option>
                  <option value="PENDING">Pending</option>
                  <option value="VOIDED">Voided</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 145 }}
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  aria-label="Filter by payment status"
                >
                  <option value="ALL">Payment: All</option>
                  <option value="PAID">Paid</option>
                  <option value="PARTIAL">Partial</option>
                  <option value="UNPAID">Unpaid</option>
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: "auto", minWidth: 145 }}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Sort or filter by date"
                >
                  <option value="ALL">Sort: Recently Added</option>
                  <option value="LAST_7_DAYS">Last 7 Days</option>
                  <option value="LAST_30_DAYS">Last 30 Days</option>
                  <option value="OLDEST">Oldest First</option>
                </select>
                {hasActiveFilters && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={resetFilters}
                  >
                    Reset
                  </button>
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
                    <p className="text-muted mt-2">Loading sales...</p>
                  </div>
                )}
                {!loading && error && (
                  <div className="text-center py-5">
                    <i className="ti ti-alert-triangle fs-40 text-danger d-block mb-2" />
                    <h5 className="text-danger">Could not load sales</h5>
                    <p className="text-muted">{error}</p>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fetchSales()}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!loading && !error && filteredData.length === 0 && (
                  <div className="text-center py-5 text-muted">
                    <i className="ti ti-receipt-off fs-36 d-block mb-2 opacity-50" />
                    <h6 className="mb-1">No sales found</h6>
                    <p className="small mb-0">
                      {hasActiveFilters
                        ? "Try clearing or adjusting your active filters."
                        : "Sales records will appear here once transactions are recorded."}
                    </p>
                  </div>
                )}
                {!loading && !error && filteredData.length > 0 && (
                  <Table key={tableResetKey} columns={columns} dataSource={filteredData} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* Create Online Sale Modal */}
      {createOpen && (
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
                  <h4 className="mb-0">Create Online Sale</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={createSubmitting}
                  onClick={() => setCreateOpen(false)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleCreateOnlineSale}>
                <div className="modal-body">
                  {createError && <div className="alert alert-danger py-2">{createError}</div>}
                  {onlineSaleScopeError && (
                    <div className="alert alert-warning py-2 small">{onlineSaleScopeError}</div>
                  )}

                  <div className="row g-3 mb-3">
                    <div className="col-md-3">
                      <label className="form-label" htmlFor="online-sale-warehouse">Warehouse</label>
                      <select
                        id="online-sale-warehouse"
                        aria-label="Online Sale Warehouse"
                        className="form-select"
                        value={selectedWarehouseId}
                        disabled={isOnlineWarehouseLocked || warehouses.length === 0}
                        onChange={async (e) => {
                          const nextWhId = e.target.value;
                          setSelectedWarehouseId(nextWhId);
                          setCartLines([]);
                          const whObj = warehouses.find((w) => w.id === nextWhId);
                          const nextStoreId = whObj?.storeId || onlineSaleStoreId;
                          if (nextStoreId) setOnlineSaleStoreId(nextStoreId);
                          const items = await fetchOnlineProductsForContext(
                            nextStoreId,
                            nextWhId,
                            effectiveOnlinePricingCategory
                          );
                          const first = items[0] || null;
                          setSelectedProdId(first?.id || "");
                          setSelectedVarId(first?.variants?.[0]?.id || "");
                        }}
                      >
                        {warehouses.length === 0 ? (
                          <option value="">No Authorized Warehouse</option>
                        ) : (
                          warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label">Customer</label>
                      <select
                        className="form-select"
                        value={selectedCustomerId}
                        onChange={(e) => setSelectedCustomerId(e.target.value)}
                      >
                        <option value="">Walk-in Customer</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.phone ? `(${c.phone})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label" htmlFor="online-sale-pricing-category">
                        Pricing Category
                      </label>
                      <select
                        id="online-sale-pricing-category"
                        aria-label="Online Sale Pricing Category"
                        className="form-select"
                        value={effectiveOnlinePricingCategory}
                        disabled={Boolean(selectedOnlineCustomer) || onlinePricingAccess.availableCategories.length === 0}
                        onChange={async (e) => {
                          const nextCat = e.target.value;
                          setOnlinePricingCategory(nextCat);
                          const items = await fetchOnlineProductsForContext(
                            onlineSaleStoreId,
                            selectedWarehouseId,
                            nextCat
                          );
                          setCartLines((prev) =>
                            prev.map((l) => {
                              const match = items.find((p) => p.id === l.productId);
                              return match
                                ? { ...l, unitPrice: resolveCreateSaleProductRate(match, nextCat) }
                                : l;
                            })
                          );
                        }}
                      >
                        {selectedOnlineCustomer ? (
                          <option value={effectiveOnlinePricingCategory}>
                            {formatPricingCategoryLabel(effectiveOnlinePricingCategory)}
                          </option>
                        ) : (
                          onlinePricingAccess.availableCategories.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.label}
                            </option>
                          ))
                        )}
                      </select>
                      {onlineCustomerCategoryBlocked && (
                        <div className="text-danger small mt-1">
                          This customer pricing category is not permitted for your branch.
                        </div>
                      )}
                    </div>
                    <div className="col-md-3">
                      <label className="form-label">Payment Method</label>
                      <select
                        className="form-select"
                        value={paymentMode}
                        onChange={(e) => setPaymentMode(e.target.value)}
                      >
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="SPLIT">Split Payment</option>
                      </select>
                    </div>
                  </div>

                  {/* Product & Variant Picker */}
                  <div className="border rounded p-3 mb-3 bg-light">
                    <div className="row g-2 align-items-end">
                      <div className="col-md-4">
                        <label className="form-label small mb-1">Search Product / SKU</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Name or SKU..."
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
                            const p = products.find((x) => x.id === e.target.value);
                            setSelectedProdId(e.target.value);
                            setSelectedVarId(p?.variants?.[0]?.id || "");
                          }}
                        >
                          <option value="">Select Product</option>
                          {matchingProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.sku}) — Rs {resolveCreateSaleProductRate(p, effectiveOnlinePricingCategory)}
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
                          onClick={handleAddCartLine}
                        >
                          Add Item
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
                          {activeProduct.variants.map((v) => {
                            const sellable = getSellableStock(activeProduct, v, selectedWarehouseId);
                            return (
                              <option key={v.id} value={v.id}>
                                {v.color} / {v.size} ({v.sku}) — Available: {sellable}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                    {activeProduct && (
                      <div className="small text-muted mt-2">
                        Available in <strong>{selectedWarehouseName}</strong>:{" "}
                        <strong>{activeAvailableStock}</strong> {activeProduct.unit || "Pcs"}
                        {activeVariant &&
                          Number(activeVariant.stockQty || 0) !== activeWarehouseStock && (
                            <span className="ms-2 text-warning">
                              (Warehouse: {activeWarehouseStock} / Variant:{" "}
                              {Number(activeVariant.stockQty || 0)})
                            </span>
                          )}
                      </div>
                    )}
                  </div>

                  {/* Cart Lines */}
                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered mb-0 small">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Variant</th>
                          <th className="text-end">Price</th>
                          <th className="text-end">Qty</th>
                          <th className="text-end">Subtotal</th>
                          <th style={{ width: 44 }} />
                        </tr>
                      </thead>
                      <tbody>
                        {cartLines.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="text-center text-muted py-3">
                              No items added yet.
                            </td>
                          </tr>
                        ) : (
                          cartLines.map((l) => (
                            <tr key={l.key}>
                              <td>{l.productName}</td>
                              <td>{l.variantLabel}</td>
                              <td className="text-end">{formatPkr(l.unitPrice)}</td>
                              <td className="text-end">{l.quantity}</td>
                              <td className="text-end fw-semibold">
                                {formatPkr(l.unitPrice * l.quantity)}
                              </td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm text-danger p-0"
                                  onClick={() =>
                                    setCartLines((prev) => prev.filter((x) => x.key !== l.key))
                                  }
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

                  {/* Totals & Payment */}
                  <div className="row g-3 mb-3">
                    <div className="col-md-4">
                      <label className="form-label">Order Discount (PKR)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={discountAmount}
                        onChange={(e) => setDiscountAmount(e.target.value)}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Shipping Fee (PKR)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={shippingFee}
                        onChange={(e) => setShippingFee(e.target.value)}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">
                        {paymentMode === "SPLIT" ? "Cash Amount (PKR)" : "Amount Paid (PKR)"}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        placeholder={String(grandTotal)}
                        value={tenderedPrimary}
                        onChange={(e) => setTenderedPrimary(e.target.value)}
                      />
                    </div>
                  </div>

                  {paymentMode === "SPLIT" && (
                    <div className="row g-3 mb-3">
                      <div className="col-md-6">
                        <label className="form-label">Second Payment Method</label>
                        <select
                          className="form-select"
                          value={splitMethod2}
                          onChange={(e) => setSplitMethod2(e.target.value)}
                        >
                          <option value="CARD">Card</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                        </select>
                      </div>
                      <div className="col-md-6">
                        <label className="form-label">Second Amount (PKR)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="form-control"
                          value={tenderedSecondary}
                          onChange={(e) => setTenderedSecondary(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="alert alert-light border py-2 px-3 small d-flex justify-content-between flex-wrap gap-2 mb-3">
                    <span>
                      Subtotal: <strong>{formatPkr(cartSubtotal)}</strong>
                    </span>
                    {cartTax > 0 && (
                      <span>
                        Tax: <strong>{formatPkr(cartTax)}</strong>
                      </span>
                    )}
                    <span>
                      Payable: <strong>{formatPkr(grandTotal)}</strong>
                    </span>
                    {duePreview > 0 ? (
                      <span className="text-warning">
                        Due (Partial): <strong>{formatPkr(duePreview)}</strong>
                      </span>
                    ) : (
                      <span>
                        Change: <strong>{formatPkr(cashChange)}</strong>
                      </span>
                    )}
                  </div>

                  <div className="mb-0">
                    <label className="form-label">Notes (Optional)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Delivery instructions or order notes"
                      value={saleNotes}
                      onChange={(e) => setSaleNotes(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={createSubmitting}
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={createSubmitting || cartLines.length === 0}
                  >
                    {createSubmitting ? "Saving..." : "Complete Online Sale"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* View Sale Details Modal */}
      {viewSale && (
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
                  <h4 className="mb-0">Sale Details — {viewSale.reference}</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  onClick={() => setViewSale(null)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="modal-body">
                <div className="row g-2 mb-3 small">
                  <div className="col-md-4">
                    <strong>Customer:</strong> {viewSale.customer}
                  </div>
                  <div className="col-md-4">
                    <strong>Date:</strong> {viewSale.date}
                  </div>
                  <div className="col-md-4">
                    <strong>Channel:</strong> {viewSale.channel}
                  </div>
                  <div className="col-md-4">
                    <strong>Status:</strong> {viewSale.status}
                  </div>
                  <div className="col-md-4">
                    <strong>Payment Status:</strong> {viewSale.paymentstatus}
                  </div>
                  <div className="col-md-4">
                    <strong>Biller:</strong> {viewSale.biller}
                  </div>
                </div>

                <div className="table-responsive mb-3">
                  <table className="table table-sm table-bordered mb-0 small">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Variant</th>
                        <th className="text-end">Qty</th>
                        <th className="text-end">Unit Price</th>
                        <th className="text-end">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewSale.rawSale?.items || []).map((item) => (
                        <tr key={item.id}>
                          <td>{item.product?.name || "—"}</td>
                          <td>
                            {[item.color, item.size].filter(Boolean).join(" / ") || "Standard"}
                          </td>
                          <td className="text-end">{Number(item.quantity)}</td>
                          <td className="text-end">{formatPkr(item.unitPrice)}</td>
                          <td className="text-end fw-semibold">
                            {formatPkr(item.totalPrice ?? item.subtotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="row g-2 small">
                  <div className="col-md-6">
                    <strong>Payments:</strong>
                    <ul className="list-unstyled mb-0 mt-1">
                      {(viewSale.rawSale?.payments || []).map((p) => (
                        <li key={p.id}>
                          {p.method}: <strong>{formatPkr(p.amount)}</strong>
                          {p.referenceNumber || p.referenceNo
                            ? ` (${p.referenceNumber || p.referenceNo})`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="col-md-6 text-md-end">
                    <div>Grand Total: <strong>{viewSale.total}</strong></div>
                    <div>Paid: <strong className="text-success">{viewSale.paid}</strong></div>
                    <div>Due: <strong className="text-danger">{viewSale.due}</strong></div>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline-primary"
                  onClick={() => {
                    setReceiptSale(viewSale.rawSale);
                    setViewSale(null);
                  }}
                >
                  <i className="ti ti-printer me-1" />
                  Print Receipt
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setViewSale(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Safe Void / Cancel Sale Modal */}
      {canVoidSale && voidTarget && (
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
                  <h4 className="mb-0">Void / Cancel Sale</h4>
                </div>
                <button
                  type="button"
                  className="close bg-danger text-white fs-16 btn-close"
                  aria-label="Close"
                  disabled={voiding}
                  onClick={() => {
                    setVoidTarget(null);
                    setVoidError("");
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <form onSubmit={handleConfirmVoid}>
                <div className="modal-body">
                  {voidError && <div className="alert alert-danger py-2 mb-3">{voidError}</div>}
                  <div className="alert alert-warning small mb-3">
                    <strong>Audit Trail Protection:</strong> Completed sales are never permanently
                    deleted. Voiding invoice <strong>{voidTarget.reference}</strong> (
                    <strong>{voidTarget.total}</strong>) requires ADMIN/SUPER_ADMIN authorization,
                    preserves the original invoice and payments for audit, and restores sold stock
                    only if no returns exist and the cash register shift is not closed.
                  </div>
                  <div className="mb-0">
                    <label className="form-label">
                      Cancellation / Void Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Explain why this sale is being voided..."
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={voiding}
                    onClick={() => {
                      setVoidTarget(null);
                      setVoidError("");
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-danger" disabled={voiding}>
                    {voiding ? "Voiding..." : "Confirm Void Sale"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Exclusive Edit Sale Modal */}
      {isSuperAdmin && editTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
        >
          <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h4 className="mb-0">Edit Sale — {editTarget.reference}</h4>
                  <small className="text-muted">Super Admin audited sale correction</small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={savingEdit}
                  onClick={() => setEditTarget(null)}
                />
              </div>
              <form onSubmit={handleSaveEditSale}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2 small">{editError}</div>}

                  <div className="row g-2 small border rounded p-3 bg-light mb-3">
                    <div className="col-md-3"><strong>Sale Reference:</strong><div>{editTarget.reference}</div></div>
                    <div className="col-md-3"><strong>Store / Branch:</strong><div>{editTarget.storeName || editTarget.rawSale?.store?.name || "—"}</div></div>
                    <div className="col-md-3"><strong>Biller:</strong><div>{editTarget.biller}</div></div>
                    <div className="col-md-3">
                      <strong>Status / Payment:</strong>
                      <div>{editTarget.status} / {editTarget.paymentstatus}</div>
                    </div>
                  </div>

                  {["VOIDED", "CANCELLED", "ARCHIVED"].includes(editTarget.rawStatus) && (
                    <div className="alert alert-warning py-2 small d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                      <span>
                        This sale is already <strong>{editTarget.status}</strong> and cannot be reactivated by changing status. You may update audited metadata below or create a linked replacement sale.
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => {
                          setEditTarget(null);
                          navigate("/create-sale");
                        }}
                      >
                        Create Replacement Sale &rarr;
                      </button>
                    </div>
                  )}

                  <div className="row g-3 mb-3">
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Sale Date</label>
                      <input
                        type="date"
                        className="form-control form-control-sm"
                        value={editForm.saleDate}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, saleDate: e.target.value }))}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Customer</label>
                      <select
                        className="form-select form-select-sm"
                        value={editForm.customerId}
                        disabled={editTarget.dueNum > 0}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, customerId: e.target.value }))}
                      >
                        <option value="">Walk-in Customer</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                      {editTarget.dueNum > 0 && (
                        <div className="form-text">Customer locked on sales with unpaid credit balance.</div>
                      )}
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Financial Summary (Protected)</label>
                      <div className="border rounded p-2 bg-light small">
                        Total: <strong>{editTarget.total}</strong> | Paid: <strong className="text-success">{editTarget.paid}</strong> | Due: <strong className="text-danger">{editTarget.due}</strong>
                      </div>
                    </div>
                  </div>

                  {/* Line Items Read-Only Reference */}
                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered mb-0 small">
                      <thead className="table-light">
                        <tr>
                          <th>Product / Article</th>
                          <th>Variant</th>
                          <th>Pricing Tier</th>
                          <th className="text-end">Qty</th>
                          <th className="text-end">Unit Price</th>
                          <th className="text-end">Discount</th>
                          <th className="text-end">Tax</th>
                          <th className="text-end">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(editTarget.rawSale?.items || []).map((item) => (
                          <tr key={item.id}>
                            <td>{item.product?.articleCode ? `${item.product.articleCode} — ` : ""}{item.product?.name || "—"}</td>
                            <td>{item.variant ? `${item.variant.color || ""} ${item.variant.size || ""}`.trim() : "—"}</td>
                            <td>{item.appliedPricingCategory || "—"}</td>
                            <td className="text-end">{Number(item.quantity || 0)}</td>
                            <td className="text-end">{formatPkr(item.unitPrice)}</td>
                            <td className="text-end">{formatPkr(item.discountAmount)}</td>
                            <td className="text-end">{formatPkr(item.taxAmount)}</td>
                            <td className="text-end fw-semibold">{formatPkr(item.totalPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Notes / Remarks</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      value={editForm.notes}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, notes: e.target.value }))}
                    />
                  </div>

                  <div className="mb-0">
                    <label className="form-label small fw-semibold">
                      Correction Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required
                      minLength={3}
                      placeholder="Enter mandatory audit reason for editing this sale..."
                      value={editForm.correctionReason}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, correctionReason: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={savingEdit} onClick={() => setEditTarget(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Exclusive Delete / Archive Sale Confirmation Modal */}
      {isSuperAdmin && deleteTarget && (
        <div
          className="modal fade show d-block"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold text-danger mb-0">
                    {["VOIDED", "CANCELLED"].includes(deleteTarget.rawStatus)
                      ? "Archive Voided Sale"
                      : ["DRAFT", "PENDING"].includes(deleteTarget.rawStatus)
                        ? "Delete Unposted Sale"
                        : "Void & Archive Sale"}
                  </h5>
                  <small className="text-muted">Super Admin controlled sale management</small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                />
              </div>
              <form onSubmit={handleConfirmDeleteSale}>
                <div className="modal-body">
                  {deleteError && <div className="alert alert-danger py-2 small">{deleteError}</div>}

                  <div className="small bg-light border rounded p-2 mb-3">
                    <div><span className="text-muted">Sale Reference:</span> <strong>{deleteTarget.reference}</strong></div>
                    <div><span className="text-muted">Customer:</span> <strong>{deleteTarget.customername}</strong></div>
                    <div><span className="text-muted">Store:</span> <strong>{deleteTarget.storeName || deleteTarget.rawSale?.store?.name || "—"}</strong></div>
                    <div><span className="text-muted">Grand Total:</span> <strong>{deleteTarget.total}</strong></div>
                    <div><span className="text-muted">Paid / Due:</span> <strong>{deleteTarget.paid}</strong> / <strong>{deleteTarget.due}</strong></div>
                    <div><span className="text-muted">Current Status:</span> <strong>{deleteTarget.status}</strong></div>
                  </div>

                  <div className="alert alert-warning py-2 small mb-3">
                    <strong>Impact:</strong>{" "}
                    {["VOIDED", "CANCELLED"].includes(deleteTarget.rawStatus)
                      ? "This sale was already voided. Archiving removes it from the default active Sales List while preserving original transaction and audit history. Zero duplicate stock restoration or payment reversals will occur."
                      : ["DRAFT", "PENDING"].includes(deleteTarget.rawStatus)
                        ? "This unposted sale has no posted stock or payment records and will be safely deleted with an audit log entry."
                        : "This active sale will be safely voided (restoring stock and reversing unpaid receivables once) and archived from the default active Sales List while preserving full audit history."}
                  </div>

                  <div className="mb-0">
                    <label className="form-label small fw-semibold">
                      Mandatory Reason <span className="text-danger">*</span>
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      required
                      minLength={3}
                      placeholder="Explain why this sale is being deleted or archived..."
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-danger btn-sm" disabled={deleting}>
                    {deleting ? "Processing..." : "Confirm"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {receiptSale && (
        <ThermalReceiptModal
          saleData={receiptSale}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};

export default SalesOrdersView;
