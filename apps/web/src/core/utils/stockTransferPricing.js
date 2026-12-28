export const STOCK_TRANSFER_PRICING_OPTIONS = [
  { value: "COST", label: "Cost Price" },
  { value: "SUPER_WHOLESALE", label: "Super Wholesale Price" },
  { value: "WHOLESALE", label: "Wholesale Price" },
  { value: "RETAIL", label: "Retail / Walk-in Price" },
];

export const STOCK_TRANSFER_PRICING_LABELS = {
  COST: "Cost Price",
  SUPER_WHOLESALE: "Super Wholesale Price",
  WHOLESALE: "Wholesale Price",
  RETAIL: "Retail / Walk-in Price",
};

export function normalizeStockTransferPricingConfig(raw) {
  const enabled = Boolean(raw && raw.enabled === true);
  const rawCat = typeof raw?.defaultPricingCategory === "string"
    ? raw.defaultPricingCategory.trim().toUpperCase()
    : "WHOLESALE";
  const defaultPricingCategory = Object.prototype.hasOwnProperty.call(
    STOCK_TRANSFER_PRICING_LABELS,
    rawCat
  )
    ? rawCat
    : "WHOLESALE";
  return { enabled, defaultPricingCategory };
}

export function getStockTransferPricingLabel(category) {
  if (!category || typeof category !== "string") return null;
  const upper = category.trim().toUpperCase();
  return STOCK_TRANSFER_PRICING_LABELS[upper] || null;
}

export function roundMoney2(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

function parseOptionalPrice(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundMoney2(num);
}

/**
 * Resolves a product's unit price for Stock Transfer based on the active Stock Transfer Pricing Control config.
 * When automatic pricing is ON, strictly uses the configured category with zero silent fallback.
 * When OFF, preserves existing behavior (product.sellingPrice).
 */
export function resolveProductTransferPriceClient(product, pricingConfig) {
  const cfg = normalizeStockTransferPricingConfig(pricingConfig);
  if (!cfg.enabled) {
    const fallback = parseOptionalPrice(product?.sellingPrice);
    return {
      valid: true,
      autoApplied: false,
      pricingCategory: null,
      pricingLabel: null,
      unitPrice: fallback,
      error: null,
    };
  }

  const label = STOCK_TRANSFER_PRICING_LABELS[cfg.defaultPricingCategory];
  const displayCode =
    (product?.articleCode && String(product.articleCode).trim()) ||
    (product?.sku && String(product.sku).trim()) ||
    (product?.name && String(product.name).trim()) ||
    "Product";

  let rawVal;
  switch (cfg.defaultPricingCategory) {
    case "COST":
      rawVal = product?.costPrice;
      break;
    case "SUPER_WHOLESALE":
      rawVal = product?.superWholesalePrice;
      break;
    case "WHOLESALE":
      rawVal = product?.wholesalePrice;
      break;
    case "RETAIL":
      rawVal = product?.sellingPrice;
      break;
    default:
      rawVal = null;
  }

  const parsed = parseOptionalPrice(rawVal);
  if (parsed === null) {
    return {
      valid: false,
      autoApplied: true,
      pricingCategory: cfg.defaultPricingCategory,
      pricingLabel: label,
      unitPrice: null,
      error: `${label} is not configured for product ${displayCode}. Please configure the ${label} before confirming this stock transfer.`,
    };
  }

  return {
    valid: true,
    autoApplied: true,
    pricingCategory: cfg.defaultPricingCategory,
    pricingLabel: label,
    unitPrice: parsed,
    error: null,
  };
}
