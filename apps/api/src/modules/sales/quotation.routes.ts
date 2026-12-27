import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import {
  QuotationCreateSchema,
  QuotationUpdateSchema,
  UserRole,
  hasPermission,
} from "@dreamspos/shared";
import { requireRoles } from "../../middleware/auth";
import {
  deductAvailableSellableStockTx,
  getCommittedOrderAdvanceTx,
  isMultiBranchRole,
  resolveAuthorizedStoreScope,
  resolveReadOnlyStoreScope,
  resolveWarehouseForStore,
} from "../../utils/branchScope";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { assertLinesNotBelowCostPrice } from "../../utils/minSellingPrice";
import {
  assertLinesRespectPricingFloor,
  normalizePricingCategory,
  resolveProductPricingForCustomer,
} from "../../utils/customerPricing";
import { settingsService } from "../settings/settings.service";
import { branchPricingAccessService } from "../settings/branchPricingAccess.service";
import { postLedgerEntryTx, isInvoiceOverdue } from "../customer-credit/customerCredit.service";
import { storeInvoiceSettingsService } from "../settings/storeInvoiceSettings.service";

const ALLOWED_QUOTATION_PAYMENT_METHODS = new Set([
  "CASH",
  "CARD",
  "BANK_TRANSFER",
  "JAZZCASH",
  "EASYPAISA",
  "CHEQUE",
  "GIFT_CARD",
  "POINTS",
  "CREDIT",
]);

export const quotationRouter = Router();

const quotationAccessRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];

const quotationWriteRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];

const quotationEditRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
];

const quotationDeleteRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
];

quotationRouter.use(requireRoles(quotationAccessRoles));

const round2 = (n: number): number =>
  Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

function formatDateKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

async function generateNextQuotationNumber(
  companyId: string,
  offset = 0
): Promise<string> {
  const prefix = `QT-${formatDateKey(new Date())}-`;
  let latestSeq = 0;

  if (typeof prisma.quotation.findFirst === "function") {
    const latest = await prisma.quotation.findFirst({
      where: {
        companyId,
        quotationNumber: { startsWith: prefix },
      },
      orderBy: { quotationNumber: "desc" },
      select: { quotationNumber: true },
    });
    if (latest?.quotationNumber) {
      const tail = latest.quotationNumber.slice(prefix.length);
      const parsed = parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        latestSeq = parsed;
      }
    }
  }

  return `${prefix}${String(latestSeq + 1 + offset).padStart(4, "0")}`;
}

function calculateQuotationFinancials(input: {
  items: Array<{
    productId: string;
    variantId?: string | null;
    quantity: number;
    unitPrice: number;
    discountAmount?: number;
    taxAmount?: number;
  }>;
  discountAmount?: number;
  taxAmount?: number;
}) {
  const lineItems = input.items.map((i) => {
    const qty = round2(Number(i.quantity));
    const unitPrice = round2(Number(i.unitPrice));
    const lineGross = round2(qty * unitPrice);
    const itemDiscount = Math.min(lineGross, round2(Number(i.discountAmount || 0)));
    const itemTax = round2(Number(i.taxAmount || 0));
    const lineTotal = round2(lineGross - itemDiscount + itemTax);

    return {
      productId: i.productId,
      variantId: i.variantId || null,
      quantity: qty,
      unitPrice,
      discountAmount: itemDiscount,
      taxAmount: itemTax,
      totalPrice: lineTotal,
    };
  });

  // Subtotal is net of item-level discounts so overall discount never double-discounts
  const subtotal = round2(
    lineItems.reduce(
      (sum, li) => sum + round2(li.quantity * li.unitPrice - li.discountAmount),
      0
    )
  );
  const overallDiscount = Math.min(
    subtotal,
    round2(Number(input.discountAmount || 0))
  );
  const itemTaxSum = round2(
    lineItems.reduce((sum, li) => sum + li.taxAmount, 0)
  );
  const taxAmount = round2(itemTaxSum + round2(Number(input.taxAmount || 0)));
  const totalAmount = Math.max(
    0,
    round2(subtotal - overallDiscount + taxAmount)
  );

  return {
    lineItems,
    subtotal,
    discountAmount: overallDiscount,
    taxAmount,
    totalAmount,
  };
}

