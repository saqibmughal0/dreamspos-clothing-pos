export interface PosProtectedCartItem {
  cartKey: string;
  productId: string;
  variantId?: string | null;
  name: string;
  price: number;
  quantity: number;
  unitDiscount: number;
  discount: number;
  stockQty?: number;
  maxDiscountPerPiece?: number | null;
  hasValidCostPrice?: boolean;
}

export interface ValidationResult {
  valid: boolean;
  value?: number;
  error?: string;
}

export interface CartProtectionValidation {
  valid: boolean;
  itemQtyErrors: Record<string, string>;
  itemDiscountErrors: Record<string, string>;
  orderDiscountError: string | null;
  maxAllowedOverallDiscount: number | null;
  blockingReason: string | null;
}

/**
 * Validates a manual quantity input string or number.
 * - Whole numbers only (>= 1)
 * - Rejects 0, negative, decimal, or non-numeric input
 * - Enforces active store available stock when provided
 */
export function validatePosQuantityInput(
  raw: string | number,
  availableStock?: number
): ValidationResult {
  const str = String(raw ?? "").trim();
  if (!str) {
    return { valid: false, error: "Enter a whole-number quantity (at least 1)." };
  }
  if (!/^\d+$/.test(str)) {
    return { valid: false, error: "Quantity must be a whole number (no decimals or negatives)." };
  }
  const qty = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(qty) || qty < 1) {
    return { valid: false, error: "Quantity must be at least 1." };
  }
  if (
    typeof availableStock === "number" &&
    Number.isFinite(availableStock) &&
    availableStock >= 0 &&
    qty > availableStock
  ) {
    return {
      valid: false,
      value: qty,
      error: `Only ${Math.floor(availableStock)} in stock at this store.`,
    };
  }
  return { valid: true, value: qty };
}

export const MIN_SELLING_PRICE_MESSAGE =
  "Selling price cannot be lower than the product cost price.";

/**
 * Validates a per-piece item discount input (PKR).
 * - Whole numbers only (>= 0)
 * - Zero discount allowed
 * - Zero final selling price rejected
 * - Enforces minimum selling price (cost price floor) for ALL roles (including Admin & Super Admin)
 */
export function validatePosItemDiscount(
  item: Pick<
    PosProtectedCartItem,
    "name" | "price" | "maxDiscountPerPiece" | "hasValidCostPrice"
  >,
  raw: string | number,
  _isCashier: boolean
): ValidationResult {
  const str = String(raw ?? "").trim();
  let discount = 0;

  if (str !== "") {
    if (!/^\d+$/.test(str)) {
      return {
        valid: false,
        error: "Discount must be a whole number in PKR (no decimals or negatives).",
      };
    }
    discount = Number.parseInt(str, 10);
    if (!Number.isSafeInteger(discount) || discount < 0) {
      return { valid: false, error: "Discount cannot be negative." };
    }
  }

  const sellingPrice = Number(item.price || 0);
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
    return { valid: false, error: `Invalid selling price for "${item.name}".` };
  }

  // Enforce cost-price floor for ALL roles (no Admin/Super Admin bypass)
  if (
    item.hasValidCostPrice === false ||
    item.maxDiscountPerPiece === null ||
    item.maxDiscountPerPiece === undefined ||
    !Number.isFinite(Number(item.maxDiscountPerPiece))
  ) {
    return {
      valid: false,
      value: discount,
      error: `Cost price is missing or invalid for "${item.name}". Checkout is blocked until an administrator updates it.`,
    };
  }

  const maxAllowed = Math.max(0, Math.floor(Number(item.maxDiscountPerPiece)));
  if (discount > maxAllowed) {
    return {
      valid: false,
      value: discount,
      error: `${MIN_SELLING_PRICE_MESSAGE} Maximum allowed discount for this item is Rs ${maxAllowed.toLocaleString("en-PK")}.`,
    };
  }

  if (sellingPrice - discount <= 0) {
    return {
      valid: false,
      value: discount,
      error: "Final selling price cannot be Rs 0 or less.",
    };
  }

  return { valid: true, value: discount };
}

/**
 * Validates manual overall discount input (whole-number PKR only).
 */
export function validateManualOverallDiscountInput(
  raw: string | number,
  subtotal: number
): ValidationResult {
  const str = String(raw ?? "").trim();
  if (str === "") {
    return { valid: true, value: 0 };
  }
  if (!/^\d+$/.test(str)) {
    return {
      valid: false,
      error: "Overall discount must be a whole number in PKR (no decimals or negatives).",
    };
  }
  const value = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { valid: false, error: "Overall discount cannot be negative." };
  }
  if (subtotal > 0 && value > subtotal) {
    return {
      valid: false,
      value,
      error: "Overall discount cannot exceed the eligible subtotal.",
    };
  }
  return { valid: true, value };
}

/**
 * Full cart validation for POS checkout:
 * - Quantity whole-number + store stock checks
 * - Per-item discount whole-number + zero final price + cashier cost-price floor
 * - Overall discount (manual, customer, or coupon) proportional allocation check for CASHIER
 * - Sales tax is strictly excluded from margin calculations
 */
