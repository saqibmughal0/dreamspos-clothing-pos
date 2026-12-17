/**
 * Safe normalization helpers for ThermalReceiptModal.
 * Handles both POS checkout payloads (flat strings) and saved Sale API records
 * (nested Prisma objects for cashier, customer, and items).
 */

export function safeTrim(val) {
  return typeof val === "string" ? val.trim() : "";
}

export const DEFAULT_RECEIPT_BRANDING = {
  heading: "M. Bilal Collection",
  address: "First Floor Canal Point Near EURO Store Lahore.",
  whatsapp: "03214040470",
  email: "info@bilalofficail.com",
  website: "www.bilalofficial.com",
};

const LEGACY_DEMO_BRAND_RE = /dreams\s*apparel|dreamspos|mr\.?\s*bilal\s*boutique/i;
const LEGACY_DEMO_ADDRESS_RE = /new\s*york|fashion\s*avenue|logistics\s*drive|123\s*fashion|demo\s*address/i;
const LEGACY_DEMO_PHONE_RE = /555[\s-]*01\d{2}|1[\s-]*800[\s-]*555|000[\s-]*000/i;
const LEGACY_DEMO_EMAIL_RE = /dreamsapparel\.com|dreamspos\.com|example\.com|demo@/i;
const LEGACY_DEMO_WEBSITE_RE = /dreamsapparel\.com|dreamspos\.com|example\.com/i;
const LEGACY_DEMO_HEADER_MSG_RE = /dreams\s*apparel|contemporary\s*urban\s*wear|dreamspos/i;
const LEGACY_DEMO_TAX_RE = /US-TAX-8829104|US-TAX/i;

/**
 * Resolves receipt header branding safely without overwriting database settings.
 * Replaces empty or legacy template/demo Dreams Apparel values with M. Bilal Collection branding,
 * while respecting real non-demo custom settings configured by the business owner.
 */
export function resolveReceiptBranding(businessSettings) {
  const rawHeading = safeTrim(businessSettings?.shopName || businessSettings?.brandName);
  const heading =
    rawHeading && !LEGACY_DEMO_BRAND_RE.test(rawHeading)
      ? rawHeading
      : DEFAULT_RECEIPT_BRANDING.heading;

  const rawAddress = safeTrim(businessSettings?.address);
  const address =
    rawAddress && !LEGACY_DEMO_ADDRESS_RE.test(rawAddress)
      ? rawAddress
      : DEFAULT_RECEIPT_BRANDING.address;

  const rawPhone = safeTrim(businessSettings?.whatsapp || businessSettings?.phone);
  const whatsapp =
    rawPhone && !LEGACY_DEMO_PHONE_RE.test(rawPhone)
      ? rawPhone
      : DEFAULT_RECEIPT_BRANDING.whatsapp;

  const rawEmail = safeTrim(businessSettings?.email);
  const email =
    rawEmail && !LEGACY_DEMO_EMAIL_RE.test(rawEmail)
      ? rawEmail
      : DEFAULT_RECEIPT_BRANDING.email;

  const rawWebsite = safeTrim(businessSettings?.website);
  const website =
    rawWebsite && !LEGACY_DEMO_WEBSITE_RE.test(rawWebsite)
      ? rawWebsite
      : DEFAULT_RECEIPT_BRANDING.website;

  const rawHeaderMessage = safeTrim(businessSettings?.receipt?.headerMessage);
  const headerMessage =
    rawHeaderMessage && !LEGACY_DEMO_HEADER_MSG_RE.test(rawHeaderMessage)
      ? rawHeaderMessage
      : "";

  const rawTaxNumber = safeTrim(businessSettings?.taxNumber);
  const taxNumber =
    rawTaxNumber && !LEGACY_DEMO_TAX_RE.test(rawTaxNumber)
      ? rawTaxNumber
      : "";

  return { heading, address, whatsapp, email, website, headerMessage, taxNumber };
}