function hydrateQuotation(
  q: any,
  custMap: Map<string, any>,
  prodMap: Map<string, any>
) {
  const customer = q.customerId ? custMap.get(q.customerId) || null : null;
  const mappedItems = (q.items || []).map((i: any) => {
    const prod = prodMap.get(i.productId);
    return {
      id: i.id,
      productId: i.productId,
      productName: prod?.name || "",
      articleCode: prod?.articleCode || prod?.sku || "",
      sku: prod?.sku || "",
      barcode: prod?.barcode || "",
      variantId: i.variantId || null,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unitPrice),
      discountAmount: Number(i.discountAmount || 0),
      taxAmount: Number(i.taxAmount || 0),
      totalPrice: Number(i.totalPrice),
    };
  });

  const productSummary = mappedItems
    .map((i: any) => i.productName)
    .filter((name: string) => Boolean(name))
    .join(", ");

  const totalQuantity = round2(
    mappedItems.reduce((sum: number, i: any) => sum + Number(i.quantity || 0), 0)
  );

  return {
    id: q.id,
    quotationNumber: q.quotationNumber,
    customerId: q.customerId || null,
    customerName: customer?.name || "Walk-in Customer",
    customerPhone: customer?.phone || "",
    customerAddress: customer?.address || "",
    customerType: customer?.customerType || null,
    customer: customer
      ? {
          id: customer.id,
          name: customer.name,
          phone: customer.phone || "",
          address: customer.address || "",
          customerType: customer.customerType || null,
        }
      : null,
    productName: productSummary || q.quotationNumber,
    itemCount: mappedItems.length,
    totalQuantity,
    subtotal: Number(q.subtotal),
    discountAmount: Number(q.discountAmount || 0),
    taxAmount: Number(q.taxAmount || 0),
    totalAmount: Number(q.totalAmount),
    status: q.status,
    validUntil: q.validUntil ? new Date(q.validUntil).toISOString() : null,
    convertedSaleId: q.convertedSaleId || null,
    notes: q.notes || null,
    createdAt: q.createdAt ? new Date(q.createdAt).toISOString() : new Date().toISOString(),
    items: mappedItems,
  };
}

async function validateCompanyEntities(
  companyId: string,
  customerId: string | null | undefined,
  items: Array<{ productId: string }>
): Promise<{ error?: string }> {
  const uniqueProductIds = Array.from(new Set(items.map((i) => i.productId)));
  const foundProducts = await prisma.product.findMany({
    where: { companyId, id: { in: uniqueProductIds } },
    select: { id: true },
  });
  if (foundProducts.length !== uniqueProductIds.length) {
    return {
      error: "One or more selected articles were not found in your company catalog.",
    };
  }

  if (customerId) {
    const foundCustomer = await prisma.customer.findFirst({
      where: { id: customerId, companyId },
      select: { id: true },
    });
    if (!foundCustomer) {
      return {
        error: "Selected customer was not found in your company.",
      };
    }
  }

  return {};
}

async function enforceQuotationMinSellingPrice(
  companyId: string,
  items: Array<{
    productId: string;
    variantId?: string | null;
    quantity: number;
    unitPrice: number;
    discountAmount?: number;
  }>,
  overallDiscount: number,
  dbClient: any = prisma,
  customerId?: string | null,
  actorContext?: { userId?: string; role: string; storeId?: string | null; pricingCategory?: string | null }
): Promise<void> {
  if (!dbClient?.product?.findMany || !items.length) return;
  const customerPricingEnabled = await settingsService.isCustomerPricingEnabled(companyId);
  let customerCategory = normalizePricingCategory(actorContext?.pricingCategory || null);
  if (customerId && dbClient?.customer?.findFirst) {
    const cust = await dbClient.customer.findFirst({
      where: { id: customerId, companyId },
      select: { customerType: true },
    });
    if (cust) customerCategory = normalizePricingCategory(cust.customerType);
  }
  if (actorContext?.role) {
    await branchPricingAccessService.assertPricingCategoryAllowed(
      companyId,
      { id: actorContext.userId, role: actorContext.role, storeId: actorContext.storeId || null },
      actorContext.storeId || null,
      customerCategory
    );
  }
  const uniqueProductIds = Array.from(new Set(items.map((i) => i.productId)));
  const products = await dbClient.product.findMany({
    where: { companyId, id: { in: uniqueProductIds } },
    select: {
      id: true,
      name: true,
      costPrice: true,
      superWholesalePrice: true,
      wholesalePrice: true,
      sellingPrice: true,
      variants: { select: { id: true, costPrice: true, priceDiff: true } },
    },
  });
  const prodMap = new Map<string, any>(products.map((p: any) => [p.id, p]));
  if (customerPricingEnabled) {
    assertLinesRespectPricingFloor(
      items.map((it) => {
        const prod = prodMap.get(it.productId);
        const variant = it.variantId
          ? (prod?.variants || []).find((v: any) => v.id === it.variantId)
          : null;
        const unitCost =
          variant?.costPrice !== null && variant?.costPrice !== undefined
            ? Number(variant.costPrice)
            : prod?.costPrice !== null && prod?.costPrice !== undefined
              ? Number(prod.costPrice)
              : null;
        const resolved = resolveProductPricingForCustomer(
          {
            name: prod?.name || it.productId,
            costPrice: unitCost,
            superWholesalePrice: prod?.superWholesalePrice,
            wholesalePrice: prod?.wholesalePrice,
            sellingPrice: prod?.sellingPrice,
          },
          customerCategory,
          true
        );
        const floor = resolved.hasValidPricing
          ? resolved.minPermittedUnitPrice + Number(variant?.priceDiff || 0)
          : Number(unitCost || 0);
        return {
          productName: prod?.name || it.productId,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          minPermittedUnitPrice: floor,
          lineDiscount: Number(it.discountAmount || 0),
          appliedPricingCategory: resolved.appliedPricingCategory,
        };
      }),
      overallDiscount,
      true
    );
    return;
  }
  assertLinesNotBelowCostPrice(
    items.map((it) => {
      const prod = prodMap.get(it.productId);
      const variant = it.variantId
        ? (prod?.variants || []).find((v: any) => v.id === it.variantId)
        : null;
      const unitCost =
        variant?.costPrice !== null && variant?.costPrice !== undefined
          ? Number(variant.costPrice)
          : prod?.costPrice !== null && prod?.costPrice !== undefined
            ? Number(prod.costPrice)
            : null;
      return {
        productName: prod?.name || it.productId,
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice),
        unitCostPrice: unitCost,
        lineDiscount: Number(it.discountAmount || 0),
      };
    }),
    overallDiscount
  );
}