export function validatePosCartProtection(params: {
  cart: PosProtectedCartItem[];
  effectiveOrderDiscount: number;
  isCashier: boolean;
  qtyDrafts?: Record<string, string>;
  discountDrafts?: Record<string, string>;
  orderDiscountDraft?: string | null;
  isManualOrderDiscountLocked?: boolean;
}): CartProtectionValidation {
  const {
    cart,
    effectiveOrderDiscount,
    isCashier,
    qtyDrafts = {},
    discountDrafts = {},
    orderDiscountDraft = null,
    isManualOrderDiscountLocked = false,
  } = params;

  const itemQtyErrors: Record<string, string> = {};
  const itemDiscountErrors: Record<string, string> = {};
  let orderDiscountError: string | null = null;

  let subtotal = 0;
  let allCashierMetaValid = true;
  const normalizedLines: Array<{
    price: number;
    qty: number;
    unitDiscount: number;
    lineNetPerPiece: number;
    lineNet: number;
    remainingMarginPerPiece: number;
  }> = [];

  for (const item of cart) {
    const qtyRaw =
      Object.prototype.hasOwnProperty.call(qtyDrafts, item.cartKey)
        ? qtyDrafts[item.cartKey]
        : item.quantity;
    const qtyRes = validatePosQuantityInput(qtyRaw, item.stockQty);
    if (!qtyRes.valid && qtyRes.error) {
      itemQtyErrors[item.cartKey] = qtyRes.error;
    }

    const discRaw =
      Object.prototype.hasOwnProperty.call(discountDrafts, item.cartKey)
        ? discountDrafts[item.cartKey]
        : item.unitDiscount;
    const discRes = validatePosItemDiscount(item, discRaw, isCashier);
    if (!discRes.valid && discRes.error) {
      itemDiscountErrors[item.cartKey] = discRes.error;
    }

    const effectiveQty = qtyRes.value ?? item.quantity;
    const effectiveDisc = discRes.value ?? item.unitDiscount;
    const lineNetPerPiece = Math.max(0, Number(item.price || 0) - effectiveDisc);
    const lineNet = lineNetPerPiece * effectiveQty;
    subtotal += lineNet;

    if (
      item.hasValidCostPrice === false ||
      item.maxDiscountPerPiece === null ||
      item.maxDiscountPerPiece === undefined ||
      !Number.isFinite(Number(item.maxDiscountPerPiece))
    ) {
      allCashierMetaValid = false;
    } else {
      const remainingMarginPerPiece = Number(item.maxDiscountPerPiece) - effectiveDisc;
      normalizedLines.push({
        price: Number(item.price || 0),
        qty: effectiveQty,
        unitDiscount: effectiveDisc,
        lineNetPerPiece,
        lineNet,
        remainingMarginPerPiece,
      });
    }
  }

  // Validate manual overall discount draft syntax (whole number) when unlocked
  let evaluatedOrderDiscount = Math.max(0, Number(effectiveOrderDiscount || 0));
  if (!isManualOrderDiscountLocked && orderDiscountDraft !== null && orderDiscountDraft !== undefined) {
    const manualRes = validateManualOverallDiscountInput(orderDiscountDraft, subtotal);
    if (!manualRes.valid && manualRes.error) {
      orderDiscountError = manualRes.error;
    } else if (manualRes.value !== undefined) {
      evaluatedOrderDiscount = manualRes.value;
    }
  }

  // Compute proportional overall discount ceiling for ALL roles (excluding sales tax)
  let maxAllowedOverallDiscount: number | null = null;
  if (cart.length > 0 && allCashierMetaValid && subtotal > 0) {
    let minCeiling = Number.POSITIVE_INFINITY;
    let violated = false;

    for (const line of normalizedLines) {
      if (line.lineNetPerPiece <= 0 || line.remainingMarginPerPiece < 0) {
        minCeiling = 0;
        if (evaluatedOrderDiscount > 0) violated = true;
        continue;
      }
      const lineCeiling = subtotal * (line.remainingMarginPerPiece / line.lineNetPerPiece);
      if (lineCeiling < minCeiling) {
        minCeiling = lineCeiling;
      }

      if (evaluatedOrderDiscount > 0) {
        const allocatedPerPiece = (line.lineNetPerPiece / subtotal) * evaluatedOrderDiscount;
        if (
          allocatedPerPiece > line.remainingMarginPerPiece + 1e-6 ||
          line.lineNetPerPiece - allocatedPerPiece <= 0
        ) {
          violated = true;
        }
      }
    }

    maxAllowedOverallDiscount = Number.isFinite(minCeiling)
      ? Math.max(0, Math.floor(minCeiling + 1e-9))
      : 0;

    if (!orderDiscountError && violated) {
      orderDiscountError = `${MIN_SELLING_PRICE_MESSAGE} Maximum allowed overall discount for this cart is Rs ${maxAllowedOverallDiscount.toLocaleString("en-PK")}.`;
    }
  } else if (cart.length > 0 && !allCashierMetaValid) {
    maxAllowedOverallDiscount = 0;
  }

  const firstQtyError = Object.values(itemQtyErrors)[0] || null;
  const firstDiscError = Object.values(itemDiscountErrors)[0] || null;
  const blockingReason = firstQtyError || firstDiscError || orderDiscountError || null;

  return {
    valid: blockingReason === null,
    itemQtyErrors,
    itemDiscountErrors,
    orderDiscountError,
    maxAllowedOverallDiscount,
    blockingReason,
  };
}
