import Decimal from "decimal.js";
import { prisma } from "@dreamspos/database";
import { CustomerPricingCategory } from "@dreamspos/shared";
import { BadRequestError } from "./errors";
import { MIN_SELLING_PRICE_ERROR } from "./minSellingPrice";

export type PricingCategoryCode = "SUPER_WHOLESALE" | "WHOLESALE" | "WALK_IN";

const CATEGORY_ALIASES: Record<string, PricingCategoryCode> = {
  SUPER_WHOLESALE: "SUPER_WHOLESALE",
  "SUPER WHOLESALE": "SUPER_WHOLESALE",
  WHOLESALE: "WHOLESALE",
  WALK_IN: "WALK_IN",
  "WALK-IN": "WALK_IN",
  "WALK-IN CUSTOMER": "WALK_IN",
  "WALK IN CUSTOMER": "WALK_IN",
  WALK_IN_CUSTOMER: "WALK_IN",
  RETAIL: "WALK_IN",
  "RETAIL / WALK-IN": "WALK_IN",
  "RETAIL/WALK-IN": "WALK_IN",
};

export function normalizePricingCategory(raw: unknown): PricingCategoryCode {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return "WALK_IN";
  }
  const key = String(raw).trim().toUpperCase().replace(/\s+/g, " ");
  return CATEGORY_ALIASES[key] || "WALK_IN";
}

export function tryNormalizePricingCategory(raw: unknown): PricingCategoryCode | null {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return null;
  }
  const key = String(raw).trim().toUpperCase().replace(/\s+/g, " ");
  return CATEGORY_ALIASES[key] || null;
}

export function formatPricingCategoryLabel(raw: unknown): string {
  const code = normalizePricingCategory(raw);
  if (code === "SUPER_WHOLESALE") return "Super Wholesale";
  if (code === "WHOLESALE") return "Wholesale";
  return "Retail / Walk-in";
}

export interface ProductPricingTiers {
  name?: string;
  costPrice: unknown;
  superWholesalePrice?: unknown;
  wholesalePrice?: unknown;
  sellingPrice: unknown;
}

function parseOptionalPrice(raw: unknown): Decimal | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return new Decimal(num).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * Validates product pricing hierarchy:
 *   0 <= Cost Price <= Super Wholesale Price <= Wholesale Price <= Retail / Walk-in Price (sellingPrice)
 * When featureEnabled is true, all four tiers are mandatory.
 * When featureEnabled is false, optional tiers are still hierarchy-validated if supplied.
 */
export function validateProductPricingHierarchy(
  tiers: ProductPricingTiers,
  featureEnabled: boolean
): {
  costPrice: Decimal;
  superWholesalePrice: Decimal | null;
  wholesalePrice: Decimal | null;
  sellingPrice: Decimal;
} {
  const label = tiers.name ? ` for "${tiers.name}"` : "";
  const cost = parseOptionalPrice(tiers.costPrice);
  const superWholesale = parseOptionalPrice(tiers.superWholesalePrice);
  const wholesale = parseOptionalPrice(tiers.wholesalePrice);
  const retail = parseOptionalPrice(tiers.sellingPrice);

  if (!cost || cost.lte(0)) {
    throw new BadRequestError(
      `Cost price is missing or invalid${label}. Selling price cannot be validated safely.`
    );
  }
  if (!retail || retail.lt(0)) {
    throw new BadRequestError(`Retail / Walk-in price must be a valid non-negative number${label}.`);
  }
  if (retail.lt(cost)) {
    throw new BadRequestError(MIN_SELLING_PRICE_ERROR);
  }

  if (superWholesale !== null && superWholesale.lt(0)) {
    throw new BadRequestError(`Super Wholesale price must be non-negative${label}.`);
  }
  if (wholesale !== null && wholesale.lt(0)) {
    throw new BadRequestError(`Wholesale price must be non-negative${label}.`);
  }

  if (featureEnabled) {
    if (superWholesale === null) {
      throw new BadRequestError(
        `Super Wholesale price is required${label} when Customer-Based Pricing is enabled.`
      );
    }
    if (wholesale === null) {
      throw new BadRequestError(
        `Wholesale price is required${label} when Customer-Based Pricing is enabled.`
      );
    }
  }

  if (superWholesale !== null && superWholesale.lt(cost)) {
    throw new BadRequestError(
      `Super Wholesale price cannot be lower than Cost price${label}.`
    );
  }
  if (wholesale !== null && wholesale.lt(cost)) {
    throw new BadRequestError(
      `Wholesale price cannot be lower than Cost price${label}.`
    );
  }
  if (superWholesale !== null && wholesale !== null && wholesale.lt(superWholesale)) {
    throw new BadRequestError(
      `Wholesale price cannot be lower than Super Wholesale price${label}.`
    );
  }
  if (superWholesale !== null && retail.lt(superWholesale)) {
    throw new BadRequestError(
      `Retail / Walk-in price cannot be lower than Super Wholesale price${label}.`
    );
  }
  if (wholesale !== null && retail.lt(wholesale)) {
    throw new BadRequestError(
      `Retail / Walk-in price cannot be lower than Wholesale price${label}.`
    );
  }

  return {
    costPrice: cost,
    superWholesalePrice: superWholesale,
    wholesalePrice: wholesale,
    sellingPrice: retail,
  };
}