/**
 * Resolves dynamic store-specific address and contact number for an invoice/receipt.
 * - Priority 1: Immutable snapshot saved on the Sale record at invoice generation time
 *   (storeAddressSnapshot / storeWhatsappSnapshot / storePhoneSnapshot)
 * - Priority 2: Original sale's associated store fields (storeAddress / storeWhatsapp / storePhone
 *   or nested sale.store.{address, whatsapp, phone}) for older invoices without snapshots
 * - Never falls back to another branch's or fixed default address/phone when the invoice has store context:
 *   missing fields are cleanly omitted instead of showing another store's contact info.
 * - Label rule: WhatsApp takes precedence with "WhatsApp" label; otherwise Phone with "Phone" label.
 */
export function resolveReceiptStoreContact(saleData, businessSettings) {
  const snapAddress = safeTrim(saleData?.storeAddressSnapshot);
  const snapWhatsapp = safeTrim(saleData?.storeWhatsappSnapshot);
  const snapPhone = safeTrim(saleData?.storePhoneSnapshot);
  const hasSnapshot = Boolean(snapAddress || snapWhatsapp || snapPhone);

  const directAddress = safeTrim(saleData?.storeAddress);
  const directWhatsapp = safeTrim(saleData?.storeWhatsapp);
  const directPhone = safeTrim(saleData?.storePhone);

  const nestedStore = saleData?.store && typeof saleData.store === "object" ? saleData.store : null;
  const nestedAddress = safeTrim(nestedStore?.address);
  const nestedWhatsapp = safeTrim(nestedStore?.whatsapp);
  const nestedPhone = safeTrim(nestedStore?.phone);

  const hasStoreContext = Boolean(
    hasSnapshot ||
      directAddress ||
      directWhatsapp ||
      directPhone ||
      nestedStore ||
      safeTrim(saleData?.storeId) ||
      safeTrim(saleData?.storeName)
  );

  if (hasStoreContext) {
    const address = hasSnapshot
      ? snapAddress
      : directAddress || nestedAddress;
    const whatsapp = hasSnapshot
      ? snapWhatsapp
      : directWhatsapp || nestedWhatsapp;
    const phone = hasSnapshot
      ? snapPhone
      : directPhone || nestedPhone;

    const contactLabel = whatsapp ? "WhatsApp" : phone ? "Phone" : "";
    const contactValue = whatsapp || phone || "";

    return {
      address,
      whatsapp,
      phone,
      contactLabel,
      contactValue,
      fromStore: true,
    };
  }

  // Non-store document fallback (e.g. legacy fixture without store association)
  const branding = resolveReceiptBranding(businessSettings);
  const fallbackWa = safeTrim(branding.whatsapp);
  return {
    address: safeTrim(branding.address),
    whatsapp: fallbackWa,
    phone: "",
    contactLabel: fallbackWa ? "WhatsApp" : "",
    contactValue: fallbackWa,
    fromStore: false,
  };
}

/**
 * Resolves full store-wise invoice presentation configuration for an invoice/receipt.
 * Priority:
 * 1. Immutable sale.invoiceSettings / parsed sale.invoiceSettingsSnapshot (historical snapshot)
 * 2. sale.store.invoiceSetting (legacy invoices without snapshot)
 * 3. Store contact + company-level branding defaults (never leaks another branch's address/phone)
 */
