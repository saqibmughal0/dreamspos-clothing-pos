import { create } from "zustand";

export interface CartItem {
  cartKey: string;
  productId: string;
  variantId?: string | null;
  name: string;
  articleCode?: string | null;
  unitName?: string | null;
  size?: string | null;
  color?: string | null;
  sku: string;
  price: number;
  quantity: number;
  /** Editable per-piece discount (Rs / Pcs) */
  unitDiscount: number;
  /** Authoritative total line discount = round2(quantity * unitDiscount), sent as discountAmount to backend */
  discount: number;
  taxRate: number;
  taxType?: "EXCLUSIVE" | "INCLUSIVE";
  /** Total tax amount for this line (already accounting for quantity & line discount, rounded to 2 decimals) */
  taxAmount: number;
  image?: string | null;
  stockQty?: number;
  /** Cashier-safe maximum per-piece discount derived on server without exposing costPrice */
  maxDiscountPerPiece?: number | null;
  /** Whether the item has a valid server-side cost price (false blocks unsafe cashier checkout) */
  hasValidCostPrice?: boolean;
}

export interface CustomerInfo {
  id: string | null;
  name: string;
  phone?: string;
  email?: string;
  customerType?: string | null;
  pricingCategory?: string | null;
  discountType?: "PERCENTAGE" | "FIXED";
  discountPercent?: number;
}

export const WALK_IN_CUSTOMER_STATE: CustomerInfo = {
  id: null,
  name: "Retail / Walk-in",
  phone: "",
  customerType: "WALK_IN",
  pricingCategory: "WALK_IN",
  discountType: "PERCENTAGE",
  discountPercent: 0,
};

export function buildDefaultPricingCustomer(category?: string | null): CustomerInfo {
  const code = String(category || "WALK_IN").trim().toUpperCase();
  if (code === "SUPER_WHOLESALE" || code === "SUPER WHOLESALE") {
    return {
      id: null,
      name: "Super Wholesale",
      phone: "",
      email: "",
      customerType: "SUPER_WHOLESALE",
      pricingCategory: "SUPER_WHOLESALE",
      discountType: "PERCENTAGE",
      discountPercent: 0,
    };
  }
  if (code === "WHOLESALE") {
    return {
      id: null,
      name: "Wholesale",
      phone: "",
      email: "",
      customerType: "WHOLESALE",
      pricingCategory: "WHOLESALE",
      discountType: "PERCENTAGE",
      discountPercent: 0,
    };
  }
  return { ...WALK_IN_CUSTOMER_STATE };
}

export interface AppliedCoupon {
  id: string;
  name: string;
  code: string;
  type: "PERCENTAGE" | "FIXED";
  value: number;
  minPurchase: number;
  discountAmount: number;
}

export interface HeldOrder {
  id: string;
  heldAt: string;
  customer?: CustomerInfo | null;
  items: CartItem[];
  orderDiscount: number;
  orderTax?: number;
  appliedCoupon?: AppliedCoupon | null;
  shippingFee: number;
  referenceName: string;
  storeId?: string | null;
  storeName?: string | null;
  registerId?: string | null;
  registerReference?: string | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Exact line-level tax calculation:
 * - If taxRate <= 0, tax is strictly 0.
 * - Exclusive: round2((netLine * taxRate) / 100)
 * - Inclusive: round2(netLine - netLine / (1 + taxRate / 100))
 */
export function computeLineTax(
  price: number,
  quantity: number,
  discount: number,
  taxRate: number,
  taxType: "EXCLUSIVE" | "INCLUSIVE" = "EXCLUSIVE"
): number {
  const rate = Number(taxRate || 0);
  if (!Number.isFinite(rate) || rate <= 0) return 0;

  const netLine = Math.max(0, round2(Number(price || 0) * Number(quantity || 0) - Number(discount || 0)));
  if (netLine <= 0) return 0;

  if (taxType === "INCLUSIVE") {
    return round2(netLine - netLine / (1 + rate / 100));
  }
  return round2((netLine * rate) / 100);
}

interface PosState {
  cart: CartItem[];
  customer: CustomerInfo | null;
  defaultPricingCategory: string;
  orderDiscount: number;
  orderTax: number;
  appliedCoupon: AppliedCoupon | null;
  shippingFee: number;
  heldOrders: HeldOrder[];
  lastCompletedSale: any | null;
  activeRegisterSession: any | null;