export interface ResolvedProductPricing {
  appliedPricingCategory: PricingCategoryCode | null;
  defaultUnitPrice: number;
  minPermittedUnitPrice: number;
  maxUnitDiscount: number;
  maxDiscountPerPiece: number;
  hasValidPricing: boolean;
}

/**
 * Centralized pricing resolution for a single product given a customer category and feature status.
 *
 * When featureEnabled === true:
 * - SUPER_WHOLESALE: Default = Super Wholesale Price, Min = Cost Price
 * - WHOLESALE:       Default = Wholesale Price,       Min = Super Wholesale Price
 * - WALK_IN (Retail): Default = Retail / Walk-in Price, Min = Wholesale Price
 *
 * When featureEnabled === false:
 * - Preserves existing POS behavior: Default = sellingPrice, Min = costPrice.
 */
export function resolveProductPricingForCustomer(
  tiers: ProductPricingTiers,
  customerCategoryRaw: unknown,
  featureEnabled: boolean
): ResolvedProductPricing {
  const cost = parseOptionalPrice(tiers.costPrice);
  const retail = parseOptionalPrice(tiers.sellingPrice);

  if (!featureEnabled) {
    if (!cost || cost.lte(0) || !retail || retail.lte(0) || retail.lt(cost)) {
      return {
        appliedPricingCategory: null,
        defaultUnitPrice: retail ? retail.toNumber() : 0,
        minPermittedUnitPrice: cost ? cost.toNumber() : 0,
        maxUnitDiscount: 0,
        maxDiscountPerPiece: 0,
        hasValidPricing: false,
      };
    }
    const diff = retail.minus(cost);
    return {
      appliedPricingCategory: null,
      defaultUnitPrice: retail.toNumber(),
      minPermittedUnitPrice: cost.toNumber(),
      maxUnitDiscount: diff.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
      maxDiscountPerPiece: Math.max(0, diff.floor().toNumber()),
      hasValidPricing: true,
    };
  }

  const category = normalizePricingCategory(customerCategoryRaw);
  const superWholesale = parseOptionalPrice(tiers.superWholesalePrice);
  const wholesale = parseOptionalPrice(tiers.wholesalePrice);

  if (
    !cost ||
    cost.lte(0) ||
    !superWholesale ||
    !wholesale ||
    !retail ||
    retail.lte(0) ||
    superWholesale.lt(cost) ||
    wholesale.lt(superWholesale) ||
    retail.lt(wholesale)
  ) {
    return {
      appliedPricingCategory: category,
      defaultUnitPrice: retail ? retail.toNumber() : 0,
      minPermittedUnitPrice: cost ? cost.toNumber() : 0,
      maxUnitDiscount: 0,
      maxDiscountPerPiece: 0,
      hasValidPricing: false,
    };
  }

  let defaultDec: Decimal;
  let minDec: Decimal;
  if (category === CustomerPricingCategory.SUPER_WHOLESALE) {
    defaultDec = superWholesale;
    minDec = cost;
  } else if (category === CustomerPricingCategory.WHOLESALE) {
    defaultDec = wholesale;
    minDec = superWholesale;
  } else {
    defaultDec = retail;
    minDec = wholesale;
  }

  const diff = defaultDec.minus(minDec);
  return {
    appliedPricingCategory: category,
    defaultUnitPrice: defaultDec.toNumber(),
    minPermittedUnitPrice: minDec.toNumber(),
    maxUnitDiscount: Math.max(0, diff.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()),
    maxDiscountPerPiece: Math.max(0, diff.floor().toNumber()),
    hasValidPricing: true,
  };
}

export interface FloorCheckedLineInput {
  productName: string;
  quantity: number;
  unitPrice: number;
  minPermittedUnitPrice: number;
  lineDiscount: number;
  appliedPricingCategory?: PricingCategoryCode | null;
}

export interface FloorCheckedLineResult {
  allocatedOverallDiscount: number;
  finalNetUnitPrice: number;
}

/**
 * Enforces category-aware minimum selling price floor across all lines after
 * item discounts AND proportionally allocated overall discounts (manual + customer + coupon).
 * Strictly excludes sales tax (floor applies to merchandise value before tax).
 * Returns exact per-line allocatedOverallDiscount & finalNetUnitPrice for historical snapshots.
 */
