import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import Select from "react-select";
import { all_routes } from '../../Router/all_routes';
import PosModals from '../../core/modals/pos-modal/posModals';
import { buildDefaultPricingCustomer, usePosStore } from '../../core/posStore';
import { useBarcodeScanner } from '../../core/hooks/useBarcodeScanner';
import { apiClient } from '../../core/apiClient';
import { CheckoutModal } from '../../core/modals/pos-modal/CheckoutModal';
import { ThermalReceiptModal } from '../../core/modals/pos-modal/ThermalReceiptModal';
import { CashRegisterModal } from '../../core/modals/pos-modal/CashRegisterModal';
import { ClothingExchangeModal } from '../../core/modals/pos-modal/ClothingExchangeModal';
import { PosSalesReturnModal } from '../../core/modals/pos-modal/PosSalesReturnModal';
import { SalesReturnReceiptModal } from '../../core/modals/pos-modal/SalesReturnReceiptModal';
import { formatCurrency } from '../../core/utils/businessSettings';
import { NO_PRODUCT_IMAGE, resolveMediaUrl } from '../../core/utils/mediaUrl';
import { formatPakistanPosDate } from '../../core/utils/pakistanClock';
import { getCurrentUser, isCashierUser } from '../../core/utils/rbac';
import {
  validatePosCartProtection,
  validatePosItemDiscount,
  validatePosQuantityInput,
  validateManualOverallDiscountInput,
} from '../../core/posDiscountProtection';
import {
  formatPricingCategoryLabel,
  getPricingCategoryBadgeClass,
  normalizePricingCategory,
} from '../../core/utils/customerPricing';

const PRICING_CATEGORY_OPTIONS = [
  {
    value: "__CAT_SUPER_WHOLESALE__",
    customerId: null,
    label: "Super Wholesale",
    rawName: "Super Wholesale",
    pricingCategory: "SUPER_WHOLESALE",
    customerType: "SUPER_WHOLESALE",
    isPricingCategory: true,
  },
  {
    value: "__CAT_WHOLESALE__",
    customerId: null,
    label: "Wholesale",
    rawName: "Wholesale",
    pricingCategory: "WHOLESALE",
    customerType: "WHOLESALE",
    isPricingCategory: true,
  },
  {
    value: "__CAT_WALK_IN__",
    customerId: null,
    label: "Retail / Walk-in",
    rawName: "Retail / Walk-in",
    pricingCategory: "WALK_IN",
    customerType: "WALK_IN",
    isPricingCategory: true,
  },
];

const DEFAULT_WALK_IN_OPTION = PRICING_CATEGORY_OPTIONS[2];

export function resolveEffectivePosPricingAccess(data) {
  const allCodes = ['SUPER_WHOLESALE', 'WHOLESALE', 'WALK_IN'];
  if (!data || !data.featureEnabled) {
    return {
      featureEnabled: false,
      restricted: false,
      allowedCategories: allCodes,
      defaultCategory: 'WALK_IN',
      configError: '',
    };
  }
  const rawAllowed = Array.isArray(data.allowedCategories)
    ? data.allowedCategories.map((c) => normalizePricingCategory(c)).filter((c, i, arr) => arr.indexOf(c) === i)
    : [];
  if (rawAllowed.length === 0) {
    return {
      featureEnabled: true,
      restricted: true,
      allowedCategories: [],
      defaultCategory: 'WALK_IN',
      configError: 'No authorized pricing category is configured for your branch and role. Please contact your administrator.',
    };
  }
  const requestedDefault = data.defaultCategory ? normalizePricingCategory(data.defaultCategory) : null;
  const effectiveDefault = requestedDefault && rawAllowed.includes(requestedDefault)
    ? requestedDefault
    : rawAllowed[0];
  return {
    featureEnabled: true,
    restricted: Boolean(data.restricted) || rawAllowed.length < allCodes.length,
    allowedCategories: rawAllowed,
    defaultCategory: effectiveDefault,
    configError: '',
  };
}

