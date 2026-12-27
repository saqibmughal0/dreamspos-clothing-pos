import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { addMoney, subMoney, mulMoney, roundMoney } from "../../utils/decimal";
import {
  assertLinesRespectPricingFloor,
  normalizePricingCategory,
  resolveProductPricingForCustomer,
} from "../../utils/customerPricing";
import { settingsService } from "../settings/settings.service";
import { branchPricingAccessService } from "../settings/branchPricingAccess.service";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { isMultiBranchRole, resolveAuthorizedStoreScope } from "../../utils/branchScope";
import { postLedgerEntryTx } from "../customer-credit/customerCredit.service";
import { parseKarachiDateRange } from "../finance/finance.service";

function roundQty(v: number): number {
  return Math.round((Number(v || 0) + Number.EPSILON) * 10000) / 10000;
}

function isGenuineSuperAdminScope(scope: { role: UserRole | string; isSystemRole?: boolean }): boolean {
  const roleUpper = String(scope.role || "").trim().toUpperCase();
  if (roleUpper !== UserRole.SUPER_ADMIN) return false;
  return scope.isSystemRole !== false;
}

function assertSalesOrderBranchAccess(
  scope: { role: UserRole | string; userStoreId?: string | null; isSystemRole?: boolean },
  targetStoreId: string,
  forbiddenMsg: string
): void {
  if (isGenuineSuperAdminScope(scope)) return;
  const assigned = String(scope.userStoreId || "").trim();
  if (!assigned) {
    throw new ForbiddenError(
      "Your account has not been assigned an authorized branch. Please contact your administrator."
    );
  }
  if (targetStoreId !== assigned) {
    throw new ForbiddenError(forbiddenMsg);
  }
}