export function resolveReceiptPresentationConfig(saleData, businessSettings) {
  const branding = resolveReceiptBranding(businessSettings);
  let storeCfg = null;

  if (saleData?.invoiceSettings && typeof saleData.invoiceSettings === "object") {
    storeCfg = saleData.invoiceSettings;
  } else if (typeof saleData?.invoiceSettingsSnapshot === "string" && saleData.invoiceSettingsSnapshot.trim()) {
    try {
      storeCfg = JSON.parse(saleData.invoiceSettingsSnapshot);
    } catch {
      storeCfg = null;
    }
  } else if (saleData?.store?.invoiceSetting && typeof saleData.store.invoiceSetting === "object") {
    storeCfg = saleData.store.invoiceSetting;
  }

  const contact = resolveReceiptStoreContact(
    storeCfg
      ? {
          ...saleData,
          storeAddressSnapshot: storeCfg.storeAddress ?? saleData?.storeAddressSnapshot,
          storePhoneSnapshot: storeCfg.phone ?? saleData?.storePhoneSnapshot,
          storeWhatsappSnapshot: storeCfg.whatsapp ?? saleData?.storeWhatsappSnapshot,
        }
      : saleData,
    businessSettings
  );

  const email = storeCfg
    ? safeTrim(storeCfg.email)
    : branding.email;
  const website = storeCfg
    ? safeTrim(storeCfg.website)
    : branding.website;
  const logo = storeCfg && safeTrim(storeCfg.logo)
    ? safeTrim(storeCfg.logo)
    : safeTrim(businessSettings?.logo);
  const headerMessage = storeCfg
    ? safeTrim(storeCfg.receiptHeaderMessage)
    : branding.headerMessage;
  const footerMessage = storeCfg
    ? safeTrim(storeCfg.receiptFooterMessage)
    : safeTrim(businessSettings?.receipt?.footerMessage);
  const policyTerms = storeCfg
    ? safeTrim(storeCfg.policyTerms)
    : safeTrim(businessSettings?.policies?.terms || businessSettings?.invoice?.footerTerms);
  const showInvoiceBarcode = storeCfg && storeCfg.showInvoiceBarcode !== undefined
    ? Boolean(storeCfg.showInvoiceBarcode)
    : Boolean(businessSettings?.receipt?.showBarcode ?? true);
  const showCashierName = storeCfg && storeCfg.showCashierName !== undefined
    ? Boolean(storeCfg.showCashierName)
    : Boolean(businessSettings?.receipt?.showCashier ?? true);
  const showCustomerName = storeCfg && storeCfg.showCustomerName !== undefined
    ? Boolean(storeCfg.showCustomerName)
    : Boolean(businessSettings?.receipt?.showCustomer ?? true);

  return {
    heading: branding.heading,
    address: contact.address,
    whatsapp: contact.whatsapp,
    phone: contact.phone,
    contactLabel: contact.contactLabel,
    contactValue: contact.contactValue,
    email,
    website,
    logo,
    headerMessage,
    footerMessage,
    policyTerms,
    showInvoiceBarcode,
    showCashierName,
    showCustomerName,
    taxNumber: branding.taxNumber,
  };
}

export function getCashierName(data) {
  if (typeof data?.cashierName === "string" && data.cashierName.trim()) {
    return data.cashierName.trim();
  }
  if (typeof data?.cashier === "string" && data.cashier.trim()) {
    return data.cashier.trim();
  }
  if (data?.cashier && typeof data.cashier === "object") {
    if (typeof data.cashier.name === "string" && data.cashier.name.trim()) {
      return data.cashier.name.trim();
    }
    if (typeof data.cashier.email === "string" && data.cashier.email.trim()) {
      return data.cashier.email.trim();
    }
  }
  return "";
}

export function getCustomerDetails(data) {
  let name = "";
  let phone = safeTrim(data?.customerPhone);
  let address = safeTrim(data?.customerAddress);

  if (typeof data?.customerName === "string" && data.customerName.trim()) {
    name = data.customerName.trim();
  } else if (typeof data?.customer === "string" && data.customer.trim()) {
    name = data.customer.trim();
  } else if (data?.customer && typeof data.customer === "object") {
    if (typeof data.customer.name === "string" && data.customer.name.trim()) {
      name = data.customer.name.trim();
    }
    if (!phone && typeof data.customer.phone === "string") {
      phone = data.customer.phone.trim();
    }
    if (!address && typeof data.customer.address === "string") {
      address = data.customer.address.trim();
    }
  }

  return {
    name: name || "Walk-in Customer",
    phone,
    address,
  };
}