const Pos = () => {
  const [activeTab, setActiveTab] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState(null);
  const [customerOptions, setCustomerOptions] = useState([
    { label: "Pricing Categories", options: PRICING_CATEGORY_OPTIONS },
  ]);
  const [selectedVariants, setSelectedVariants] = useState({});
  const [scanMessage, setScanMessage] = useState('');
  const [businessSettings, setBusinessSettings] = useState(null);
  const [categories, setCategories] = useState([]);
  const [registerChecked, setRegisterChecked] = useState(false);
  const [registerContext, setRegisterContext] = useState(null);
  const [registerNotice, setRegisterNotice] = useState('');
  const [loadingLastReceipt, setLoadingLastReceipt] = useState(false);
  const [currentPktDate, setCurrentPktDate] = useState(() => formatPakistanPosDate(new Date()));
  const [qtyDrafts, setQtyDrafts] = useState({});
  const [discountDrafts, setDiscountDrafts] = useState({});
  const [orderDiscountDraft, setOrderDiscountDraft] = useState(null);
  const [branchPricingAccess, setBranchPricingAccess] = useState({
    featureEnabled: false,
    restricted: false,
    allowedCategories: ['SUPER_WHOLESALE', 'WHOLESALE', 'WALK_IN'],
    defaultCategory: 'WALK_IN',
    configError: '',
  });
  const [branchPricingAccessLoaded, setBranchPricingAccessLoaded] = useState(false);
  const [pricingRestrictionError, setPricingRestrictionError] = useState('');
  const userManuallyPickedCategoryRef = useRef(false);

  const currentUser = useMemo(() => getCurrentUser(), []);
  const isCashier = isCashierUser(currentUser);

  const allowedPricingCategories = useMemo(
    () =>
      branchPricingAccess?.featureEnabled && Array.isArray(branchPricingAccess?.allowedCategories) && branchPricingAccess.allowedCategories.length > 0
        ? branchPricingAccess.allowedCategories
        : ['SUPER_WHOLESALE', 'WHOLESALE', 'WALK_IN'],
    [branchPricingAccess]
  );

  const allowedPricingCategoryOptions = useMemo(
    () => PRICING_CATEGORY_OPTIONS.filter((opt) => allowedPricingCategories.includes(opt.pricingCategory)),
    [allowedPricingCategories]
  );

  useEffect(() => {
    const syncDate = () => setCurrentPktDate(formatPakistanPosDate(new Date()));
    syncDate();
    const timerId = window.setInterval(syncDate, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncDate();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Coupons state
  const [availableCoupons, setAvailableCoupons] = useState([]);
  const [couponInput, setCouponInput] = useState('');
  const [couponApplying, setCouponApplying] = useState(false);
  const [couponError, setCouponError] = useState('');

  // Quick Add Customer modal state
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [customerForm, setCustomerForm] = useState({
    name: '',
    customerType: 'WALK_IN',
    phone: '',
    email: '',
    address: '',
    discountType: 'PERCENTAGE',
    discountPercent: '0',
  });
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerFormError, setCustomerFormError] = useState('');

  // Modals state
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showExchangeModal, setShowExchangeModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [lastCompletedReturn, setLastCompletedReturn] = useState(null);
  const [showHeldOrdersModal, setShowHeldOrdersModal] = useState(false);

  const Location = useLocation();
  const navigate = useNavigate();

  // POS Zustand Store
  const {
    cart,
    customer,
    orderDiscount,
    orderTax,
    appliedCoupon,
    shippingFee,
    heldOrders,
    lastCompletedSale,
    activeRegisterSession,
    addItem,
    syncCartWithCatalog,
    removeItem,
    updateQuantity,
    updateUnitDiscount,
    setOrderDiscount,
    setOrderTax,
    clearCart,
    setCustomer,
    setDefaultPricingCategory,
    setLastCompletedSale,
    setActiveRegisterSession,
    applyCoupon,
    removeCoupon,
    holdCurrentOrder,
    recallOrder,
    deleteHeldOrder,
    getGrossSubtotal,
    getTotalItemDiscount,
    getSubtotal,
    getAutoTax,
    getTotalTax,
    getCustomerDiscountType,
    getCustomerDiscountPercent,
    getEffectiveOrderDiscount,
    getActiveDiscountSource,
    getGrandTotal,
    getItemCount
  } = usePosStore();

  const grossSubtotal = getGrossSubtotal();
  const totalItemDiscount = getTotalItemDiscount();
  const cartSubtotal = getSubtotal();
  const autoItemTax = getAutoTax();
  const effectiveOrderDiscount = getEffectiveOrderDiscount();
  const activeCustomerDiscountType = getCustomerDiscountType();
  const activeCustomerDiscountPct = getCustomerDiscountPercent();
  const activeDiscountSource = getActiveDiscountSource();
  const isManualOrderDiscountLocked = Boolean(appliedCoupon) || activeCustomerDiscountPct > 0;
  const hasManualBillAdjustment = (!isManualOrderDiscountLocked && Number(orderDiscount || 0) > 0) || Number(orderTax || 0) > 0;

  const cartValidation = useMemo(
    () =>
      validatePosCartProtection({
        cart,
        effectiveOrderDiscount,
        isCashier,
        qtyDrafts,
        discountDrafts,
        orderDiscountDraft,
        isManualOrderDiscountLocked,
      }),
    [
      cart,
      effectiveOrderDiscount,
      isCashier,
      qtyDrafts,
      discountDrafts,
      orderDiscountDraft,
      isManualOrderDiscountLocked,
    ]
  );

  // Clear drafts when cart becomes empty
  useEffect(() => {
    if (cart.length === 0) {
      setQtyDrafts({});
      setDiscountDrafts({});
      setOrderDiscountDraft(null);
    }
  }, [cart.length]);

  const isRegisterOpen = Boolean(activeRegisterSession);
  const activeStoreId = activeRegisterSession?.storeId || null;
  const prevActiveStoreIdRef = useRef(activeStoreId);

  // When switching active store/register, clear stale product list and prevent cross-store cart mixing
  useEffect(() => {
    const prevStoreId = prevActiveStoreIdRef.current;
    if (prevStoreId && activeStoreId && prevStoreId !== activeStoreId) {
      setProducts([]);
      if (usePosStore.getState().cart.length > 0) {
        clearCart();
        setRegisterNotice('Active store changed. Previous store cart was cleared to prevent mixing store inventories.');
        setTimeout(() => setRegisterNotice(''), 5000);
      }
    } else if (!activeStoreId) {
      setProducts([]);
    }
    prevActiveStoreIdRef.current = activeStoreId;
  }, [activeStoreId, clearCart]);

  // Initialize Hardware & Keyboard-Wedge Barcode Scanner (strictly scoped to active store)
  useBarcodeScanner({
    enabled: isRegisterOpen && Boolean(activeStoreId),
    storeId: activeStoreId,
    onScanSuccess: (item) => {
      setScanMessage(`Scanned: ${item.name}`);
      setTimeout(() => setScanMessage(''), 3000);
    },
    onOutOfStock: (_item, msg) => {
      setScanMessage(msg || 'This product is out of stock at the current store.');
      setTimeout(() => setScanMessage(''), 4000);
    },
    onScanError: (barcode) => {
      setScanMessage(`Barcode not found: ${barcode}`);
      setTimeout(() => setScanMessage(''), 3000);
    }
  });

  const customerPricingEnabled = Boolean(businessSettings?.customerPricing?.enabled);
  const activeCustomerCategory = normalizePricingCategory(
    customer?.pricingCategory || customer?.customerType
  );
  const isActiveCategoryRestricted = Boolean(
    branchPricingAccessLoaded &&
      branchPricingAccess?.featureEnabled &&
      (Boolean(branchPricingAccess?.configError) ||
        !allowedPricingCategories.includes(activeCustomerCategory))
  );
  const productsReqSeqRef = useRef(0);
  const pendingClearManualDiscountsRef = useRef(false);

  // Fetch effective Dynamic Branch-Based Pricing Category Access for active branch & role
  useEffect(() => {
    let cancelled = false;
    const scopedStoreId = activeRegisterSession?.storeId || currentUser?.storeId || undefined;
    setBranchPricingAccessLoaded(false);
    userManuallyPickedCategoryRef.current = false;
    apiClient
      .get('/settings/branch-pricing-access/effective', {
        params: scopedStoreId ? { storeId: scopedStoreId } : {},
      })
      .then((res) => {
        if (cancelled) return;
        const resolved = resolveEffectivePosPricingAccess(res.data?.success ? res.data?.data : null);
        setBranchPricingAccess(resolved);
        setDefaultPricingCategory(resolved.defaultCategory);
        if (resolved.configError) {
          setPricingRestrictionError(resolved.configError);
        } else {
          setPricingRestrictionError('');
        }

        // Synchronize initial generic customer to the branch's configured default category
        const stateNow = usePosStore.getState();
        const currCust = stateNow.customer;
        const currCat = normalizePricingCategory(currCust?.pricingCategory || currCust?.customerType);
        const currCartLen = stateNow.cart.length;
        if (!currCust?.id && currCartLen === 0) {
          const needsDefaultSync =
            !currCust?.pricingCategory ||
            !resolved.allowedCategories.includes(currCat) ||
            currCat !== resolved.defaultCategory;
          if (needsDefaultSync && resolved.allowedCategories.length > 0) {
            setCustomer(buildDefaultPricingCustomer(resolved.defaultCategory));
          }
        }
        setBranchPricingAccessLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setBranchPricingAccessLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeRegisterSession?.storeId, currentUser?.storeId, setCustomer, setDefaultPricingCategory]);

  // Safety guard: whenever cart is empty and a generic customer is on a restricted category (e.g. after reset/shift open), snap to authorized branch default
  useEffect(() => {
    if (!branchPricingAccessLoaded || !branchPricingAccess?.featureEnabled) return;
    if (branchPricingAccess.allowedCategories.length === 0) return;
    if (!customer?.id && cart.length === 0 && !branchPricingAccess.allowedCategories.includes(activeCustomerCategory)) {
      setCustomer(buildDefaultPricingCustomer(branchPricingAccess.defaultCategory));
      setPricingRestrictionError('');
    }
  }, [branchPricingAccessLoaded, branchPricingAccess, customer?.id, activeCustomerCategory, cart.length, setCustomer]);

  // Fetch live IN-STOCK products strictly scoped to the active register's store (never global combined stock)
  const loadProducts = useCallback((overrideStoreId, overrideCategory, syncOptions) => {
    const scopedStoreId = overrideStoreId || activeRegisterSession?.storeId || null;
    if (!scopedStoreId || !branchPricingAccessLoaded) {
      if (!scopedStoreId) {
        setProducts([]);
        setProductsLoading(false);
        setProductsError(null);
      }
      return;
    }
    const rawTargetCategory = overrideCategory || activeCustomerCategory;
    const targetCategory =
      branchPricingAccess?.featureEnabled && !allowedPricingCategories.includes(rawTargetCategory)
        ? branchPricingAccess.defaultCategory || 'WALK_IN'
        : rawTargetCategory;
    const reqSeq = ++productsReqSeqRef.current;
    const shouldClearDiscounts =
      Boolean(syncOptions?.clearManualDiscounts) || pendingClearManualDiscountsRef.current;
    pendingClearManualDiscountsRef.current = false;

    setProductsLoading(true);
    setProductsError(null);
    apiClient.get('/products', {
      params: {
        storeId: scopedStoreId,
        inStockOnly: true,
        limit: 100,
        customerCategory: targetCategory,
      },
    })
      .then((res) => {
        if (reqSeq !== productsReqSeqRef.current) return;
        if (res.data?.success && res.data.data?.items) {
          const inStockItems = res.data.data.items
            .filter((p) => Number(p.stockQuantity || 0) > 0)
            .map((p) => ({
              ...p,
              sellingPrice:
                p.customerPricingEnabled && p.effectiveSellingPrice !== undefined
                  ? p.effectiveSellingPrice
                  : p.sellingPrice,
            }));
          setProducts(inStockItems);
          syncCartWithCatalog(inStockItems, {
            repriceItems: Boolean(inStockItems[0]?.customerPricingEnabled || customerPricingEnabled),
            clearManualDiscounts: shouldClearDiscounts,
          });
        } else {
          setProducts([]);
        }
      })
      .catch((err) => {
        if (reqSeq !== productsReqSeqRef.current) return;
        setProductsError(err?.response?.data?.message || err.message || "Failed to load products. Check your connection.");
      })
      .finally(() => {
        if (reqSeq === productsReqSeqRef.current) {
          setProductsLoading(false);
        }
      });
  }, [activeRegisterSession?.storeId, activeCustomerCategory, branchPricingAccessLoaded, branchPricingAccess, allowedPricingCategories, customerPricingEnabled, syncCartWithCatalog]);

  const loadCustomers = useCallback(async () => {
    try {
      const res = await apiClient.get('/customers', { params: { limit: 500 } });
      if (res.data?.success && res.data.data?.items) {
        const registeredOpts = res.data.data.items.map((c) => {
          const discType = c.discountType === 'FIXED' ? 'FIXED' : 'PERCENTAGE';
          const val = Number(c.discountValue ?? c.discountPercent ?? 0);
          const pctSuffix = val > 0 ? (discType === 'FIXED' ? ` [Rs ${val} off]` : ` [${val}% off]`) : '';
          const pCat = normalizePricingCategory(c.pricingCategory || c.customerType);
          const catLabel = formatPricingCategoryLabel(pCat);
          return {
            value: c.id,
            customerId: c.id,
            label: `${c.name} — ${catLabel}${c.phone ? ` (${c.phone})` : ''}${pctSuffix}`,
            rawName: c.name,
            phone: c.phone || '',
            email: c.email || '',
            customerType: c.customerType || pCat,
            pricingCategory: pCat,
            discountType: discType,
            discountPercent: val,
            isPricingCategory: false,
          };
        });
        setCustomerOptions([
          { label: "Pricing Categories", options: allowedPricingCategoryOptions },
          ...(registeredOpts.length > 0
            ? [{ label: "Registered Customers", options: registeredOpts }]
            : []),
        ]);
        return registeredOpts;
      }
    } catch {
      setCustomerOptions([{ label: "Pricing Categories", options: allowedPricingCategoryOptions }]);
    }
    return [];
  }, [allowedPricingCategoryOptions]);

  // Keep Pricing Categories group synced immediately when branch access rules load
  useEffect(() => {
    setCustomerOptions((prev) => {
      const registeredGroup = prev.find((g) => g.label === "Registered Customers");
      return [
        { label: "Pricing Categories", options: allowedPricingCategoryOptions },
        ...(registeredGroup ? [registeredGroup] : []),
      ];
    });
  }, [allowedPricingCategoryOptions]);

  const loadAvailableCoupons = useCallback(async () => {
    try {
      const res = await apiClient.get('/promotions/coupons');
      if (res.data?.success && Array.isArray(res.data.data?.items)) {
        setAvailableCoupons(
          res.data.data.items.filter((c) => c.effectiveStatus === 'Active')
        );
      } else {
        setAvailableCoupons([]);
      }
    } catch {
      setAvailableCoupons([]);
    }
  }, []);

  // Check active cash register shift & branch context from backend (never rely on localStorage)
  const checkActiveRegister = useCallback(async (autoOpenIfMissing = false) => {
    try {
      const [res, ctxRes] = await Promise.all([
        apiClient.get('/pos/register/active'),
        apiClient.get('/pos/register/context').catch(() => ({ data: null })),
      ]);
      if (ctxRes?.data?.success && ctxRes.data.data) {
        setRegisterContext(ctxRes.data.data);
      }
      const session = res.data?.success ? res.data.data || null : null;
      setActiveRegisterSession(session);
      if (!session && autoOpenIfMissing) {
        setShowRegisterModal(true);
      }
    } catch {
      setActiveRegisterSession(null);
      if (autoOpenIfMissing) {
        setShowRegisterModal(true);
      }
    } finally {
      setRegisterChecked(true);
    }
  }, [setActiveRegisterSession]);

  useEffect(() => {
    loadProducts();
    checkActiveRegister(true);
    loadCustomers();
    loadAvailableCoupons();
    apiClient.get('/settings')
      .then((res) => {
        if (res.data?.success && res.data.data) {
          setBusinessSettings(res.data.data);
        }
      })
      .catch(() => {
        // Fallback to default PKR / 0% tax
      });
    // Fetch live categories from database
    apiClient.get('/catalog/categories')
      .then((res) => {
        const items = res.data?.data?.items || [];
        setCategories(items);
      })
      .catch(() => {
        setCategories([]);
      });
  }, [checkActiveRegister, loadCustomers, loadAvailableCoupons]);

  // Re-validate applied coupon whenever cart subtotal changes so discount stays backend-authoritative
  const currentSubtotal = getSubtotal();
  useEffect(() => {
    if (!appliedCoupon) return;
    if (cart.length === 0 || currentSubtotal <= 0) {
      removeCoupon();
      setCouponError('');
      return;
    }
    let cancelled = false;
    apiClient
      .post('/promotions/coupons/validate', {
        code: appliedCoupon.code,
        subtotal: currentSubtotal,
      })
      .then((res) => {
        if (cancelled) return;
        if (res.data?.success && res.data.data) {
          const nextDiscount = Number(res.data.data.discountAmount || 0);
          if (nextDiscount !== appliedCoupon.discountAmount) {
            applyCoupon({
              ...appliedCoupon,
              discountAmount: nextDiscount,
            });
          }
          setCouponError('');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err?.response?.data?.message || 'Coupon is no longer eligible for this cart.';
        removeCoupon();
        setCouponError(msg);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSubtotal, cart.length]);

  // Filter products by category and search term
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchCategory =
        activeTab === 'all' ||
        p.categoryCode === activeTab ||
        (p.categoryName && p.categoryName.toLowerCase().includes(activeTab.toLowerCase()));

      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.articleCode && p.articleCode.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q)) ||
        (p.variants && p.variants.some((v) =>
          v.sku.toLowerCase().includes(q) ||
          v.barcode?.includes(q) ||
          v.color.toLowerCase().includes(q) ||
          v.size.toLowerCase().includes(q)
        ));

      return matchCategory && matchSearch;
    });
  }, [products, activeTab, searchQuery]);

  // Handle Search input Enter key for manual barcode entry
  const handleSearchKeyDown = async (e) => {
    if (e.key === 'Enter' && searchQuery.trim().length >= 3) {
      e.preventDefault();
      if (!isRegisterOpen) {
        setShowRegisterModal(true);
        return;
      }
      try {
        const res = await apiClient.get(`/products/barcode/${encodeURIComponent(searchQuery.trim())}`, {
          params: {
            ...(activeStoreId ? { storeId: activeStoreId } : {}),
            customerCategory: activeCustomerCategory,
          },
        });
        if (res.data?.success && res.data.data) {
          const item = res.data.data;
          const availableStock = Number(item.stockQuantity ?? 0);
          if (availableStock <= 0 || item.inStockAtStore === false) {
            setScanMessage('This product is out of stock at the current store.');
            setTimeout(() => setScanMessage(''), 4000);
            return;
          }
          const cartKey = item.variantId ? `${item.id}_${item.variantId}` : item.id;
          const existingInCart = cart.find((c) => c.cartKey === cartKey);
          if (existingInCart && existingInCart.quantity + 1 > availableStock) {
            setScanMessage(`Only ${Math.floor(availableStock)} in stock at this store.`);
            setTimeout(() => setScanMessage(''), 4000);
            return;
          }
          const defaultTaxRate = Number(businessSettings?.tax?.rate || 0);
          const itemTaxRate = Number(item.taxRate || 0) > 0 ? Number(item.taxRate) : defaultTaxRate;
          addItem({
            id: item.id,
            variantId: item.variantId || null,
            name: item.name,
            articleCode: item.articleCode || null,
            unitName: item.unitName || "Pcs",
            size: item.size || null,
            color: item.color || null,
            sku: item.sku,
            sellingPrice:
              item.customerPricingEnabled && item.effectiveSellingPrice !== undefined
                ? item.effectiveSellingPrice
                : item.sellingPrice,
            taxRate: itemTaxRate,
            taxType: businessSettings?.tax?.type || 'EXCLUSIVE',
            image: item.image,
            stockQty: availableStock,
            maxDiscountPerPiece: item.maxDiscountPerPiece ?? null,
            hasValidCostPrice: item.hasValidCostPrice
          });
          setScanMessage(`Added: ${item.name}`);
          setSearchQuery('');
          setTimeout(() => setScanMessage(''), 3000);
        }
      } catch (err) {
        // Just leave the search query for listing filter
      }
    }
  };

  // Add Product to Cart with Selected Variant
  const handleAddProductWithVariant = (prod) => {
    if (!isRegisterOpen) {
      setShowRegisterModal(true);
      return;
    }
    const defaultTaxRate = Number(businessSettings?.tax?.rate || 0);
    const defaultTaxType = businessSettings?.tax?.type || 'EXCLUSIVE';
    const prodRate = Number(prod.taxRate || 0);
    const effectiveTaxRate = prodRate > 0 ? prodRate : defaultTaxRate;
    const selectedVariant = selectedVariants[prod.id] || (prod.variants && prod.variants[0]);
    const availableStock = selectedVariant
      ? Number(selectedVariant.stockQty ?? 0)
      : Number(prod.stockQuantity ?? 0);

    if (availableStock <= 0) {
      setScanMessage('This product is out of stock at the current store.');
      setTimeout(() => setScanMessage(''), 4000);
      return;
    }

    const cartKey = selectedVariant ? `${prod.id}_${selectedVariant.id}` : prod.id;
    const existingInCart = cart.find((c) => c.cartKey === cartKey);
    if (existingInCart && existingInCart.quantity + 1 > availableStock) {
      setScanMessage(`Only ${Math.floor(availableStock)} in stock at this store.`);
      setTimeout(() => setScanMessage(''), 4000);
      return;
    }

    if (selectedVariant) {
      addItem({
        id: prod.id,
        variantId: selectedVariant.id,
        name: `${prod.name} (${selectedVariant.color} - ${selectedVariant.size})`,
        articleCode: prod.articleCode || null,
        unitName: prod.unitName || prod.unit?.shortName || "Pcs",
        size: selectedVariant.size,
        color: selectedVariant.color,
        sku: selectedVariant.sku,
        sellingPrice: selectedVariant.price || prod.sellingPrice,
        taxRate: effectiveTaxRate,
        taxType: defaultTaxType,
        image: prod.image,
        stockQty: availableStock,
        maxDiscountPerPiece: selectedVariant.maxDiscountPerPiece ?? prod.maxDiscountPerPiece ?? null,
        hasValidCostPrice: selectedVariant.hasValidCostPrice ?? prod.hasValidCostPrice
      });
    } else {
      addItem({
        id: prod.id,
        name: prod.name,
        articleCode: prod.articleCode || null,
        unitName: prod.unitName || prod.unit?.shortName || "Pcs",
        sku: prod.sku,
        sellingPrice: prod.sellingPrice,
        taxRate: effectiveTaxRate,
        taxType: defaultTaxType,
        image: prod.image,
        stockQty: availableStock,
        maxDiscountPerPiece: prod.maxDiscountPerPiece ?? null,
        hasValidCostPrice: prod.hasValidCostPrice
      });
    }
  };

  // Open Checkout Modal
  const handleOpenCheckout = () => {
    if (!isRegisterOpen) {
      setShowRegisterModal(true);
      return;
    }
    if (cart.length === 0) return;
    if (!cartValidation.valid) return;
    if (isActiveCategoryRestricted) {
      setPricingRestrictionError('This customer pricing category is not permitted for your branch.');
      return;
    }
    setShowCheckoutModal(true);
  };

  const handleCheckoutSuccess = () => {
    setShowCheckoutModal(false);
    setShowReceiptModal(true);
    setCouponInput('');
    setCouponError('');
    checkActiveRegister(false);
    loadProducts();
    loadAvailableCoupons();
  };

  // Print Last Completed Sale Receipt (read-only; never prints unsaved cart)
  const handlePrintLastReceipt = async () => {
    if (loadingLastReceipt) return;
    setLoadingLastReceipt(true);
    try {
      const res = await apiClient.get('/pos/receipt/latest');
      if (res.data?.success && res.data.data) {
        setLastCompletedSale(res.data.data);
        setShowReceiptModal(true);
        return;
      }
      setRegisterNotice('No completed sale receipt found for your register or store.');
      setTimeout(() => setRegisterNotice(''), 5000);
    } catch (err) {
      if (lastCompletedSale) {
        setShowReceiptModal(true);
        return;
      }
      const msg =
        err?.response?.data?.message ||
        'No completed sale receipt found. Complete a sale before printing a receipt.';
      setRegisterNotice(msg);
      setTimeout(() => setRegisterNotice(''), 5000);
    } finally {
      setLoadingLastReceipt(false);
    }
  };

  // Validate & apply coupon using backend calculation
  const handleApplyCoupon = async (explicitCode) => {
    const codeToApply = String(explicitCode !== undefined ? explicitCode : couponInput).trim().toUpperCase();
    setCouponError('');
    if (!codeToApply) {
      setCouponError('Please enter or select a coupon code.');
      return;
    }
    if (cart.length === 0 || getSubtotal() <= 0) {
      setCouponError('Add products to the cart before applying a coupon.');
      return;
    }
    if (couponApplying) return;
    setCouponApplying(true);
    try {
      const res = await apiClient.post('/promotions/coupons/validate', {
        code: codeToApply,
        subtotal: getSubtotal(),
      });
      if (res.data?.success && res.data.data) {
        applyCoupon(res.data.data);
        setCouponInput(res.data.data.code);
        setCouponError('');
      }
    } catch (err) {
      const msg = err?.response?.data?.message || 'Invalid or ineligible coupon code.';
      setCouponError(msg);
    } finally {
      setCouponApplying(false);
    }
  };

  const handleRemoveCoupon = () => {
    removeCoupon();
    setCouponInput('');
    setCouponError('');
  };

  // Quick Add Customer from POS Customer Assignment
  const handleOpenAddCustomer = () => {
    setCustomerForm({
      name: '',
      customerType: branchPricingAccess?.defaultCategory || 'WALK_IN',
      phone: '',
      email: '',
      address: '',
    });
    setCustomerFormError('');
    setShowAddCustomerModal(true);
  };

  const handleCreateCustomer = async (e) => {
    e.preventDefault();
    if (customerSaving) return;
    setCustomerFormError('');

    const trimmedName = customerForm.name.trim();
    const trimmedPhone = customerForm.phone.trim();
    if (trimmedName.length < 2) {
      setCustomerFormError('Customer name must be at least 2 characters.');
      return;
    }
    if (!trimmedPhone) {
      setCustomerFormError('Phone number is required.');
      return;
    }

    setCustomerSaving(true);
    try {
      const res = await apiClient.post('/customers', {
        name: trimmedName,
        customerType: customerForm.customerType,
        phone: trimmedPhone,
        email: customerForm.email.trim() || undefined,
        address: customerForm.address.trim() || undefined,
      });

      if (res.data?.success && res.data.data) {
        const created = res.data.data;
        const createdCat = normalizePricingCategory(created.pricingCategory || created.customerType);
        await loadCustomers();
        setCustomer({
          id: created.id,
          name: created.name,
          phone: created.phone || '',
          email: created.email || '',
          customerType: created.customerType || createdCat,
          pricingCategory: createdCat,
          discountType: created.discountType === 'FIXED' ? 'FIXED' : 'PERCENTAGE',
          discountPercent: Number(created.discountValue ?? created.discountPercent ?? 0),
        });
        setShowAddCustomerModal(false);
        setRegisterNotice(`Customer "${created.name}" created and selected.`);
        setTimeout(() => setRegisterNotice(''), 4000);
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        'Unable to create customer. Please verify the details and try again.';
      setCustomerFormError(msg);
    } finally {
      setCustomerSaving(false);
    }
  };

  const selectedCustomerOption = useMemo(() => {
    if (!customer?.id) {
      const cat = normalizePricingCategory(customer?.pricingCategory || customer?.customerType);
      return (
        PRICING_CATEGORY_OPTIONS.find((opt) => opt.pricingCategory === cat) ||
        DEFAULT_WALK_IN_OPTION
      );
    }
    for (const group of customerOptions) {
      if (Array.isArray(group?.options)) {
        const found = group.options.find((opt) => opt.value === customer.id);
        if (found) return found;
      } else if (group?.value === customer.id) {
        return group;
      }
    }
    return {
      value: customer.id,
      customerId: customer.id,
      label: customer.name,
      pricingCategory: normalizePricingCategory(customer.pricingCategory || customer.customerType),
    };
  }, [customer, customerOptions]);

  const activeBranchName =
    activeRegisterSession?.storeName || registerContext?.assignedStoreName || '';

  const visibleHeldOrders = useMemo(() => {
    if (!activeRegisterSession?.storeId) return heldOrders;
    return heldOrders.filter(
      (ho) => !ho.storeId || ho.storeId === activeRegisterSession.storeId
    );
  }, [heldOrders, activeRegisterSession?.storeId]);

  useEffect(() => {
    if (activeRegisterSession?.storeId) {
      loadProducts(activeRegisterSession.storeId);
    }
  }, [activeRegisterSession?.storeId, loadProducts]);

  const registerStatusKind = activeRegisterSession
    ? 'OPEN'
    : registerContext?.configurationError
      ? 'UNCONFIGURED'
      : registerContext?.assignedRegisterReference
        ? 'CLOSED'
        : 'CLOSED';

  const registerBadgeLabel = useMemo(() => {
    if (!activeRegisterSession) {
      if (registerContext?.configurationError) return 'Register Not Configured';
      if (registerContext?.assignedRegisterReference) {
        return `${registerContext.assignedRegisterReference} · Shift Closed`;
      }
      return 'Register Closed';
    }
    if (activeRegisterSession.registerNumber) {
      return `REG: ${activeRegisterSession.registerNumber}`;
    }
    const sources = [
      activeRegisterSession.terminalId,
      activeRegisterSession.registerName,
      activeRegisterSession.registerId,
    ];
    for (const src of sources) {
      if (!src) continue;
      const matches = String(src).match(/\d+/g);
      if (matches && matches.length > 0) {
        const numStr = matches[matches.length - 1];
        return `REG: ${numStr.length === 1 ? numStr.padStart(2, '0') : numStr}`;
      }
    }
    const fallback =
      activeRegisterSession.registerReference ||
      activeRegisterSession.terminalId ||
      activeRegisterSession.registerName ||
      'Active';
    return /^REG:/i.test(fallback) ? fallback : `REG: ${fallback}`;
  }, [activeRegisterSession]);

  // Compute accurate Sales Tax label matching actual cart tax rates
  const cartTaxLabel = useMemo(() => {
    if (cart.length === 0) return `Sales Tax (${Number(businessSettings?.tax?.rate || 0)}%)`;
    const rates = Array.from(new Set(cart.map((c) => Number(c.taxRate || 0))));
    if (rates.length === 1) return `Sales Tax (${rates[0]}%)`;
    return 'Sales Tax';
  }, [cart, businessSettings]);

  return (
    <div className='main-wrapper pos-five'>
      <div className="page-wrapper pos-pg-wrapper ms-0">
        <div className="content pos-design p-0">
          <div className="row pos-wrapper">
            {/* Products Main Column (~60% desktop) */}
            <div className="col-12 pos-five-products-col d-flex">
              <div className="pos-categories tabs_wrapper p-0 flex-fill">
                <div className="content-wrap">
                  {/* Sub Header & Search Bar */}
                  <div className="tab-content-wrap">
                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2 p-3 bg-white border-bottom">
                      <div className="mb-1">
                        <h5 className="mb-1 fw-bold">Point of Sale</h5>
                        <p className="text-muted fs-12 mb-0">
                          {currentPktDate}
                        </p>
                      </div>
                      <div className="d-flex align-items-center flex-wrap gap-2">
                        <button
                          type="button"
                          id="all"
                          className={`btn btn-sm d-inline-flex align-items-center gap-1 ${activeTab === 'all' ? 'btn-primary' : 'btn-outline-secondary'}`}
                          onClick={() => setActiveTab('all')}
                        >
                          <img
                            src="assets/img/categories/category-01.svg"
                            alt="All"
                            style={{
                              width: '15px',
                              height: '15px',
                              filter: activeTab === 'all' ? 'brightness(0) invert(1)' : 'none',
                            }}
                          />
                          <span>All Items</span>
                        </button>
                        <div className="input-icon-start search-pos position-relative">
                          <span className="input-icon-addon">
                            <i className="ti ti-search" />
                          </span>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="Search or Scan Barcode (Enter)..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={handleSearchKeyDown}
                            data-barcode-input="true"
                          />
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-dark"
                          onClick={() => {
                            if (!isRegisterOpen) {
                              setShowRegisterModal(true);
                              return;
                            }
                            setShowReturnModal(true);
                          }}
                        >
                          <i className="ti ti-receipt-refund me-1" />
                          Return
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => setShowRegisterModal(true)}
                        >
                          <i className="ti ti-cash me-1" />
                          {isRegisterOpen ? 'Register Shift (Open)' : 'Register Shift'}
                        </button>
                      </div>
                    </div>

                    {registerNotice && (
                      <div className="alert alert-success alert-dismissible fade show py-2 px-3 m-3 mb-0 fs-13 d-flex align-items-center justify-content-between">
                        <span>
                          <i className="ti ti-circle-check me-2 fs-16" />
                          {registerNotice}
                        </span>
                        <button type="button" className="btn-close btn-sm" onClick={() => setRegisterNotice('')} aria-label="Close" />
                      </div>
                    )}

                    {registerChecked && !isRegisterOpen && (
                      <div className="alert alert-warning py-2 px-3 m-3 mb-0 fs-13 d-flex align-items-center justify-content-between">
                        <span>
                          <i className="ti ti-lock me-2 fs-16" />
                          <strong>POS Locked:</strong> Open a cash register shift to begin selling.
                        </span>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowRegisterModal(true)}>
                          Enter Opening Cash
                        </button>
                      </div>
                    )}

                    {scanMessage && (
                      <div className="alert alert-info py-2 px-3 m-3 mb-0 fs-13 d-flex align-items-center">
                        <i className="ti ti-barcode me-2 fs-16" />
                        {scanMessage}
                      </div>
                    )}

                    {/* Products Grid */}
                    <div className="pos-products p-3">
                      <div className="row g-3">
                        {productsLoading && (
                          <div className="col-12 text-center py-5">
                            <div className="spinner-border text-primary mb-2" role="status" />
                            <p className="text-muted mt-2">Loading products…</p>
                          </div>
                        )}
                        {!productsLoading && productsError && (
                          <div className="col-12 text-center py-5">
                            <i className="ti ti-wifi-off fs-40 text-danger mb-2 d-block" />
                            <h5 className="text-danger">Could not load products</h5>
                            <p className="text-muted">{productsError}</p>
                            <button className="btn btn-primary" onClick={loadProducts}>
                              <i className="ti ti-refresh me-1" />Retry
                            </button>
                          </div>
                        )}
                        {!productsLoading && !productsError && filteredProducts.map((prod) => {
                          const isCarted = cart.some(c => c.productId === prod.id);
                          const activeVar = selectedVariants[prod.id] || (prod.variants && prod.variants[0]);
                          const displayPrice = activeVar?.price || prod.sellingPrice;
                          const displayStock = activeVar ? Number(activeVar.stockQty ?? 0) : Number(prod.stockQuantity ?? 0);

                          return (
                            <div className="col-sm-6 col-md-6 col-lg-6 col-xl-4 col-xxl-3" key={prod.id}>
                              <div className={`product-info card mb-0 h-100 ${isCarted ? "active" : ""}`} tabIndex={0}>
                                <div
                                  className="pro-img cursor-pointer"
                                  onClick={() => handleAddProductWithVariant(prod)}
                                >
                                  <img
                                    src={resolveMediaUrl(prod.image)}
                                    alt={prod.name}
                                    onError={(e) => { e.currentTarget.src = NO_PRODUCT_IMAGE; }}
                                  />
                                  {isCarted && (
                                    <span>
                                      <i className="ti ti-circle-check-filled" />
                                    </span>
                                  )}
                                </div>

                                <div className="p-3 d-flex flex-column justify-content-between flex-grow-1">
                                  <div>
                                    <h6 className="cat-name fs-12 text-muted mb-1">
                                      {prod.categoryName || "Apparel"}
                                    </h6>
                                    <h6 className="product-name fs-14 fw-semibold text-truncate mb-2" title={prod.name}>
                                      {prod.name}
                                    </h6>

                                    {/* Clothing Size and Color Variant Selector Pills */}
                                    {prod.variants && prod.variants.length > 0 && (
                                      <div className="variant-pills d-flex flex-wrap gap-1 mb-2">
                                        {prod.variants.map((v) => {
                                          const isSelected = activeVar?.id === v.id;
                                          return (
                                            <button
                                              key={v.id}
                                              type="button"
                                              className={`badge border text-xs px-2 py-1 ${isSelected ? 'bg-primary text-white border-primary' : 'bg-light text-dark'}`}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setSelectedVariants(prev => ({ ...prev, [prod.id]: v }));
                                              }}
                                            >
                                              {v.size} {v.color ? `· ${v.color}` : ''}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  <div className="d-flex align-items-center justify-content-between price mt-2 pt-2 border-top">
                                    <div>
                                      <p className="text-gray-9 mb-0 fw-bold fs-15">
                                        Rs {Number(displayPrice).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                      </p>
                                      <small className={displayStock <= 0 ? "text-danger fw-medium" : "text-muted"} style={{ fontSize: '11px' }}>
                                        {displayStock <= 0 ? "Out of stock (0 pcs)" : `Stock: ${displayStock} pcs`}
                                      </small>
                                    </div>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary rounded-circle p-1 d-flex align-items-center justify-content-center"
                                      style={{ width: "32px", height: "32px" }}
                                      onClick={() => handleAddProductWithVariant(prod)}
                                      disabled={displayStock <= 0}
                                      title={displayStock <= 0 ? "Out of stock" : "Add Variant to Cart"}
                                    >
                                      <i className="ti ti-plus" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        {!productsLoading && !productsError && filteredProducts.length === 0 && (
                          <div className="col-12 text-center py-5">
                            <i className="ti ti-package-off fs-40 text-muted mb-2 d-block" />
                            <h5 className="text-muted">
                              {searchQuery ? `No products found matching "${searchQuery}"` : "No products available"}
                            </h5>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right-Hand Cart & Checkout Sidebar (~40% desktop) */}
            <div className="col-12 pos-five-cart-col ps-lg-0 theiaStickySidebar d-lg-flex">
              <aside className="product-order-list bg-secondary-transparent flex-fill">
                <div className="card h-100 mb-0 d-flex flex-column justify-content-between">
                  <div className="card-body p-3">
                    {/* Header */}
                    <div className="order-head d-flex align-items-center justify-content-between w-100 mb-3">
                      <div>
                        <h4 className="fw-bold mb-0">Active Register Cart</h4>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <div className="d-flex flex-column align-items-end">
                          <span
                            className={`badge fs-11 fw-semibold ${
                              registerStatusKind === 'UNCONFIGURED'
                                ? 'bg-danger text-white'
                                : registerStatusKind === 'CLOSED'
                                  ? 'bg-warning text-dark'
                                  : 'badge-dark'
                            }`}
                            title={
                              activeRegisterSession
                                ? `${activeRegisterSession.registerName || 'Cash Register'} (${activeBranchName || 'Branch'}) — Active Shift`
                                : registerContext?.configurationError || 'Cash register configured — Shift Closed'
                            }
                          >
                            {registerBadgeLabel}
                          </span>
                          {activeBranchName && (
                            <span
                              className="text-muted fw-medium d-inline-flex align-items-center gap-1 mt-1"
                              style={{ fontSize: '11px', lineHeight: 1.1 }}
                              data-testid="pos-active-branch-name"
                            >
                              <i className="ti ti-map-pin" style={{ fontSize: '11px' }} />
                              {activeBranchName}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn btn-link link-danger fs-16 p-0 border-0"
                          onClick={clearCart}
                          title="Clear Cart"
                        >
                          <i className="ti ti-trash-x-filled" />
                        </button>
                      </div>
                    </div>

                    {/* Customer Info */}
                    <div className="customer-info block-section mb-3">
                      <div className="d-flex align-items-center justify-content-between mb-2">
                        <h6 className="fs-13 fw-semibold mb-0">Customer Assignment</h6>
                        {customerPricingEnabled && (
                          <span
                            className={`badge ${getPricingCategoryBadgeClass(activeCustomerCategory)} fs-11 fw-semibold`}
                            title="Active Customer Pricing Category"
                          >
                            {formatPricingCategoryLabel(activeCustomerCategory)}
                          </span>
                        )}
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <div className="flex-grow-1">
                          <Select
                            options={customerOptions}
                            classNamePrefix="react-select select"
                            placeholder="Select Customer"
                            value={selectedCustomerOption}
                            onChange={(opt) => {
                              if (opt) {
                                const prevCat = activeCustomerCategory;
                                const nextCat = normalizePricingCategory(opt.pricingCategory || opt.customerType);
                                if (branchPricingAccess?.featureEnabled && !allowedPricingCategories.includes(nextCat)) {
                                  setPricingRestrictionError(
                                    'This customer pricing category is not permitted for your branch.'
                                  );
                                  return;
                                }
                                setPricingRestrictionError('');
                                userManuallyPickedCategoryRef.current = true;
                                const resolvedId = opt.isPricingCategory ? null : (opt.customerId ?? opt.value ?? null);
                                setCustomer({
                                  id: resolvedId,
                                  name: opt.rawName || opt.label,
                                  phone: resolvedId ? (opt.phone || '') : '',
                                  email: resolvedId ? (opt.email || '') : '',
                                  customerType: opt.customerType || nextCat,
                                  pricingCategory: nextCat,
                                  discountType: resolvedId && opt.discountType === 'FIXED' ? 'FIXED' : 'PERCENTAGE',
                                  discountPercent: resolvedId ? Number(opt.discountPercent || 0) : 0,
                                });
                                if (customerPricingEnabled && nextCat !== prevCat) {
                                  setDiscountDrafts({});
                                  pendingClearManualDiscountsRef.current = cart.length > 0;
                                  if (cart.length > 0) {
                                    setScanMessage(
                                      `Prices updated for ${formatPricingCategoryLabel(nextCat)}. Manual discounts cleared.`
                                    );
                                    setTimeout(() => setScanMessage(''), 4000);
                                  }
                                } else if (!customerPricingEnabled && nextCat !== "WALK_IN") {
                                  setScanMessage(
                                    'Customer-Based Pricing is currently OFF in Settings → POS Settings. Standard selling prices apply until activated by Super Admin.'
                                  );
                                  setTimeout(() => setScanMessage(''), 5000);
                                }
                              }
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          className="btn btn-teal btn-icon fs-18 d-flex align-items-center justify-content-center"
                          onClick={handleOpenAddCustomer}
                          title="Add New Customer"
                        >
                          <i className="ti ti-user-plus" />
                        </button>
                      </div>
                      {(pricingRestrictionError || isActiveCategoryRestricted) && (
                        <div className="alert alert-danger py-2 px-2 mt-2 mb-0 fs-12 d-flex align-items-start gap-2" role="alert">
                          <i className="ti ti-shield-lock fs-15 mt-1 flex-shrink-0" />
                          <span>
                            {pricingRestrictionError ||
                              'This customer pricing category is not permitted for your branch. Select an allowed pricing category to recalculate cart prices before checkout.'}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Order Details List */}
                    <div className="product-added block-section">
                      <div className="head-text d-flex align-items-center justify-content-between mb-2">
                        <div className="d-flex align-items-center">
                          <h6 className="me-2 mb-0 fw-bold">Order Details</h6>
                          <div className="badge bg-light text-gray-9 fs-12 fw-semibold py-1 px-2 border rounded">
                            Items : <span className="text-teal">{getItemCount()}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-link clear-icon fs-11 fw-medium text-danger text-decoration-none p-0"
                          onClick={clearCart}
                        >
                          Clear all
                        </button>
                      </div>

                      <div className="product-wrap">
                        {cart.length === 0 ? (
                          <div className="empty-cart text-center py-4 bg-light rounded border border-dashed my-2">
                            <div className="fs-32 text-muted mb-1">
                              <i className="ti ti-shopping-cart" />
                            </div>
                            <p className="fw-semibold text-muted mb-0">No Products Selected</p>
                            <small className="text-muted">Scan barcode or click items to add</small>
                          </div>
                        ) : (
                          <div className="product-list border-0 p-0" style={{ maxHeight: "280px", overflowY: "auto" }}>
                            <div className="table-responsive">
                              <table className="table table-borderless align-middle mb-0 w-100" style={{ tableLayout: "fixed" }}>
                                <thead>
                                  <tr>
                                    <th className="fw-bold bg-light fs-12 py-2" style={{ width: "34%" }}>Item</th>
                                    <th className="fw-bold bg-light fs-12 py-2 text-center" style={{ width: "25%" }}>QTY</th>
                                    <th
                                      className="fw-bold bg-light fs-12 py-2 text-end"
                                      style={{ width: "23%", whiteSpace: "nowrap" }}
                                      title="Discount amount applied to each individual piece. Total item discount = Quantity × Item Disc / Pcs."
                                    >
                                      Item Disc / Pcs
                                    </th>
                                    <th className="fw-bold bg-light fs-12 py-2 text-end" style={{ width: "18%" }}>Price</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {cart.map((item) => {
                                    const displayArticle =
                                      item.articleCode && String(item.articleCode).trim()
                                        ? String(item.articleCode).trim()
                                        : item.name;
                                    const unitPriceLabel = formatCurrency(item.price, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                                    const lineNet = Math.max(0, Math.round((item.price * item.quantity - Number(item.discount || 0)) * 100) / 100);
                                    return (
                                      <tr key={item.cartKey} className="border-bottom">
                                        <td className="py-2">
                                          <div className="d-flex align-items-start">
                                            <button
                                              type="button"
                                              className="btn btn-link text-danger p-0 me-2 delete-icon border-0"
                                              onClick={() => removeItem(item.cartKey)}
                                              title="Remove line"
                                            >
                                              <i className="ti ti-trash-x-filled" />
                                            </button>
                                            <div className="min-w-0">
                                              <h6
                                                className="fs-13 fw-semibold mb-0 text-truncate"
                                                style={{ maxWidth: "175px" }}
                                                title={item.name}
                                              >
                                                {displayArticle}
                                              </h6>
                                              {(item.size || item.color) && (
                                                <small className="text-muted d-block" style={{ fontSize: "10px" }}>
                                                  {item.color} {item.size ? `[${item.size}]` : ""}
                                                </small>
                                              )}
                                              <small className="text-muted d-block fw-medium" style={{ fontSize: "11px" }}>
                                                {unitPriceLabel}
                                              </small>
                                            </div>
                                          </div>
                                        </td>
                                        <td className="py-2">
                                          {(() => {
                                            const qtyDraftVal = Object.prototype.hasOwnProperty.call(qtyDrafts, item.cartKey)
                                              ? qtyDrafts[item.cartKey]
                                              : String(item.quantity);
                                            const qtyErr = cartValidation.itemQtyErrors[item.cartKey];
                                            const maxStock =
                                              typeof item.stockQty === "number" && Number.isFinite(item.stockQty)
                                                ? Math.floor(item.stockQty)
                                                : undefined;
                                            return (
                                              <div className="d-flex flex-column align-items-center">
                                                <div className="qty-item m-0 d-flex align-items-center justify-content-center">
                                                  <button
                                                    type="button"
                                                    className="btn btn-xs btn-light border p-0 px-2 fw-bold"
                                                    onClick={() => {
                                                      const nextQty = item.quantity - 1;
                                                      setQtyDrafts((prev) => {
                                                        const next = { ...prev };
                                                        delete next[item.cartKey];
                                                        return next;
                                                      });
                                                      updateQuantity(item.cartKey, nextQty);
                                                    }}
                                                  >
                                                    -
                                                  </button>
                                                  <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    aria-label={`Quantity for ${displayArticle}`}
                                                    className={`form-control form-control-sm text-center fw-bold mx-1 px-1 pos-no-spinner ${qtyErr ? "is-invalid border-danger" : ""}`}
                                                    style={{ width: "52px", fontSize: "12px", height: "26px" }}
                                                    value={qtyDraftVal}
                                                    onKeyDown={(e) => {
                                                      if ([".", ",", "-", "+", "e", "E"].includes(e.key)) {
                                                        e.preventDefault();
                                                      }
                                                    }}
                                                    onChange={(e) => {
                                                      const rawVal = e.target.value;
                                                      if (rawVal === "") {
                                                        setQtyDrafts((prev) => ({ ...prev, [item.cartKey]: "" }));
                                                        return;
                                                      }
                                                      const res = validatePosQuantityInput(rawVal, maxStock);
                                                      if (res.valid && res.value !== undefined) {
                                                        updateQuantity(item.cartKey, res.value);
                                                        setQtyDrafts((prev) => {
                                                          const next = { ...prev };
                                                          delete next[item.cartKey];
                                                          return next;
                                                        });
                                                      } else {
                                                        setQtyDrafts((prev) => ({ ...prev, [item.cartKey]: rawVal }));
                                                      }
                                                    }}
                                                    onBlur={() => {
                                                      if (qtyDraftVal === "") {
                                                        setQtyDrafts((prev) => {
                                                          const next = { ...prev };
                                                          delete next[item.cartKey];
                                                          return next;
                                                        });
                                                      }
                                                    }}
                                                  />
                                                  <button
                                                    type="button"
                                                    className="btn btn-xs btn-light border p-0 px-2 fw-bold"
                                                    onClick={() => {
                                                      const nextQty = item.quantity + 1;
                                                      const res = validatePosQuantityInput(nextQty, maxStock);
                                                      if (res.valid) {
                                                        setQtyDrafts((prev) => {
                                                          const next = { ...prev };
                                                          delete next[item.cartKey];
                                                          return next;
                                                        });
                                                        updateQuantity(item.cartKey, nextQty);
                                                      } else {
                                                        setQtyDrafts((prev) => ({ ...prev, [item.cartKey]: String(nextQty) }));
                                                      }
                                                    }}
                                                  >
                                                    +
                                                  </button>
                                                </div>
                                                {qtyErr && (
                                                  <div className="text-danger text-center mt-1" style={{ fontSize: "10px", lineHeight: 1.15, maxWidth: "120px" }}>
                                                    {qtyErr}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </td>
                                        <td className="py-2 text-end align-top" style={{ width: "22%", maxWidth: "110px", minWidth: "90px" }}>
                                          {(() => {
                                            const discDraftVal = Object.prototype.hasOwnProperty.call(discountDrafts, item.cartKey)
                                              ? discountDrafts[item.cartKey]
                                              : item.unitDiscount === 0
                                                ? ""
                                                : String(item.unitDiscount);
                                            const discErr = cartValidation.itemDiscountErrors[item.cartKey];
                                            const maxAllowedPerPiece =
                                              item.maxDiscountPerPiece !== null &&
                                              item.maxDiscountPerPiece !== undefined &&
                                              Number.isFinite(Number(item.maxDiscountPerPiece))
                                                ? Math.max(0, Math.floor(Number(item.maxDiscountPerPiece)))
                                                : null;
                                            const inlineDiscErr = discErr
                                              ? discErr.includes("Maximum allowed discount") && maxAllowedPerPiece !== null
                                                ? `Max discount: Rs ${maxAllowedPerPiece.toLocaleString("en-PK")}`
                                                : discErr
                                              : null;
                                            return (
                                              <div className="d-flex flex-column align-items-end w-100" style={{ minWidth: 0, maxWidth: "100%" }}>
                                                <input
                                                  type="number"
                                                  min="0"
                                                  step="1"
                                                  inputMode="numeric"
                                                  aria-label={`Item discount per piece for ${displayArticle}`}
                                                  className={`form-control form-control-sm text-end px-1 pos-no-spinner ${discErr ? "is-invalid border-danger" : ""}`}
                                                  style={{ width: "78px", maxWidth: "100%", marginLeft: "auto", fontSize: "12px" }}
                                                  value={discDraftVal}
                                                  placeholder="0"
                                                  title="Whole-number discount per piece in PKR. Total line discount = Qty × Discount / Pcs."
                                                  onKeyDown={(e) => {
                                                    if ([".", ",", "-", "+", "e", "E", "ArrowUp", "ArrowDown"].includes(e.key)) {
                                                      e.preventDefault();
                                                    }
                                                  }}
                                                  onWheel={(e) => e.currentTarget.blur()}
                                                  onChange={(e) => {
                                                    const rawVal = e.target.value;
                                                    if (rawVal === "") {
                                                      updateUnitDiscount(item.cartKey, 0);
                                                      setDiscountDrafts((prev) => {
                                                        const next = { ...prev };
                                                        delete next[item.cartKey];
                                                        return next;
                                                      });
                                                      return;
                                                    }
                                                    const res = validatePosItemDiscount(item, rawVal, isCashier);
                                                    if (res.valid && res.value !== undefined) {
                                                      updateUnitDiscount(item.cartKey, res.value);
                                                      setDiscountDrafts((prev) => {
                                                        const next = { ...prev };
                                                        delete next[item.cartKey];
                                                        return next;
                                                      });
                                                    } else {
                                                      // Keep invalid draft visible and block checkout until corrected
                                                      setDiscountDrafts((prev) => ({ ...prev, [item.cartKey]: rawVal }));
                                                    }
                                                  }}
                                                />
                                                {inlineDiscErr ? (
                                                  <div
                                                    className="text-danger mt-1 text-end w-100"
                                                    style={{
                                                      fontSize: "11px",
                                                      lineHeight: 1.25,
                                                      whiteSpace: "normal",
                                                      overflowWrap: "break-word",
                                                      wordBreak: "break-word",
                                                      maxWidth: "100%",
                                                    }}
                                                    title={discErr}
                                                  >
                                                    {inlineDiscErr}
                                                  </div>
                                                ) : Number(item.discount || 0) > 0 ? (
                                                  <div className="text-danger mt-1" style={{ fontSize: "10px", lineHeight: 1.1 }}>
                                                    -{formatCurrency(item.discount, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                                  </div>
                                                ) : null}
                                              </div>
                                            );
                                          })()}
                                        </td>
                                        <td className="fs-13 fw-semibold text-gray-9 text-end py-2" style={{ whiteSpace: "nowrap" }}>
                                          {formatCurrency(lineNet, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Payment Summary */}
                      <div className="order-total bg-white p-0 mt-3 pt-2 border-top">
                        <h6 className="fw-bold mb-2">Payment Summary</h6>
                        <table className="table table-borderless table-sm mb-0 align-middle">
                          <tbody>
                            {totalItemDiscount > 0 && (
                              <>
                                <tr>
                                  <td className="text-muted fs-13 py-1">Gross Subtotal</td>
                                  <td className="text-gray-9 fw-semibold text-end py-1">{formatCurrency(grossSubtotal, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                                </tr>
                                <tr>
                                  <td className="text-danger fs-13 py-1">Item Discounts</td>
                                  <td className="text-danger fw-semibold text-end py-1">-{formatCurrency(totalItemDiscount, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                                </tr>
                              </>
                            )}
                            {effectiveOrderDiscount > 0 && isManualOrderDiscountLocked && (
                              <tr>
                                <td className="text-danger fs-13 py-1">
                                  {activeDiscountSource === 'COUPON' && appliedCoupon
                                    ? `Coupon (${appliedCoupon.code})`
                                    : activeCustomerDiscountType === 'FIXED'
                                      ? `Customer Discount (Rs ${activeCustomerDiscountPct})`
                                      : `Customer Discount (${activeCustomerDiscountPct}%)`}
                                </td>
                                <td className="text-danger fw-semibold text-end py-1">-{formatCurrency(effectiveOrderDiscount, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                              </tr>
                            )}
                            {appliedCoupon && Number(customer?.discountPercent || 0) > 0 && (
                              <tr>
                                <td colSpan={2} className="py-1">
                                  <div className="small text-info bg-light border rounded px-2 py-1">
                                    Coupon <strong>{appliedCoupon.code}</strong> is active and replaces {customer.name}&apos;s {customer.discountType === 'FIXED' ? `Rs ${Number(customer.discountPercent)}` : `${Number(customer.discountPercent)}%`} customer discount (no stacking).
                                  </div>
                                </td>
                              </tr>
                            )}
                            <tr>
                              <td className="text-muted fs-13 py-1">Sub Total</td>
                              <td className="text-gray-9 fw-semibold text-end py-1">{formatCurrency(cartSubtotal, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                            </tr>
                            <tr>
                              <td className="text-muted fs-13 py-1">
                                <label htmlFor="posOverallDiscountInput" className="mb-0">Overall Discount (Rs)</label>
                              </td>
                              <td className="text-end py-1" style={{ width: "130px" }}>
                                <input
                                  id="posOverallDiscountInput"
                                  type="number"
                                  min="0"
                                  max={cartSubtotal}
                                  step="1"
                                  inputMode="numeric"
                                  className={`form-control form-control-sm text-end pos-no-spinner ${cartValidation.orderDiscountError ? "is-invalid border-danger" : ""}`}
                                  style={{ width: "110px", marginLeft: "auto", fontSize: "13px" }}
                                  value={
                                    isManualOrderDiscountLocked
                                      ? ""
                                      : orderDiscountDraft !== null
                                        ? orderDiscountDraft
                                        : orderDiscount === 0
                                          ? ""
                                          : orderDiscount
                                  }
                                  placeholder="0"
                                  disabled={cart.length === 0 || isManualOrderDiscountLocked}
                                  title={
                                    isManualOrderDiscountLocked
                                      ? "Disabled while an automatic Customer Discount or Coupon is active (no stacking)."
                                      : "Optional whole-number overall bill discount in PKR."
                                  }
                                  onKeyDown={(e) => {
                                    if ([".", ",", "-", "+", "e", "E", "ArrowUp", "ArrowDown"].includes(e.key)) {
                                      e.preventDefault();
                                    }
                                  }}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  onChange={(e) => {
                                    const rawVal = e.target.value;
                                    if (rawVal === "") {
                                      setOrderDiscount(0);
                                      setOrderDiscountDraft(null);
                                      return;
                                    }
                                    const manualRes = validateManualOverallDiscountInput(rawVal, cartSubtotal);
                                    if (!manualRes.valid || manualRes.value === undefined) {
                                      setOrderDiscountDraft(rawVal);
                                      return;
                                    }
                                    if (
                                      isCashier &&
                                      cartValidation.maxAllowedOverallDiscount !== null &&
                                      manualRes.value > cartValidation.maxAllowedOverallDiscount
                                    ) {
                                      setOrderDiscountDraft(rawVal);
                                      return;
                                    }
                                    setOrderDiscount(manualRes.value);
                                    setOrderDiscountDraft(null);
                                  }}
                                />
                              </td>
                            </tr>
                            {cartValidation.orderDiscountError && (
                              <tr>
                                <td colSpan={2} className="py-1">
                                  <div className="text-danger small text-end" style={{ fontSize: "11px", lineHeight: 1.2 }}>
                                    {cartValidation.orderDiscountError}
                                  </div>
                                </td>
                              </tr>
                            )}
                            {autoItemTax > 0 && (
                              <tr>
                                <td className="text-muted fs-13 py-1">{cartTaxLabel} (Auto)</td>
                                <td className="text-gray-9 fw-semibold text-end py-1">{formatCurrency(autoItemTax, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                              </tr>
                            )}
                            <tr>
                              <td className="text-muted fs-13 py-1">
                                <label htmlFor="posSalesTaxInput" className="mb-0">Sales Tax (Rs)</label>
                              </td>
                              <td className="text-end py-1" style={{ width: "130px" }}>
                                <input
                                  id="posSalesTaxInput"
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  className="form-control form-control-sm text-end"
                                  style={{ width: "110px", marginLeft: "auto", fontSize: "13px" }}
                                  value={orderTax === 0 ? "" : orderTax}
                                  placeholder="0"
                                  disabled={cart.length === 0}
                                  title="Optional manual invoice-level sales tax in PKR."
                                  onChange={(e) => {
                                    const rawVal = e.target.value;
                                    if (rawVal === "") {
                                      setOrderTax(0);
                                      return;
                                    }
                                    const parsed = parseFloat(rawVal);
                                    if (Number.isFinite(parsed) && parsed >= 0) {
                                      setOrderTax(parsed);
                                    }
                                  }}
                                />
                              </td>
                            </tr>
                            {shippingFee > 0 && (
                              <tr>
                                <td className="text-muted fs-13 py-1">Shipping</td>
                                <td className="text-gray-9 fw-semibold text-end py-1">{formatCurrency(shippingFee, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                              </tr>
                            )}
                            <tr className="border-top border-dashed">
                              <td className="fw-bold fs-15 py-2">{hasManualBillAdjustment ? 'Grand Total' : 'Total Payable'}</td>
                              <td className="text-primary fw-bold text-end fs-16 py-2">{formatCurrency(getGrandTotal(), businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Validation alert blocking unsafe checkout */}
                    {cart.length > 0 && !cartValidation.valid && cartValidation.blockingReason && (
                      <div className="alert alert-danger py-2 px-3 mt-2 mb-0 fs-12 d-flex align-items-start gap-2" role="alert">
                        <i className="ti ti-alert-circle fs-16 mt-1 flex-shrink-0" />
                        <span>{cartValidation.blockingReason}</span>
                      </div>
                    )}

                    {/* Place Order Checkout Button */}
                    <button
                      type="button"
                      className="btn btn-primary w-100 py-3 mt-3 fw-bold fs-16 d-flex align-items-center justify-content-center shadow-sm"
                      onClick={handleOpenCheckout}
                      disabled={cart.length === 0 || !cartValidation.valid || isActiveCategoryRestricted}
                    >
                      <i className="ti ti-shopping-cart me-2 fs-18" />
                      Place Order ({formatCurrency(getGrandTotal(), businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 })})
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          </div>

          {/* Bottom POS Quick Actions Bar */}
          <div className="pos-footer bg-white p-3 border-top">
            <div className="d-flex align-items-center justify-content-center flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-orange d-inline-flex align-items-center justify-content-center"
                onClick={() => {
                  if (!isRegisterOpen) {
                    setShowRegisterModal(true);
                    return;
                  }
                  holdCurrentOrder(`Hold Order #${heldOrders.length + 1}`);
                }}
                disabled={!isRegisterOpen || cart.length === 0}
              >
                <i className="ti ti-player-pause me-2" />
                Hold Order
              </button>
              <button
                type="button"
                className="btn btn-info d-inline-flex align-items-center justify-content-center position-relative"
                onClick={() => {
                  if (!isRegisterOpen) {
                    setShowRegisterModal(true);
                    return;
                  }
                  setShowHeldOrdersModal(true);
                }}
                disabled={!isRegisterOpen}
              >
                <i className="ti ti-shopping-bag me-2" />
                View Held Orders
                {visibleHeldOrders.length > 0 && (
                  <span className="badge bg-danger ms-2">{visibleHeldOrders.length}</span>
                )}
              </button>
              <button
                type="button"
                className="btn btn-cyan d-inline-flex align-items-center justify-content-center"
                onClick={handleOpenCheckout}
                disabled={!isRegisterOpen || cart.length === 0}
              >
                <i className="ti ti-cash-banknote me-2" />
                Checkout
              </button>
              <button
                type="button"
                className="btn btn-indigo d-inline-flex align-items-center justify-content-center"
                onClick={clearCart}
              >
                <i className="ti ti-reload me-2" />
                Reset Cart
              </button>
              <button
                type="button"
                className="btn btn-secondary d-inline-flex align-items-center justify-content-center"
                onClick={handlePrintLastReceipt}
                disabled={loadingLastReceipt}
              >
                <i className="ti ti-printer me-2" />
                {loadingLastReceipt ? 'Loading Receipt...' : 'Print Last Receipt'}
              </button>
              <button
                type="button"
                className="btn btn-danger d-inline-flex align-items-center justify-content-center"
                onClick={() => {
                  if (!isRegisterOpen) {
                    setShowRegisterModal(true);
                    return;
                  }
                  setShowExchangeModal(true);
                }}
                disabled={!isRegisterOpen}
              >
                <i className="ti ti-repeat me-2" />
                Exchange
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Held Orders Custom Modal */}
      {showHeldOrdersModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} tabIndex={-1}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header border-bottom py-3">
                <h5 className="modal-title fs-16 fw-bold">
                  <i className="ti ti-player-pause me-2 text-primary" /> Active Held Orders ({visibleHeldOrders.length})
                </h5>
                <button type="button" className="btn-close" onClick={() => setShowHeldOrdersModal(false)}></button>
              </div>
              <div className="modal-body p-4">
                {visibleHeldOrders.length === 0 ? (
                  <div className="text-center py-5 text-muted">
                    <i className="ti ti-inbox fs-40 mb-2 d-block" />
                    No orders currently on hold.
                  </div>
                ) : (
                  <div className="table-responsive">
                    <table className="table table-bordered align-middle">
                      <thead className="bg-light">
                        <tr>
                          <th>Reference</th>
                          <th>Time</th>
                          <th>Customer</th>
                          <th>Items</th>
                          <th>Total</th>
                          <th className="text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleHeldOrders.map((h) => {
                          const orderTotal = h.items.reduce((s, it) => s + (it.price * it.quantity - it.discount), 0);
                          return (
                            <tr key={h.id}>
                              <td className="fw-bold">{h.referenceName}</td>
                              <td>{h.heldAt}</td>
                              <td>{h.customer?.name || "Walk-in Customer"}</td>
                              <td>{h.items.length} items</td>
                              <td className="fw-bold text-primary">Rs {orderTotal.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success me-2"
                                  onClick={() => {
                                    recallOrder(h.id);
                                    syncCartWithCatalog(products);
                                    setQtyDrafts({});
                                    setDiscountDrafts({});
                                    setOrderDiscountDraft(null);
                                    setShowHeldOrdersModal(false);
                                  }}
                                >
                                  Recall & Resume
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  onClick={() => deleteHeldOrder(h.id)}
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="modal-footer border-top py-2">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowHeldOrdersModal(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Tender Express Checkout Modal */}
      <CheckoutModal
        isOpen={showCheckoutModal}
        onClose={() => setShowCheckoutModal(false)}
        onSuccess={handleCheckoutSuccess}
      />

      {/* Printable POS Invoice / Receipt Modal */}
      {showReceiptModal && (
        <ThermalReceiptModal
          saleData={lastCompletedSale}
          onClose={() => setShowReceiptModal(false)}
        />
      )}

      {/* Cash Register Shift Reconciliation Modal */}
      <CashRegisterModal
        isOpen={showRegisterModal || (registerChecked && !isRegisterOpen)}
        mandatoryOpen={!isRegisterOpen}
        currency={businessSettings?.currency}
        hasUnpaidCart={cart.length > 0}
        heldOrdersCount={visibleHeldOrders.length}
        onClose={() => {
          if (isRegisterOpen) {
            setShowRegisterModal(false);
          }
        }}
        onSessionChanged={(session, notice) => {
          setActiveRegisterSession(session);
          if (notice) {
            setRegisterNotice(notice);
            setTimeout(() => setRegisterNotice(''), 5000);
          }
          if (session) {
            setShowRegisterModal(false);
          }
        }}
        onReturnToDashboard={() => navigate(all_routes.newdashboard || '/index')}
      />

      {/* Product-to-Product Clothing Exchange Modal (red Exchange button only) */}
      <ClothingExchangeModal
        isOpen={showExchangeModal}
        onClose={() => setShowExchangeModal(false)}
        onExchangeSuccess={(exchangeData) => {
          setShowExchangeModal(false);
          if (exchangeData) {
            setLastCompletedSale(exchangeData);
            setShowReceiptModal(true);
          }
          loadProducts();
        }}
      />

      {/* Dedicated POS Sales Return Modal (black Return button next to barcode search) */}
      <PosSalesReturnModal
        isOpen={showReturnModal}
        onClose={() => setShowReturnModal(false)}
        activeStoreId={activeRegisterSession?.storeId || null}
        currency={businessSettings?.currency}
        onReturnSuccess={(returnData) => {
          setShowReturnModal(false);
          setLastCompletedReturn(returnData);
          window.dispatchEvent(new CustomEvent('pos:financial-updated'));
          checkActiveRegister(false);
          loadProducts();
        }}
      />

      {/* Printable Sales Return Receipt Modal */}
      {lastCompletedReturn && (
        <SalesReturnReceiptModal
          returnData={lastCompletedReturn}
          onClose={() => setLastCompletedReturn(null)}
        />
      )}

      {/* Quick Add Customer Modal (wired to POST /api/customers) */}
      {showAddCustomerModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} tabIndex={-1}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header border-bottom py-3">
                <h5 className="modal-title fs-16 fw-bold">
                  <i className="ti ti-user-plus me-2 text-teal" /> Add New Customer
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setShowAddCustomerModal(false)}
                  disabled={customerSaving}
                />
              </div>
              <form onSubmit={handleCreateCustomer}>
                <div className="modal-body p-4">
                  {customerFormError && (
                    <div className="alert alert-danger py-2 fs-13 mb-3">{customerFormError}</div>
                  )}
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label fw-semibold fs-13">
                        Customer Name <span className="text-danger">*</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Bilal Ahmed"
                        value={customerForm.name}
                        onChange={(e) => setCustomerForm((f) => ({ ...f, name: e.target.value }))}
                        required
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-semibold fs-13">
                        Customer Category <span className="text-danger">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={customerForm.customerType}
                        onChange={(e) => setCustomerForm((f) => ({ ...f, customerType: e.target.value }))}
                        required
                      >
                        {allowedPricingCategoryOptions.map((opt) => (
                          <option key={opt.pricingCategory} value={opt.pricingCategory}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-semibold fs-13">
                        Email <span className="text-muted fw-normal">(optional)</span>
                      </label>
                      <input
                        type="email"
                        className="form-control"
                        placeholder="customer@example.com"
                        value={customerForm.email}
                        onChange={(e) => setCustomerForm((f) => ({ ...f, email: e.target.value }))}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-semibold fs-13">
                        Phone Number <span className="text-danger">*</span>
                      </label>
                      <input
                        type="tel"
                        className="form-control"
                        placeholder="03001234567"
                        value={customerForm.phone}
                        onChange={(e) => setCustomerForm((f) => ({ ...f, phone: e.target.value }))}
                        required
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label fw-semibold fs-13">
                        Address <span className="text-muted fw-normal">(optional)</span>
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Street, City"
                        value={customerForm.address}
                        onChange={(e) => setCustomerForm((f) => ({ ...f, address: e.target.value }))}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer border-top py-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowAddCustomerModal(false)}
                    disabled={customerSaving}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={customerSaving}
                  >
                    {customerSaving ? 'Saving...' : 'Create & Select Customer'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Template Existing Native Modals (Tax, Shipping, Discount, Barcode modals) */}
      <PosModals />
    </div>
  );
};

export default Pos;