// LIST quotations (company-scoped, searchable by quotation #, customer, product name, article code, SKU)
quotationRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const effectiveStoreId = resolveReadOnlyStoreScope(
      req.user!.role,
      req.user!.storeId,
      typeof req.query.storeId === "string" ? req.query.storeId : undefined,
      "Forbidden: You cannot view quotations for another store/branch."
    );
    const searchQuery = String(req.query.search || "").trim().toLowerCase();
    const items = await prisma.quotation.findMany({
      where: { companyId, ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}) },
      include: { items: true },
      orderBy: { createdAt: "desc" },
    });
    const [customers, products] = await Promise.all([
      prisma.customer.findMany({
        where: { companyId },
        select: { id: true, name: true, phone: true, address: true, customerType: true },
      }),
      prisma.product.findMany({
        where: { companyId },
        select: { id: true, name: true, sku: true, articleCode: true, barcode: true },
      }),
    ]);
    const custMap = new Map(customers.map((c) => [c.id, c]));
    const prodMap = new Map(products.map((p) => [p.id, p]));

    let mapped = items.map((q) => hydrateQuotation(q, custMap, prodMap));

    if (searchQuery) {
      mapped = mapped.filter(
        (q) =>
          q.quotationNumber.toLowerCase().includes(searchQuery) ||
          q.productName.toLowerCase().includes(searchQuery) ||
          q.customerName.toLowerCase().includes(searchQuery) ||
          q.customerPhone.toLowerCase().includes(searchQuery) ||
          q.items.some(
            (it: any) =>
              it.articleCode.toLowerCase().includes(searchQuery) ||
              it.sku.toLowerCase().includes(searchQuery)
          )
      );
    }

    res.json({
      success: true,
      data: {
        items: mapped,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET single quotation by ID (company-scoped)
quotationRouter.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const quotation = await prisma.quotation.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { items: true },
    });
    if (!quotation) {
      res.status(404).json({ success: false, message: "Quotation not found" });
      return;
    }
    resolveReadOnlyStoreScope(
      req.user!.role,
      req.user!.storeId,
      quotation.storeId,
      "Forbidden: You cannot view quotations from another store/branch."
    );

    const productIds = Array.from(new Set(quotation.items.map((i) => i.productId)));
    const [customer, products] = await Promise.all([
      quotation.customerId
        ? prisma.customer.findFirst({
            where: { id: quotation.customerId, companyId },
            select: { id: true, name: true, phone: true, address: true, customerType: true },
          })
        : Promise.resolve(null),
      productIds.length > 0
        ? prisma.product.findMany({
            where: { companyId, id: { in: productIds } },
            select: { id: true, name: true, sku: true, articleCode: true, barcode: true },
          })
        : Promise.resolve([]),
    ]);

    const custMap = new Map(customer ? [[customer.id, customer]] : []);
    const prodMap = new Map(products.map((p) => [p.id, p]));

    res.json({
      success: true,
      data: hydrateQuotation(quotation, custMap, prodMap),
    });
  } catch (err) {
    next(err);
  }
});

