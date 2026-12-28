export type StockTransferPricingCategory =
  | "COST"
  | "SUPER_WHOLESALE"
  | "WHOLESALE"
  | "RETAIL";

export interface StockTransferPricingConfig {
  enabled: boolean;
  defaultPricingCategory: StockTransferPricingCategory;
}

export const DEFAULT_STOCK_TRANSFER_PRICING_CONFIG: StockTransferPricingConfig = {
  enabled: false,
  defaultPricingCategory: "WHOLESALE",
};

export const VALID_STOCK_TRANSFER_PRICING_CATEGORIES: readonly StockTransferPricingCategory[] = [
  "COST",
  "SUPER_WHOLESALE",
  "WHOLESALE",
  "RETAIL",
] as const;

export const STOCK_TRANSFER_PRICING_LABELS: Record<StockTransferPricingCategory, string> = {
  COST: "Cost Price",
  SUPER_WHOLESALE: "Super Wholesale Price",
  WHOLESALE: "Wholesale Price",
  RETAIL: "Retail / Walk-in Price",
};

export function isValidStockTransferPricingCategory(
  val: unknown
): val is StockTransferPricingCategory {
  return (
    typeof val === "string" &&
    (VALID_STOCK_TRANSFER_PRICING_CATEGORIES as readonly string[]).includes(val.trim().toUpperCase())
  );
}

export function normalizeStockTransferPricingCategory(
  val: unknown
): StockTransferPricingCategory {
  if (typeof val === "string") {
    const upper = val.trim().toUpperCase();
    if (isValidStockTransferPricingCategory(upper)) {
      return upper;
    }
  }
  return DEFAULT_STOCK_TRANSFER_PRICING_CONFIG.defaultPricingCategory;
}

export function getStockTransferPricingLabel(category: unknown): string | null {
  if (typeof category !== "string" || !category.trim()) return null;
  const upper = category.trim().toUpperCase();
  if (isValidStockTransferPricingCategory(upper)) {
    return STOCK_TRANSFER_PRICING_LABELS[upper];
  }
  return null;
}

export function normalizeStockTransferPricingConfig(raw: any): StockTransferPricingConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_STOCK_TRANSFER_PRICING_CONFIG };
  }
  return {
    enabled: Boolean(raw.enabled === true),
    defaultPricingCategory: normalizeStockTransferPricingCategory(raw.defaultPricingCategory),
  };
}

