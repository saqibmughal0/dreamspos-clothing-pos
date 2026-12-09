export const round2 = (n) =>
  Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

/**
 * Hydrates a saved QuotationItem (where backend stores Total Line Discount in `discountAmount`)
 * into the Quotation Maker editor row shape using Per-Unit Discount (`unitDiscount`).
 *
 * Historical precision safeguard:
 * If `storedTotalDiscount` cannot be divided cleanly into a 2-decimal per-unit value
 * (i.e. round2(derivedUnitDiscount * qty) !== storedTotalDiscount), `preserveStoredLineDiscount`
 * retains the exact stored total until the user intentionally edits quantity, rate, or discount.
 */
export function hydrateQuotationItemForEditor(item, catalogProd = null) {
  const qty = Number(item?.quantity || 1);
  const unitPrice = Number(item?.unitPrice ?? catalogProd?.sellingPrice ?? 0);
  const storedTotalDiscount = round2(Math.max(0, Number(item?.discountAmount || 0)));

  const derivedUnitDiscount = qty > 0 ? round2(storedTotalDiscount / qty) : 0;
  const reconstructedTotal = round2(qty * derivedUnitDiscount);
  const isExactDivision = Math.abs(reconstructedTotal - storedTotalDiscount) < 0.005;

  return {
    productId: item.productId,
    variantId: item.variantId || null,
    articleCode: catalogProd?.articleCode || item.articleCode || item.sku || "—",
    sku: catalogProd?.sku || item.sku || "",
    productName: catalogProd?.name || item.productName || "Article",
    quantity: String(qty),
    unitPrice: String(unitPrice),
    unitDiscount: String(derivedUnitDiscount),
    preserveStoredLineDiscount: isExactDivision ? null : storedTotalDiscount,
  };
}

/**
 * Calculates exact per-unit discount financials for a single quotation article row:
 *   Gross Line Amount   = Quantity * Unit Rate
 *   Total Item Discount = Quantity * Per-Unit Discount (capped at Gross Line Amount)
 *   Net Unit Rate       = Unit Rate - Per-Unit Discount
 *   Line Total          = Gross Line Amount - Total Item Discount
 */
export function calculateQuotationLine(row) {
  const rawQty = Number(row?.quantity);
  const rawRate = Number(row?.unitPrice);
  const rawUnitDisc = Number(row?.unitDiscount ?? 0);

  const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;
  const unitPrice = Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 0;
  const unitDiscount = Number.isFinite(rawUnitDisc) && rawUnitDisc >= 0 ? rawUnitDisc : 0;

  const grossAmount = round2(qty * unitPrice);

  let totalDiscount;
  if (
    row?.preserveStoredLineDiscount !== null &&
    row?.preserveStoredLineDiscount !== undefined &&
    Number.isFinite(Number(row.preserveStoredLineDiscount))
  ) {
    totalDiscount = Math.min(grossAmount, Math.max(0, round2(row.preserveStoredLineDiscount)));
  } else {
    totalDiscount = Math.min(grossAmount, round2(qty * unitDiscount));
  }

  const effectiveUnitDiscount = Math.min(unitPrice, unitDiscount);
  const netUnitRate = Math.max(0, round2(unitPrice - effectiveUnitDiscount));
  const lineTotal = Math.max(0, round2(grossAmount - totalDiscount));

  return {
    quantity: qty,
    unitPrice,
    unitDiscount: effectiveUnitDiscount,
    grossAmount,
    totalDiscount,
    netUnitRate,
    lineTotal,
  };
}

/**
 * Calculates complete multi-article quotation totals without double-discounting.
 */
export function calculateQuotationSummary(items = [], overallDiscountInput = 0, taxInput = 0) {
  let totalQuantity = 0;
  let grossAmount = 0;
  let totalItemDiscount = 0;
  let subtotal = 0;

  for (const row of items) {
    const line = calculateQuotationLine(row);
    totalQuantity = round2(totalQuantity + line.quantity);
    grossAmount = round2(grossAmount + line.grossAmount);
    totalItemDiscount = round2(totalItemDiscount + line.totalDiscount);
    subtotal = round2(subtotal + line.lineTotal);
  }

  const rawOverall = Number(overallDiscountInput || 0);
  const overallDiscount = Math.min(
    subtotal,
    Math.max(0, Number.isFinite(rawOverall) ? round2(rawOverall) : 0)
  );
  const rawTax = Number(taxInput || 0);
  const taxAmount = Math.max(0, Number.isFinite(rawTax) ? round2(rawTax) : 0);
  const grandTotal = Math.max(0, round2(subtotal - overallDiscount + taxAmount));

  return {
    totalQuantity,
    grossAmount,
    totalItemDiscount,
    subtotal,
    overallDiscount,
    taxAmount,
    grandTotal,
  };
}

/**
 * Validates quotation line items before submission.
 * Returns null if valid, or a clear user-facing error message string.
 */
export function validateQuotationItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return "Please add at least one article to the quotation.";
  }

  for (let i = 0; i < items.length; i++) {
    const row = items[i];
    const label = `Row ${i + 1} (${row.productName || "Article"})`;
    const qty = Number(row.quantity);
    const rate = Number(row.unitPrice);
    const unitDisc = Number(row.unitDiscount === "" || row.unitDiscount === undefined ? 0 : row.unitDiscount);

    if (!Number.isFinite(qty) || qty <= 0) {
      return `${label}: Quantity must be greater than 0.`;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      return `${label}: Rate cannot be negative.`;
    }
    if (!Number.isFinite(unitDisc) || unitDisc < 0) {
      return `${label}: Per-unit discount cannot be negative.`;
    }
    if (unitDisc > rate) {
      return `${label}: Per-unit discount (Rs ${unitDisc}) cannot exceed the unit rate (Rs ${rate}).`;
    }
  }

  return null;
}

/**
 * Display-only helper for Quotation Preview, Print, and PDF.
 * Computes Per-Unit Discount = Stored Total Line Discount / Quantity.
 * Safely handles zero/invalid quantity and prefixes "~" for non-evenly divisible historical lump sums
 * without altering any stored financial totals.
 */
export function formatPerUnitDiscountDisplay(totalDiscount, quantity, formatFn) {
  const disc = Number(totalDiscount || 0);
  const qty = Number(quantity || 0);
  if (!Number.isFinite(disc) || disc <= 0 || !Number.isFinite(qty) || qty <= 0) {
    return "—";
  }
  const roundedTotal = round2(disc);
  const perUnit = round2(roundedTotal / qty);
  const isExact = Math.abs(round2(perUnit * qty) - roundedTotal) < 0.005;
  const formatted = typeof formatFn === "function" ? formatFn(perUnit) : String(perUnit.toFixed(2));
  return isExact ? formatted : `~${formatted}`;
}

/**
 * Maps editor items into the existing backend quotation API item contract,
 * where `discountAmount` is Total Line Discount = Quantity * Per-Unit Discount.
 */
export function buildQuotationItemsPayload(items = []) {
  return items.map((row) => {
    const line = calculateQuotationLine(row);
    return {
      productId: row.productId,
      variantId: row.variantId || null,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.totalDiscount,
      taxAmount: 0,
    };
  });
}