// CREATE multi-article quotation (atomic, concurrency-safe QT-YYYYMMDD-NNNN, zero stock/sale impact)
quotationRouter.post(
  "/",
  requireRoles(quotationWriteRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const parsed = QuotationCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          success: false,
          message: firstIssue?.message || "Invalid quotation payload",
          errors: parsed.error.issues,
        });
        return;
      }

      const payload = parsed.data;
      let validUntilDate: Date | null = null;
      if (payload.validUntil) {
        const d = new Date(payload.validUntil);
        if (Number.isNaN(d.getTime())) {
          res.status(400).json({ success: false, message: "Invalid validity date" });
          return;
        }
        validUntilDate = d;
      }

      const ownership = await validateCompanyEntities(
        companyId,
        payload.customerId,
        payload.items
      );
      if (ownership.error) {
        res.status(400).json({ success: false, message: ownership.error });
        return;
      }

      let storeId = isMultiBranchRole(req.user!.role)
        ? payload.storeId || req.user!.storeId
        : resolveAuthorizedStoreScope(
            req.user!.role,
            req.user!.storeId,
            payload.storeId,
            "Forbidden: You cannot create quotations for another store/branch."
          );
      if (!storeId) {
        const firstStore = await prisma.store.findFirst({ where: { companyId } });
        if (!firstStore) {
          res.status(400).json({ success: false, message: "No store found for your company. Please create a store first." });
          return;
        }
        storeId = firstStore.id;
      }

      const financials = calculateQuotationFinancials({
        items: payload.items,
        discountAmount: payload.discountAmount,
        taxAmount: payload.taxAmount,
      });

      await enforceQuotationMinSellingPrice(
        companyId,
        financials.lineItems,
        financials.discountAmount,
        prisma,
        payload.customerId || null,
        {
          userId: req.user!.id,
          role: req.user!.role,
          storeId,
          pricingCategory: (req.body as any)?.pricingCategory || null,
        }
      );

      let created: any = null;
      const MAX_ATTEMPTS = 5;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const quotationNumber = await generateNextQuotationNumber(companyId, attempt);
        try {
          created = await prisma.quotation.create({
            data: {
              companyId,
              storeId,
              customerId: payload.customerId || null,
              quotationNumber,
              subtotal: financials.subtotal,
              discountAmount: financials.discountAmount,
              taxAmount: financials.taxAmount,
              totalAmount: financials.totalAmount,
              status: "PENDING",
              validUntil: validUntilDate,
              notes: payload.notes || null,
              items: { create: financials.lineItems },
            },
            include: { items: true },
          });
          break;
        } catch (err: any) {
          if (err?.code === "P2002" && attempt < MAX_ATTEMPTS - 1) {
            continue;
          }
          throw err;
        }
      }

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