export function roundMoney2(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

export interface ProductPriceSnapshotSource {
  id: string;
  name?: string | null;
  sku?: string | null;
  articleCode?: string | null;
  costPrice?: any;
  superWholesalePrice?: any;
  wholesalePrice?: any;
  sellingPrice?: any;
}

export interface MissingTransferPriceDetail {
  productId: string;
  productName: string;
  articleCode: string | null;
  sku: string | null;
  pricingCategory: StockTransferPricingCategory;
  pricingLabel: string;
  message: string;
}

function parseOptionalConfiguredPrice(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundMoney2(num);
}

export function resolveProductTransferPrice(
  product: ProductPriceSnapshotSource,
  category: StockTransferPricingCategory
): { valid: true; unitPrice: number } | { valid: false; detail: MissingTransferPriceDetail } {
  const label = STOCK_TRANSFER_PRICING_LABELS[category];
  const displayCode =
    (product.articleCode && String(product.articleCode).trim()) ||
    (product.sku && String(product.sku).trim()) ||
    (product.name && String(product.name).trim()) ||
    product.id;

  let rawVal: unknown;
  switch (category) {
    case "COST":
      rawVal = product.costPrice;
      break;
    case "SUPER_WHOLESALE":
      rawVal = product.superWholesalePrice;
      break;
    case "WHOLESALE":
      rawVal = product.wholesalePrice;
      break;
    case "RETAIL":
      rawVal = product.sellingPrice;
      break;
  }

  const parsed = parseOptionalConfiguredPrice(rawVal);
  if (parsed === null) {
    return {
      valid: false,
      detail: {
        productId: product.id,
        productName: String(product.name || displayCode),
        articleCode: product.articleCode ? String(product.articleCode) : null,
        sku: product.sku ? String(product.sku) : null,
        pricingCategory: category,
        pricingLabel: label,
        message: `${label} is not configured for product ${displayCode}. Please configure the ${label} before confirming this stock transfer.`,
      },
    };
  }

  return { valid: true, unitPrice: parsed };
}

export interface TransferItemPricingResolutionInput {
  productId: string;
  quantity: number;
  unitCost?: number;
  unitPrice?: number | null;
}

export interface ResolvedTransferItemPricing {
  productId: string;
  unitCost: number;
  unitPrice: number | null;
  appliedPricingCategory: StockTransferPricingCategory | null;
  subtotal: number;
}

export class MissingTransferPriceError extends Error {
  statusCode = 400;
  code = "MISSING_TRANSFER_PRICE";
  missingProducts: MissingTransferPriceDetail[];
  pricingCategory: StockTransferPricingCategory;
  pricingLabel: string;

  constructor(
    category: StockTransferPricingCategory,
    missingProducts: MissingTransferPriceDetail[]
  ) {
    const label = STOCK_TRANSFER_PRICING_LABELS[category];
    const message =
      missingProducts.length === 1
        ? missingProducts[0].message
        : `${label} is not configured for ${missingProducts.length} product(s): ${missingProducts
            .map((m) => m.articleCode || m.sku || m.productName)
            .join(", ")}. Please configure the ${label} before confirming this stock transfer.`;
    super(message);
    this.name = "MissingTransferPriceError";
    this.missingProducts = missingProducts;
    this.pricingCategory = category;
    this.pricingLabel = label;
  }
}

export function resolveTransferItemsPricing(
  config: StockTransferPricingConfig,
  productsById: Map<string, ProductPriceSnapshotSource>,
  items: TransferItemPricingResolutionInput[]
): {
  pricingBasis: StockTransferPricingCategory | null;
  resolvedByProductId: Map<string, ResolvedTransferItemPricing>;
} {
  const normalized = normalizeStockTransferPricingConfig(config);
  const resolvedByProductId = new Map<string, ResolvedTransferItemPricing>();

  if (normalized.enabled) {
    const missing: MissingTransferPriceDetail[] = [];
    for (const item of items) {
      const prod = productsById.get(item.productId);
      if (!prod) continue;
      const res = resolveProductTransferPrice(prod, normalized.defaultPricingCategory);
      if (!res.valid) {
        missing.push(res.detail);
      } else {
        const unitCost =
          item.unitCost !== undefined && Number.isFinite(Number(item.unitCost))
            ? Number(item.unitCost)
            : Number(prod.costPrice || 0);
        const qty = Number(item.quantity || 0);
        resolvedByProductId.set(item.productId, {
          productId: item.productId,
          unitCost,
          unitPrice: res.unitPrice,
          appliedPricingCategory: normalized.defaultPricingCategory,
          subtotal: roundMoney2(qty * res.unitPrice),
        });
      }
    }

    if (missing.length > 0) {
      throw new MissingTransferPriceError(normalized.defaultPricingCategory, missing);
    }

    return {
      pricingBasis: normalized.defaultPricingCategory,
      resolvedByProductId,
    };
  }

  // Feature OFF — preserve exact existing stock transfer pricing behavior
  for (const item of items) {
    const prod = productsById.get(item.productId);
    if (!prod) continue;
    const unitCost =
      item.unitCost !== undefined && Number.isFinite(Number(item.unitCost))
        ? Number(item.unitCost)
        : Number(prod.costPrice || 0);
    let unitPrice: number | null = null;
    if (item.unitPrice !== undefined && item.unitPrice !== null) {
      const parsed = Number(item.unitPrice);
      if (Number.isFinite(parsed) && parsed >= 0) {
        unitPrice = roundMoney2(parsed);
      }
    } else if (prod.sellingPrice !== undefined && prod.sellingPrice !== null) {
      const parsed = Number(prod.sellingPrice);
      if (Number.isFinite(parsed) && parsed >= 0) {
        unitPrice = roundMoney2(parsed);
      }
    }
    const qty = Number(item.quantity || 0);
    resolvedByProductId.set(item.productId, {
      productId: item.productId,
      unitCost,
      unitPrice,
      appliedPricingCategory: null,
      subtotal: roundMoney2(qty * unitCost),
    });
  }

  return {
    pricingBasis: null,
    resolvedByProductId,
  };
}
