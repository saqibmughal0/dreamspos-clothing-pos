import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import {
  QuotationCreateSchema,
  QuotationUpdateSchema,
  UserRole,
} from "@dreamspos/shared";
import { requireRoles } from "../../middleware/auth";
import {
  deductAvailableSellableStockTx,
  isMultiBranchRole,
  resolveAuthorizedStoreScope,
  resolveReadOnlyStoreScope,
  resolveWarehouseForStore,
} from "../../utils/branchScope";
import { BadRequestError, ForbiddenError } from "../../utils/errors";
import { assertLinesNotBelowCostPrice } from "../../utils/minSellingPrice";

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
  dbClient: any = prisma
): Promise<void> {
  if (!dbClient?.product?.findMany || !items.length) return;
  const uniqueProductIds = Array.from(new Set(items.map((i) => i.productId)));
  const products = await dbClient.product.findMany({
    where: { companyId, id: { in: uniqueProductIds } },
    select: {
      id: true,
      name: true,
      costPrice: true,
      variants: { select: { id: true, costPrice: true } },
    },
  });
  const prodMap = new Map<string, any>(products.map((p: any) => [p.id, p]));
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
        financials.discountAmount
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
        financials.discountAmount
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

// CONVERT quotation to sale (preserved existing behavior, RBAC guarded)
quotationRouter.post(
  "/:id/convert-to-sale",
  requireRoles(quotationWriteRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const cashierId = req.user!.id;
      const result = await prisma.$transaction(async (tx) => {
        const quotation = await tx.quotation.findFirst({
          where: { id: String(req.params.id), companyId },
          include: { items: true },
        });
        if (!quotation) throw new Error("Quotation not found");
        resolveAuthorizedStoreScope(
          req.user!.role,
          req.user!.storeId,
          quotation.storeId,
          "Forbidden: You cannot convert quotations from another store/branch."
        );
        if (quotation.status === "CONVERTED" && quotation.convertedSaleId) {
          throw new Error("Quotation is already converted to a sale");
        }

        // Global minimum selling price protection before converting quotation to sale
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
          tx
        );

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
                throw new BadRequestError("Insufficient variant stock to convert quotation.");
              }
            }
            const balRes = await deductAvailableSellableStockTx(tx, item.productId, warehouse.id, qty);
            if (!balRes.deducted) {
              throw new BadRequestError(
                `Insufficient available sellable stock to convert quotation. Available: ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), Requested: ${qty}`
              );
            }
          }
        }

        const sale = await tx.sale.create({
          data: {
            companyId,
            storeId: quotation.storeId,
            customerId: quotation.customerId,
            cashierId,
            invoiceNumber: "INV-QT-" + Date.now().toString().slice(-6),
            channel: "POS",
            subtotal: quotation.subtotal,
            discountAmount: quotation.discountAmount,
            taxAmount: quotation.taxAmount,
            totalAmount: quotation.totalAmount,
            paidAmount: quotation.totalAmount,
            dueAmount: 0,
            status: "COMPLETED",
            paymentStatus: "PAID",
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

        const updatedQuotation = await tx.quotation.update({
          where: { id: quotation.id },
          data: { status: "CONVERTED", convertedSaleId: sale.id },
        });

        return { quotation: updatedQuotation, sale };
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