  // Actions
  addItem: (product: {
    id: string;
    variantId?: string | null;
    name: string;
    articleCode?: string | null;
    unitName?: string | null;
    size?: string | null;
    color?: string | null;
    sku: string;
    sellingPrice: number;
    taxRate?: number;
    taxType?: "EXCLUSIVE" | "INCLUSIVE";
    image?: string | null;
    stockQty?: number;
    maxDiscountPerPiece?: number | null;
    hasValidCostPrice?: boolean;
  }) => void;
  syncCartWithCatalog: (
    catalogProducts: any[],
    options?: { repriceItems?: boolean; clearManualDiscounts?: boolean }
  ) => void;
  removeItem: (cartKey: string) => void;
  updateQuantity: (cartKey: string, quantity: number) => void;
  updateUnitDiscount: (cartKey: string, unitDiscount: number) => void;
  updateLineDiscount: (cartKey: string, discount: number) => void;
  updatePriceOverride: (cartKey: string, newPrice: number) => void;
  setOrderDiscount: (discount: number) => void;
  setOrderTax: (tax: number) => void;
  applyCoupon: (coupon: AppliedCoupon) => void;
  removeCoupon: () => void;
  setShippingFee: (fee: number) => void;
  setCustomer: (customer: CustomerInfo | null) => void;
  setDefaultPricingCategory: (category: string) => void;
  setLastCompletedSale: (sale: any | null) => void;
  setActiveRegisterSession: (session: any | null) => void;
  resetPosContext: () => void;
  clearCart: () => void;

  // Held Orders
  holdCurrentOrder: (referenceName?: string) => void;
  recallOrder: (heldOrderId: string) => void;
  deleteHeldOrder: (heldOrderId: string) => void;