export class SalesOrderService {
  async listOrders(
    companyId: string,
    scope: { role: UserRole; userStoreId?: string | null; branchScope?: string | null; isSystemRole?: boolean },
    filters: {
      status?: string;
      storeId?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
      page?: number;
      limit?: number;
    } = {}
  ) {
    const rawStoreId = typeof filters.storeId === "string" ? filters.storeId.trim() : "";
    const requestedStoreId = rawStoreId && rawStoreId.toUpperCase() !== "ALL" ? rawStoreId : undefined;

    const effectiveStoreId = resolveAuthorizedStoreScope(
      scope.role,
      scope.userStoreId,
      requestedStoreId,
      "You are not authorized to view sales orders for another branch.",
      scope.branchScope
    );

    const dateRange = parseKarachiDateRange(filters.fromDate, filters.toDate);
    const page = Math.max(1, filters.page || 1);
    const limit = Math.min(500, Math.max(1, filters.limit || 150));
    const skip = (page - 1) * limit;

    const where: any = { companyId };
    if (effectiveStoreId) where.storeId = effectiveStoreId;
    if (filters.status && filters.status !== "ALL") where.status = filters.status;
    if (dateRange.gte || dateRange.lte) {
      where.orderDate = {
        ...(dateRange.gte ? { gte: dateRange.gte } : {}),
        ...(dateRange.lte ? { lte: dateRange.lte } : {}),
      };
    }
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { orderNumber: { contains: q } },
        { customerReference: { contains: q } },
        { customer: { name: { contains: q } } },
        { items: { some: { product: { OR: [{ name: { contains: q } }, { articleCode: { contains: q } }] } } } },
      ];
    }

    const [rows, total] = await Promise.all([
      prisma.salesOrder.findMany({
        where,
        include: {
          store: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true, advanceBalance: true, discountType: true, discountPercent: true } },
          items: { include: { product: { include: { unit: true } } } },
          fulfillments: { orderBy: { createdAt: "desc" } },
        },
        orderBy: { orderDate: "desc" },
        skip,
        take: limit,
      }),
      prisma.salesOrder.count({ where }),
    ]);

    return {
      items: rows.map((o) => this.formatOrder(o)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        fromDate: dateRange.fromDate || null,
        toDate: dateRange.toDate || null,
        timezone: "Asia/Karachi",
      },
    };
  }

  async createOrder(
    companyId: string,
    userId: string,
    scope: { role: UserRole; userStoreId?: string | null; isSystemRole?: boolean },
    input: {
      storeId: string;
      warehouseId: string;
      customerId?: string | null;
      pricingCategory?: string | null;
      expectedDeliveryDate?: string | null;
      deliveryAddress?: string | null;
      customerReference?: string | null;
      notes?: string | null;
      orderDiscount?: number;
      orderTax?: number;
      status?: "DRAFT" | "PENDING";
      items: Array<{ productId: string; orderedQty: number; unitPrice?: number; perUnitDiscount?: number }>;
    }
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("Select at least one article for the sales order.");
    }
    assertSalesOrderBranchAccess(
      scope,
      input.storeId,
      "Forbidden: You cannot create a sales order for another branch."
    );

    const [store, warehouse, customer] = await Promise.all([
      prisma.store.findFirst({ where: { id: input.storeId, companyId } }),
      prisma.warehouse.findFirst({ where: { id: input.warehouseId, companyId } }),
      input.customerId
        ? prisma.customer.findFirst({ where: { id: input.customerId, companyId } })
        : Promise.resolve(null),
    ]);
    if (!store) throw new NotFoundError("Selected store not found.");
    if ((store as any).isActive === false) {
      throw new ForbiddenError(`Store "${store.name}" is currently inactive and cannot create new sales orders.`);
    }
    if (!warehouse) throw new NotFoundError("Selected fulfillment warehouse not found.");
    if ((warehouse as any).isActive === false) {
      throw new ForbiddenError(`Warehouse "${warehouse.name}" is currently inactive.`);
    }
    const whStoreId = (warehouse as any).storeId ?? null;
    if (!isGenuineSuperAdminScope(scope)) {
      if (whStoreId !== store.id) {
        throw new ForbiddenError(
          "Forbidden: Selected fulfillment warehouse is not authorized for your assigned branch."
        );
      }
    } else if (whStoreId !== null && whStoreId !== store.id) {
      throw new ForbiddenError(
        "Forbidden: Selected store inventory warehouse does not belong to the chosen branch."
      );
    }
    if (input.customerId && !customer) throw new NotFoundError("Selected customer not found.");

    const products = await prisma.product.findMany({
      where: { id: { in: input.items.map((i) => i.productId) }, companyId, isActive: true },
    });
    const prodMap = new Map(products.map((p) => [p.id, p]));

    const customerPricingEnabled = await settingsService.isCustomerPricingEnabled(companyId);
    const effectiveBranchAccess = await branchPricingAccessService.getEffectiveAccessForUser(
      companyId,
      { id: userId, role: scope.role, storeId: store.id },
      store.id
    );
    let customerPricingCategory = effectiveBranchAccess.defaultCategory || "WALK_IN";
    if (customer) {
      customerPricingCategory = normalizePricingCategory((customer as any).customerType);
      if ((input as any).pricingCategory) {
        const submitted = normalizePricingCategory((input as any).pricingCategory);
        if (submitted !== customerPricingCategory) {
          throw new ForbiddenError("Cannot override a registered customer's assigned pricing category.");
        }
      }
    } else if ((input as any).pricingCategory) {
      customerPricingCategory = normalizePricingCategory((input as any).pricingCategory);
    }

    // Enforce Dynamic Branch-Based Pricing Category Access Control (server-side HTTP 403)
    await branchPricingAccessService.assertPricingCategoryAllowed(
      companyId,
      { id: userId, role: scope.role, storeId: store.id },
      store.id,
      customerPricingCategory
    );

    let grossAmount = 0;
    let itemDiscountTotal = 0;
    let subtotal = 0;
    const floorCheckLines: Array<{
      productName: string;
      quantity: number;
      unitPrice: number;
      minPermittedUnitPrice: number;
      lineDiscount: number;
      appliedPricingCategory: any;
    }> = [];
    const itemCreates = input.items.map((req) => {
      const prod = prodMap.get(req.productId);
      if (!prod) throw new NotFoundError(`Product not found: ${req.productId}`);
      const qty = Number(req.orderedQty || 0);
      if (!Number.isFinite(qty) || qty <= 0) throw new BadRequestError("Ordered quantity must be greater than zero.");

      let unitPrice = roundMoney(req.unitPrice !== undefined ? Number(req.unitPrice) : Number(prod.sellingPrice || 0));
      let minPermitted = Number(prod.costPrice || 0);
      let appliedCat: any = null;
      if (customerPricingEnabled) {
        const resolved = resolveProductPricingForCustomer(
          {
            name: prod.name,
            costPrice: prod.costPrice,
            superWholesalePrice: (prod as any).superWholesalePrice,
            wholesalePrice: (prod as any).wholesalePrice,
            sellingPrice: prod.sellingPrice,
          },
          customerPricingCategory,
          true
        );
        if (!resolved.hasValidPricing) {
          throw new BadRequestError(
            `Pricing tiers are missing or invalid for "${prod.name}". Configure all required pricing tiers before creating a sales order.`
          );
        }
        unitPrice = roundMoney(resolved.defaultUnitPrice);
        minPermitted = resolved.minPermittedUnitPrice;
        appliedCat = resolved.appliedPricingCategory;
      }

      const perUnitDisc = roundMoney(Math.max(0, Number(req.perUnitDiscount || 0)));
      if (perUnitDisc > unitPrice) throw new BadRequestError("Item Disc / Pcs cannot exceed unit price.");
      const lineGross = mulMoney(qty, unitPrice);
      const lineDisc = mulMoney(qty, perUnitDisc);
      const lineNet = Math.max(0, subMoney(lineGross, lineDisc));

      grossAmount = addMoney(grossAmount, lineGross);
      itemDiscountTotal = addMoney(itemDiscountTotal, lineDisc);
      subtotal = addMoney(subtotal, lineNet);

      floorCheckLines.push({
        productName: prod.name,
        quantity: qty,
        unitPrice,
        minPermittedUnitPrice: minPermitted,
        lineDiscount: lineDisc,
        appliedPricingCategory: appliedCat,
      });

      return {
        productId: prod.id,
        orderedQty: qty,
        reservedQty: 0,
        fulfilledQty: 0,
        unitPrice,
        perUnitDiscount: perUnitDisc,
        discountAmount: lineDisc,
        taxAmount: 0,
        lineTotal: lineNet,
      };
    });

    // Non-stacking Customer Automatic Discount vs Overall Discount
    const custDiscVal = customer ? roundMoney(Number(customer.discountPercent || 0)) : 0;
    const custDiscType = customer?.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
    let effectiveOrderDiscount = 0;
    if (custDiscVal > 0) {
      const autoDisc =
        custDiscType === "FIXED" ? custDiscVal : roundMoney((subtotal * custDiscVal) / 100);
      effectiveOrderDiscount = Math.min(subtotal, Math.max(0, autoDisc));
    } else {
      effectiveOrderDiscount = Math.min(subtotal, Math.max(0, roundMoney(Number(input.orderDiscount || 0))));
    }

    if (customerPricingEnabled) {
      assertLinesRespectPricingFloor(floorCheckLines, effectiveOrderDiscount, true);
    }

    const taxAmount = Math.max(0, roundMoney(Number(input.orderTax || 0)));
    const totalAmount = Math.max(0, roundMoney(addMoney(subMoney(subtotal, effectiveOrderDiscount), taxAmount)));
    const orderNumber = `SO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

    const created = await prisma.salesOrder.create({
      data: {
        companyId,
        storeId: store.id,
        warehouseId: warehouse.id,
        customerId: customer?.id || null,
        salespersonId: userId,
        orderNumber,
        status: input.status === "PENDING" ? "PENDING" : "DRAFT",
        expectedDeliveryDate: input.expectedDeliveryDate ? new Date(input.expectedDeliveryDate) : null,
        deliveryAddress: input.deliveryAddress || null,
        customerReference: input.customerReference || null,
        notes: input.notes || null,
        grossAmount: roundMoney(grossAmount),
        itemDiscountTotal: roundMoney(itemDiscountTotal),
        subtotal: roundMoney(subtotal),
        discountAmount: roundMoney(effectiveOrderDiscount),
        taxAmount,
        totalAmount,
        items: { create: itemCreates },
      },
      include: {
        store: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true, phone: true, advanceBalance: true } },
        items: { include: { product: { include: { unit: true } } } },
        fulfillments: true,
      },
    });

    return this.formatOrder(created);
  }

  /**
   * Confirm Sales Order -> Atomically reserves stock in the fulfillment warehouse
   * (physical stock unchanged; reservedQuantity increases; available sellable = physical - reserved).
   */
  async confirmOrder(
    companyId: string,
    orderId: string,
    userId: string,
    scope: { role: UserRole; userStoreId?: string | null; isSystemRole?: boolean }
  ) {
    return await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM sales_orders WHERE id = ${orderId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId },
        include: {
          warehouse: true,
          items: { include: { product: true } },
        },
      });
      if (!order) throw new NotFoundError("Sales order not found.");
      assertSalesOrderBranchAccess(
        scope,
        order.storeId,
        "Forbidden: You cannot confirm a sales order for another branch."
      );
      if (!["DRAFT", "PENDING"].includes(order.status)) {
        throw new AppError(409, `Sales order "${order.orderNumber}" cannot be confirmed from status "${order.status}".`);
      }

      for (const item of order.items) {
        const qty = Number(item.orderedQty);
        let physical = 0;
        let reserved = 0;
        if (typeof (tx as any).$queryRaw === "function") {
          const lockedRows: Array<{ quantity: any; reserved_quantity: any }> =
            await (tx as any).$queryRaw`SELECT quantity, reserved_quantity FROM stock_balances WHERE product_id = ${item.productId} AND warehouse_id = ${order.warehouseId} FOR UPDATE`;
          if (Array.isArray(lockedRows) && lockedRows.length > 0) {
            physical = Number(lockedRows[0].quantity || 0);
            reserved = Number(lockedRows[0].reserved_quantity || 0);
          } else {
            const bal = await tx.stockBalance.findUnique({
              where: { productId_warehouseId: { productId: item.productId, warehouseId: order.warehouseId } },
            });
            physical = bal ? Number(bal.quantity) : 0;
            reserved = bal ? Number((bal as any).reservedQuantity || 0) : 0;
          }
        } else {
          const bal = await tx.stockBalance.findUnique({
            where: { productId_warehouseId: { productId: item.productId, warehouseId: order.warehouseId } },
          });
          physical = bal ? Number(bal.quantity) : 0;
          reserved = bal ? Number((bal as any).reservedQuantity || 0) : 0;
        }
        const available = roundQty(Math.max(0, physical - reserved));

        if (available < qty) {
          throw new BadRequestError(
            `Insufficient available sellable stock for "${item.product.name}" in "${order.warehouse.name}". Physical: ${physical}, Reserved: ${reserved}, Available: ${available}, Required: ${qty}.`
          );
        }

        await tx.stockBalance.update({
          where: { productId_warehouseId: { productId: item.productId, warehouseId: order.warehouseId } },
          data: { reservedQuantity: { increment: qty } },
        });

        await tx.salesOrderItem.update({
          where: { id: item.id },
          data: { reservedQty: qty },
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: order.warehouseId,
            type: "ORDER_RESERVE",
            quantity: qty,
            stockBucket: "RESERVED",
            performedById: userId,
            referenceType: "SALES_ORDER",
            referenceId: order.id,
            notes: `Reserved ${qty} for Sales Order ${order.orderNumber}`,
          },
        });
      }

      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: { status: "CONFIRMED", confirmedAt: new Date() },
        include: {
          store: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true, advanceBalance: true } },
          items: { include: { product: { include: { unit: true } } } },
          fulfillments: true,
        },
      });

      return this.formatOrder(updated);
    }, { isolationLevel: "ReadCommitted" });
  }

  /**
   * Collect Customer Advance Deposit against a Sales Order (NOT recognized as sales revenue until fulfilled!)
   */
  async receiveAdvance(
    companyId: string,
    orderId: string,
    userId: string,
    scope: { role: UserRole; userStoreId?: string | null; isSystemRole?: boolean },
    input: { amount: number; paymentMethod?: string; notes?: string; idempotencyKey?: string; referenceNumber?: string }
  ) {
    const amount = roundMoney(Number(input.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Advance amount must be greater than zero.");
    }
    const method = String(input.paymentMethod || "CASH").trim().toUpperCase();

    return await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM sales_orders WHERE id = ${orderId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId },
        include: { customer: true },
      });
      if (!order) throw new NotFoundError("Sales order not found.");
      assertSalesOrderBranchAccess(
        scope,
        order.storeId,
        "Forbidden: You cannot collect an advance on a sales order for another branch."
      );
      if (["CANCELLED", "FULFILLED"].includes(order.status)) {
        throw new AppError(409, `Cannot collect advance on a ${order.status.toLowerCase()} sales order.`);
      }
      if (!order.customerId || !order.customer) {
        throw new BadRequestError("Advance payments require a registered customer on the sales order.");
      }

      const maxAllowedAdvance = roundMoney(subMoney(Number(order.totalAmount), Number(order.advanceReceived)));
      if (amount > maxAllowedAdvance) {
        throw new BadRequestError(
          `Advance amount (Rs ${amount}) exceeds remaining uncollected order total (Rs ${maxAllowedAdvance}).`
        );
      }

      const prevCustAdvance = roundMoney(Number(order.customer.advanceBalance || 0));
      const currCustBalance = roundMoney(Number(order.customer.currentBalance || 0));

      let linkedRegisterSessionId: string | null = null;
      if (method === "CASH" && tx.cashRegisterSession?.findFirst) {
        const activeRegSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId,
            status: "OPEN",
            register: { storeId: order.storeId, store: { companyId } },
          },
          select: { id: true },
          orderBy: { openedAt: "desc" },
        });
        linkedRegisterSessionId = activeRegSession?.id || null;
      }

      let createdPayment: any = null;
      if (tx.customerPayment?.create) {
        const receiptNo = `SOADV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(100000 + Math.random() * 900000)}`;
        createdPayment = await tx.customerPayment.create({
          data: {
            companyId,
            storeId: order.storeId,
            registerSessionId: linkedRegisterSessionId,
            customerId: order.customerId,
            receivedById: userId,
            receiptNumber: receiptNo,
            idempotencyKey: input.idempotencyKey?.trim() || null,
            amount,
            allocatedAmount: 0,
            advanceAmount: amount,
            paymentMethod: method,
            allocationMethod: "FIFO",
            paymentDate: new Date(),
            referenceNumber: input.referenceNumber?.trim() || order.orderNumber,
            status: "POSTED",
            previousBalance: currCustBalance,
            newBalance: currCustBalance,
            notes: `Sales Order ${order.orderNumber} Advance Deposit${input.notes ? `: ${input.notes}` : ""}`,
          },
        });
      }

      await tx.customer.update({
        where: { id: order.customerId },
        data: { advanceBalance: { increment: amount } },
      });

      await postLedgerEntryTx(tx, {
        companyId,
        customerId: order.customerId,
        storeId: order.storeId,
        createdById: userId,
        entryType: "ADVANCE_DEPOSIT",
        sourceType: createdPayment ? "CUSTOMER_PAYMENT" : "SALES_ORDER",
        sourceId: createdPayment ? createdPayment.id : order.id,
        referenceNumber: createdPayment ? createdPayment.receiptNumber : order.orderNumber,
        paymentMethod: method,
        advanceDelta: amount,
        description: `Advance deposit (${method}) on Sales Order ${order.orderNumber} (Prev Adv Rs ${prevCustAdvance})${input.notes ? `: ${input.notes}` : ""}`,
        debit: 0,
        credit: amount,
      });

      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: { advanceReceived: { increment: amount } },
        include: {
          store: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true, advanceBalance: true } },
          items: { include: { product: { include: { unit: true } } } },
          fulfillments: true,
        },
      });

      return this.formatOrder(updated);
    }, { isolationLevel: "ReadCommitted" });
  }

  /**
   * Partial or Complete Sales Order Fulfillment:
   * - Atomically deducts physical StockBalance.quantity AND releases StockBalance.reservedQuantity by fulfilledQty.
   * - Generates a real Sale Invoice + Payment + CustomerLedgerEntry + SalesOrderFulfillment link.
   * - Applies eligible order advance without double-recognizing deposits.
   * - Duplicate retries blocked via idempotencyKey.
   */
  async fulfillOrder(
    companyId: string,
    orderId: string,
    userId: string,
    scope: { role: UserRole; userStoreId?: string | null; isSystemRole?: boolean },
    input: {
      items: Array<{ orderItemId: string; quantity: number }>;
      payments?: Array<{ method: string; amount: number; referenceNumber?: string }>;
      applyAdvanceAmount?: number;
      notes?: string;
      idempotencyKey?: string;
    }
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("Select at least one article and quantity to fulfill.");
    }

    return await prisma.$transaction(async (tx) => {
      const cleanKey = input.idempotencyKey?.trim() || null;
      if (cleanKey && tx.salesOrderFulfillment?.findUnique) {
        const dup = await tx.salesOrderFulfillment.findUnique({ where: { idempotencyKey: cleanKey } });
        if (dup) {
          throw new AppError(409, "This fulfillment request has already been processed (duplicate blocked).");
        }
      }

      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM sales_orders WHERE id = ${orderId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId },
        include: {
          store: true,
          warehouse: true,
          customer: true,
          items: { include: { product: true } },
        },
      });
      if (!order) throw new NotFoundError("Sales order not found.");
      assertSalesOrderBranchAccess(
        scope,
        order.storeId,
        "Forbidden: You cannot fulfill a sales order for another branch."
      );
      if (!["CONFIRMED", "PROCESSING", "PARTIALLY_FULFILLED"].includes(order.status)) {
        throw new AppError(409, `Sales order "${order.orderNumber}" must be Confirmed before fulfillment (current status: ${order.status}).`);
      }

      let fulfilledSubtotal = 0;
      const saleItemsToCreate: Array<any> = [];

      for (const req of input.items) {
        const oi = order.items.find((i) => i.id === req.orderItemId);
        if (!oi) throw new NotFoundError("Order item does not belong to this sales order.");
        const qty = Number(req.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;

        const remaining = roundQty(Number(oi.orderedQty) - Number(oi.fulfilledQty));
        if (qty > remaining) {
          throw new BadRequestError(
            `Fulfill quantity (${qty}) for "${oi.product.name}" exceeds remaining unfulfilled quantity (${remaining}).`
          );
        }

        // Deduct physical quantity AND release corresponding reservation atomically
        const decBal = await tx.stockBalance.updateMany({
          where: {
            productId: oi.productId,
            warehouseId: order.warehouseId,
            quantity: { gte: qty },
          },
          data: {
            quantity: { decrement: qty },
            reservedQuantity: { decrement: Math.min(qty, Number(oi.reservedQty)) },
          },
        });
        if (decBal.count === 0) {
          throw new BadRequestError(`Insufficient physical stock to fulfill "${oi.product.name}" in "${order.warehouse.name}".`);
        }

        await tx.salesOrderItem.update({
          where: { id: oi.id },
          data: {
            fulfilledQty: { increment: qty },
            reservedQty: { decrement: Math.min(qty, Number(oi.reservedQty)) },
          },
        });

        await tx.stockMovement.create({
          data: {
            productId: oi.productId,
            warehouseId: order.warehouseId,
            type: "SALE",
            quantity: -qty,
            stockBucket: "SELLABLE",
            performedById: userId,
            referenceType: "SALES_ORDER",
            referenceId: order.id,
            notes: `Fulfilled ${qty} from Sales Order ${order.orderNumber}`,
          },
        });

        const unitPrice = Number(oi.unitPrice);
        const lineDisc = mulMoney(qty, Number(oi.perUnitDiscount || 0));
        const lineNet = Math.max(0, subMoney(mulMoney(qty, unitPrice), lineDisc));
        fulfilledSubtotal = addMoney(fulfilledSubtotal, lineNet);

        saleItemsToCreate.push({
          productId: oi.productId,
          quantity: qty,
          unitPrice,
          discountAmount: lineDisc,
          taxAmount: 0,
          totalPrice: lineNet,
        });
      }

      if (saleItemsToCreate.length === 0) {
        throw new BadRequestError("Provide at least one positive fulfillment quantity.");
      }

      // Pro-rata order discount & tax for this fulfillment invoice (with exact final-fulfillment rounding reconciliation)
      const orderSub = Number(order.subtotal || 0);
      const refreshedForMath = await tx.salesOrderItem.findMany({ where: { salesOrderId: order.id } });
      const isFinalFulfillment = refreshedForMath.every(
        (ri) => roundQty(Number(ri.orderedQty) - Number(ri.fulfilledQty)) <= 0
      );
      const ratio = orderSub > 0 ? Math.min(1, fulfilledSubtotal / orderSub) : 0;
      const proRataOrderDiscount = roundMoney(Number(order.discountAmount || 0) * ratio);
      const proRataTax = roundMoney(Number(order.taxAmount || 0) * ratio);
      const computedInvoiceTotal = Math.max(
        0,
        roundMoney(addMoney(subMoney(fulfilledSubtotal, proRataOrderDiscount), proRataTax))
      );
      const remainingOrderTotal = Math.max(
        0,
        roundMoney(subMoney(Number(order.totalAmount || 0), Number(order.invoicedAmount || 0)))
      );
      const invoiceTotal = isFinalFulfillment ? remainingOrderTotal : computedInvoiceTotal;

      // Advance allocation (capped at remaining order advance & customer advanceBalance & invoiceTotal)
      const remainingOrderAdvance = roundMoney(Math.max(0, subMoney(Number(order.advanceReceived), Number(order.advanceApplied))));
      const customerAvailAdvance = order.customer ? roundMoney(Number(order.customer.advanceBalance || 0)) : 0;
      const desiredAdvance =
        input.applyAdvanceAmount !== undefined
          ? Math.max(0, roundMoney(Number(input.applyAdvanceAmount)))
          : remainingOrderAdvance;
      const advanceUsed = roundMoney(Math.min(desiredAdvance, remainingOrderAdvance, customerAvailAdvance, invoiceTotal));

      const paymentsList = Array.isArray(input.payments) ? input.payments.filter((p) => Number(p.amount) > 0) : [];
      const cashTendered = paymentsList.reduce((s, p) => addMoney(s, roundMoney(Number(p.amount))), 0);
      const appliedCashPaid = roundMoney(Math.min(cashTendered, Math.max(0, subMoney(invoiceTotal, advanceUsed))));
      const totalSettled = roundMoney(addMoney(appliedCashPaid, advanceUsed));
      const dueAmount = roundMoney(Math.max(0, subMoney(invoiceTotal, totalSettled)));

      if (!order.customerId && dueAmount > 0) {
        throw new BadRequestError("Walk-in Sales Orders must be settled in full upon fulfillment.");
      }

      const invoiceNumber = `SOI-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
      const paymentStatus = dueAmount === 0 ? "PAID" : totalSettled > 0 ? "PARTIAL" : "DUE";

      const hasCashAtFulfillment = paymentsList.some(
        (p) => String(p.method || "").toUpperCase() === "CASH" && Number(p.amount) > 0
      );
      let linkedRegisterSessionId: string | null = null;
      if (hasCashAtFulfillment && tx.cashRegisterSession?.findFirst) {
        const activeRegSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId,
            status: "OPEN",
            register: { storeId: order.storeId, store: { companyId } },
          },
          select: { id: true },
          orderBy: { openedAt: "desc" },
        });
        linkedRegisterSessionId = activeRegSession?.id || null;
      }

      const sale = await tx.sale.create({
        data: {
          companyId,
          storeId: order.storeId,
          ...(linkedRegisterSessionId ? { registerSessionId: linkedRegisterSessionId } : {}),
          customerId: order.customerId,
          cashierId: userId,
          invoiceNumber,
          channel: "SALES_ORDER",
          subtotal: roundMoney(fulfilledSubtotal),
          discountAmount: proRataOrderDiscount,
          taxAmount: proRataTax,
          shippingFee: 0,
          totalAmount: invoiceTotal,
          paidAmount: totalSettled,
          dueAmount,
          status: "COMPLETED",
          paymentStatus,
          notes: `Fulfillment for Sales Order ${order.orderNumber}${input.notes ? ` — ${input.notes}` : ""}`,
          items: { create: saleItemsToCreate },
          payments: {
            create: paymentsList.map((p) => ({
              method: p.method,
              amount: roundMoney(Number(p.amount)),
              referenceNumber: p.referenceNumber || null,
            })),
          },
        },
        include: {
          store: true,
          customer: true,
          cashier: { select: { id: true, name: true, email: true } },
          items: { include: { product: true } },
          payments: true,
        },
      });

      if (order.customerId) {
        const nowTime = new Date();
        if (advanceUsed > 0) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { advanceBalance: { decrement: advanceUsed } },
          });
        }
        if (dueAmount > 0) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { currentBalance: { increment: dueAmount } },
          });
        }
        await postLedgerEntryTx(tx, {
          companyId,
          customerId: order.customerId,
          storeId: order.storeId,
          createdById: userId,
          entryType: "SALE_INVOICE",
          sourceType: "SALE",
          sourceId: sale.id,
          referenceNumber: invoiceNumber,
          description: `Sales Order ${order.orderNumber} Fulfillment Invoice ${invoiceNumber}`,
          debit: invoiceTotal,
          credit: 0,
          effectiveDate: nowTime,
        });
        if (appliedCashPaid > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            customerId: order.customerId,
            storeId: order.storeId,
            createdById: userId,
            entryType: "CHECKOUT_PAYMENT",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: invoiceNumber,
            description: `Payment received on fulfillment ${invoiceNumber}`,
            debit: 0,
            credit: appliedCashPaid,
            effectiveDate: new Date(nowTime.getTime() + 1000),
          });
        }
        if (advanceUsed > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            customerId: order.customerId,
            storeId: order.storeId,
            createdById: userId,
            entryType: "ADVANCE_UTILIZATION",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: invoiceNumber,
            description: `Order advance applied to fulfillment ${invoiceNumber}`,
            debit: 0,
            credit: advanceUsed,
            effectiveDate: new Date(nowTime.getTime() + 2000),
          });
        }
      }

      await tx.salesOrderFulfillment.create({
        data: {
          companyId,
          salesOrderId: order.id,
          saleId: sale.id,
          idempotencyKey: cleanKey,
          fulfilledById: userId,
          advanceUsed,
          notes: input.notes || null,
        },
      });

      const refreshedItems = await tx.salesOrderItem.findMany({ where: { salesOrderId: order.id } });
      const allFulfilled = refreshedItems.every((ri) => roundQty(Number(ri.orderedQty) - Number(ri.fulfilledQty)) <= 0);

      const updatedOrder = await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status: allFulfilled ? "FULFILLED" : "PARTIALLY_FULFILLED",
          advanceApplied: { increment: advanceUsed },
          invoicedAmount: { increment: invoiceTotal },
        },
        include: {
          store: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true, advanceBalance: true } },
          items: { include: { product: { include: { unit: true } } } },
          fulfillments: { orderBy: { createdAt: "desc" } },
        },
      });

      return {
        order: this.formatOrder(updatedOrder),
        sale: {
          ...sale,
          storeName: sale.store?.name || "",
          items: sale.items.map((it) => ({
            name: it.product.name,
            articleCode: it.product.articleCode || null,
            quantity: Number(it.quantity),
            unitPrice: Number(it.unitPrice),
            discountAmount: Number(it.discountAmount || 0),
            totalPrice: Number(it.totalPrice),
          })),
        },
      };
    }, { isolationLevel: "ReadCommitted" });
  }

  /**
   * Cancel Sales Order:
   * - Releases ONLY remaining unfulfilled stock reservations.
   * - Preserves previously fulfilled invoices and leaves customer advance intact for authorized refund/retention.
   */
  async cancelOrder(
    companyId: string,
    orderId: string,
    userId: string,
    scope: { role: UserRole; userStoreId?: string | null; isSystemRole?: boolean },
    reason?: string
  ) {
    return await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM sales_orders WHERE id = ${orderId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const order = await tx.salesOrder.findFirst({
        where: { id: orderId, companyId },
        include: { items: true },
      });
      if (!order) throw new NotFoundError("Sales order not found.");
      assertSalesOrderBranchAccess(
        scope,
        order.storeId,
        "Forbidden: You cannot cancel a sales order for another branch."
      );
      if (order.status === "FULFILLED" || order.status === "CANCELLED") {
        throw new AppError(409, `Cannot cancel a sales order that is already ${order.status.toLowerCase()}.`);
      }

      for (const item of order.items) {
        const remRes = roundQty(Number(item.reservedQty || 0));
        if (remRes > 0) {
          await tx.stockBalance.updateMany({
            where: {
              productId: item.productId,
              warehouseId: order.warehouseId,
              reservedQuantity: { gte: remRes },
            },
            data: { reservedQuantity: { decrement: remRes } },
          });

          await tx.salesOrderItem.update({
            where: { id: item.id },
            data: { reservedQty: 0 },
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: order.warehouseId,
              type: "ORDER_RESERVE_RELEASE",
              quantity: -remRes,
              stockBucket: "RESERVED",
              performedById: userId,
              referenceType: "SALES_ORDER",
              referenceId: order.id,
              notes: `Released reservation on cancelled Sales Order ${order.orderNumber}${reason ? `: ${reason}` : ""}`,
            },
          });
        }
      }

      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelReason: reason || null,
        },
        include: {
          store: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true, advanceBalance: true } },
          items: { include: { product: { include: { unit: true } } } },
          fulfillments: true,
        },
      });

      return this.formatOrder(updated);
    }, { isolationLevel: "ReadCommitted" });
  }

  private formatOrder(o: any) {
    const totalAmount = Number(o.totalAmount || 0);
    const advanceReceived = Number(o.advanceReceived || 0);
    const advanceApplied = Number(o.advanceApplied || 0);
    const invoicedAmount = Number(o.invoicedAmount || 0);
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      storeId: o.storeId,
      storeName: o.store?.name || "",
      warehouseId: o.warehouseId,
      warehouseName: o.warehouse?.name || "",
      customerId: o.customerId,
      customerName: o.customer?.name || "Walk-in Customer",
      customerPhone: o.customer?.phone || "",
      orderDate: o.orderDate ? new Date(o.orderDate).toISOString() : null,
      expectedDeliveryDate: o.expectedDeliveryDate ? new Date(o.expectedDeliveryDate).toISOString() : null,
      deliveryAddress: o.deliveryAddress || "",
      customerReference: o.customerReference || "",
      notes: o.notes || "",
      grossAmount: Number(o.grossAmount || 0),
      itemDiscountTotal: Number(o.itemDiscountTotal || 0),
      subtotal: Number(o.subtotal || 0),
      discountAmount: Number(o.discountAmount || 0),
      taxAmount: Number(o.taxAmount || 0),
      totalAmount,
      advanceReceived,
      advanceApplied,
      remainingAdvance: roundMoney(Math.max(0, advanceReceived - advanceApplied)),
      remainingOrderValue: roundMoney(Math.max(0, totalAmount - invoicedAmount)),
      invoicedAmount,
      confirmedAt: o.confirmedAt ? new Date(o.confirmedAt).toISOString() : null,
      cancelledAt: o.cancelledAt ? new Date(o.cancelledAt).toISOString() : null,
      cancelReason: o.cancelReason || "",
      createdAt: o.createdAt ? new Date(o.createdAt).toISOString() : null,
      items: (o.items || []).map((i: any) => ({
        id: i.id,
        productId: i.productId,
        articleCode: i.product?.articleCode || null,
        productName: i.product?.name || "Item",
        sku: i.product?.sku || "",
        unitName: i.product?.unit?.shortName || "Pcs",
        orderedQty: Number(i.orderedQty || 0),
        reservedQty: Number(i.reservedQty || 0),
        fulfilledQty: Number(i.fulfilledQty || 0),
        remainingQty: roundQty(Math.max(0, Number(i.orderedQty || 0) - Number(i.fulfilledQty || 0))),
        unitPrice: Number(i.unitPrice || 0),
        perUnitDiscount: Number(i.perUnitDiscount || 0),
        discountAmount: Number(i.discountAmount || 0),
        lineTotal: Number(i.lineTotal || 0),
      })),
      fulfillments: o.fulfillments || [],
    };
  }
}

export const salesOrderService = new SalesOrderService();
