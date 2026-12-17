import Decimal from "decimal.js";
import { UserRole } from "@dreamspos/shared";
import { BadRequestError } from "../../utils/errors";
import { MIN_SELLING_PRICE_ERROR } from "../../utils/minSellingPrice";
import { mulMoney, roundMoney, subMoney } from "../../utils/decimal";

export interface CashierDiscountMeta {
  maxDiscountPerPiece: number | null;
  hasValidCostPrice: boolean;
}

/**
 * Computes cashier-safe discount metadata without exposing costPrice.
 * Returns hasValidCostPrice=false if costPrice is missing, <= 0, or > sellingPrice.
 */
export function computeCashierDiscountMeta(
  sellingPriceRaw: unknown,
  costPriceRaw: unknown
): CashierDiscountMeta {
  const sellingPrice = Number(sellingPriceRaw);
  const costPrice =
    costPriceRaw === null || costPriceRaw === undefined || costPriceRaw === ""
      ? NaN
      : Number(costPriceRaw);

  if (
    !Number.isFinite(sellingPrice) ||
    sellingPrice <= 0 ||
    !Number.isFinite(costPrice) ||
    costPrice <= 0 ||
    costPrice > sellingPrice
  ) {
    return {
      maxDiscountPerPiece: null,
      hasValidCostPrice: false,
    };
  }

  const diff = new Decimal(sellingPrice).minus(new Decimal(costPrice));
  const maxDiscountPerPiece = Math.max(0, diff.floor().toNumber());
  return {
    maxDiscountPerPiece,
    hasValidCostPrice: true,
  };
}

export interface ValidatedPosLine {
  productId: string;
  variantId?: string | null;
  size?: string | null;
  color?: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  unitCostPrice: number | null;
  unitDiscount: number;
  discountAmount: number;
  lineNetAfterItemDiscount: number;
  taxAmount: number;
}

export function validatePosQuantity(rawQuantity: unknown, productName?: string): number {
  const qty = Number(rawQuantity);
  if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1) {
    throw new BadRequestError(
      productName
        ? `Invalid quantity for "${productName}". Quantity must be a whole number of at least 1.`
        : "Quantity must be a whole number of at least 1."
    );
  }
  return qty;
}

export function validatePosItemDiscountAndPrice(params: {
  userRole: UserRole;
  productName: string;
  quantity: number;
  clientUnitPrice: unknown;
  dbSellingPrice: unknown;
  dbCostPrice: unknown;
  rawLineDiscount: unknown;
  rawUnitDiscount?: unknown;
}): {
  unitPrice: number;
  unitCostPrice: number | null;
  unitDiscount: number;
  discountAmount: number;
  lineNetAfterItemDiscount: number;
} {
  const {
    userRole,
    productName,
    quantity,
    clientUnitPrice,
    dbSellingPrice,
    dbCostPrice,
    rawLineDiscount,
    rawUnitDiscount,
  } = params;

  const isCashier = String(userRole || "").toUpperCase() === UserRole.CASHIER;

  // Authoritative unit price: for CASHIER always use DB selling price (never trust client-submitted price)
  const parsedDbSelling = Number(dbSellingPrice);
  const parsedClientPrice = Number(clientUnitPrice);
  const unitPrice = isCashier
    ? roundMoney(parsedDbSelling)
    : Number.isFinite(parsedClientPrice) && parsedClientPrice >= 0
      ? roundMoney(parsedClientPrice)
      : roundMoney(parsedDbSelling);

  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new BadRequestError(
      `Invalid selling price for "${productName}". Checkout cannot proceed.`
    );
  }

  // Parse and validate per-piece item discount (whole-number PKR only)
  const hasExplicitUnitDisc =
    rawUnitDiscount !== undefined && rawUnitDiscount !== null && rawUnitDiscount !== "";
  const parsedLineDisc = Number(rawLineDiscount || 0);
  if (!Number.isFinite(parsedLineDisc) || parsedLineDisc < 0) {
    throw new BadRequestError("Item discount cannot be negative.");
  }

  const derivedUnitDisc = hasExplicitUnitDisc
    ? Number(rawUnitDiscount)
    : parsedLineDisc / quantity;

  if (!Number.isFinite(derivedUnitDisc) || derivedUnitDisc < 0) {
    throw new BadRequestError("Item discount cannot be negative.");
  }

  // Enforce whole-number per-piece discount (reject fractional amounts like 10.50 or 0.01)
  const roundedUnitDisc = Math.round(derivedUnitDisc);
  if (
    Math.abs(derivedUnitDisc - roundedUnitDisc) > 1e-6 ||
    Math.abs(parsedLineDisc - roundedUnitDisc * quantity) > 1e-4
  ) {
    throw new BadRequestError(
      `Item discount per piece for "${productName}" must be a whole number in PKR.`
    );
  }

  const unitDiscount = roundedUnitDisc;
  const itemLineGross = mulMoney(quantity, unitPrice);
  const discountAmount = mulMoney(quantity, unitDiscount);

  if (discountAmount > itemLineGross) {
    throw new BadRequestError(
      "Item discount cannot exceed the item line gross amount."
    );
  }

  const netUnitPrice = subMoney(unitPrice, unitDiscount);
  const meta = computeCashierDiscountMeta(unitPrice, dbCostPrice);
  if (!meta.hasValidCostPrice || meta.maxDiscountPerPiece === null) {
    throw new BadRequestError(
      `Cost price is missing or invalid for "${productName}". Checkout is blocked until an administrator updates the product cost price.`
    );
  }
  const unitCostPrice = Number(dbCostPrice);
  if (
    netUnitPrice <= 0 ||
    unitDiscount > meta.maxDiscountPerPiece ||
    new Decimal(netUnitPrice).lt(new Decimal(unitCostPrice))
  ) {
    throw new BadRequestError(
      `${MIN_SELLING_PRICE_ERROR} Maximum allowed discount for this item is Rs ${meta.maxDiscountPerPiece.toLocaleString("en-PK")}.`
    );
  }

  return {
    unitPrice,
    unitCostPrice,
    unitDiscount,
    discountAmount,
    lineNetAfterItemDiscount: subMoney(itemLineGross, discountAmount),
  };
}