export function assertLinesRespectPricingFloor(
  lines: FloorCheckedLineInput[],
  overallDiscountRaw: unknown = 0,
  featureEnabled = false
): FloorCheckedLineResult[] {
  const overallDiscount = Math.max(0, Number(overallDiscountRaw || 0));
  if (!Array.isArray(lines) || lines.length === 0) return [];

  let subtotalDec = new Decimal(0);
  const prepared: Array<{
    productName: string;
    qtyDec: Decimal;
    unitPriceDec: Decimal;
    floorDec: Decimal;
    lineNetDec: Decimal;
    category: PricingCategoryCode | null;
  }> = [];

  for (const line of lines) {
    const qty = Number(line.quantity || 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      prepared.push({
        productName: line.productName,
        qtyDec: new Decimal(0),
        unitPriceDec: new Decimal(0),
        floorDec: new Decimal(0),
        lineNetDec: new Decimal(0),
        category: line.appliedPricingCategory || null,
      });
      continue;
    }

    const floor = Number(line.minPermittedUnitPrice);
    if (!Number.isFinite(floor) || floor <= 0) {
      throw new BadRequestError(
        `Pricing floor is missing or invalid for "${line.productName}". Selling price cannot be validated safely.`
      );
    }

    const qtyDec = new Decimal(qty);
    const unitPriceDec = new Decimal(Number(line.unitPrice || 0));
    const lineDiscDec = new Decimal(Math.max(0, Number(line.lineDiscount || 0)));
    const floorDec = new Decimal(floor);

    const lineGrossDec = qtyDec.mul(unitPriceDec);
    const lineNetDec = lineGrossDec.minus(lineDiscDec);
    const unitNetAfterItemDisc = lineNetDec.div(qtyDec);

    if (unitNetAfterItemDisc.lte(0) || unitNetAfterItemDisc.plus(1e-6).lt(floorDec)) {
      const maxDiscPerPc = Math.max(0, unitPriceDec.minus(floorDec).floor().toNumber());
      const msg = featureEnabled
        ? `Discount exceeds the permitted ${formatPricingCategoryLabel(line.appliedPricingCategory)} limit for "${line.productName}". Max. discount: Rs. ${maxDiscPerPc.toLocaleString("en-PK")} / Pcs.`
        : `${MIN_SELLING_PRICE_ERROR} Maximum allowed discount for this item is Rs ${maxDiscPerPc.toLocaleString("en-PK")}.`;
      throw new BadRequestError(msg);
    }

    subtotalDec = subtotalDec.plus(lineNetDec);
    prepared.push({
      productName: line.productName,
      qtyDec,
      unitPriceDec,
      floorDec,
      lineNetDec,
      category: line.appliedPricingCategory || null,
    });
  }

  const results: FloorCheckedLineResult[] = [];
  const orderDiscDec = new Decimal(overallDiscount);
  let minAllowedOverallDec: Decimal | null = null;
  let violated = false;
  let violatedProduct = "";

  for (const item of prepared) {
    if (item.qtyDec.lte(0)) {
      results.push({ allocatedOverallDiscount: 0, finalNetUnitPrice: 0 });
      continue;
    }

    const allocatedDec =
      overallDiscount > 0 && subtotalDec.gt(0)
        ? item.lineNetDec.div(subtotalDec).mul(orderDiscDec)
        : new Decimal(0);
    const effectiveLineNetDec = item.lineNetDec.minus(allocatedDec);
    const effectiveUnitNetDec = effectiveLineNetDec.div(item.qtyDec);

    const lineFloorTotalDec = item.floorDec.mul(item.qtyDec);
    if (overallDiscount > 0 && subtotalDec.gt(0) && item.lineNetDec.gt(0)) {
      const lineMaxOverallDec = subtotalDec.mul(
        new Decimal(1).minus(lineFloorTotalDec.div(item.lineNetDec))
      );
      if (minAllowedOverallDec === null || lineMaxOverallDec.lt(minAllowedOverallDec)) {
        minAllowedOverallDec = lineMaxOverallDec;
      }
    }

    if (effectiveUnitNetDec.lte(0) || effectiveUnitNetDec.plus(1e-6).lt(item.floorDec)) {
      violated = true;
      if (!violatedProduct) violatedProduct = item.productName;
    }

    results.push({
      allocatedOverallDiscount: allocatedDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
      finalNetUnitPrice: effectiveUnitNetDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    });
  }

  if (violated) {
    const maxOverall = Math.max(
      0,
      minAllowedOverallDec ? minAllowedOverallDec.floor().toNumber() : 0
    );
    const msg = featureEnabled
      ? `Overall / customer discount exceeds the permitted minimum price floor for "${violatedProduct}". Maximum allowed overall discount for this order is Rs. ${maxOverall.toLocaleString("en-PK")}.`
      : `${MIN_SELLING_PRICE_ERROR} Overall discount exceeds the allowed limit. Maximum allowed overall discount for this cart is Rs ${maxOverall.toLocaleString("en-PK")}.`;
    throw new BadRequestError(msg);
  }

  return results;
}