export function normalizeReceiptItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((it) => {
    const qty = Number(it?.quantity || 0);
    const rate = Number(it?.unitPrice ?? it?.price ?? 0);
    const discountAmount = Math.max(0, Number(it?.discountAmount ?? it?.discount ?? 0));
    const taxAmount = Math.max(0, Number(it?.taxAmount || 0));
    const amount = Number(it?.totalPrice ?? it?.subtotal ?? Math.max(0, rate * qty - discountAmount));
    const name =
      safeTrim(it?.name) ||
      safeTrim(it?.product?.name) ||
      safeTrim(it?.productName) ||
      "Item";
    const articleCode =
      safeTrim(it?.articleCode) ||
      safeTrim(it?.article_code) ||
      safeTrim(it?.product?.articleCode) ||
      safeTrim(it?.product?.article_code) ||
      "";
    const sku =
      safeTrim(it?.sku) ||
      safeTrim(it?.product?.sku) ||
      safeTrim(it?.variant?.sku) ||
      "";
    const color = safeTrim(it?.color) || safeTrim(it?.variant?.color);
    const size = safeTrim(it?.size) || safeTrim(it?.variant?.size);
    return {
      name,
      articleCode,
      sku,
      color,
      size,
      quantity: qty,
      unitPrice: rate,
      discountAmount,
      taxAmount,
      totalPrice: amount,
    };
  });
}

export function normalizeReceiptTotals(data, payments, normalizedItems) {
  const safePayments = Array.isArray(payments) ? payments : [];
  const itemsList = Array.isArray(normalizedItems)
    ? normalizedItems
    : normalizeReceiptItems(data?.items);
  const totalTendered = safePayments.reduce(
    (sum, pm) => sum + Number(pm?.amount || 0),
    0
  );
  const subtotal = Number(data?.subtotal || 0);
  const computedItemDiscountTotal =
    Math.round(
      itemsList.reduce((sum, it) => sum + Math.max(0, Number(it?.discountAmount || 0)), 0) * 100
    ) / 100;
  const computedGrossFromItems =
    itemsList.length > 0
      ? Math.round(
          itemsList.reduce(
            (sum, it) => sum + Number(it?.unitPrice || 0) * Number(it?.quantity || 0),
            0
          ) * 100
        ) / 100
      : subtotal;
  // Use true undiscounted gross when persisted item discounts exist; otherwise preserve exact stored subtotal for historical compatibility
  const itemDiscountTotal = computedItemDiscountTotal > 0 ? computedItemDiscountTotal : 0;
  const grossAmount =
    itemDiscountTotal > 0
      ? computedGrossFromItems > 0
        ? computedGrossFromItems
        : Math.round((subtotal + itemDiscountTotal) * 100) / 100
      : subtotal;
  const discountAmount = Number(data?.discountAmount || 0);
  const taxAmount = Number(data?.taxAmount || 0);
  const shippingFee = Number(data?.shippingFee || 0);
  const netBill = Number(data?.totalAmount || 0);
  const paidAmount = Number(
    data?.paidAmount !== undefined && data?.paidAmount !== null
      ? data.paidAmount
      : totalTendered
  );
  const dueAmount = Math.max(
    0,
    Number(
      data?.dueAmount !== undefined && data?.dueAmount !== null
        ? data.dueAmount
        : Math.max(0, netBill - paidAmount)
    )
  );
  // Never display cash change when customer still owes money
  const changeDue =
    dueAmount > 0
      ? 0
      : Math.max(
          0,
          Number(
            data?.changeDue ??
              data?.changeAmount ??
              Math.max(0, totalTendered - netBill)
          )
        );

  const rawPaymentStatus = String(data?.paymentStatus || "").toUpperCase();
  const paymentStatusLabel =
    rawPaymentStatus === "PARTIAL" || (dueAmount > 0 && paidAmount > 0)
      ? "Partial"
      : rawPaymentStatus === "UNPAID" || (dueAmount > 0 && paidAmount <= 0)
        ? "Unpaid"
        : "Paid";

  return {
    grossAmount,
    itemDiscountTotal,
    subtotal,
    discountAmount,
    taxAmount,
    shippingFee,
    netBill,
    paidAmount,
    dueAmount,
    changeDue,
    paymentStatusLabel,
  };
}
