import { prisma } from "@dreamspos/database";
import {
  PurchaseCreateInput,
  PurchaseReceiveInput,
  PurchaseReturnCreateInput,
  SupplierPaymentCreateInput
} from "@dreamspos/shared";
import { AppError } from "../../utils/errors";
import { deductAvailableSellableStockTx } from "../../utils/branchScope";

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface PurchaseImportRow {
  rowNumber?: number;
  purchaseNumber?: string;
  supplierName: string;
  warehouseName: string;
  sku: string;
  quantity: number;
  unitCost: number;
  taxAmount?: number;
  status?: "ORDERED" | "RECEIVED";
  paidAmount?: number;
  notes?: string;
}

export class PurchaseService {
  async listPurchases(
    companyId: string,
    options: {
      supplierId?: string;
      status?: string;
      paymentStatus?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(500, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = { companyId };
    if (options.supplierId) where.supplierId = options.supplierId;
    if (options.status && options.status !== "ALL") where.status = options.status;
    if (options.paymentStatus && options.paymentStatus !== "ALL") {
      where.paymentStatus = options.paymentStatus;
    }
    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      where.OR = [
        { purchaseNumber: { contains: q } },
        { supplier: { name: { contains: q } } },
        {
          items: {
            some: {
              OR: [
                { product: { name: { contains: q } } },
                { product: { sku: { contains: q } } },
                { variant: { sku: { contains: q } } }
              ]
            }
          }
        }
      ];
    }

    const [purchases, total] = await Promise.all([
      prisma.purchase.findMany({
        where,
        skip,
        take: limit,
        include: {
          supplier: true,
          warehouse: true,
          items: {
            include: { product: true, variant: true }
          },
          payments: {
            orderBy: { createdAt: "desc" }
          }
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.purchase.count({ where })
    ]);

    return {
      items: purchases.map(p => {
        const totalAmount = Number(p.totalAmount);
        const paidAmount = Number(p.paidAmount);
        const dueAmount = Math.max(0, round2(totalAmount - paidAmount));
        return {
          id: p.id,
          purchaseNumber: p.purchaseNumber,
          supplierId: p.supplierId,
          supplierName: p.supplier.name,
          warehouseId: p.warehouseId,
          warehouseName: p.warehouse.name,
          subtotal: Number(p.subtotal),
          taxAmount: Number(p.taxAmount),
          totalAmount,
          paidAmount,
          dueAmount,
          status: p.status,
          paymentStatus: p.paymentStatus,
          notes: p.notes,
          itemCount: p.items.length,
          items: p.items.map(i => ({
            id: i.id,
            productId: i.productId,
            productName: i.product.name,
            productSku: i.product.sku,
            variantId: i.variantId,
            variantSku: i.variant?.sku,
            size: i.variant?.size,
            color: i.variant?.color,
            quantity: Number(i.quantity),
            receivedQty: Number(i.receivedQty),
            unitCost: Number(i.unitCost),
            taxAmount: Number(i.taxAmount),
            totalCost: Number(i.totalCost)
          })),
          payments: (p.payments || []).map(pay => ({
            id: pay.id,
            paymentNumber: pay.paymentNumber,
            amount: Number(pay.amount),
            paymentMethod: pay.paymentMethod,
            referenceNumber: pay.referenceNumber,
            notes: pay.notes,
            createdAt: pay.createdAt.toISOString()
          })),
          createdAt: p.createdAt.toISOString()
        };
      }),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  /**
   * Purchase Order Report:
   * Returns line-level Purchase Order records with orderedQty, receivedQty,
   * and authoritative warehouse/variant instockQty, filtered by Asia/Karachi date boundaries.
   */
  async getPurchaseOrderReport(
    companyId: string,
    options: {
      dateFilter?: string;
      sortBy?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(500, Math.max(1, options.limit || 200));
    const dateFilter = options.dateFilter || "last7days";
    const sortBy = options.sortBy || "newest";
    const search = (options.search || "").trim().toLowerCase();

    const where: any = {
      companyId,
      status: { not: "CANCELLED" }
    };

    if (dateFilter === "last7days" || dateFilter === "lastMonth") {
      const daysBack = dateFilter === "last7days" ? 6 : 29;
      const todayKarachiStr = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Karachi"
      }).format(new Date());
      const startDate = new Date(`${todayKarachiStr}T00:00:00+05:00`);
      startDate.setDate(startDate.getDate() - daysBack);
      where.createdAt = { gte: startDate };
    }

    const purchases = await prisma.purchase.findMany({
      where,
      include: {
        supplier: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, sku: true, image: true } },
            variant: { select: { id: true, sku: true, size: true, color: true, stockQty: true } }
          }
        }
      },
      orderBy: { createdAt: "desc" }
    });

    // Collect unique (productId, warehouseId) pairs for non-variant stock lookup
    const balanceLookupMap = new Map<string, number>();
    const productIds = new Set<string>();
    const warehouseIds = new Set<string>();
    for (const p of purchases) {
      warehouseIds.add(p.warehouseId);
      for (const item of p.items) {
        if (!item.variantId) {
          productIds.add(item.productId);
        }
      }
    }

    if (productIds.size > 0 && warehouseIds.size > 0 && prisma.stockBalance?.findMany) {
      const balances = await prisma.stockBalance.findMany({
        where: {
          productId: { in: Array.from(productIds) },
          warehouseId: { in: Array.from(warehouseIds) }
        }
      });
      for (const b of balances) {
        balanceLookupMap.set(`${b.productId}::${b.warehouseId}`, Number(b.quantity));
      }
    }

    let rows = [];
    for (const p of purchases) {
      for (const item of p.items) {
        const instockQty = item.variant
          ? Number(item.variant.stockQty)
          : balanceLookupMap.get(`${item.productId}::${p.warehouseId}`) ?? 0;

        rows.push({
          id: item.id,
          purchaseId: p.id,
          purchaseNumber: p.purchaseNumber,
          supplierName: p.supplier?.name || "",
          warehouseId: p.warehouseId,
          warehouseName: p.warehouse?.name || "",
          status: p.status,
          productId: item.productId,
          productName: item.product?.name || p.purchaseNumber,
          productSku: item.product?.sku || "",
          variantSku: item.variant?.sku || null,
          size: item.variant?.size || null,
          color: item.variant?.color || null,
          productImage: item.product?.image || null,
          unitCost: Number(item.unitCost),
          productAmount: Number(item.totalCost),
          orderedQty: Number(item.quantity),
          receivedQty: Number(item.receivedQty),
          instockQty,
          orderDate: p.createdAt.toISOString()
        });
      }
    }

    if (search) {
      rows = rows.filter(
        r =>
          r.productName.toLowerCase().includes(search) ||
          r.productSku.toLowerCase().includes(search) ||
          (r.variantSku || "").toLowerCase().includes(search) ||
          r.purchaseNumber.toLowerCase().includes(search) ||
          r.supplierName.toLowerCase().includes(search)
      );
    }

    if (sortBy === "asc") {
      rows.sort((a, b) => a.productName.localeCompare(b.productName));
    } else if (sortBy === "desc") {
      rows.sort((a, b) => b.productName.localeCompare(a.productName));
    } else {
      rows.sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
    }

    const total = rows.length;
    const skip = (page - 1) * limit;
    const pagedItems = rows.slice(skip, skip + limit);

    return {
      items: pagedItems,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  async getPurchaseById(companyId: string, id: string) {
    const purchase = await prisma.purchase.findFirst({
      where: { id, companyId },
      include: {
        supplier: true,
        warehouse: true,
        items: {
          include: { product: true, variant: true }
        },
        returns: true,
        payments: {
          orderBy: { createdAt: "desc" }
        }
      }
    });

    if (!purchase) return null;

    const totalAmount = Number(purchase.totalAmount);
    const paidAmount = Number(purchase.paidAmount);

    return {
      ...purchase,
      subtotal: Number(purchase.subtotal),
      taxAmount: Number(purchase.taxAmount),
      totalAmount,
      paidAmount,
      dueAmount: Math.max(0, round2(totalAmount - paidAmount)),
      items: purchase.items.map(i => ({
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        productSku: i.product.sku,
        variantId: i.variantId,
        variantSku: i.variant?.sku,
        size: i.variant?.size,
        color: i.variant?.color,
        quantity: Number(i.quantity),
        receivedQty: Number(i.receivedQty),
        unitCost: Number(i.unitCost),
        taxAmount: Number(i.taxAmount),
        totalCost: Number(i.totalCost)
      })),
      payments: purchase.payments.map(pay => ({
        id: pay.id,
        paymentNumber: pay.paymentNumber,
        amount: Number(pay.amount),
        paymentMethod: pay.paymentMethod,
        referenceNumber: pay.referenceNumber,
        notes: pay.notes,
        createdAt: pay.createdAt.toISOString()
      }))
    };
  }

  async createPurchase(companyId: string, input: PurchaseCreateInput) {
    return await prisma.$transaction(async tx => {
      const supplier = await tx.supplier.findFirst({
        where: { id: input.supplierId, companyId }
      });
      if (!supplier) {
        throw new AppError(404, "Selected supplier was not found for your company.");
      }

      const warehouse = await tx.warehouse.findFirst({
        where: { id: input.warehouseId, companyId },
        include: { store: { select: { id: true, name: true, isActive: true } } }
      });
      if (!warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
      }
      if ((warehouse as any).isActive === false || (warehouse as any).store?.isActive === false) {
        throw new AppError(
          403,
          "Cannot create a new purchase for an inactive store or warehouse."
        );
      }

      // Check duplicate product/variant lines and verify ownership
      const seenKeys = new Set<string>();
      for (const item of input.items) {
        const lineKey = `${item.productId}::${item.variantId || ""}`;
        if (seenKeys.has(lineKey)) {
          throw new AppError(400, "Duplicate product/variant line item in purchase.");
        }
        seenKeys.add(lineKey);

        const product = await tx.product.findFirst({
          where: { id: item.productId, companyId }
        });
        if (!product) {
          throw new AppError(404, `Product ${item.productId} not found for your company.`);
        }
        if (item.variantId) {
          const variant = await tx.productVariant.findFirst({
            where: { id: item.variantId, productId: item.productId }
          });
          if (!variant) {
            throw new AppError(404, `Product variant ${item.variantId} not found.`);
          }
        }
      }

      let purchaseNumber = input.purchaseNumber?.trim();
      if (purchaseNumber) {
        const existingRef = await tx.purchase.findFirst({
          where: { purchaseNumber }
        });
        if (existingRef) {
          throw new AppError(409, `Purchase reference "${purchaseNumber}" already exists.`);
        }
      } else {
        purchaseNumber = `PO-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      }

      let subtotal = 0;
      let taxAmount = 0;

      for (const item of input.items) {
        subtotal = round4(subtotal + item.quantity * item.unitCost);
        taxAmount = round4(taxAmount + (item.taxAmount || 0));
      }
      const totalAmount = round4(subtotal + taxAmount);

      const requestedPaid = round4(input.paidAmount ?? 0);
      if (requestedPaid > totalAmount + 0.01) {
        throw new AppError(400, "Paid amount cannot exceed purchase grand total.");
      }
      const paidAmount = Math.min(requestedPaid, totalAmount);
      const paymentStatus =
        paidAmount >= totalAmount - 0.005 && totalAmount > 0
          ? "PAID"
          : paidAmount > 0
          ? "PARTIAL"
          : "DUE";

      const isImmediateReceive = input.status === "RECEIVED";

      const purchase = await tx.purchase.create({
        data: {
          companyId,
          warehouseId: input.warehouseId,
          supplierId: input.supplierId,
          purchaseNumber,
          subtotal,
          taxAmount,
          totalAmount,
          paidAmount,
          status: isImmediateReceive ? "RECEIVED" : "ORDERED",
          paymentStatus,
          notes: input.notes
        }
      });

      for (const item of input.items) {
        const lineTotal = round4(item.quantity * item.unitCost + (item.taxAmount || 0));
        await tx.purchaseItem.create({
          data: {
            purchaseId: purchase.id,
            productId: item.productId,
            variantId: item.variantId || null,
            quantity: item.quantity,
            receivedQty: isImmediateReceive ? item.quantity : 0,
            unitCost: item.unitCost,
            taxAmount: item.taxAmount || 0,
            totalCost: lineTotal
          }
        });

        // Receive stock atomically ONLY when status is RECEIVED
        if (isImmediateReceive) {
          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: input.warehouseId
              }
            },
            create: {
              productId: item.productId,
              warehouseId: input.warehouseId,
              quantity: item.quantity
            },
            update: {
              quantity: { increment: item.quantity }
            }
          });

          if (item.variantId) {
            await tx.productVariant.update({
              where: { id: item.variantId },
              data: {
                stockQty: { increment: item.quantity },
                costPrice: item.unitCost
              }
            });
          }

          await tx.product.update({
            where: { id: item.productId },
            data: { costPrice: item.unitCost }
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: input.warehouseId,
              type: "PURCHASE",
              quantity: item.quantity,
              referenceType: "PURCHASE_ORDER",
              referenceId: purchase.id,
              notes: `Received on creation of ${purchaseNumber}`
            }
          });
        }
      }

      if (paidAmount > 0) {
        const paymentNumber = `SP-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
        await tx.supplierPayment.create({
          data: {
            companyId,
            supplierId: input.supplierId,
            purchaseId: purchase.id,
            paymentNumber,
            amount: paidAmount,
            paymentMethod: input.paymentMethod || "CASH",
            referenceNumber: purchaseNumber,
            notes: `Initial payment for ${purchaseNumber}`
          }
        });
      }

      // Increment supplier balance due by unpaid portion
      const unpaidDelta = round4(totalAmount - paidAmount);
      if (unpaidDelta > 0) {
        await tx.supplier.update({
          where: { id: input.supplierId },
          data: { currentBalance: { increment: unpaidDelta } }
        });
      }

      return purchase;
    });
  }

  /**
   * Receive goods against Purchase Order (full or partial receiving).
   * Atomically increments inventory stock and updates unit cost history.
   */
  async receivePurchase(companyId: string, purchaseId: string, input: PurchaseReceiveInput) {
    return await prisma.$transaction(async tx => {
      const purchase = await tx.purchase.findFirst({
        where: { id: purchaseId, companyId },
        include: { items: true }
      });

      if (!purchase) throw new AppError(404, "Purchase order not found");
      if (purchase.status === "CANCELLED") {
        throw new AppError(400, "Cannot receive stock for a cancelled purchase.");
      }

      for (const receiveLine of input.items) {
        const item = purchase.items.find(i => i.id === receiveLine.purchaseItemId);
        if (!item) {
          throw new AppError(404, `Purchase item ${receiveLine.purchaseItemId} not found in this order`);
        }

        const newReceivedQty = Number(item.receivedQty) + receiveLine.receivedQty;
        if (newReceivedQty > Number(item.quantity) + 0.0001) {
          throw new AppError(
            400,
            `Cannot receive ${receiveLine.receivedQty} units. Total ordered: ${Number(item.quantity)}, previously received: ${Number(item.receivedQty)}.`
          );
        }

        await tx.purchaseItem.update({
          where: { id: item.id },
          data: { receivedQty: newReceivedQty }
        });

        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: purchase.warehouseId
            }
          },
          create: {
            productId: item.productId,
            warehouseId: purchase.warehouseId,
            quantity: receiveLine.receivedQty
          },
          update: {
            quantity: { increment: receiveLine.receivedQty }
          }
        });

        if (item.variantId) {
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: {
              stockQty: { increment: receiveLine.receivedQty },
              costPrice: item.unitCost
            }
          });
        }

        await tx.product.update({
          where: { id: item.productId },
          data: { costPrice: item.unitCost }
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: purchase.warehouseId,
            type: "PURCHASE",
            quantity: receiveLine.receivedQty,
            referenceType: "PURCHASE_ORDER",
            referenceId: purchase.id,
            notes: `Received from PO ${purchase.purchaseNumber}`
          }
        });
      }

      const updatedItems = await tx.purchaseItem.findMany({ where: { purchaseId } });
      const allFullyReceived = updatedItems.every(i => Number(i.receivedQty) >= Number(i.quantity));
      const anyReceived = updatedItems.some(i => Number(i.receivedQty) > 0);

      const status = allFullyReceived ? "RECEIVED" : anyReceived ? "PARTIALLY_RECEIVED" : "ORDERED";

      return await tx.purchase.update({
        where: { id: purchaseId },
        data: { status }
      });
    });
  }

  /**
   * Safe Cancel / Delete Purchase:
   * - Unused ORDERED draft (0 receivedQty, 0 paidAmount, no payments/returns) -> hard delete + revert supplier balance.
   * - Finalized purchase with received stock or payments -> mark CANCELLED preserving audit/financial/stock history.
   */
  async cancelOrDeletePurchase(companyId: string, purchaseId: string, reason?: string) {
    return await prisma.$transaction(async tx => {
      const purchase = await tx.purchase.findFirst({
        where: { id: purchaseId, companyId },
        include: { items: true, payments: true, returns: true }
      });

      if (!purchase) {
        throw new AppError(404, "Purchase not found");
      }
      if (purchase.status === "CANCELLED") {
        throw new AppError(400, "Purchase is already cancelled");
      }

      const hasReceivedStock = purchase.items.some(i => Number(i.receivedQty) > 0);
      const hasPayments = Number(purchase.paidAmount) > 0 || purchase.payments.length > 0;
      const hasReturns = purchase.returns.length > 0;

      if (!hasReceivedStock && !hasPayments && !hasReturns && purchase.status === "ORDERED") {
        await tx.supplier.update({
          where: { id: purchase.supplierId },
          data: { currentBalance: { decrement: Number(purchase.totalAmount) } }
        });
        await tx.purchase.delete({ where: { id: purchase.id } });
        return {
          deleted: true,
          cancelled: false,
          purchaseNumber: purchase.purchaseNumber
        };
      }

      const cancelReason = (reason || "Cancelled by administrator").trim();
      const updatedNotes = purchase.notes
        ? `${purchase.notes}\n[CANCELLED]: ${cancelReason}`
        : `[CANCELLED]: ${cancelReason}`;

      const updated = await tx.purchase.update({
        where: { id: purchase.id },
        data: {
          status: "CANCELLED",
          notes: updatedNotes
        }
      });

      return {
        deleted: false,
        cancelled: true,
        purchaseNumber: purchase.purchaseNumber,
        purchase: updated
      };
    });
  }

  /**
   * Batch Import Purchases from CSV/Excel rows.
   * Validates supplier, warehouse, product/variant SKU, and prevents duplicate purchaseNumbers.
   */
  async importPurchases(companyId: string, rows: PurchaseImportRow[]) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new AppError(400, "No rows provided for import");
    }

    const [suppliers, warehouses, products] = await Promise.all([
      prisma.supplier.findMany({ where: { companyId } }),
      prisma.warehouse.findMany({ where: { companyId } }),
      prisma.product.findMany({
        where: { companyId },
        include: { variants: true }
      })
    ]);

    const errors: { row: number; message: string }[] = [];
    let skippedCount = 0;
    let importedCount = 0;

    // Group valid rows by purchaseNumber (or unique key per row if omitted)
    const groups = new Map<
      string,
      {
        purchaseNumber?: string;
        supplierId: string;
        warehouseId: string;
        status: "ORDERED" | "RECEIVED";
        paidAmount: number;
        notes?: string;
        items: {
          productId: string;
          variantId: string | null;
          quantity: number;
          unitCost: number;
          taxAmount: number;
        }[];
        rowNumbers: number[];
      }
    >();

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const rowNum = r.rowNumber || idx + 1;

      const supName = String(r.supplierName || "").trim().toLowerCase();
      const whName = String(r.warehouseName || "").trim().toLowerCase();
      const skuStr = String(r.sku || "").trim().toLowerCase();
      const qty = Number(r.quantity);
      const cost = Number(r.unitCost);
      const tax = Number(r.taxAmount || 0);

      const supplier = suppliers.find(
        s => s.id.toLowerCase() === supName || s.name.trim().toLowerCase() === supName
      );
      if (!supplier) {
        errors.push({ row: rowNum, message: `Supplier "${r.supplierName}" not found` });
        continue;
      }

      const warehouse = warehouses.find(
        w => w.id.toLowerCase() === whName || w.name.trim().toLowerCase() === whName
      );
      if (!warehouse) {
        errors.push({ row: rowNum, message: `Warehouse "${r.warehouseName}" not found` });
        continue;
      }

      let matchedProductId: string | null = null;
      let matchedVariantId: string | null = null;
      for (const p of products) {
        const matchedVar = (p.variants || []).find(
          v => v.sku.trim().toLowerCase() === skuStr
        );
        if (matchedVar) {
          matchedProductId = p.id;
          matchedVariantId = matchedVar.id;
          break;
        }
        if (
          p.sku.trim().toLowerCase() === skuStr ||
          (p.barcode && p.barcode.trim().toLowerCase() === skuStr)
        ) {
          matchedProductId = p.id;
          break;
        }
      }

      if (!matchedProductId) {
        errors.push({ row: rowNum, message: `Product/Variant SKU "${r.sku}" not found` });
        continue;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        errors.push({ row: rowNum, message: `Invalid quantity (${r.quantity})` });
        continue;
      }
      if (!Number.isFinite(cost) || cost < 0) {
        errors.push({ row: rowNum, message: `Invalid unit cost (${r.unitCost})` });
        continue;
      }

      const ref = r.purchaseNumber ? String(r.purchaseNumber).trim() : "";
      const groupKey = ref || `__ROW_${rowNum}`;
      const existingGroup = groups.get(groupKey);
      const itemEntry = {
        productId: matchedProductId,
        variantId: matchedVariantId,
        quantity: qty,
        unitCost: cost,
        taxAmount: Number.isFinite(tax) && tax >= 0 ? tax : 0
      };

      if (existingGroup) {
        if (existingGroup.supplierId !== supplier.id || existingGroup.warehouseId !== warehouse.id) {
          errors.push({
            row: rowNum,
            message: `Reference "${ref}" has conflicting supplier or warehouse across rows`
          });
          continue;
        }
        const dupLine = existingGroup.items.some(
          i => i.productId === itemEntry.productId && i.variantId === itemEntry.variantId
        );
        if (dupLine) {
          errors.push({ row: rowNum, message: `Duplicate SKU "${r.sku}" in reference "${ref}"` });
          continue;
        }
        existingGroup.items.push(itemEntry);
        existingGroup.rowNumbers.push(rowNum);
      } else {
        groups.set(groupKey, {
          purchaseNumber: ref || undefined,
          supplierId: supplier.id,
          warehouseId: warehouse.id,
          status: r.status === "RECEIVED" ? "RECEIVED" : "ORDERED",
          paidAmount: Number.isFinite(Number(r.paidAmount)) && Number(r.paidAmount) >= 0 ? Number(r.paidAmount) : 0,
          notes: r.notes,
          items: [itemEntry],
          rowNumbers: [rowNum]
        });
      }
    }

    for (const grp of groups.values()) {
      try {
        if (grp.purchaseNumber) {
          const dup = await prisma.purchase.findFirst({
            where: { purchaseNumber: grp.purchaseNumber }
          });
          if (dup) {
            skippedCount += grp.rowNumbers.length;
            errors.push({
              row: grp.rowNumbers[0],
              message: `Skipped duplicate purchase reference "${grp.purchaseNumber}"`
            });
            continue;
          }
        }
        await this.createPurchase(companyId, {
          supplierId: grp.supplierId,
          warehouseId: grp.warehouseId,
          purchaseNumber: grp.purchaseNumber,
          status: grp.status,
          paidAmount: grp.paidAmount,
          notes: grp.notes,
          items: grp.items
        });
        importedCount += grp.rowNumbers.length;
      } catch (err: any) {
        errors.push({
          row: grp.rowNumbers[0],
          message: err?.message || "Failed to import purchase"
        });
      }
    }

    return {
      importedCount,
      skippedCount,
      failedCount: rows.length - importedCount - skippedCount,
      errors
    };
  }

  /**
   * Eligible Purchases for Return:
   * Lists company purchases that have received stock and computes alreadyReturnedQty
   * & remainingReturnableQty per item.
   */
  async getEligiblePurchasesForReturn(companyId: string) {
    const purchases = await prisma.purchase.findMany({
      where: {
        companyId,
        status: { in: ["RECEIVED", "PARTIALLY_RECEIVED"] }
      },
      include: {
        supplier: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, sku: true, image: true } },
            variant: { select: { id: true, sku: true, size: true, color: true, stockQty: true } },
            returnItems: {
              include: {
                purchaseReturn: { select: { status: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: "desc" }
    });

    return purchases
      .map(p => {
        const mappedItems = p.items
          .map(i => {
            const receivedQty = Number(i.receivedQty);
            const alreadyReturnedQty = (i.returnItems || [])
              .filter(ri => ri.purchaseReturn?.status !== "CANCELLED")
              .reduce((sum, ri) => sum + Number(ri.quantity), 0);
            const remainingReturnableQty = Math.max(0, round4(receivedQty - alreadyReturnedQty));
            return {
              purchaseItemId: i.id,
              productId: i.productId,
              productName: i.product.name,
              productSku: i.product.sku,
              variantId: i.variantId,
              variantSku: i.variant?.sku || null,
              size: i.variant?.size || null,
              color: i.variant?.color || null,
              purchasedQty: Number(i.quantity),
              receivedQty,
              alreadyReturnedQty,
              remainingReturnableQty,
              unitCost: Number(i.unitCost)
            };
          })
          .filter(i => i.remainingReturnableQty > 0);

        return {
          id: p.id,
          purchaseNumber: p.purchaseNumber,
          supplierId: p.supplierId,
          supplierName: p.supplier.name,
          warehouseId: p.warehouseId,
          warehouseName: p.warehouse.name,
          status: p.status,
          createdAt: p.createdAt.toISOString(),
          items: mappedItems
        };
      })
      .filter(p => p.items.length > 0);
  }

  /**
   * Purchase Returns (returning defective/excess goods to supplier).
   * Validates company ownership, purchase eligibility, remaining returnable qty,
   * warehouse & variant stock, and updates StockBalance + StockMovement + Supplier balance atomically.
   */
  async createPurchaseReturn(companyId: string, input: PurchaseReturnCreateInput) {
    return await prisma.$transaction(async tx => {
      const supplier = await tx.supplier.findFirst({
        where: { id: input.supplierId, companyId }
      });
      if (!supplier) {
        throw new AppError(404, "Selected supplier was not found for your company.");
      }

      const warehouse = await tx.warehouse.findFirst({
        where: { id: input.warehouseId, companyId }
      });
      if (!warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
      }

      let linkedPurchase: any = null;
      if (input.purchaseId) {
        linkedPurchase = await tx.purchase.findFirst({
          where: { id: input.purchaseId, companyId },
          include: {
            items: {
              include: {
                returnItems: {
                  include: { purchaseReturn: { select: { status: true } } }
                }
              }
            }
          }
        });
        if (!linkedPurchase) {
          throw new AppError(404, "Original purchase was not found for your company.");
        }
        if (linkedPurchase.status === "CANCELLED") {
          throw new AppError(400, "Cannot create a return for a cancelled purchase.");
        }
        if (linkedPurchase.supplierId !== input.supplierId) {
          throw new AppError(400, "Selected supplier does not match the original purchase.");
        }
        if (linkedPurchase.warehouseId !== input.warehouseId) {
          throw new AppError(400, "Selected warehouse does not match the original purchase.");
        }
      }

      // Prevent duplicate line items in the same return
      const seenLineKeys = new Set<string>();
      for (const item of input.items) {
        const key = `${item.purchaseItemId || ""}::${item.productId}::${item.variantId || ""}`;
        if (seenLineKeys.has(key)) {
          throw new AppError(400, "Duplicate return line item detected.");
        }
        seenLineKeys.add(key);
      }

      const returnNumber = `PR-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      let refundAmount = 0;

      for (const item of input.items) {
        if (linkedPurchase) {
          const pItem = linkedPurchase.items.find(
            (pi: any) =>
              (item.purchaseItemId && pi.id === item.purchaseItemId) ||
              (!item.purchaseItemId && pi.productId === item.productId && (pi.variantId || null) === (item.variantId || null))
          );
          if (!pItem) {
            throw new AppError(400, "Return item does not belong to the selected original purchase.");
          }
          const receivedQty = Number(pItem.receivedQty);
          const alreadyReturned = (pItem.returnItems || [])
            .filter((ri: any) => ri.purchaseReturn?.status !== "CANCELLED")
            .reduce((sum: number, ri: any) => sum + Number(ri.quantity), 0);
          const remainingEligible = round4(receivedQty - alreadyReturned);
          if (item.quantity > remainingEligible + 0.0001) {
            throw new AppError(
              400,
              `Return quantity (${item.quantity}) exceeds remaining returnable quantity (${remainingEligible}).`
            );
          }
        }

        const balance = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: input.warehouseId
            }
          }
        });
        const physical = balance ? Number(balance.quantity) : 0;
        const reserved = balance ? Number((balance as any).reservedQuantity || 0) : 0;
        const available = Math.max(0, round4(physical - reserved));
        if (available < item.quantity) {
          const product = await tx.product.findUnique({ where: { id: item.productId } });
          throw new AppError(
            400,
            `Cannot return "${product?.name || item.productId}". Available warehouse stock is ${available} (Physical: ${physical}, Reserved for Orders: ${reserved}), return quantity is ${item.quantity}.`
          );
        }

        if (item.variantId) {
          const variant = await tx.productVariant.findFirst({
            where: { id: item.variantId, productId: item.productId }
          });
          if (!variant) {
            throw new AppError(404, "Selected product variant not found.");
          }
          if (Number(variant.stockQty) < item.quantity) {
            throw new AppError(
              400,
              `Insufficient variant stock (${Number(variant.stockQty)}) for return quantity (${item.quantity}).`
            );
          }
        }

        refundAmount = round4(refundAmount + item.quantity * item.unitCost);
      }

      const purchaseReturn = await tx.purchaseReturn.create({
        data: {
          companyId,
          warehouseId: input.warehouseId,
          supplierId: input.supplierId,
          purchaseId: input.purchaseId || null,
          returnNumber,
          refundAmount,
          reason: input.reason,
          status: "COMPLETED"
        }
      });

      for (const item of input.items) {
        const totalAmount = round4(item.quantity * item.unitCost);

        const balRes = await deductAvailableSellableStockTx(
          tx,
          item.productId,
          input.warehouseId,
          item.quantity
        );
        if (!balRes.deducted) {
          throw new AppError(
            400,
            `Cannot return product. Available sellable stock is ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved: ${balRes.reservedQty}), return quantity is ${item.quantity}.`
          );
        }

        if (item.variantId) {
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: { stockQty: { decrement: item.quantity } }
          });
        }

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: input.warehouseId,
            type: "PURCHASE_RETURN",
            quantity: -item.quantity,
            referenceType: "PURCHASE_RETURN",
            referenceId: purchaseReturn.id,
            notes: `Supplier return ${returnNumber}: ${input.reason || "Returned to supplier"}`
          }
        });

        await tx.purchaseReturnItem.create({
          data: {
            purchaseReturnId: purchaseReturn.id,
            purchaseItemId: item.purchaseItemId || null,
            productId: item.productId,
            variantId: item.variantId || null,
            quantity: item.quantity,
            unitCost: item.unitCost,
            totalAmount
          }
        });
      }

      await tx.supplier.update({
        where: { id: input.supplierId },
        data: { currentBalance: { decrement: refundAmount } }
      });

      return purchaseReturn;
    });
  }

  async listPurchaseReturns(
    companyId: string,
    options: {
      status?: string;
      dateFilter?: string;
      sortBy?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(500, Math.max(1, options.limit || 20));
    const dateFilter = options.dateFilter || "all";
    const sortBy = options.sortBy || "newest";
    const search = (options.search || "").trim().toLowerCase();

    const where: any = { companyId };
    if (options.status && options.status !== "ALL") {
      where.status = options.status;
    }
    if (dateFilter === "last7days" || dateFilter === "lastMonth") {
      const daysBack = dateFilter === "last7days" ? 6 : 29;
      const todayKarachiStr = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Karachi"
      }).format(new Date());
      const startDate = new Date(`${todayKarachiStr}T00:00:00+05:00`);
      startDate.setDate(startDate.getDate() - daysBack);
      where.createdAt = { gte: startDate };
    }

    const returns = await prisma.purchaseReturn.findMany({
      where,
      include: {
        supplier: true,
        warehouse: true,
        purchase: { select: { id: true, purchaseNumber: true } },
        items: {
          include: { product: true, variant: true }
        }
      },
      orderBy: { createdAt: sortBy === "asc" ? "asc" : "desc" }
    });

    let mapped = returns.map(r => {
      const totalQty = r.items.reduce((sum, i) => sum + Number(i.quantity), 0);
      const productSummary = r.items
        .map(i => {
          const vLabel = [i.variant?.size, i.variant?.color].filter(Boolean).join("/");
          return vLabel ? `${i.product.name} (${vLabel})` : i.product.name;
        })
        .join(", ");
      const firstImage = r.items[0]?.product?.image || null;
      return {
        id: r.id,
        returnNumber: r.returnNumber,
        purchaseId: r.purchaseId,
        purchaseNumber: r.purchase?.purchaseNumber || null,
        supplierId: r.supplierId,
        supplierName: r.supplier.name,
        warehouseId: r.warehouseId,
        warehouseName: r.warehouse.name,
        refundAmount: Number(r.refundAmount),
        reason: r.reason,
        status: r.status,
        paymentStatus: r.status === "CANCELLED" ? "Cancelled" : "Credited",
        image: firstImage,
        totalQty,
        productSummary,
        itemCount: r.items.length,
        items: r.items.map(i => ({
          id: i.id,
          productId: i.productId,
          productName: i.product.name,
          productSku: i.product.sku,
          variantId: i.variantId,
          variantSku: i.variant?.sku,
          size: i.variant?.size,
          color: i.variant?.color,
          quantity: Number(i.quantity),
          unitCost: Number(i.unitCost),
          totalAmount: Number(i.totalAmount)
        })),
        createdAt: r.createdAt.toISOString()
      };
    });

    if (search) {
      mapped = mapped.filter(
        r =>
          r.returnNumber.toLowerCase().includes(search) ||
          (r.purchaseNumber || "").toLowerCase().includes(search) ||
          r.supplierName.toLowerCase().includes(search) ||
          r.productSummary.toLowerCase().includes(search) ||
          r.items.some(
            i =>
              i.productSku.toLowerCase().includes(search) ||
              (i.variantSku || "").toLowerCase().includes(search)
          )
      );
    }

    const total = mapped.length;
    const skip = (page - 1) * limit;
    const items = mapped.slice(skip, skip + limit);

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  async getPurchaseReturnById(companyId: string, id: string) {
    const r = await prisma.purchaseReturn.findFirst({
      where: { id, companyId },
      include: {
        supplier: true,
        warehouse: true,
        purchase: { select: { id: true, purchaseNumber: true } },
        items: {
          include: { product: true, variant: true }
        }
      }
    });
    if (!r) return null;
    return {
      id: r.id,
      returnNumber: r.returnNumber,
      purchaseId: r.purchaseId,
      purchaseNumber: r.purchase?.purchaseNumber || null,
      supplierId: r.supplierId,
      supplierName: r.supplier.name,
      warehouseId: r.warehouseId,
      warehouseName: r.warehouse.name,
      refundAmount: Number(r.refundAmount),
      reason: r.reason,
      status: r.status,
      paymentStatus: r.status === "CANCELLED" ? "Cancelled" : "Credited",
      items: r.items.map(i => ({
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        productSku: i.product.sku,
        variantId: i.variantId,
        variantSku: i.variant?.sku,
        size: i.variant?.size,
        color: i.variant?.color,
        quantity: Number(i.quantity),
        unitCost: Number(i.unitCost),
        totalAmount: Number(i.totalAmount)
      })),
      createdAt: r.createdAt.toISOString()
    };
  }

  /**
   * Safe Cancel Purchase Return:
   * Never hard-deletes completed returns with stock/ledger movements; marks CANCELLED
   * preserving audit history without silently altering stock or closed cash registers.
   */
  async cancelPurchaseReturn(companyId: string, id: string, reason?: string) {
    return await prisma.$transaction(async tx => {
      const existing = await tx.purchaseReturn.findFirst({
        where: { id, companyId },
        include: { items: true }
      });
      if (!existing) {
        throw new AppError(404, "Purchase return not found");
      }
      if (existing.status === "CANCELLED") {
        throw new AppError(400, "Purchase return is already cancelled");
      }

      if (existing.items.length === 0 && Number(existing.refundAmount) === 0) {
        await tx.purchaseReturn.delete({ where: { id: existing.id } });
        return { deleted: true, cancelled: false, returnNumber: existing.returnNumber };
      }

      const cancelReason = (reason || "Cancelled by administrator").trim();
      const updatedReason = existing.reason
        ? `${existing.reason}\n[CANCELLED]: ${cancelReason}`
        : `[CANCELLED]: ${cancelReason}`;

      const updated = await tx.purchaseReturn.update({
        where: { id: existing.id },
        data: { status: "CANCELLED", reason: updatedReason }
      });

      return {
        deleted: false,
        cancelled: true,
        returnNumber: existing.returnNumber,
        purchaseReturn: updated
      };
    });
  }

  /**
   * Supplier Payments (validates company ownership, prevents overpayment, does not alter stock)
   */
  async recordSupplierPayment(companyId: string, input: SupplierPaymentCreateInput) {
    return await prisma.$transaction(async tx => {
      const supplier = await tx.supplier.findFirst({
        where: { id: input.supplierId, companyId }
      });
      if (!supplier) {
        throw new AppError(404, "Supplier not found for your company");
      }

      if (input.purchaseId) {
        const purchase = await tx.purchase.findFirst({
          where: { id: input.purchaseId, companyId }
        });
        if (!purchase) {
          throw new AppError(404, "Purchase not found for your company");
        }
        if (purchase.supplierId !== input.supplierId) {
          throw new AppError(400, "Purchase does not belong to the selected supplier");
        }
        if (purchase.status === "CANCELLED") {
          throw new AppError(400, "Cannot record payment for a cancelled purchase");
        }
        const dueAmount = round2(Number(purchase.totalAmount) - Number(purchase.paidAmount));
        if (dueAmount <= 0) {
          throw new AppError(400, "Purchase is already fully paid");
        }
        if (input.amount > dueAmount + 0.01) {
          throw new AppError(
            400,
            `Payment amount (Rs ${input.amount}) exceeds outstanding due balance (Rs ${dueAmount})`
          );
        }

        const newPaid = Math.min(Number(purchase.totalAmount), round4(Number(purchase.paidAmount) + input.amount));
        const paymentStatus = newPaid >= Number(purchase.totalAmount) - 0.005 ? "PAID" : "PARTIAL";
        await tx.purchase.update({
          where: { id: input.purchaseId },
          data: { paidAmount: newPaid, paymentStatus }
        });
      }

      const paymentNumber = `SP-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;

      const payment = await tx.supplierPayment.create({
        data: {
          companyId,
          supplierId: input.supplierId,
          purchaseId: input.purchaseId || null,
          paymentNumber,
          amount: input.amount,
          paymentMethod: input.paymentMethod,
          referenceNumber: input.referenceNumber,
          notes: input.notes
        }
      });

      await tx.supplier.update({
        where: { id: input.supplierId },
        data: { currentBalance: { decrement: input.amount } }
      });

      return payment;
    });
  }
}

export const purchaseService = new PurchaseService();