export interface ActivationReadinessReport {
  ready: boolean;
  totalActiveProducts: number;
  invalidProductCount: number;
  invalidProducts: Array<{
    id: string;
    name: string;
    sku: string;
    reason: string;
  }>;
  totalCustomers: number;
  invalidCustomerCount: number;
  invalidCustomers: Array<{
    id: string;
    name: string;
    customerType: string | null;
    reason: string;
  }>;
  discountConflictCount: number;
  discountConflicts: Array<{
    customerId: string;
    customerName: string;
    pricingCategory: PricingCategoryCode;
    discountType: string;
    discountPercent: number;
    reason: string;
  }>;
}

/**
 * Validates company readiness before activating Customer-Based Pricing & Discount Control.
 * Blocks activation if any active product is missing required pricing tiers or violates the hierarchy.
 */
export async function validateCustomerPricingActivationReadiness(
  companyId: string
): Promise<ActivationReadinessReport> {
  const [activeProducts, customers] = await Promise.all([
    prisma.product.findMany({
      where: { companyId, isActive: true },
      select: {
        id: true,
        name: true,
        sku: true,
        costPrice: true,
        superWholesalePrice: true,
        wholesalePrice: true,
        sellingPrice: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.customer.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        customerType: true,
        discountType: true,
        discountPercent: true,
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const invalidProducts: ActivationReadinessReport["invalidProducts"] = [];
  const validProducts: Array<{
    costPrice: number;
    superWholesalePrice: number;
    wholesalePrice: number;
    sellingPrice: number;
  }> = [];

  for (const p of activeProducts) {
    try {
      const checked = validateProductPricingHierarchy(
        {
          name: p.name,
          costPrice: p.costPrice,
          superWholesalePrice: (p as any).superWholesalePrice,
          wholesalePrice: (p as any).wholesalePrice,
          sellingPrice: p.sellingPrice,
        },
        true
      );
      validProducts.push({
        costPrice: checked.costPrice.toNumber(),
        superWholesalePrice: checked.superWholesalePrice!.toNumber(),
        wholesalePrice: checked.wholesalePrice!.toNumber(),
        sellingPrice: checked.sellingPrice.toNumber(),
      });
    } catch (err: any) {
      invalidProducts.push({
        id: p.id,
        name: p.name,
        sku: p.sku,
        reason: err?.message || "Missing or invalid pricing tiers.",
      });
    }
  }

  const invalidCustomers: ActivationReadinessReport["invalidCustomers"] = [];
  const discountConflicts: ActivationReadinessReport["discountConflicts"] = [];

  for (const c of customers) {
    if (c.customerType && !tryNormalizePricingCategory(c.customerType)) {
      invalidCustomers.push({
        id: c.id,
        name: c.name,
        customerType: c.customerType,
        reason: `Unrecognized customer pricing category "${c.customerType}".`,
      });
      continue;
    }

    const cat = normalizePricingCategory(c.customerType);
    const discPct = Number((c as any).discountPercent || 0);
    const discType = String((c as any).discountType || "PERCENTAGE").toUpperCase();

    if (discType === "PERCENTAGE" && discPct > 0 && validProducts.length > 0) {
      // Check if this customer's automatic percentage discount exceeds the maximum permitted discount % on any valid product
      let exceededCount = 0;
      for (const vp of validProducts) {
        const resolved = resolveProductPricingForCustomer(vp, cat, true);
        if (resolved.defaultUnitPrice > 0) {
          const maxPct = (resolved.maxUnitDiscount / resolved.defaultUnitPrice) * 100;
          if (discPct > maxPct + 1e-4) {
            exceededCount += 1;
          }
        }
      }
      if (exceededCount > 0) {
        discountConflicts.push({
          customerId: c.id,
          customerName: c.name,
          pricingCategory: cat,
          discountType: discType,
          discountPercent: discPct,
          reason: `Automatic ${discPct}% customer discount exceeds the ${formatPricingCategoryLabel(cat)} floor margin on ${exceededCount} active product(s).`,
        });
      }
    }
  }

  return {
    ready: invalidProducts.length === 0 && invalidCustomers.length === 0,
    totalActiveProducts: activeProducts.length,
    invalidProductCount: invalidProducts.length,
    invalidProducts,
    totalCustomers: customers.length,
    invalidCustomerCount: invalidCustomers.length,
    invalidCustomers,
    discountConflictCount: discountConflicts.length,
    discountConflicts,
  };
}
