import { prisma } from "@dreamspos/database";
import { StockAdjustmentCreateInput, StockTransferCreateInput } from "@dreamspos/shared";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { parseKarachiDateRange } from "../finance/finance.service";
import {
  deductAvailableSellableStockTx,
  isMultiBranchInventoryActor,
  isMultiBranchRole,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../../utils/branchScope";
import { settingsService } from "../settings/settings.service";
import {
  getStockTransferPricingLabel,
  resolveTransferItemsPricing,
} from "../../utils/stockTransferPricing";

export class InventoryService {
  /**
   * Create Stock Adjustment (Addition, Subtraction, Physical Count variance, Damaged)
   * Enforces strict transactional integrity and prevents negative stock.
   */
  async createAdjustment(companyId: string, input: StockAdjustmentCreateInput, userId?: string) {
    return await prisma.$transaction(async tx => {
      // Verify warehouse belongs to this company
      const warehouse = await tx.warehouse.findFirst({
        where: { id: input.warehouseId, companyId }
      });
      if (!warehouse) {
        throw new AppError(404, "Selected warehouse not found for your company.");
      }

      const adjustmentNumber = `ADJ-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      let totalAmount = 0;

      // 1. Create StockAdjustment header
      const adjustment = await tx.stockAdjustment.create({
        data: {
          companyId,
          warehouseId: input.warehouseId,
          adjustmentNumber,
          referenceNo: input.referenceNo || null,
          type: input.type,
          reason: input.reason || null,
          totalAmount: 0,
          status: "COMPLETED"
        }
      });

      // 2. Process each item atomically
      for (const item of input.items) {
        const product = await tx.product.findFirst({
          where: { id: item.productId, companyId }
        });
        if (!product) {
          throw new AppError(404, `Product not found for your company: ${item.productId}`);
        }

        const unitCost = item.unitCost !== undefined ? item.unitCost : Number(product.costPrice);
        const lineTotal = item.quantity * unitCost;
        totalAmount += lineTotal;

        // Verify warehouse balance
        const balance = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: input.warehouseId
            }
          }
        });

        const currentBalanceQty = balance ? Number(balance.quantity) : 0;

        // If subtracting, strictly prevent negative or reserved stock infringement
        if (item.type === "SUBTRACT") {
          if (item.variantId) {
            const variant = await tx.productVariant.findFirst({
              where: { id: item.variantId, productId: item.productId }
            });
            if (!variant) throw new AppError(404, `Variant not found for product "${product.name}".`);
            if (Number(variant.stockQty) < item.quantity) {
              throw new AppError(
                400,
                `Insufficient stock for variant "${variant.sku}" (${variant.color} - ${variant.size}). Available stock is ${Number(variant.stockQty)}, requested adjustment is -${item.quantity}.`
              );
            }

            // Deduct variant stock
            await tx.productVariant.update({
              where: { id: item.variantId },
              data: { stockQty: { decrement: item.quantity } }
            });
          }

          // Deduct available warehouse sellable stock (physical - reserved)
          const balRes = await deductAvailableSellableStockTx(
            tx,
            item.productId,
            input.warehouseId,
            item.quantity
          );
          if (!balRes.deducted) {
            throw new AppError(
              400,
              `Insufficient stock for "${product.name}". Available sellable stock is ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), requested adjustment is -${item.quantity}. Negative or reserved stock infringement is disallowed.`
            );
          }

          // Log movement
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: input.warehouseId,
              type: "ADJUSTMENT_SUB",
              quantity: -item.quantity,
              referenceType: "STOCK_ADJUSTMENT",
              referenceId: adjustment.id,
              notes: `${input.type}: ${input.reason || "Manual deduction"}`
            }
          });
        } else {
          // ADDITION
          if (item.variantId) {
            const variant = await tx.productVariant.findFirst({
              where: { id: item.variantId, productId: item.productId }
            });
            if (!variant) throw new AppError(404, `Variant not found for product "${product.name}".`);

            await tx.productVariant.update({
              where: { id: item.variantId },
              data: { stockQty: { increment: item.quantity } }
            });
          }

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

          // Log movement
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: input.warehouseId,
              type: "ADJUSTMENT_ADD",
              quantity: item.quantity,
              referenceType: "STOCK_ADJUSTMENT",
              referenceId: adjustment.id,
              notes: `${input.type}: ${input.reason || "Manual addition"}`
            }
          });
        }

        // Record adjustment line
        await tx.stockAdjustmentItem.create({
          data: {
            adjustmentId: adjustment.id,
            productId: item.productId,
            variantId: item.variantId || null,
            type: item.type,
            quantity: item.quantity,
            unitCost,
            subtotal: lineTotal
          }
        });
      }

      // 3. Record audit trail with authenticated user identity
      if (userId && tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: "STOCK_ADJUSTMENT_CREATED",
            entityType: "STOCK_ADJUSTMENT",
            entityId: adjustment.id,
            newValues: JSON.stringify({
              adjustmentNumber,
              warehouseId: input.warehouseId,
              type: input.type,
              reason: input.reason || null,
              itemCount: input.items.length
            })
          }
        });
      }

      // 4. Update adjustment total
      return await tx.stockAdjustment.update({
        where: { id: adjustment.id },
        data: { totalAmount },
        include: {
          items: {
            include: {
              product: true,
              variant: true
            }
          },
          warehouse: true
        }
      });
    });
  }

  /**
   * Safe Audit-Preserving Stock Adjustment Reversal.
   * Preserves original record, prevents double reversal, prevents negative stock,
   * and writes compensating stock movements in a single transaction.
   */
  async reverseAdjustment(companyId: string, adjustmentId: string, reason: string, userId?: string) {
    return await prisma.$transaction(async tx => {
      const original = await tx.stockAdjustment.findFirst({
        where: { id: adjustmentId, companyId },
        include: {
          warehouse: true,
          items: {
            include: { product: true, variant: true }
          }
        }
      });

      if (!original) {
        throw new AppError(404, "Stock adjustment not found for your company.");
      }

      if (original.status === "REVERSED") {
        throw new AppError(409, "This stock adjustment has already been reversed.");
      }

      if (original.type === "REVERSAL") {
        throw new AppError(409, "A reversal adjustment cannot be reversed again.");
      }

      // Atomically claim the original adjustment so concurrent requests cannot double-reverse
      const claimed = await tx.stockAdjustment.updateMany({
        where: { id: original.id, companyId, status: { not: "REVERSED" } },
        data: { status: "REVERSED" }
      });
      if (claimed.count === 0) {
        throw new AppError(409, "This stock adjustment has already been reversed.");
      }

      const reversalNumber = `REV-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      const reversalHeader = await tx.stockAdjustment.create({
        data: {
          companyId,
          warehouseId: original.warehouseId,
          adjustmentNumber: reversalNumber,
          referenceNo: original.adjustmentNumber,
          type: "REVERSAL",
          reason: `Reversal of ${original.adjustmentNumber}: ${reason}`,
          totalAmount: original.totalAmount,
          status: "COMPLETED"
        }
      });

      for (const item of original.items) {
        const qty = Number(item.quantity);
        const reverseType = item.type === "ADD" ? "SUBTRACT" : "ADD";

        if (reverseType === "SUBTRACT") {
          const balance = await tx.stockBalance.findUnique({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: original.warehouseId
              }
            }
          });
          const currentBalanceQty = balance ? Number(balance.quantity) : 0;

          if (item.variantId) {
            const variant = await tx.productVariant.findUnique({ where: { id: item.variantId } });
            if (variant && Number(variant.stockQty) < qty) {
              throw new AppError(
                409,
                `Cannot reverse "${original.adjustmentNumber}" because variant "${variant.sku}" only has ${Number(variant.stockQty)} in stock.`
              );
            }
            if (variant) {
              await tx.productVariant.update({
                where: { id: item.variantId },
                data: { stockQty: { decrement: qty } }
              });
            }
          }

          const balRes = await deductAvailableSellableStockTx(
            tx,
            item.productId,
            original.warehouseId,
            qty
          );
          if (!balRes.deducted) {
            throw new AppError(
              409,
              `Cannot reverse "${original.adjustmentNumber}" because reversing +${qty} for "${item.product.name}" would breach available sellable stock (Available: ${balRes.availableQty}, Physical: ${balRes.physicalQty}, Reserved: ${balRes.reservedQty}).`
            );
          }

          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: original.warehouseId,
              type: "ADJUSTMENT_REVERSAL",
              quantity: -qty,
              referenceType: "STOCK_ADJUSTMENT",
              referenceId: reversalHeader.id,
              notes: `Reversal of ${original.adjustmentNumber}: ${reason}`
            }
          });
        } else {
          if (item.variantId) {
            await tx.productVariant.update({
              where: { id: item.variantId },
              data: { stockQty: { increment: qty } }
            });
          }

          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: original.warehouseId
              }
            },
            create: {
              productId: item.productId,
              warehouseId: original.warehouseId,
              quantity: qty
            },
            update: {
              quantity: { increment: qty }
            }
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: original.warehouseId,
              type: "ADJUSTMENT_REVERSAL",
              quantity: qty,
              referenceType: "STOCK_ADJUSTMENT",
              referenceId: reversalHeader.id,
              notes: `Reversal of ${original.adjustmentNumber}: ${reason}`
            }
          });
        }

        await tx.stockAdjustmentItem.create({
          data: {
            adjustmentId: reversalHeader.id,
            productId: item.productId,
            variantId: item.variantId || null,
            type: reverseType,
            quantity: qty,
            unitCost: Number(item.unitCost),
            subtotal: Number(item.subtotal)
          }
        });
      }

      if (userId && tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: "STOCK_ADJUSTMENT_REVERSED",
            entityType: "STOCK_ADJUSTMENT",
            entityId: reversalHeader.id,
            newValues: JSON.stringify({
              originalId: original.id,
              originalNumber: original.adjustmentNumber,
              reversalNumber,
              reason
            })
          }
        });
      }

      return reversalHeader;
    });
  }

  /**
   * List adjustments with real warehouse, product, variant, and AuditLog creator data.
   */
  async listAdjustments(
    companyId: string,
    options: { warehouseId?: string; type?: string; search?: string; page?: number; limit?: number }
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(200, Math.max(1, options.limit || 50));
    const skip = (page - 1) * limit;

    const where: any = { companyId };
    if (options.warehouseId) where.warehouseId = options.warehouseId;
    if (options.type) where.type = options.type;
    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      where.OR = [
        { adjustmentNumber: { contains: q } },
        { referenceNo: { contains: q } },
        { reason: { contains: q } },
        { warehouse: { name: { contains: q } } },
        { items: { some: { product: { name: { contains: q } } } } },
        { items: { some: { product: { sku: { contains: q } } } } }
      ];
    }

    const [adjustments, total] = await Promise.all([
      prisma.stockAdjustment.findMany({
        where,
        skip,
        take: limit,
        include: {
          warehouse: true,
          items: {
            include: { product: true, variant: true }
          }
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.stockAdjustment.count({ where })
    ]);

    // Resolve actual creator user from AuditLog where recorded (never fabricates a name)
    const creatorMap = new Map<string, { id: string; name: string; avatar: string | null }>();
    const adjIds = adjustments.map(a => a.id);
    if (adjIds.length > 0 && prisma.auditLog?.findMany) {
      try {
        const logs = await prisma.auditLog.findMany({
          where: {
            entityType: "STOCK_ADJUSTMENT",
            entityId: { in: adjIds }
          },
          include: {
            user: {
              select: { id: true, name: true, email: true, avatar: true }
            }
          },
          orderBy: { createdAt: "asc" }
        });
        for (const log of logs) {
          if (log.entityId && log.user && !creatorMap.has(log.entityId)) {
            creatorMap.set(log.entityId, {
              id: log.user.id,
              name: log.user.name || log.user.email,
              avatar: log.user.avatar || null
            });
          }
        }
      } catch {
        // Non-fatal if audit log lookup fails
      }
    }

    return {
      items: adjustments.map(a => {
        const creator = creatorMap.get(a.id) || null;
        return {
          id: a.id,
          adjustmentNumber: a.adjustmentNumber,
          referenceNo: a.referenceNo,
          warehouseId: a.warehouseId,
          warehouseName: a.warehouse.name,
          type: a.type,
          reason: a.reason,
          totalAmount: Number(a.totalAmount),
          status: a.status,
          itemCount: a.items.length,
          createdBy: creator,
          items: a.items.map(i => ({
            id: i.id,
            productId: i.productId,
            productName: i.product.name,
            productSku: i.product.sku,
            productImage: i.product.image,
            variantId: i.variantId,
            variantSku: i.variant?.sku || null,
            size: i.variant?.size || null,
            color: i.variant?.color || null,
            type: i.type,
            quantity: Number(i.quantity),
            unitCost: Number(i.unitCost),
            subtotal: Number(i.subtotal)
          })),
          createdAt: a.createdAt.toISOString()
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
   * Warehouse / Store Stock Transfer
   * Enforces company isolation, concurrency-safe atomic stock deduction, and preserves total company stock.
   */
  async createTransfer(
    companyId: string,
    input: StockTransferCreateInput & { transferNumber?: string },
    userId?: string
  ) {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new AppError(400, "Source and destination warehouses cannot be the same.");
    }

    // Prevent duplicate product+variant lines in a single transfer
    const seenKeys = new Set<string>();
    for (const item of input.items) {
      const k = `${item.productId}::${item.variantId || ""}`;
      if (seenKeys.has(k)) {
        throw new AppError(400, "Duplicate product/variant line items are not allowed in the same transfer.");
      }
      seenKeys.add(k);
    }

    return await prisma.$transaction(async tx => {
      const [fromWh, toWh] = await Promise.all([
        tx.warehouse.findFirst({ where: { id: input.fromWarehouseId, companyId } }),
        tx.warehouse.findFirst({
          where: { id: input.toWarehouseId, companyId },
          include: { store: { select: { id: true, name: true, isActive: true } } }
        })
      ]);

      if (!fromWh) {
        throw new AppError(404, "Source warehouse not found for your company.");
      }
      if (!toWh) {
        throw new AppError(404, "Destination warehouse not found for your company.");
      }
      if ((toWh as any).isActive === false || (toWh as any).store?.isActive === false) {
        throw new AppError(
          403,
          "Cannot transfer or allocate stock into an inactive store/branch or warehouse."
        );
      }

      const pricingConfig = await settingsService.getStockTransferPricingConfig(companyId);

      // Preload all products for authoritative pricing resolution & validation before stock movement
      const products = await tx.product.findMany({
        where: { id: { in: input.items.map(i => i.productId) }, companyId }
      });
      const prodMap = new Map(products.map(p => [p.id, p]));
      for (const item of input.items) {
        if (!prodMap.has(item.productId)) {
          throw new AppError(404, `Product not found for your company: ${item.productId}`);
        }
      }

      // Resolve authoritative unit prices & validate missing configured prices before creating transfer
      const pricingResolution = resolveTransferItemsPricing(pricingConfig, prodMap, input.items);

      const transferNumber =
        input.transferNumber && input.transferNumber.trim()
          ? input.transferNumber.trim()
          : `TRF-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;

      // Create transfer header
      const transfer = await tx.stockTransfer.create({
        data: {
          companyId,
          fromWarehouseId: input.fromWarehouseId,
          toWarehouseId: input.toWarehouseId,
          transferNumber,
          shippingCharge: input.shippingCharge || 0,
          pricingBasis: pricingResolution.pricingBasis,
          notes: input.notes || null,
          status: "COMPLETED"
        }
      });

      // Transfer each item with concurrency-safe atomic conditional deduction
      for (const item of input.items) {
        const product = prodMap.get(item.productId)!;

        if (item.variantId) {
          const variant = await tx.productVariant.findFirst({
            where: { id: item.variantId, productId: item.productId }
          });
          if (!variant) {
            throw new AppError(404, `Variant not found for product "${product.name}".`);
          }
        }

        const resolvedPricing = pricingResolution.resolvedByProductId.get(item.productId)!;
        const unitCost = resolvedPricing.unitCost;
        const rawUnitPrice = resolvedPricing.unitPrice;
        const appliedPricingCategory = resolvedPricing.appliedPricingCategory;
        if (rawUnitPrice !== null && (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0)) {
          throw new AppError(400, "Transfer item price must be a valid non-negative number.");
        }
        const subtotal = resolvedPricing.subtotal;

        // Atomic concurrency-safe deduction from source warehouse (protects reserved stock & prevents negative stock)
        const balRes = await deductAvailableSellableStockTx(
          tx,
          item.productId,
          input.fromWarehouseId,
          item.quantity
        );
        if (!balRes.deducted) {
          throw new AppError(
            400,
            `Insufficient stock to transfer "${product.name}". Source warehouse "${fromWh.name}" has ${balRes.availableQty} available (Physical: ${balRes.physicalQty}, Reserved: ${balRes.reservedQty}), requested transfer is ${item.quantity}.`
          );
        }
        const balance = { quantity: balRes.physicalQty };

        // Add exact same quantity to destination warehouse (company-wide total remains unchanged)
        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: input.toWarehouseId
            }
          },
          create: {
            productId: item.productId,
            warehouseId: input.toWarehouseId,
            quantity: item.quantity
          },
          update: {
            quantity: { increment: item.quantity }
          }
        });

        // Log TRANSFER_OUT and TRANSFER_IN
        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: input.fromWarehouseId,
            type: "TRANSFER_OUT",
            quantity: -item.quantity,
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.id,
            notes: `Transfer ${transferNumber} to ${toWh.name}`
          }
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: input.toWarehouseId,
            type: "TRANSFER_IN",
            quantity: item.quantity,
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.id,
            notes: `Transfer ${transferNumber} from ${fromWh.name}`
          }
        });

        await tx.stockTransferItem.create({
          data: {
            transferId: transfer.id,
            productId: item.productId,
            variantId: item.variantId || null,
            quantity: item.quantity,
            unitCost,
            unitPrice: rawUnitPrice,
            appliedPricingCategory,
            subtotal
          }
        });
      }

      if (userId && tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: "STOCK_TRANSFER_CREATED",
            entityType: "STOCK_TRANSFER",
            entityId: transfer.id,
            newValues: JSON.stringify({
              transferNumber,
              fromWarehouseId: input.fromWarehouseId,
              toWarehouseId: input.toWarehouseId,
              itemCount: input.items.length
            })
          }
        });
      }

      return transfer;
    });
  }

  /**
   * Safe Cancel (for PENDING) or Audit-Preserving Reverse (for COMPLETED) Stock Transfer.
   * Never hard-deletes historical transfer records.
   */
  async reverseTransfer(companyId: string, transferId: string, reason: string, userId?: string) {
    return await prisma.$transaction(async tx => {
      const original = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { product: true, variant: true } }
        }
      });

      if (!original) {
        throw new AppError(404, "Stock transfer not found for your company.");
      }

      if (original.status === "REVERSED" || original.status === "CANCELLED") {
        throw new AppError(409, `This stock transfer is already ${original.status.toLowerCase()}.`);
      }

      if (original.transferNumber.startsWith("REV-TRF-")) {
        throw new AppError(409, "A reversal transfer cannot be reversed again.");
      }

      // Pending transfer: cancel without moving stock
      if (original.status === "PENDING") {
        const cancelled = await tx.stockTransfer.updateMany({
          where: { id: original.id, companyId, status: "PENDING" },
          data: { status: "CANCELLED", notes: `${original.notes ? original.notes + " | " : ""}Cancelled: ${reason}` }
        });
        if (cancelled.count === 0) {
          throw new AppError(409, "Transfer status changed concurrently; please refresh.");
        }
        if (userId && tx.auditLog?.create) {
          await tx.auditLog.create({
            data: {
              userId,
              action: "STOCK_TRANSFER_CANCELLED",
              entityType: "STOCK_TRANSFER",
              entityId: original.id,
              newValues: JSON.stringify({ transferNumber: original.transferNumber, reason })
            }
          });
        }
        return {
          message: `Pending transfer "${original.transferNumber}" cancelled safely.`,
          record: { id: original.id, status: "CANCELLED" }
        };
      }

      // Completed transfer: atomically claim REVERSED and move stock back from toWarehouse -> fromWarehouse
      const claimed = await tx.stockTransfer.updateMany({
        where: { id: original.id, companyId, status: "COMPLETED" },
        data: { status: "REVERSED" }
      });
      if (claimed.count === 0) {
        throw new AppError(409, "This stock transfer has already been reversed.");
      }

      const reversalNumber = `REV-TRF-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      const reversalHeader = await tx.stockTransfer.create({
        data: {
          companyId,
          fromWarehouseId: original.toWarehouseId,
          toWarehouseId: original.fromWarehouseId,
          transferNumber: reversalNumber,
          shippingCharge: 0,
          notes: `Reversal of ${original.transferNumber}: ${reason}`,
          status: "COMPLETED"
        }
      });

      for (const item of original.items) {
        const qty = Number(item.quantity);

        // Atomic check & deduction from destination warehouse (protects reserved stock)
        const balRes = await deductAvailableSellableStockTx(
          tx,
          item.productId,
          original.toWarehouseId,
          qty
        );
        if (!balRes.deducted) {
          throw new AppError(
            409,
            `Cannot reverse "${original.transferNumber}" because destination warehouse "${original.toWarehouse.name}" only has ${balRes.availableQty} available sellable stock of "${item.product.name}" (Physical: ${balRes.physicalQty}, Reserved: ${balRes.reservedQty}, required: ${qty}).`
          );
        }

        // Restore stock to original source warehouse
        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: original.fromWarehouseId
            }
          },
          create: {
            productId: item.productId,
            warehouseId: original.fromWarehouseId,
            quantity: qty
          },
          update: {
            quantity: { increment: qty }
          }
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: original.toWarehouseId,
            type: "TRANSFER_REVERSAL_OUT",
            quantity: -qty,
            referenceType: "STOCK_TRANSFER",
            referenceId: reversalHeader.id,
            notes: `Reversal of ${original.transferNumber}: ${reason}`
          }
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: original.fromWarehouseId,
            type: "TRANSFER_REVERSAL_IN",
            quantity: qty,
            referenceType: "STOCK_TRANSFER",
            referenceId: reversalHeader.id,
            notes: `Reversal of ${original.transferNumber}: ${reason}`
          }
        });

        await tx.stockTransferItem.create({
          data: {
            transferId: reversalHeader.id,
            productId: item.productId,
            variantId: item.variantId || null,
            quantity: qty,
            unitCost: Number(item.unitCost),
            unitPrice:
              item.unitPrice !== null && item.unitPrice !== undefined
                ? Number(item.unitPrice)
                : null,
            subtotal: Number(item.subtotal)
          }
        });
      }

      if (userId && tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: "STOCK_TRANSFER_REVERSED",
            entityType: "STOCK_TRANSFER",
            entityId: reversalHeader.id,
            newValues: JSON.stringify({
              originalId: original.id,
              originalNumber: original.transferNumber,
              reversalNumber,
              reason
            })
          }
        });
      }

      return {
        message: `Transfer "${original.transferNumber}" reversed safely (${reversalNumber}).`,
        record: reversalHeader
      };
    });
  }

  /**
   * Bulk Import Transfers from validated CSV/Excel rows.
   * Groups rows by transferReference (or processes per-row), prevents duplicate transferReference re-imports,
   * validates warehouses/products/variants for companyId, and executes each transfer atomically.
   */
  async importTransfers(
    companyId: string,
    rows: Array<{
      transferReference?: string;
      fromWarehouseCode: string;
      toWarehouseCode: string;
      productSku: string;
      variantSku?: string;
      quantity: number;
      notes?: string;
    }>,
    userId?: string
  ) {
    const [warehouses, products] = await Promise.all([
      prisma.warehouse.findMany({ where: { companyId } }),
      prisma.product.findMany({
        where: { companyId, isActive: true },
        include: { variants: { where: { isActive: true } } }
      })
    ]);

    const whByCode = new Map<string, (typeof warehouses)[number]>();
    for (const w of warehouses) {
      whByCode.set(w.code.toLowerCase(), w);
      whByCode.set(w.name.toLowerCase(), w);
    }
    const prodBySku = new Map<string, (typeof products)[number]>();
    for (const p of products) {
      prodBySku.set(p.sku.toLowerCase(), p);
    }

    // Group rows by transferReference if provided, else each row is its own transfer
    const groups = new Map<string, typeof rows>();
    rows.forEach((row, idx) => {
      const ref = row.transferReference?.trim();
      const key = ref ? `REF::${ref}` : `ROW::${idx}`;
      const existing = groups.get(key) || [];
      existing.push(row);
      groups.set(key, existing);
    });

    let imported = 0;
    let skipped = 0;
    let failed = 0;
    const results: Array<{ reference: string; status: "IMPORTED" | "SKIPPED" | "FAILED"; message: string }> = [];

    for (const [groupKey, groupRows] of groups.entries()) {
      const explicitRef = groupKey.startsWith("REF::") ? groupKey.slice(5) : undefined;
      const label = explicitRef || `Row ${Number(groupKey.slice(5)) + 1}`;

      try {
        if (explicitRef) {
          const dup = await prisma.stockTransfer.findUnique({
            where: { transferNumber: explicitRef },
            select: { id: true }
          });
          if (dup) {
            skipped += 1;
            results.push({
              reference: label,
              status: "SKIPPED",
              message: `Transfer reference "${explicitRef}" already exists (skipped to prevent duplicate stock movement).`
            });
            continue;
          }
        }

        const first = groupRows[0];
        const fromWh = whByCode.get(String(first.fromWarehouseCode || "").trim().toLowerCase());
        const toWh = whByCode.get(String(first.toWarehouseCode || "").trim().toLowerCase());
        if (!fromWh) throw new AppError(400, `Unknown source warehouse code: "${first.fromWarehouseCode}".`);
        if (!toWh) throw new AppError(400, `Unknown destination warehouse code: "${first.toWarehouseCode}".`);
        if (fromWh.id === toWh.id) throw new AppError(400, "Source and destination warehouses cannot be the same.");

        const items = groupRows.map((r) => {
          const prod = prodBySku.get(String(r.productSku || "").trim().toLowerCase());
          if (!prod) throw new AppError(400, `Unknown product SKU: "${r.productSku}".`);
          const qty = Number(r.quantity);
          if (!Number.isFinite(qty) || qty <= 0) {
            throw new AppError(400, `Invalid quantity (${r.quantity}) for SKU "${r.productSku}".`);
          }
          let variantId: string | undefined;
          if (r.variantSku && String(r.variantSku).trim()) {
            const v = prod.variants.find(
              (vr) => vr.sku.toLowerCase() === String(r.variantSku).trim().toLowerCase()
            );
            if (!v) {
              throw new AppError(400, `Unknown variant SKU "${r.variantSku}" for product "${prod.sku}".`);
            }
            variantId = v.id;
          }
          return {
            productId: prod.id,
            variantId,
            quantity: qty,
            unitCost: Number(prod.costPrice || 0)
          };
        });

        await this.createTransfer(
          companyId,
          {
            fromWarehouseId: fromWh.id,
            toWarehouseId: toWh.id,
            shippingCharge: 0,
            notes: first.notes || "Imported stock transfer",
            transferNumber: explicitRef,
            items
          },
          userId
        );

        imported += 1;
        results.push({
          reference: label,
          status: "IMPORTED",
          message: `Transferred ${items.reduce((s, i) => s + i.quantity, 0)} unit(s) from ${fromWh.name} to ${toWh.name}.`
        });
      } catch (err: any) {
        failed += 1;
        results.push({
          reference: label,
          status: "FAILED",
          message: err?.message || "Failed to import transfer."
        });
      }
    }

    const pricingConfig = await settingsService.getStockTransferPricingConfig(companyId);

    return {
      imported,
      skipped,
      failed,
      results,
      pricingControl: {
        enabled: pricingConfig.enabled,
        defaultPricingCategory: pricingConfig.defaultPricingCategory,
        pricingBasisLabel: pricingConfig.enabled
          ? getStockTransferPricingLabel(pricingConfig.defaultPricingCategory)
          : null,
      },
    };
  }

  /**
   * List transfers with real warehouses, total quantities, line items, and AuditLog creator.
   */
  async listTransfers(
    companyId: string,
    options: {
      fromWarehouseId?: string;
      toWarehouseId?: string;
      fromStoreId?: string;
      toStoreId?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
      sortBy?: string;
      exportAll?: boolean;
      page?: number;
      limit?: number;
    },
    actor?: { id?: string; role?: string; storeId?: string | null; branchScope?: string | null }
  ) {
    const page = options.exportAll ? 1 : Math.max(1, options.page || 1);
    const maxLimit = options.exportAll ? 5000 : 500;
    const limit = Math.min(maxLimit, Math.max(1, options.exportAll ? 5000 : options.limit || 50));
    const skip = (page - 1) * limit;

    const dateRange = parseKarachiDateRange(options.fromDate, options.toDate);
    const where: any = { companyId };
    const andClauses: any[] = [];

    if (options.fromWarehouseId) where.fromWarehouseId = options.fromWarehouseId;
    if (options.toWarehouseId) where.toWarehouseId = options.toWarehouseId;
    if (options.fromStoreId) andClauses.push({ fromWarehouse: { storeId: options.fromStoreId } });
    if (options.toStoreId) andClauses.push({ toWarehouse: { storeId: options.toStoreId } });

    // Filter by effective transfer timestamp displayed in Date & Time column (Asia/Karachi):
    // - DRAFT uses createdAt
    // - Non-DRAFT with dispatchedAt uses dispatchedAt
    // - Non-DRAFT without dispatchedAt falls back to createdAt
    if (dateRange.gte || dateRange.lte) {
      const dateBound = {
        ...(dateRange.gte ? { gte: dateRange.gte } : {}),
        ...(dateRange.lte ? { lte: dateRange.lte } : {}),
      };
      andClauses.push({
        OR: [
          { status: "DRAFT", createdAt: dateBound },
          { status: { not: "DRAFT" }, dispatchedAt: dateBound },
          { status: { not: "DRAFT" }, dispatchedAt: null, createdAt: dateBound },
        ],
      });
    }

    if (actor && !isMultiBranchInventoryActor(actor.role, actor.branchScope)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      andClauses.push({
        OR: [
          { fromWarehouse: { storeId: assignedStoreId } },
          { toWarehouse: { storeId: assignedStoreId } },
        ],
      });
    }

    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { transferNumber: { contains: q } },
          { notes: { contains: q } },
          { fromWarehouse: { name: { contains: q } } },
          { toWarehouse: { name: { contains: q } } },
          { items: { some: { product: { name: { contains: q } } } } },
          { items: { some: { product: { sku: { contains: q } } } } },
          { items: { some: { product: { articleCode: { contains: q } } } } }
        ]
      });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const sortDir = String(options.sortBy || "").toUpperCase() === "OLDEST" ? "asc" : "desc";

    const [transfers, total] = await Promise.all([
      prisma.stockTransfer.findMany({
        where,
        skip,
        take: limit,
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          items: {
            include: { product: true, variant: true }
          }
        },
        orderBy: { createdAt: sortDir }
      }),
      prisma.stockTransfer.count({ where })
    ]);

    const creatorMap = new Map<string, { id: string; name: string; avatar: string | null }>();
    const updatedAtMap = new Map<string, string>();
    const locationMetaMap = new Map<
      string,
      {
        fromLocationType: "WAREHOUSE" | "STORE";
        fromStoreId: string | null;
        fromStoreName: string | null;
        toLocationType: "WAREHOUSE" | "STORE";
        toStoreId: string | null;
        toStoreName: string | null;
      }
    >();
    const transferIds = transfers.map(t => t.id);
    if (transferIds.length > 0 && prisma.auditLog?.findMany) {
      try {
        const logs = await prisma.auditLog.findMany({
          where: {
            entityType: "STOCK_TRANSFER",
            entityId: { in: transferIds }
          },
          include: {
            user: { select: { id: true, name: true, email: true, avatar: true } }
          },
          orderBy: { createdAt: "asc" }
        });
        for (const log of logs) {
          if (log.entityId && log.user && !creatorMap.has(log.entityId)) {
            creatorMap.set(log.entityId, {
              id: log.user.id,
              name: log.user.name || log.user.email,
              avatar: log.user.avatar || null
            });
          }
          if (log.entityId && log.action === "STOCK_TRANSFER_DRAFT_UPDATED") {
            updatedAtMap.set(log.entityId, log.createdAt ? new Date(log.createdAt).toISOString() : new Date().toISOString());
          }
          if (log.entityId && log.newValues) {
            try {
              const parsed = JSON.parse(log.newValues);
              if (parsed && (parsed.fromLocationType || parsed.toLocationType)) {
                locationMetaMap.set(log.entityId, {
                  fromLocationType:
                    String(parsed.fromLocationType || "WAREHOUSE").toUpperCase() === "STORE"
                      ? "STORE"
                      : "WAREHOUSE",
                  fromStoreId: parsed.fromStoreId || null,
                  fromStoreName: parsed.fromStoreName || null,
                  toLocationType:
                    String(parsed.toLocationType || "WAREHOUSE").toUpperCase() === "STORE"
                      ? "STORE"
                      : "WAREHOUSE",
                  toStoreId: parsed.toStoreId || null,
                  toStoreName: parsed.toStoreName || null,
                });
              }
            } catch {
              // Ignore non-JSON audit values
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      items: transfers.map(t => {
        const meta = locationMetaMap.get(t.id);
        const fromLocationType = meta?.fromLocationType || "WAREHOUSE";
        const toLocationType = meta?.toLocationType || "WAREHOUSE";
        const fromStoreId = meta?.fromStoreId || (t.fromWarehouse as any)?.storeId || null;
        const toStoreId = meta?.toStoreId || (t.toWarehouse as any)?.storeId || null;
        const fromStoreName = meta?.fromStoreName || (t.fromWarehouse as any)?.store?.name || null;
        const toStoreName = meta?.toStoreName || (t.toWarehouse as any)?.store?.name || null;
        const fromLocationName =
          fromLocationType === "STORE" ? fromStoreName || t.fromWarehouse.name : t.fromWarehouse.name;
        const toLocationName =
          toLocationType === "STORE" ? toStoreName || t.toWarehouse.name : t.toWarehouse.name;
        const fromLocationLabel =
          fromLocationType === "STORE"
            ? `${fromLocationName} (Store)`
            : `${fromLocationName} (Warehouse)`;
        const toLocationLabel =
          toLocationType === "STORE"
            ? `${toLocationName} (Store)`
            : `${toLocationName} (Warehouse)`;

        return {
          id: t.id,
          transferNumber: t.transferNumber,
          fromWarehouseId: t.fromWarehouseId,
          fromWarehouseName: t.fromWarehouse.name,
          fromLocationType,
          fromStoreId,
          fromStoreName,
          fromLocationName,
          fromLocationLabel,
          toWarehouseId: t.toWarehouseId,
          toWarehouseName: t.toWarehouse.name,
          toLocationType,
          toStoreId,
          toStoreName,
          toLocationName,
          toLocationLabel,
          shippingCharge: Number(t.shippingCharge),
          pricingBasis: (t as any).pricingBasis || null,
          pricingBasisLabel: getStockTransferPricingLabel((t as any).pricingBasis),
          status: t.status,
          itemCount: t.items.length,
          totalQuantity: t.items.reduce((sum, i) => sum + Number(i.quantity), 0),
          notes: t.notes,
          updatedAt: updatedAtMap.get(t.id) || null,
          createdBy: creatorMap.get(t.id) || null,
          items: t.items.map(i => ({
            id: i.id,
            productId: i.productId,
            productName: i.product.name,
            productSku: i.product.sku,
            productArticleCode: i.product.articleCode || null,
            variantId: i.variantId,
            variantSku: i.variant?.sku || null,
            size: i.variant?.size || null,
            color: i.variant?.color || null,
            quantity: Number(i.quantity),
            unitCost: Number(i.unitCost),
            unitPrice:
              i.unitPrice !== null && i.unitPrice !== undefined ? Number(i.unitPrice) : null,
            appliedPricingCategory: (i as any).appliedPricingCategory || null,
            currentSellingPrice:
              i.product?.sellingPrice !== null && i.product?.sellingPrice !== undefined
                ? Number(i.product.sellingPrice)
                : null,
            subtotal: Number(i.subtotal)
          })),
          dispatchedAt: t.dispatchedAt ? t.dispatchedAt.toISOString() : null,
          completedAt: t.completedAt ? t.completedAt.toISOString() : null,
          createdAt: t.createdAt.toISOString()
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
   * Inventory Valuation Report
   * Supports optional storeId and warehouseId filtering (applied BEFORE aggregation).
   */
  async getValuation(
    companyId: string,
    options?: { storeId?: string; warehouseId?: string }
  ) {
    const cleanStoreId =
      typeof options?.storeId === "string" && options.storeId.trim() && options.storeId.trim() !== "ALL"
        ? options.storeId.trim()
        : undefined;
    const cleanWarehouseId =
      typeof options?.warehouseId === "string" && options.warehouseId.trim() && options.warehouseId.trim() !== "ALL"
        ? options.warehouseId.trim()
        : undefined;
    const isLocationFiltered = Boolean(cleanStoreId || cleanWarehouseId);

    let allowedWarehouseIds: string[] | undefined;
    if (isLocationFiltered) {
      const matchedWarehouses = await prisma.warehouse.findMany({
        where: {
          companyId,
          ...(cleanStoreId ? { storeId: cleanStoreId } : {}),
          ...(cleanWarehouseId ? { id: cleanWarehouseId } : {}),
        },
        select: { id: true },
      });
      allowedWarehouseIds = matchedWarehouses.map((w) => w.id);
      if (allowedWarehouseIds.length === 0) {
        return {
          summary: {
            totalProducts: 0,
            totalQuantity: 0,
            totalCostValue: 0,
            totalRetailValue: 0,
            totalPotentialProfit: 0,
            overallMargin: 0,
          },
          items: [],
        };
      }
    }

    const [products, inTransitTransfers, damagedRows] = await Promise.all([
      prisma.product.findMany({
        where: { companyId, isActive: true },
        include: {
          category: { select: { name: true } },
          unit: { select: { shortName: true } },
          variants: { where: { isActive: true } },
          stockBalances: {
            ...(allowedWarehouseIds
              ? { where: { warehouseId: { in: allowedWarehouseIds } } }
              : {}),
            include: {
              warehouse: {
                select: {
                  id: true,
                  name: true,
                  storeId: true,
                  store: { select: { id: true, name: true, isActive: true } },
                },
              },
            },
          },
        },
      }),
      prisma.stockTransfer?.findMany
        ? prisma.stockTransfer.findMany({
            where: {
              companyId,
              status: { in: ["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"] },
              ...(allowedWarehouseIds
                ? { toWarehouseId: { in: allowedWarehouseIds } }
                : {}),
            },
            include: { items: true },
          })
        : Promise.resolve([]),
      prisma.damagedStock?.findMany
        ? prisma.damagedStock.findMany({
            where: {
              companyId,
              remainingQty: { gt: 0 },
              ...(allowedWarehouseIds
                ? { warehouseId: { in: allowedWarehouseIds } }
                : {}),
            },
          })
        : Promise.resolve([]),
    ]);

    const inTransitByProduct: Record<string, number> = {};
    for (const tr of inTransitTransfers || []) {
      for (const it of (tr as any).items || []) {
        const disp = Number(it.dispatchedQty) > 0 ? Number(it.dispatchedQty) : Number(it.quantity);
        const accounted =
          Number(it.receivedSellableQty || 0) +
          Number(it.receivedDamagedQty || 0) +
          Number(it.missingResolvedQty || 0);
        const rem = Math.max(0, Math.round((disp - accounted + Number.EPSILON) * 10000) / 10000);
        if (rem > 0) {
          inTransitByProduct[it.productId] =
            Math.round(((inTransitByProduct[it.productId] || 0) + rem + Number.EPSILON) * 10000) / 10000;
        }
      }
    }

    const damagedByProduct: Record<string, number> = {};
    for (const d of damagedRows || []) {
      const rem = Number((d as any).remainingQty || 0);
      if (rem > 0) {
        damagedByProduct[d.productId] =
          Math.round(((damagedByProduct[d.productId] || 0) + rem + Number.EPSILON) * 10000) / 10000;
      }
    }

    const scopedProducts = isLocationFiltered
      ? products.filter(
          (p) =>
            p.stockBalances.length > 0 ||
            (inTransitByProduct[p.id] || 0) > 0 ||
            (damagedByProduct[p.id] || 0) > 0
        )
      : products;

    let totalQuantity = 0;
    let totalCostValue = 0;
    let totalRetailValue = 0;

    const productBreakdown = scopedProducts.map(p => {
      const warehouseStock = p.stockBalances.reduce((acc, b) => acc + Number(b.quantity), 0);
      const reservedStock = p.stockBalances.reduce(
        (acc, b) => acc + Number((b as any).reservedQuantity || 0),
        0
      );
      const variantStock = p.variants.reduce((acc, v) => acc + Number(v.stockQty), 0);
      const qty = isLocationFiltered ? warehouseStock : Math.max(warehouseStock, variantStock);
      const availableStock = Math.max(
        0,
        Math.round((qty - reservedStock + Number.EPSILON) * 10000) / 10000
      );
      const inTransitStock = inTransitByProduct[p.id] || 0;
      const damagedStock = damagedByProduct[p.id] || 0;
      // Consolidated = Physical On-Hand Sellable + In-Transit + Damaged (reservedStock is inside physical qty, never double-counted)
      const consolidatedAccountedStock =
        Math.round((qty + inTransitStock + damagedStock + Number.EPSILON) * 10000) / 10000;

      const alertQty = Number(p.alertQuantity ?? 10);
      const stockStatus =
        availableStock <= 0 ? "Out of Stock" : availableStock <= alertQty ? "Low Stock" : "In Stock";

      const costPrice = Number(p.costPrice);
      const sellingPrice = Number(p.sellingPrice);
      const costValue = qty * costPrice;
      const retailValue = qty * sellingPrice;
      const profitPotential = retailValue - costValue;

      totalQuantity += qty;
      totalCostValue += costValue;
      totalRetailValue += retailValue;

      return {
        id: p.id,
        name: p.name,
        articleCode: p.articleCode,
        sku: p.sku,
        barcode: (p as any).barcode || "",
        image: p.image,
        category: p.category?.name || "—",
        unit: p.unit?.shortName || "Pcs",
        alertQuantity: alertQty,
        quantity: qty,
        physicalStock: qty,
        reservedStock,
        availableStock,
        inTransitStock,
        damagedStock,
        consolidatedAccountedStock,
        warehouseStock,
        variantStock,
        stockMismatch:
          !isLocationFiltered &&
          p.variants.length > 0 &&
          p.stockBalances.length > 0 &&
          warehouseStock !== variantStock,
        stockStatus,
        warehouses: p.stockBalances.map(b => {
          const bPhys = Number(b.quantity);
          const bRes = Number((b as any).reservedQuantity || 0);
          return {
            warehouseId: b.warehouseId,
            warehouseName: b.warehouse?.name || "Main Warehouse",
            storeId: (b.warehouse as any)?.storeId || null,
            storeName: (b.warehouse as any)?.store?.name || null,
            quantity: bPhys,
            reservedQuantity: bRes,
            availableQuantity: Math.max(0, Math.round((bPhys - bRes + Number.EPSILON) * 10000) / 10000),
          };
        }),
        variants: p.variants.map(v => ({
          id: v.id,
          sku: v.sku,
          size: v.size,
          color: v.color,
          stockQty: Number(v.stockQty)
        })),
        updatedAt: p.updatedAt,
        taxRate: Number(p.taxRate || 0),
        taxType: p.taxType || "EXCLUSIVE",
        costPrice,
        superWholesalePrice:
          (p as any).superWholesalePrice !== null && (p as any).superWholesalePrice !== undefined
            ? Number((p as any).superWholesalePrice)
            : null,
        wholesalePrice:
          (p as any).wholesalePrice !== null && (p as any).wholesalePrice !== undefined
            ? Number((p as any).wholesalePrice)
            : null,
        sellingPrice,
        costValue,
        retailValue,
        profitPotential
      };
    });

    const totalPotentialProfit = totalRetailValue - totalCostValue;
    const overallMargin = totalRetailValue > 0 ? (totalPotentialProfit / totalRetailValue) * 100 : 0;

    return {
      summary: {
        totalProducts: scopedProducts.length,
        totalQuantity,
        totalCostValue,
        totalRetailValue,
        totalPotentialProfit,
        overallMargin: Number(overallMargin.toFixed(2))
      },
      items: productBreakdown
    };
  }

  /**
   * Low Stock & Out of Stock Alerts
   */
  async getLowStockAlerts(companyId: string) {
    const products = await prisma.product.findMany({
      where: { companyId, isActive: true },
      include: {
        category: true,
        variants: { where: { isActive: true } },
        stockBalances: true
      }
    });

    const lowStockItems: any[] = [];
    const outOfStockItems: any[] = [];

    for (const p of products) {
      const variantStock = p.variants.reduce((sum, v) => sum + Number(v.stockQty), 0);
      const whPhysical = p.stockBalances.reduce((sum, b) => sum + Number(b.quantity), 0);
      const whReserved = p.stockBalances.reduce(
        (sum, b) => sum + Number((b as any).reservedQuantity || 0),
        0
      );
      const physicalStock = p.stockBalances.length > 0 ? whPhysical : variantStock;
      const totalStock =
        p.stockBalances.length > 0
          ? Math.max(0, Math.round((whPhysical - whReserved + Number.EPSILON) * 10000) / 10000)
          : variantStock;

      if (totalStock === 0) {
        outOfStockItems.push({
          id: p.id,
          name: p.name,
          articleCode: p.articleCode,
          sku: p.sku,
          category: p.category.name,
          stockQuantity: 0,
          physicalStock,
          reservedStock: whReserved,
          alertQuantity: p.alertQuantity,
          status: "OUT_OF_STOCK"
        });
      } else if (totalStock <= p.alertQuantity) {
        lowStockItems.push({
          id: p.id,
          name: p.name,
          articleCode: p.articleCode,
          sku: p.sku,
          category: p.category.name,
          stockQuantity: totalStock,
          physicalStock,
          reservedStock: whReserved,
          alertQuantity: p.alertQuantity,
          status: "LOW_STOCK"
        });
      }

      // Variant level check
      for (const v of p.variants) {
        const vQty = Number(v.stockQty);
        if (vQty <= 2) {
          lowStockItems.push({
            id: p.id,
            variantId: v.id,
            name: `${p.name} (${v.color} - ${v.size})`,
            articleCode: p.articleCode,
            sku: v.sku,
            category: p.category.name,
            size: v.size,
            color: v.color,
            stockQuantity: vQty,
            alertQuantity: 2,
            status: vQty === 0 ? "OUT_OF_STOCK" : "LOW_STOCK"
          });
        }
      }
    }

    return {
      lowStockCount: lowStockItems.length,
      outOfStockCount: outOfStockItems.length,
      lowStockItems,
      outOfStockItems
    };
  }

  /**
   * Audit Trail of Stock Movements
   */
  async getMovements(companyId: string, options: { productId?: string; warehouseId?: string; type?: string; page?: number; limit?: number }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = { product: { companyId } };
    if (options.productId) where.productId = options.productId;
    if (options.warehouseId) where.warehouseId = options.warehouseId;
    if (options.type) where.type = options.type;

    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        skip,
        take: limit,
        include: {
          product: true,
          warehouse: true
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.stockMovement.count({ where })
    ]);

    return {
      items: movements.map(m => ({
        id: m.id,
        productName: m.product.name,
        productSku: m.product.sku,
        warehouseName: m.warehouse.name,
        type: m.type,
        quantity: Number(m.quantity),
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        notes: m.notes,
        createdAt: m.createdAt.toISOString()
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }
  /**
   * Atomically allocates stock across multiple stores/warehouses for a single product.
   * Each branch receives ONLY its explicitly allocated quantity (never duplicated across branches).
   * Enforces multi-branch authorization (SUPER_ADMIN, ADMIN, or explicit Central INVENTORY).
   */
  async allocateStockAcrossWarehouses(
    companyId: string,
    input: {
      productId: string;
      variantId?: string | null;
      actionType?: "ADD" | "SUBTRACT";
      reason?: string;
      allocations: Array<{ warehouseId: string; quantity: number }>;
    },
    actor: { id?: string; role?: string; storeId?: string | null; branchScope?: string | null }
  ) {
    const productId = String(input?.productId || "").trim();
    if (!productId) {
      throw new BadRequestError("Product is required for stock allocation.");
    }

    const rawAllocations = Array.isArray(input?.allocations) ? input.allocations : [];
    const normalizedAllocations: Array<{ warehouseId: string; quantity: number }> = [];
    const seenWarehouses = new Set<string>();

    for (const row of rawAllocations) {
      const whId = String(row?.warehouseId || "").trim();
      const qty = Number(row?.quantity);
      if (!whId) continue;
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 0) {
        throw new BadRequestError("Allocated quantity for each store/warehouse must be a non-negative whole number.");
      }
      if (qty === 0) continue;
      if (seenWarehouses.has(whId)) {
        throw new BadRequestError("Duplicate store/warehouse entry detected in stock allocation.");
      }
      seenWarehouses.add(whId);
      normalizedAllocations.push({ warehouseId: whId, quantity: qty });
    }

    if (normalizedAllocations.length === 0) {
      throw new BadRequestError("At least one store/warehouse must have a positive quantity to allocate.");
    }

    const actionType: "ADD" | "SUBTRACT" =
      String(input?.actionType || "ADD").trim().toUpperCase() === "SUBTRACT" ? "SUBTRACT" : "ADD";
    const reason =
      String(input?.reason || "").trim() ||
      (actionType === "ADD" ? "Central multi-branch stock allocation" : "Central multi-branch stock deduction");

    const multiBranch = isMultiBranchInventoryActor(actor.role, actor.branchScope);
    if (!multiBranch && normalizedAllocations.length > 1) {
      throw new ForbiddenError(
        "Multi-branch stock allocation is only permitted for Central Inventory or Administrator accounts."
      );
    }

    return await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: productId, companyId, isActive: true },
        select: { id: true, name: true, sku: true, costPrice: true }
      });
      if (!product) {
        throw new NotFoundError("Product not found for your company.");
      }

      const warehouseIds = normalizedAllocations.map((a) => a.warehouseId);
      const warehouses = await tx.warehouse.findMany({
        where: { id: { in: warehouseIds }, companyId },
        select: { id: true, name: true, storeId: true }
      });
      const whMap = new Map(warehouses.map((w) => [w.id, w]));

      for (const alloc of normalizedAllocations) {
        const wh = whMap.get(alloc.warehouseId);
        if (!wh) {
          throw new BadRequestError("One or more selected warehouses were not found for your company.");
        }
        if (!multiBranch) {
          const assignedStore = actor.storeId ? String(actor.storeId).trim() : "";
          if (!assignedStore) {
            throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
          }
          if (wh.storeId !== assignedStore) {
            throw new ForbiddenError(
              "Forbidden: You can only adjust stock in your assigned store/branch."
            );
          }
        }
      }

      const unitCost = Number(product.costPrice || 0);
      const results: Array<{ warehouseId: string; warehouseName: string; quantity: number; adjustmentId: string }> = [];
      let totalAllocated = 0;

      for (let i = 0; i < normalizedAllocations.length; i++) {
        const alloc = normalizedAllocations[i];
        const wh = whMap.get(alloc.warehouseId)!;
        const signedQty = actionType === "ADD" ? alloc.quantity : -alloc.quantity;

        if (actionType === "SUBTRACT") {
          const bal = await tx.stockBalance.findUnique({
            where: { productId_warehouseId: { productId, warehouseId: alloc.warehouseId } },
            select: { quantity: true, reservedQuantity: true }
          });
          const available = Math.max(
            0,
            Number(bal?.quantity || 0) - Number((bal as any)?.reservedQuantity || 0)
          );
          if (available < alloc.quantity) {
            throw new BadRequestError(
              `Insufficient available stock in "${wh.name}" (available: ${available}, requested deduction: ${alloc.quantity}).`
            );
          }
        }

        const adjustmentNumber = `ADJ-${Date.now()}-${i + 1}-${Math.floor(Math.random() * 1000)}`;
        const adjustment = await tx.stockAdjustment.create({
          data: {
            companyId,
            warehouseId: alloc.warehouseId,
            adjustmentNumber,
            type: actionType === "ADD" ? "ADDITION" : "SUBTRACTION",
            reason,
            totalAmount: Math.round(alloc.quantity * unitCost * 100) / 100,
            status: "COMPLETED",
            items: {
              create: {
                productId,
                variantId: input.variantId || null,
                type: actionType,
                quantity: alloc.quantity,
                unitCost
              }
            }
          }
        });

        await tx.stockBalance.upsert({
          where: { productId_warehouseId: { productId, warehouseId: alloc.warehouseId } },
          create: {
            productId,
            warehouseId: alloc.warehouseId,
            quantity: Math.max(0, signedQty)
          },
          update: {
            quantity: actionType === "ADD" ? { increment: alloc.quantity } : { decrement: alloc.quantity }
          }
        });

        if (input.variantId) {
          await tx.productVariant.update({
            where: { id: input.variantId },
            data: {
              stockQty: actionType === "ADD" ? { increment: alloc.quantity } : { decrement: alloc.quantity }
            }
          });
        }

        await tx.stockMovement.create({
          data: {
            productId,
            warehouseId: alloc.warehouseId,
            type: actionType === "ADD" ? "ADJUSTMENT_ADD" : "ADJUSTMENT_SUB",
            quantity: signedQty,
            referenceType: "STOCK_ADJUSTMENT",
            referenceId: adjustment.id,
            notes: reason
          }
        });

        totalAllocated += alloc.quantity;
        results.push({
          warehouseId: alloc.warehouseId,
          warehouseName: wh.name,
          quantity: alloc.quantity,
          adjustmentId: adjustment.id
        });
      }

      if (actor.id && (tx as any).auditLog?.create) {
        await (tx as any).auditLog.create({
          data: {
            userId: actor.id,
            action: "STOCK_MULTI_BRANCH_ALLOCATION",
            entityType: "PRODUCT",
            entityId: productId,
            newValues: JSON.stringify({
              productName: product.name,
              sku: product.sku,
              actionType,
              totalAllocated,
              allocations: results,
              reason
            })
          }
        });
      }

      return {
        productId,
        productName: product.name,
        actionType,
        totalAllocated,
        allocations: results
      };
    });
  }
}

export const inventoryService = new InventoryService();