/**
 * Validates that manual overall discount is a non-negative whole number in PKR.
 */
export function validateManualOverallDiscount(rawManualOrderDiscount: unknown): number {
  const num = Number(rawManualOrderDiscount || 0);
  if (!Number.isFinite(num) || num < 0) {
    throw new BadRequestError("Overall discount cannot be negative.");
  }
  if (!Number.isInteger(num)) {
    throw new BadRequestError("Overall discount must be a whole number in PKR.");
  }
  return num;
}

/**
 * Enforces cashier cost-price protection AFTER applying overall discount
 * (manual, customer, or coupon) via proportional allocation across cart items.
 * Sales tax is strictly excluded and NEVER treated as profit or margin.
 */
export function validateCashierOverallDiscountFloor(params: {
  userRole: UserRole;
  lines: ValidatedPosLine[];
  subtotal: number;
  effectiveOrderDiscount: number;
}): void {
  const { lines, subtotal, effectiveOrderDiscount } = params;
  // Minimum selling price protection applies to ALL roles (including Admin & Super Admin)
  if (effectiveOrderDiscount <= 0) return;

  const subtotalDec = new Decimal(subtotal);
  const orderDiscDec = new Decimal(effectiveOrderDiscount);

  if (subtotalDec.lte(0)) {
    throw new BadRequestError("Overall discount cannot be applied to a zero subtotal.");
  }

  // Compute exact maximum safe overall discount across all items under proportional allocation
  let minAllowedOverallDec: Decimal | null = null;
  let violated = false;

  for (const line of lines) {
    if (line.unitCostPrice === null || !Number.isFinite(line.unitCostPrice) || line.unitCostPrice <= 0) {
      throw new BadRequestError(
        `Cost price is missing or invalid for "${line.productName}". Cashier checkout is blocked until an administrator updates the product cost price.`
      );
    }

    const lineNetDec = new Decimal(line.lineNetAfterItemDiscount);
    const qtyDec = new Decimal(line.quantity);
    const costDec = new Decimal(line.unitCostPrice);
    const lineCostTotalDec = costDec.mul(qtyDec);

    const allocatedOrderDiscDec = lineNetDec.div(subtotalDec).mul(orderDiscDec);
    const effectiveLineNetDec = lineNetDec.minus(allocatedOrderDiscDec);
    const effectiveNetUnitDec = effectiveLineNetDec.div(qtyDec);

    // Compute max overall discount allowed by this line:
    // lineNet * (1 - D / subtotal) >= lineCostTotal  =>  D <= subtotal * (1 - lineCostTotal / lineNet)
    const lineMaxOverallDec = lineNetDec.gt(0)
      ? subtotalDec.mul(new Decimal(1).minus(lineCostTotalDec.div(lineNetDec)))
      : new Decimal(0);

    if (minAllowedOverallDec === null || lineMaxOverallDec.lt(minAllowedOverallDec)) {
      minAllowedOverallDec = lineMaxOverallDec;
    }

    // Allow tiny 1e-6 tolerance only for floating-point representation of exact boundaries
    if (effectiveNetUnitDec.lte(0) || effectiveNetUnitDec.plus(1e-6).lt(costDec)) {
      violated = true;
    }
  }

  if (violated) {
    const maxOverall = Math.max(0, minAllowedOverallDec ? minAllowedOverallDec.floor().toNumber() : 0);
    throw new BadRequestError(
      `${MIN_SELLING_PRICE_ERROR} Overall discount exceeds the allowed limit. Maximum allowed overall discount for this cart is Rs ${maxOverall.toLocaleString("en-PK")}.`
    );
  }
}