// UPDATE pending quotation (atomic transaction, preserves quotationNumber & createdAt, blocks converted)
quotationRouter.put(
  "/:id",
  requireRoles(quotationEditRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const quotationId = String(req.params.id);

      const parsed = QuotationUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          success: false,
          message: firstIssue?.message || "Invalid quotation update payload",
          errors: parsed.error.issues,
        });
        return;
      }

      const payload = parsed.data;
      let validUntilDate: Date | null = null;
      if (payload.validUntil) {
        const d = new Date(payload.validUntil);
        if (Number.isNaN(d.getTime())) {
          res.status(400).json({ success: false, message: "Invalid validity date" });
          return;
        }
        validUntilDate = d;
      }

      const existing = await prisma.quotation.findFirst({
        where: { id: quotationId, companyId },
        include: { items: true },
      });
      if (!existing) {
        res.status(404).json({ success: false, message: "Quotation not found" });
        return;
      }
      resolveAuthorizedStoreScope(
        req.user!.role,
        req.user!.storeId,
        existing.storeId,
        "Forbidden: You cannot edit quotations from another store/branch."
      );
      if (existing.status === "CONVERTED" || existing.convertedSaleId) {
        res.status(400).json({
          success: false,
          message: "Converted quotations cannot be edited.",
        });
        return;
      }

      const ownership = await validateCompanyEntities(
        companyId,
        payload.customerId,
        payload.items
      );
      if (ownership.error) {
        res.status(400).json({ success: false, message: ownership.error });
        return;
      }

      const financials = calculateQuotationFinancials({
        items: payload.items,
        discountAmount: payload.discountAmount,
        taxAmount: payload.taxAmount,
      });

      await enforceQuotationMinSellingPrice(
        companyId,
        financials.lineItems,
        financials.discountAmount,
        prisma,
        payload.customerId || null,
        {
          userId: req.user!.id,
          role: req.user!.role,
          storeId: existing.storeId,
          pricingCategory: (req.body as any)?.pricingCategory || null,
        }
      );

      const updated = await prisma.$transaction(async (tx) => {
        await tx.quotationItem.deleteMany({
          where: { quotationId: existing.id },
        });
        return tx.quotation.update({
          where: { id: existing.id },
          data: {
            customerId: payload.customerId || null,
            subtotal: financials.subtotal,
            discountAmount: financials.discountAmount,
            taxAmount: financials.taxAmount,
            totalAmount: financials.totalAmount,
            validUntil: validUntilDate,
            notes: payload.notes || null,
            items: { create: financials.lineItems },
          },
          include: { items: true },
        });
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// CONVERT quotation to sale with full POS checkout payment, credit, inventory & invoice rules (atomic, RBAC guarded)
quotationRouter.post(
  "/:id/convert-to-sale",
  requireRoles(quotationWriteRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const cashierId = req.user!.id;
      const userRole = req.user!.role as UserRole;
      const body = req.body && typeof req.body === "object" ? req.body : {};

      const hasExplicitPaymentPayload =
        Array.isArray(body.payments) ||
        body.isCreditSale !== undefined ||
        body.useAdvanceAmount !== undefined;

      const rawPayments: Array<{ method: string; amount: number; referenceNumber?: string }> =
        Array.isArray(body.payments) ? body.payments : [];

      for (const p of rawPayments) {
        const method = String(p?.method || "").trim().toUpperCase();
        const amount = Number(p?.amount);
        if (!ALLOWED_QUOTATION_PAYMENT_METHODS.has(method)) {
          throw new BadRequestError(`Unsupported payment method: "${p?.method || ""}".`);
        }
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new BadRequestError("Each payment amount must be a valid positive number.");
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        const quotationId = String(req.params.id);
        if (typeof (tx as any).$queryRaw === "function") {
          await (tx as any).$queryRaw`SELECT id FROM quotations WHERE id = ${quotationId} AND company_id = ${companyId} FOR UPDATE`;
        }

        const quotation = await tx.quotation.findFirst({
          where: { id: quotationId, companyId },
          include: {
            items: true,
          },
        });
        if (!quotation) throw new NotFoundError("Quotation not found");

        resolveAuthorizedStoreScope(
          req.user!.role,
          req.user!.storeId,
          quotation.storeId,
          "Forbidden: You cannot convert quotations from another store/branch."
        );
        if (quotation.status === "CONVERTED" || quotation.convertedSaleId) {
          throw new AppError(409, "Quotation is already converted to a sale.");
        }
        if (!Array.isArray(quotation.items) || quotation.items.length === 0) {
          throw new BadRequestError("Cannot place order for a quotation with no line items.");
        }

        // Global minimum selling price protection preserving quoted prices and discounts
        await enforceQuotationMinSellingPrice(
          companyId,
          quotation.items.map((i) => ({
            productId: i.productId,
            variantId: i.variantId,
            quantity: Number(i.quantity),
            unitPrice: Number(i.unitPrice),
            discountAmount: Number(i.discountAmount || 0),
          })),
          Number(quotation.discountAmount || 0),
          tx,
          quotation.customerId,
          {
            userId: req.user!.id,
            role: req.user!.role,
            storeId: quotation.storeId,
          }
        );

        const finalTotal = round2(Number(quotation.totalAmount || 0));
        const normalizedCustomerId = quotation.customerId ? String(quotation.customerId).trim() : null;

        let customerCreditRecord: any = null;
        if (normalizedCustomerId && tx.customer?.findFirst) {
          customerCreditRecord = await tx.customer.findFirst({
            where: { id: normalizedCustomerId, companyId },
          });
        }

        // Normalize payments (preserve legacy empty-body full CASH fallback for backward compatibility)
        const normalizedPayments = hasExplicitPaymentPayload
          ? rawPayments.map((p) => ({
              method: String(p.method).trim().toUpperCase(),
              amount: round2(Number(p.amount)),
              referenceNumber:
                typeof p.referenceNumber === "string" && p.referenceNumber.trim()
                  ? p.referenceNumber.trim()
                  : undefined,
            }))
          : finalTotal > 0
            ? [{ method: "CASH", amount: finalTotal, referenceNumber: undefined }]
            : [];

        const totalPaid = round2(
          normalizedPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
        );

        // Customer advance utilization (registered customers only)
        const requestedAdvance = round2(Math.max(0, Number(body.useAdvanceAmount || 0)));
        let advanceUsed = 0;
        if (requestedAdvance > 0) {
          if (!normalizedCustomerId || !customerCreditRecord) {
            throw new BadRequestError("Customer advance can only be applied to a registered customer.");
          }
          const totalAdvance = round2(Number(customerCreditRecord.advanceBalance || 0));
          const committedOrderAdvance =
            typeof (tx as any).salesOrder?.findMany === "function"
              ? await getCommittedOrderAdvanceTx(tx, companyId, normalizedCustomerId)
              : 0;
          const availableAdvance = round2(Math.max(0, totalAdvance - committedOrderAdvance));
          if (requestedAdvance > availableAdvance) {
            throw new BadRequestError(
              `Requested advance (Rs ${requestedAdvance}) exceeds available customer advance (Rs ${availableAdvance}).`
            );
          }
          advanceUsed = round2(Math.min(requestedAdvance, finalTotal));
        }

        const remainingAfterAdvance = round2(Math.max(0, finalTotal - advanceUsed));
        const appliedCashPaid = round2(Math.min(totalPaid, remainingAfterAdvance));
        const totalSettledAtCheckout = round2(appliedCashPaid + advanceUsed);
        const dueAmount = round2(Math.max(0, finalTotal - totalSettledAtCheckout));
        const changeDue = round2(Math.max(0, totalPaid - remainingAfterAdvance));

        // Walk-in customers cannot create unpaid credit sales
        if (!normalizedCustomerId && dueAmount > 0) {
          throw new BadRequestError(
            "Insufficient payment tendered. Walk-in customers cannot create unpaid credit sales; please collect full payment."
          );
        }

        const previousOutstanding = customerCreditRecord
          ? round2(Number(customerCreditRecord.currentBalance || 0))
          : 0;

        // Registered customer credit rules (same as POS checkout)
        let creditOverrideApplied = false;
        if (normalizedCustomerId && customerCreditRecord && dueAmount > 0) {
          const wantsOverride = Boolean(body.allowCreditOverride);
          const canOverride =
            wantsOverride &&
            customerCreditRecord.allowCreditOverride !== false &&
            hasPermission(userRole, "customers.credit.override_limit");

          if (customerCreditRecord.creditAccountStatus === "BLOCKED") {
            throw new ForbiddenError("This customer's credit account is BLOCKED. Credit sales are not permitted.");
          }
          if (customerCreditRecord.allowCredit === false && !canOverride) {
            throw new ForbiddenError(
              "Credit sales are disabled for this customer. Collect full payment or use an authorized override."
            );
          }
          if (customerCreditRecord.blockCreditIfOverdue && tx.sale?.findMany) {
            const openSales = await tx.sale.findMany({
              where: {
                companyId,
                customerId: normalizedCustomerId,
                status: { notIn: ["CANCELLED", "VOIDED"] },
                dueAmount: { gt: 0 },
                dueDate: { not: null },
              },
              select: { dueDate: true, dueAmount: true },
            });
            const hasOverdue = openSales.some((os: any) =>
              isInvoiceOverdue(os.dueDate, Number(os.dueAmount || 0))
            );
            if (hasOverdue && !canOverride) {
              throw new ForbiddenError(
                "Customer has overdue invoices and credit is blocked until overdue balances are cleared."
              );
            }
            if (hasOverdue && canOverride) creditOverrideApplied = true;
          }
          const creditLimit = round2(Number(customerCreditRecord.creditLimit || 0));
          const projectedOutstanding = round2(previousOutstanding + dueAmount);
          if (creditLimit > 0 && projectedOutstanding > creditLimit) {
            if (!canOverride) {
              throw new ForbiddenError(
                `Credit limit exceeded. Credit limit: Rs ${creditLimit}, Projected outstanding: Rs ${projectedOutstanding}.`
              );
            }
            creditOverrideApplied = true;
          }
        }

        let resolvedDueDate: Date | null = null;
        if (body.dueDate) {
          const parsedDue = new Date(body.dueDate);
          if (!Number.isNaN(parsedDue.getTime())) resolvedDueDate = parsedDue;
        } else if (dueAmount > 0 && customerCreditRecord) {
          const defaultDays = Number(customerCreditRecord.defaultDueDays ?? 30);
          if (Number.isFinite(defaultDays) && defaultDays >= 0) {
            resolvedDueDate = new Date(Date.now() + defaultDays * 24 * 60 * 60 * 1000);
          }
        }

        // Validate and atomically deduct stock from store warehouse
        const warehouse = tx.warehouse
          ? await resolveWarehouseForStore(tx, companyId, quotation.storeId)
          : null;

        if (warehouse && tx.stockBalance) {
          for (const item of quotation.items) {
            const qty = Number(item.quantity || 0);
            if (qty <= 0) continue;
            if (item.variantId && tx.productVariant?.updateMany) {
              const decVar = await tx.productVariant.updateMany({
                where: { id: item.variantId, productId: item.productId, stockQty: { gte: qty } },
                data: { stockQty: { decrement: qty } },
              });
              if (decVar.count === 0) {
                throw new BadRequestError("Insufficient variant stock to place order from quotation.");
              }
            }
            const balRes = await deductAvailableSellableStockTx(tx, item.productId, warehouse.id, qty);
            if (!balRes.deducted) {
              throw new BadRequestError(
                `Insufficient available sellable stock to place order. Available: ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), Requested: ${qty}`
              );
            }
          }
        }

        // Link active open cash register session for this user & store if present
        let activeSession: any = null;
        if (tx.cashRegisterSession?.findFirst && quotation.storeId) {
          activeSession = await tx.cashRegisterSession
            .findFirst({
              where: {
                userId: cashierId,
                status: "OPEN",
                register: { storeId: quotation.storeId, store: { companyId } },
              },
              include: { register: { include: { store: true } } },
              orderBy: { openedAt: "desc" },
            })
            .catch(() => null);
        }

        // Resolve store contact & invoice settings snapshot when available
        let storeRecord: any = activeSession?.register?.store || null;
        if (!storeRecord && quotation.storeId && tx.store?.findFirst) {
          storeRecord = await tx.store
            .findFirst({ where: { id: quotation.storeId, companyId } })
            .catch(() => null);
        }
        let invoiceSnapshot: any = null;
        if (quotation.storeId && typeof (tx as any).storeInvoiceSetting?.findFirst === "function") {
          invoiceSnapshot = await storeInvoiceSettingsService
            .resolveSaleInvoiceSnapshot(tx, companyId, quotation.storeId, storeRecord)
            .catch(() => null);
        }

        // Generate unique invoice number
        const dateKey = formatDateKey(new Date());
        const saleSeq =
          typeof tx.sale?.count === "function"
            ? (await tx.sale.count({ where: { companyId } })) + 1
            : Number(Date.now().toString().slice(-4));
        const invoiceNumber = `INV-QT-${dateKey}-${String(saleSeq).padStart(4, "0")}-${Math.floor(10 + Math.random() * 89)}`;

        const sale = await tx.sale.create({
          data: {
            companyId,
            storeId: quotation.storeId,
            ...(invoiceSnapshot
              ? {
                  storeAddressSnapshot: invoiceSnapshot.storeAddressSnapshot,
                  storePhoneSnapshot: invoiceSnapshot.storePhoneSnapshot,
                  storeWhatsappSnapshot: invoiceSnapshot.storeWhatsappSnapshot,
                  invoiceSettingsSnapshot: invoiceSnapshot.invoiceSettingsSnapshot,
                }
              : {}),
            ...(activeSession?.id ? { registerSessionId: activeSession.id } : {}),
            customerId: normalizedCustomerId,
            cashierId,
            invoiceNumber,
            channel: "POS",
            subtotal: quotation.subtotal,
            discountAmount: quotation.discountAmount,
            taxAmount: quotation.taxAmount,
            totalAmount: finalTotal,
            paidAmount: totalSettledAtCheckout,
            dueAmount,
            status: "COMPLETED",
            paymentStatus: dueAmount === 0 ? "PAID" : totalSettledAtCheckout > 0 ? "PARTIAL" : "DUE",
            ...(resolvedDueDate ? { dueDate: resolvedDueDate } : {}),
            notes: `Converted from ${quotation.quotationNumber}`,
            items: {
              create: quotation.items.map((i) => ({
                productId: i.productId,
                variantId: i.variantId,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
                discountAmount: i.discountAmount,
                taxAmount: i.taxAmount,
                totalPrice: i.totalPrice,
              })),
            },
            ...(normalizedPayments.length > 0
              ? {
                  payments: {
                    create: normalizedPayments.map((p) => ({
                      method: p.method,
                      amount: p.amount,
                      referenceNumber: p.referenceNumber,
                    })),
                  },
                }
              : {}),
          },
          include: {
            items: { include: { product: true, variant: true } },
            payments: true,
            customer: true,
            cashier: { select: { id: true, name: true, email: true } },
          },
        });

        if (warehouse && tx.stockMovement?.create) {
          for (const item of quotation.items) {
            const qty = Number(item.quantity || 0);
            if (qty <= 0) continue;
            await tx.stockMovement.create({
              data: {
                productId: item.productId,
                warehouseId: warehouse.id,
                type: "SALE",
                quantity: -qty,
                referenceType: "QUOTATION_SALE",
                referenceId: sale.id,
                notes: `Converted from ${quotation.quotationNumber}`,
              },
            });
          }
        }

        // Post customer credit ledger entries & advance deduction for registered customers
        const totalOutstandingAfter = round2(previousOutstanding + dueAmount);
        if (normalizedCustomerId && typeof (tx as any).customerLedgerEntry?.create === "function") {
          if (advanceUsed > 0 && tx.customer?.update) {
            await tx.customer.update({
              where: { id: normalizedCustomerId },
              data: { advanceBalance: { decrement: advanceUsed } },
            });
          }

          const saleTime = sale.createdAt instanceof Date ? sale.createdAt : new Date();
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: quotation.storeId || null,
            customerId: normalizedCustomerId,
            createdById: cashierId,
            entryType: "SALE_INVOICE",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: sale.invoiceNumber,
            idempotencyKey: `SALE-INV-${sale.id}`,
            description: `Sales Invoice ${sale.invoiceNumber} (from ${quotation.quotationNumber})`,
            debit: finalTotal,
            credit: 0,
            effectiveDate: saleTime,
          });

          if (appliedCashPaid > 0) {
            const primaryMethod =
              normalizedPayments.length > 1 ? "SPLIT" : normalizedPayments[0]?.method || "CASH";
            await postLedgerEntryTx(tx, {
              companyId,
              storeId: quotation.storeId || null,
              customerId: normalizedCustomerId,
              createdById: cashierId,
              entryType: "CHECKOUT_PAYMENT",
              sourceType: "SALE",
              sourceId: sale.id,
              referenceNumber: sale.invoiceNumber,
              idempotencyKey: `SALE-PAY-${sale.id}`,
              paymentMethod: primaryMethod,
              description: `Payment against Invoice ${sale.invoiceNumber} (${primaryMethod})`,
              debit: 0,
              credit: appliedCashPaid,
              effectiveDate: new Date(saleTime.getTime() + 1000),
            });
          }

          if (advanceUsed > 0) {
            await postLedgerEntryTx(tx, {
              companyId,
              storeId: quotation.storeId || null,
              customerId: normalizedCustomerId,
              createdById: cashierId,
              entryType: "ADVANCE_UTILIZATION",
              sourceType: "SALE",
              sourceId: sale.id,
              referenceNumber: sale.invoiceNumber,
              idempotencyKey: `SALE-ADV-${sale.id}`,
              paymentMethod: "CUSTOMER_ADVANCE",
              description: `Customer Advance applied to Invoice ${sale.invoiceNumber}`,
              debit: 0,
              credit: advanceUsed,
              advanceDelta: -advanceUsed,
              effectiveDate: new Date(saleTime.getTime() + 2000),
            });
          }
        }

        const updatedQuotation = await tx.quotation.update({
          where: { id: quotation.id },
          data: { status: "CONVERTED", convertedSaleId: sale.id },
        });

        if (tx.auditLog?.create) {
          await tx.auditLog
            .create({
              data: {
                userId: cashierId,
                action: "QUOTATION_CONVERTED_TO_SALE",
                entityType: "QUOTATION",
                entityId: quotation.id,
                newValues: JSON.stringify({
                  quotationNumber: quotation.quotationNumber,
                  saleId: sale.id,
                  invoiceNumber: sale.invoiceNumber,
                  totalAmount: finalTotal,
                  paidAmount: totalSettledAtCheckout,
                  dueAmount,
                  paymentStatus: sale.paymentStatus,
                  paymentMethods: normalizedPayments.map((p) => p.method),
                  creditOverrideApplied,
                }),
              },
            })
            .catch(() => {});
        }

        const saleItemsList = Array.isArray((sale as any).items) ? (sale as any).items : [];
        const salePaymentsList = Array.isArray((sale as any).payments)
          ? (sale as any).payments
          : normalizedPayments;

        const invoiceData = {
          saleId: sale.id,
          id: sale.id,
          invoiceNumber: sale.invoiceNumber,
          quotationId: quotation.id,
          quotationNumber: quotation.quotationNumber,
          storeId: quotation.storeId,
          storeName: storeRecord?.name || "",
          storeAddress: invoiceSnapshot?.storeAddressSnapshot || storeRecord?.address || "",
          storePhone: invoiceSnapshot?.storePhoneSnapshot || storeRecord?.phone || "",
          storeWhatsapp: invoiceSnapshot?.storeWhatsappSnapshot || storeRecord?.whatsapp || "",
          invoiceSettingsSnapshot: invoiceSnapshot?.invoiceSettingsSnapshot || null,
          invoiceSettings: invoiceSnapshot?.invoiceSettings || null,
          cashierName: (sale as any).cashier?.name || (sale as any).cashier?.email || "",
          customerName: (sale as any).customer?.name || customerCreditRecord?.name || "Walk-in Customer",
          customerPhone: (sale as any).customer?.phone || customerCreditRecord?.phone || "",
          customerAddress: (sale as any).customer?.address || customerCreditRecord?.address || "",
          notes: sale.notes || "",
          subtotal: Number(sale.subtotal),
          discountAmount: Number(sale.discountAmount),
          taxAmount: Number(sale.taxAmount),
          shippingFee: 0,
          totalAmount: finalTotal,
          paidAmount: totalSettledAtCheckout,
          dueAmount,
          advanceUsed,
          dueDate: resolvedDueDate ? resolvedDueDate.toISOString() : null,
          changeDue,
          status: sale.status,
          paymentStatus: sale.paymentStatus,
          customerCreditSummary: normalizedCustomerId
            ? {
                previousOutstanding,
                newInvoiceAmount: finalTotal,
                paymentReceived: appliedCashPaid,
                advanceUsed,
                newInvoiceDue: dueAmount,
                totalOutstandingAfter,
              }
            : null,
          createdAt:
            sale.createdAt instanceof Date
              ? sale.createdAt.toISOString()
              : new Date().toISOString(),
          items: saleItemsList.map((it: any) => ({
            productId: it.productId,
            name: it.product?.name || "Article",
            articleCode: it.product?.articleCode || null,
            sku: it.product?.sku || null,
            size: it.size || null,
            color: it.color || null,
            quantity: Number(it.quantity),
            unitPrice: Number(it.unitPrice),
            discountAmount: Number(it.discountAmount || 0),
            taxAmount: Number(it.taxAmount || 0),
            totalPrice: Number(it.totalPrice),
          })),
          payments: salePaymentsList.map((pm: any) => ({
            method: pm.method,
            amount: Number(pm.amount),
            referenceNumber: pm.referenceNumber || undefined,
          })),
        };

        return { quotation: updatedQuotation, sale, invoiceData };
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE quotation (RBAC guarded, company-scoped)
quotationRouter.delete(
  "/:id",
  requireRoles(quotationDeleteRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const existing = await prisma.quotation.findFirst({
        where: { id: String(req.params.id), companyId },
      });
      if (!existing) {
        res.status(404).json({ success: false, message: "Quotation not found" });
        return;
      }
      resolveAuthorizedStoreScope(
        req.user!.role,
        req.user!.storeId,
        existing.storeId,
        "Forbidden: You cannot delete quotations from another store/branch."
      );
      if (existing.status === "CONVERTED" || existing.convertedSaleId) {
        res.status(400).json({
          success: false,
          message: "Converted quotations cannot be deleted.",
        });
        return;
      }
      await prisma.quotation.delete({ where: { id: existing.id } });
      res.json({ success: true, message: "Quotation deleted" });
    } catch (err) {
      next(err);
    }
  }
);
