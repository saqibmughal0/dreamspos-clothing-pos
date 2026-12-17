import Decimal from "decimal.js";
import { BadRequestError } from "./errors";

export const MIN_SELLING_PRICE_ERROR =
  "Selling price cannot be lower than the product cost price.";

export interface MinSellingPriceLineInput {
  productName: string;
  quantity: number;
  unitPrice: number;
  unitCostPrice: number | null | undefined;
  lineDiscount: number;
}

/**
 * Validates that a product's configured selling price is not lower than its cost price.
 */
export function assertProductSellingPriceNotBelowCost(
  sellingPriceRaw: unknown,
  costPriceRaw: unknown,
  productName?: string
): void {
  const selling = Number(sellingPriceRaw);
  const cost =
    costPriceRaw === null || costPriceRaw === undefined || costPriceRaw === ""
      ? NaN
      : Number(costPriceRaw);

  if (!Number.isFinite(cost) || cost <= 0) {
    throw new BadRequestError(
      productName
        ? `Cost price is missing or invalid for "${productName}". Selling price cannot be validated safely.`
        : "Product cost price is missing or invalid. Selling price cannot be validated safely."
    );
  }
  if (!Number.isFinite(selling) || new Decimal(selling).lt(new Decimal(cost))) {
    throw new BadRequestError(MIN_SELLING_PRICE_ERROR);
  }
}

/**
 * Enforces minimum selling price protection across ALL sales channels (POS, Direct Sales,
 * Quotations, Quotation-to-Sale conversion, and Exchanges) for ALL roles (including Admin/Super Admin).
 * - Validates each product individually (not just invoice total profit)
 * - Strictly excludes sales tax from effective net unit selling price
 * - Allocates overall invoice/customer/coupon discounts proportionally to each line
 */
export function assertLinesNotBelowCostPrice(
  lines: MinSellingPriceLineInput[],
  overallDiscountRaw: unknown = 0
): void {
  const overallDiscount = Math.max(0, Number(overallDiscountRaw || 0));
  if (!Array.isArray(lines) || lines.length === 0) return;

  let subtotalDec = new Decimal(0);
  const prepared: Array<{
    productName: string;
    qtyDec: Decimal;
    costDec: Decimal;
    lineNetDec: Decimal;
  }> = [];

  for (const line of lines) {
    const qty = Number(line.quantity || 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const cost =
      line.unitCostPrice === null || line.unitCostPrice === undefined
        ? NaN
        : Number(line.unitCostPrice);
    if (!Number.isFinite(cost) || cost <= 0) {
      throw new BadRequestError(
        `Cost price is missing or invalid for "${line.productName}". Selling price cannot be validated safely.`
      );
    }

    const qtyDec = new Decimal(qty);
    const unitPriceDec = new Decimal(Number(line.unitPrice || 0));
    const lineDiscDec = new Decimal(Math.max(0, Number(line.lineDiscount || 0)));
    const costDec = new Decimal(cost);

    const lineGrossDec = qtyDec.mul(unitPriceDec);
    const lineNetDec = lineGrossDec.minus(lineDiscDec);
    const unitNetAfterItemDisc = lineNetDec.div(qtyDec);

    if (unitNetAfterItemDisc.lte(0) || unitNetAfterItemDisc.plus(1e-6).lt(costDec)) {
      const maxDiscPerPc = Math.max(0, unitPriceDec.minus(costDec).floor().toNumber());
      throw new BadRequestError(
        `${MIN_SELLING_PRICE_ERROR} Maximum allowed discount for this item is Rs ${maxDiscPerPc.toLocaleString("en-PK")}.`
      );
    }

    subtotalDec = subtotalDec.plus(lineNetDec);
    prepared.push({ productName: line.productName, qtyDec, costDec, lineNetDec });
  }

  if (overallDiscount > 0 && subtotalDec.gt(0)) {
    const orderDiscDec = new Decimal(overallDiscount);
    for (const item of prepared) {
      const allocatedDec = item.lineNetDec.div(subtotalDec).mul(orderDiscDec);
      const effectiveLineNetDec = item.lineNetDec.minus(allocatedDec);
      const effectiveUnitNetDec = effectiveLineNetDec.div(item.qtyDec);

      if (effectiveUnitNetDec.lte(0) || effectiveUnitNetDec.plus(1e-6).lt(item.costDec)) {
        throw new BadRequestError(MIN_SELLING_PRICE_ERROR);
      }
    }
  }
}