  // Computations
  getGrossSubtotal: () => number;
  getTotalItemDiscount: () => number;
  getSubtotal: () => number;
  getAutoTax: () => number;
  getTotalTax: () => number;
  getCustomerDiscountType: () => "PERCENTAGE" | "FIXED";
  getCustomerDiscountPercent: () => number;
  getEffectiveOrderDiscount: () => number;
  getActiveDiscountSource: () => "COUPON" | "CUSTOMER" | "MANUAL" | "NONE";
  getGrandTotal: () => number;
  getItemCount: () => number;
}

export const usePosStore = create<PosState>((set, get) => ({
  cart: [],
  customer: { ...WALK_IN_CUSTOMER_STATE },
  defaultPricingCategory: "WALK_IN",
  orderDiscount: 0,
  orderTax: 0,
  appliedCoupon: null,
  shippingFee: 0,
  heldOrders: [],
  lastCompletedSale: null,
  activeRegisterSession: null,

  addItem: (product) => {
    const { cart } = get();
    const cartKey = product.variantId ? `${product.id}_${product.variantId}` : product.id;
    const existing = cart.find((i) => i.cartKey === cartKey);

    if (existing) {
      const effectiveStockCap =
        product.stockQty !== undefined
          ? Number(product.stockQty)
          : existing.stockQty !== undefined
            ? Number(existing.stockQty)
            : undefined;
      const nextQty = existing.quantity + 1;
      if (
        effectiveStockCap !== undefined &&
        Number.isFinite(effectiveStockCap) &&
        effectiveStockCap >= 0 &&
        nextQty > effectiveStockCap
      ) {
        return;
      }
      const unitDisc = Math.min(existing.price, Math.max(0, Number(existing.unitDiscount || 0)));
      const nextLineDisc = Math.min(round2(existing.price * nextQty), round2(nextQty * unitDisc));
      const nextTax = computeLineTax(
        existing.price,
        nextQty,
        nextLineDisc,
        existing.taxRate,
        existing.taxType || "EXCLUSIVE"
      );
      set({
        cart: cart.map((i) =>
          i.cartKey === cartKey
            ? {
                ...i,
                quantity: nextQty,
                unitDiscount: unitDisc,
                discount: nextLineDisc,
                taxAmount: nextTax,
                ...(product.stockQty !== undefined ? { stockQty: product.stockQty } : {}),
                ...(product.maxDiscountPerPiece !== undefined ? { maxDiscountPerPiece: product.maxDiscountPerPiece } : {}),
                ...(product.hasValidCostPrice !== undefined ? { hasValidCostPrice: product.hasValidCostPrice } : {}),
              }
            : i
        ),
      });
    } else {
      const taxRate = Number(product.taxRate ?? 0);
      const taxType = product.taxType || "EXCLUSIVE";
      const taxAmount = computeLineTax(product.sellingPrice, 1, 0, taxRate, taxType);
      set({
        cart: [
          ...cart,
          {
            cartKey,
            productId: product.id,
            variantId: product.variantId || null,
            name: product.name,
            articleCode: product.articleCode ? String(product.articleCode).trim() : null,
            unitName: product.unitName ? String(product.unitName).trim() : "Pcs",
            size: product.size || null,
            color: product.color || null,
            sku: product.sku,
            price: product.sellingPrice,
            quantity: 1,
            unitDiscount: 0,
            discount: 0,
            taxRate,
            taxType,
            taxAmount,
            image: product.image,
            stockQty: product.stockQty,
            maxDiscountPerPiece:
              product.maxDiscountPerPiece !== undefined ? product.maxDiscountPerPiece : undefined,
            hasValidCostPrice:
              product.hasValidCostPrice !== undefined ? product.hasValidCostPrice : undefined,
          },
        ],
      });
    }
  },

  syncCartWithCatalog: (catalogProducts, options) => {
    if (!Array.isArray(catalogProducts) || catalogProducts.length === 0) return;
    const { cart } = get();
    if (cart.length === 0) return;

    const repriceItems = Boolean(options?.repriceItems);
    const clearManualDiscounts = Boolean(options?.clearManualDiscounts);

    const productMap = new Map<string, any>();
    for (const p of catalogProducts) {
      if (p?.id) productMap.set(p.id, p);
    }

    let changed = false;
    const nextCart = cart.map((item) => {
      const prod = productMap.get(item.productId);
      if (!prod) return item;
      const variant =
        item.variantId && Array.isArray(prod.variants)
          ? prod.variants.find((v: any) => v.id === item.variantId)
          : null;
      const nextStock = variant
        ? Number(variant.stockQty ?? item.stockQty ?? 0)
        : Number(prod.stockQuantity ?? item.stockQty ?? 0);
      const nextMaxDisc = variant
        ? (variant.maxDiscountPerPiece ?? prod.maxDiscountPerPiece ?? null)
        : (prod.maxDiscountPerPiece ?? null);
      const nextHasValidCost = variant
        ? (variant.hasValidCostPrice ?? prod.hasValidCostPrice)
        : prod.hasValidCostPrice;

      const nextPrice = repriceItems
        ? Number(
            variant
              ? (variant.price ?? prod.effectiveSellingPrice ?? prod.sellingPrice ?? item.price)
              : (prod.effectiveSellingPrice ?? prod.sellingPrice ?? item.price)
          )
        : item.price;

      const nextUnitDisc = clearManualDiscounts ? 0 : item.unitDiscount;
      const nextLineDisc = clearManualDiscounts
        ? 0
        : Math.min(round2(nextPrice * item.quantity), round2(nextUnitDisc * item.quantity));
      const nextTax =
        repriceItems || clearManualDiscounts
          ? computeLineTax(nextPrice, item.quantity, nextLineDisc, item.taxRate, item.taxType || "EXCLUSIVE")
          : item.taxAmount;

      if (
        item.stockQty !== nextStock ||
        item.maxDiscountPerPiece !== nextMaxDisc ||
        item.hasValidCostPrice !== nextHasValidCost ||
        item.price !== nextPrice ||
        item.unitDiscount !== nextUnitDisc ||
        item.discount !== nextLineDisc ||
        item.taxAmount !== nextTax
      ) {
        changed = true;
        return {
          ...item,
          price: nextPrice,
          unitDiscount: nextUnitDisc,
          discount: nextLineDisc,
          taxAmount: nextTax,
          stockQty: nextStock,
          maxDiscountPerPiece: nextMaxDisc,
          hasValidCostPrice: nextHasValidCost,
        };
      }
      return item;
    });

    if (changed || clearManualDiscounts) {
      set({
        cart: nextCart,
        ...(clearManualDiscounts ? { orderDiscount: 0 } : {}),
      });
    }
  },

  removeItem: (cartKey) => {
    const nextCart = get().cart.filter((i) => i.cartKey !== cartKey);
    set({
      cart: nextCart,
      ...(nextCart.length === 0 ? { appliedCoupon: null, orderDiscount: 0 } : {}),
    });
  },

  updateQuantity: (cartKey, quantity) => {
    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || !Number.isInteger(parsedQty)) {
      return;
    }
    if (parsedQty <= 0) {
      get().removeItem(cartKey);
      return;
    }
    set({
      cart: get().cart.map((i) => {
        if (i.cartKey !== cartKey) return i;
        const unitDisc = Math.min(i.price, Math.max(0, Number(i.unitDiscount || 0)));
        const nextLineDisc = Math.min(round2(i.price * parsedQty), round2(parsedQty * unitDisc));
        return {
          ...i,
          quantity: parsedQty,
          unitDiscount: unitDisc,
          discount: nextLineDisc,
          taxAmount: computeLineTax(i.price, parsedQty, nextLineDisc, i.taxRate, i.taxType || "EXCLUSIVE"),
        };
      }),
    });
  },

  updateUnitDiscount: (cartKey, unitDiscount) => {
    const raw = Number(unitDiscount);
    const safeUnit = Number.isFinite(raw) && raw > 0 ? round2(raw) : 0;
    set({
      cart: get().cart.map((i) => {
        if (i.cartKey !== cartKey) return i;
        const clampedUnit = Math.min(Math.max(0, Number(i.price || 0)), safeUnit);
        const totalLineDisc = Math.min(round2(i.price * i.quantity), round2(i.quantity * clampedUnit));
        return {
          ...i,
          unitDiscount: clampedUnit,
          discount: totalLineDisc,
          taxAmount: computeLineTax(i.price, i.quantity, totalLineDisc, i.taxRate, i.taxType || "EXCLUSIVE"),
        };
      }),
    });
  },

  updateLineDiscount: (cartKey, discount) => {
    const raw = Number(discount);
    const safeLine = Number.isFinite(raw) && raw > 0 ? round2(raw) : 0;
    set({
      cart: get().cart.map((i) => {
        if (i.cartKey !== cartKey) return i;
        const clampedLine = Math.min(round2(i.price * i.quantity), safeLine);
        const derivedUnit = i.quantity > 0 ? round2(clampedLine / i.quantity) : 0;
        return {
          ...i,
          unitDiscount: derivedUnit,
          discount: clampedLine,
          taxAmount: computeLineTax(i.price, i.quantity, clampedLine, i.taxRate, i.taxType || "EXCLUSIVE"),
        };
      }),
    });
  },

  updatePriceOverride: (cartKey, newPrice) => {
    const cleanPrice = Math.max(0, Number.isFinite(Number(newPrice)) ? Number(newPrice) : 0);
    set({
      cart: get().cart.map((i) => {
        if (i.cartKey !== cartKey) return i;
        const clampedUnit = Math.min(cleanPrice, Math.max(0, Number(i.unitDiscount || 0)));
        const nextLineDisc = Math.min(round2(cleanPrice * i.quantity), round2(i.quantity * clampedUnit));
        return {
          ...i,
          price: cleanPrice,
          unitDiscount: clampedUnit,
          discount: nextLineDisc,
          taxAmount: computeLineTax(cleanPrice, i.quantity, nextLineDisc, i.taxRate, i.taxType || "EXCLUSIVE"),
        };
      }),
    });
  },

  setOrderDiscount: (discount) => {
    const raw = Number(discount);
    const safe = Number.isFinite(raw) && raw > 0 ? round2(raw) : 0;
    const sub = get().getSubtotal();
    set({ orderDiscount: sub > 0 ? Math.min(sub, safe) : safe });
  },
  setOrderTax: (tax) => {
    const raw = Number(tax);
    const safe = Number.isFinite(raw) && raw > 0 ? round2(raw) : 0;
    set({ orderTax: safe });
  },
  applyCoupon: (coupon) =>
    set({
      appliedCoupon: coupon,
      orderDiscount: Math.max(0, round2(Number(coupon.discountAmount || 0))),
    }),
  removeCoupon: () => set({ appliedCoupon: null, orderDiscount: 0 }),
  setShippingFee: (fee) => set({ shippingFee: Math.max(0, fee) }),
  setCustomer: (customer) => {
    const discountType: "PERCENTAGE" | "FIXED" =
      customer?.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
    const rawVal = Number(customer?.discountPercent || 0);
    const cleanVal = !customer?.id || !Number.isFinite(rawVal) || rawVal <= 0
      ? 0
      : discountType === "PERCENTAGE"
        ? Math.min(100, round2(rawVal))
        : round2(rawVal);

    const normalized = customer
      ? {
          ...customer,
          discountType,
          discountPercent: cleanVal,
        }
      : buildDefaultPricingCustomer(get().defaultPricingCategory);
    const { appliedCoupon } = get();
    set({
      customer: normalized,
      // When switching customers without an active coupon, reset manual orderDiscount so old customer discounts never linger
      ...(!appliedCoupon ? { orderDiscount: 0 } : {}),
    });
  },
  setDefaultPricingCategory: (category) => {
    const clean = String(category || "WALK_IN").trim().toUpperCase();
    const normalized =
      clean === "SUPER_WHOLESALE" || clean === "SUPER WHOLESALE"
        ? "SUPER_WHOLESALE"
        : clean === "WHOLESALE"
          ? "WHOLESALE"
          : "WALK_IN";
    set({ defaultPricingCategory: normalized });
  },
  setLastCompletedSale: (sale) => set({ lastCompletedSale: sale }),
  setActiveRegisterSession: (session) => set({ activeRegisterSession: session }),
  resetPosContext: () =>
    set({
      cart: [],
      heldOrders: [],
      customer: buildDefaultPricingCustomer(get().defaultPricingCategory),
      orderDiscount: 0,
      orderTax: 0,
      appliedCoupon: null,
      shippingFee: 0,
      activeRegisterSession: null,
      lastCompletedSale: null,
    }),
  clearCart: () =>
    set({
      cart: [],
      orderDiscount: 0,
      orderTax: 0,
      appliedCoupon: null,
      shippingFee: 0,
      customer: buildDefaultPricingCustomer(get().defaultPricingCategory),
    }),

  holdCurrentOrder: (referenceName = "Held Order") => {
    const { cart, customer, orderDiscount, orderTax, appliedCoupon, shippingFee, heldOrders, activeRegisterSession } = get();
    if (cart.length === 0) return;

    const newHeldOrder: HeldOrder = {
      id: `hold_${Date.now()}`,
      heldAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      customer,
      items: [...cart],
      orderDiscount,
      orderTax,
      appliedCoupon,
      shippingFee,
      referenceName,
      storeId: activeRegisterSession?.storeId || null,
      storeName: activeRegisterSession?.storeName || null,
      registerId: activeRegisterSession?.registerId || null,
      registerReference: activeRegisterSession?.registerReference || null,
    };

    set({
      heldOrders: [...heldOrders, newHeldOrder],
      cart: [],
      orderDiscount: 0,
      orderTax: 0,
      appliedCoupon: null,
      shippingFee: 0,
      customer: buildDefaultPricingCustomer(get().defaultPricingCategory),
    });
  },

  recallOrder: (heldOrderId) => {
    const { heldOrders } = get();
    const order = heldOrders.find((h) => h.id === heldOrderId);
    if (!order) return;

    const restoredItems = (order.items || []).map((it: any) => {
      const qty = Math.max(1, Number(it.quantity || 1));
      const storedLineDisc = round2(Math.max(0, Number(it.discount || 0)));
      const hasUnitDisc = it.unitDiscount !== undefined && it.unitDiscount !== null;
      return {
        ...it,
        unitDiscount: hasUnitDisc ? Math.max(0, Number(it.unitDiscount || 0)) : round2(storedLineDisc / qty),
        discount: storedLineDisc,
      };
    });

    set({
      cart: restoredItems,
      customer: order.customer || buildDefaultPricingCustomer(get().defaultPricingCategory),
      orderDiscount: order.orderDiscount,
      orderTax: Math.max(0, round2(Number(order.orderTax || 0))),
      appliedCoupon: order.appliedCoupon || null,
      shippingFee: order.shippingFee,
      heldOrders: heldOrders.filter((h) => h.id !== heldOrderId),
    });
  },

  deleteHeldOrder: (heldOrderId) => {
    set({ heldOrders: get().heldOrders.filter((h) => h.id !== heldOrderId) });
  },

  getGrossSubtotal: () => {
    return round2(
      get().cart.reduce((sum, item) => sum + round2(item.price * item.quantity), 0)
    );
  },

  getTotalItemDiscount: () => {
    return round2(
      get().cart.reduce((sum, item) => sum + round2(Math.max(0, Number(item.discount || 0))), 0)
    );
  },

  getSubtotal: () => {
    return round2(
      get().cart.reduce((sum, item) => sum + round2(item.price * item.quantity - Number(item.discount || 0)), 0)
    );
  },

  getAutoTax: () => {
    return round2(get().cart.reduce((sum, item) => sum + Number(item.taxAmount || 0), 0));
  },

  getTotalTax: () => {
    const autoTax = get().getAutoTax();
    const manualTax = Math.max(0, round2(Number(get().orderTax || 0)));
    return round2(autoTax + manualTax);
  },

  getCustomerDiscountType: () => {
    const { customer } = get();
    return customer?.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
  },

  getCustomerDiscountPercent: () => {
    const { customer, appliedCoupon } = get();
    if (appliedCoupon || !customer?.id) return 0;
    const val = Number(customer.discountPercent || 0);
    if (!Number.isFinite(val) || val <= 0) return 0;
    return customer.discountType === "FIXED" ? round2(val) : Math.min(100, round2(val));
  },

  getEffectiveOrderDiscount: () => {
    const sub = get().getSubtotal();
    if (sub <= 0) return 0;
    const { appliedCoupon, customer, orderDiscount } = get();
    // Priority 1: Valid Coupon Discount
    if (appliedCoupon) {
      return Math.min(sub, Math.max(0, round2(Number(appliedCoupon.discountAmount || 0))));
    }
    // Priority 2: Saved Customer Discount (Percentage % or Fixed Rs)
    const customerVal = customer?.id ? Number(customer.discountPercent || 0) : 0;
    if (Number.isFinite(customerVal) && customerVal > 0) {
      if (customer?.discountType === "FIXED") {
        return Math.min(sub, Math.max(0, round2(customerVal)));
      }
      const cleanPct = Math.min(100, round2(customerVal));
      return Math.min(sub, Math.max(0, round2((sub * cleanPct) / 100)));
    }
    // Priority 3: Manual Order Discount
    return Math.min(sub, Math.max(0, round2(Number(orderDiscount || 0))));
  },

  getActiveDiscountSource: () => {
    const { appliedCoupon, customer, orderDiscount } = get();
    if (appliedCoupon) return "COUPON";
    const customerPct = customer?.id ? Number(customer.discountPercent || 0) : 0;
    if (Number.isFinite(customerPct) && customerPct > 0) return "CUSTOMER";
    if (Number(orderDiscount || 0) > 0) return "MANUAL";
    return "NONE";
  },

  getGrandTotal: () => {
    const sub = get().getSubtotal();
    const exclusiveTax = round2(
      get().cart.reduce(
        (sum, item) => sum + (item.taxType === "INCLUSIVE" ? 0 : Number(item.taxAmount || 0)),
        0
      )
    );
    const manualTax = Math.max(0, round2(Number(get().orderTax || 0)));
    const discount = get().getEffectiveOrderDiscount();
    const shipping = get().shippingFee;
    return Math.max(0, round2(sub - discount + exclusiveTax + manualTax + shipping));
  },

  getItemCount: () => {
    return get().cart.reduce((sum, item) => sum + item.quantity, 0);
  },
}));
