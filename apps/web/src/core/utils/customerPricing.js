/**
 * Shared frontend utilities for Customer-Based Pricing & Discount Control.
 */

export const CUSTOMER_PRICING_OPTIONS = [
  { value: "SUPER_WHOLESALE", label: "Super Wholesale" },
  { value: "WHOLESALE", label: "Wholesale" },
  { value: "WALK_IN", label: "Retail / Walk-in" },
];

export function normalizePricingCategory(raw) {
  if (!raw || String(raw).trim() === "") return "WALK_IN";
  const key = String(raw).trim().toUpperCase().replace(/\s+/g, " ");
  if (key === "SUPER_WHOLESALE" || key === "SUPER WHOLESALE") return "SUPER_WHOLESALE";
  if (key === "WHOLESALE") return "WHOLESALE";
  return "WALK_IN";
}

export function formatPricingCategoryLabel(raw) {
  const code = normalizePricingCategory(raw);
  if (code === "SUPER_WHOLESALE") return "Super Wholesale";
  if (code === "WHOLESALE") return "Wholesale";
  return "Retail / Walk-in";
}

export function getPricingCategoryBadgeClass(raw) {
  const code = normalizePricingCategory(raw);
  if (code === "SUPER_WHOLESALE") return "bg-primary-subtle text-primary border border-primary-subtle";
  if (code === "WHOLESALE") return "bg-info-subtle text-info border border-info-subtle";
  return "bg-secondary-subtle text-secondary border border-secondary-subtle";
}

/**
 * Validates Cost <= Super Wholesale <= Wholesale <= Retail / Walk-in Price.
 * Returns a map of field-level errors: { costPrice?, superWholesalePrice?, wholesalePrice?, sellingPrice? }.
 */
export function validateProductPricingForm(form, featureEnabled) {
  const errors = {};
  const parseNum = (v) => {
    if (v === undefined || v === null || String(v).trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };

  const cost = parseNum(form.costPrice);
  const superWholesale = parseNum(form.superWholesalePrice);
  const wholesale = parseNum(form.wholesalePrice);
  const retail = parseNum(form.sellingPrice);

  if (cost === null || Number.isNaN(cost) || cost <= 0) {
    errors.costPrice = "Cost Price must be greater than 0.";
  }
  if (retail === null || Number.isNaN(retail) || retail < 0) {
    errors.sellingPrice = featureEnabled
      ? "Retail / Walk-in Price must be a valid non-negative number."
      : "Selling Price must be a valid non-negative number.";
  }

  if (featureEnabled) {
    if (superWholesale === null || Number.isNaN(superWholesale) || superWholesale < 0) {
      errors.superWholesalePrice = "Super Wholesale Price is required.";
    }
    if (wholesale === null || Number.isNaN(wholesale) || wholesale < 0) {
      errors.wholesalePrice = "Wholesale Price is required.";
    }
  } else {
    if (superWholesale !== null && (Number.isNaN(superWholesale) || superWholesale < 0)) {
      errors.superWholesalePrice = "Must be a valid non-negative number.";
    }
    if (wholesale !== null && (Number.isNaN(wholesale) || wholesale < 0)) {
      errors.wholesalePrice = "Must be a valid non-negative number.";
    }
  }

  const validCost = cost !== null && !Number.isNaN(cost) && cost > 0;
  const validSw = superWholesale !== null && !Number.isNaN(superWholesale) && superWholesale >= 0;
  const validWs = wholesale !== null && !Number.isNaN(wholesale) && wholesale >= 0;
  const validRetail = retail !== null && !Number.isNaN(retail) && retail >= 0;

  if (validCost && validSw && superWholesale < cost) {
    errors.superWholesalePrice = "Must be >= Cost Price.";
  }
  if (validCost && validWs && wholesale < cost) {
    errors.wholesalePrice = "Must be >= Cost Price.";
  }
  if (validSw && validWs && wholesale < superWholesale) {
    errors.wholesalePrice = "Must be >= Super Wholesale Price.";
  }
  if (validCost && validRetail && retail < cost) {
    errors.sellingPrice = "Must be >= Cost Price.";
  }
  if (validSw && validRetail && retail < superWholesale) {
    errors.sellingPrice = "Must be >= Super Wholesale Price.";
  }
  if (validWs && validRetail && retail < wholesale) {
    errors.sellingPrice = "Must be >= Wholesale Price.";
  }

  return errors;
}
