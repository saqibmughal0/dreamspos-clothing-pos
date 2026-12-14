import { prisma } from "@dreamspos/database";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import {
  deductAvailableSellableStockTx,
  isMultiBranchRole,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../../utils/branchScope";
import { inventoryService } from "./inventory.service";
import { stockNotificationsService } from "./stockNotifications.service";

export type TransferLocationType = "WAREHOUSE" | "STORE";

export interface TransferActor {
  id?: string;
  role?: string;
  storeId?: string | null;
}

export interface TransferLocationMeta {
  fromLocationType: TransferLocationType;
  fromStoreId?: string | null;
  fromStoreName?: string | null;
  toLocationType: TransferLocationType;
  toStoreId?: string | null;
  toStoreName?: string | null;
}

export function parseTransferLocationMeta(rawNewValues?: string | null): TransferLocationMeta | null {
  if (!rawNewValues) return null;
  try {
    const parsed = JSON.parse(rawNewValues);
    if (!parsed || (!parsed.fromLocationType && !parsed.toLocationType)) return null;
    const fromType: TransferLocationType =
      String(parsed.fromLocationType || "WAREHOUSE").toUpperCase() === "STORE" ? "STORE" : "WAREHOUSE";
    const toType: TransferLocationType =
      String(parsed.toLocationType || "WAREHOUSE").toUpperCase() === "STORE" ? "STORE" : "WAREHOUSE";
    return {
      fromLocationType: fromType,
      fromStoreId: parsed.fromStoreId || null,
      fromStoreName: parsed.fromStoreName || null,
      toLocationType: toType,
      toStoreId: parsed.toStoreId || null,
      toStoreName: parsed.toStoreName || null,
    };
  } catch {
    return null;
  }
}

export function formatLocationDisplay(
  locationType: TransferLocationType,
  warehouseName: string,
  storeName?: string | null
) {
  if (locationType === "STORE") {
    const name = storeName || warehouseName || "—";
    return { name, label: `${name} (Store)` };
  }
  const name = warehouseName || "—";
  return { name, label: `${name} (Warehouse)` };
}

function roundQty(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 10000) / 10000;
}

function validateWholeNumberForPieces(qty: number, unitShortName?: string | null, allowDecimal?: boolean) {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new BadRequestError("Quantity must be a valid non-negative number.");
  }
  const isPiece =
    !allowDecimal &&
    (!unitShortName || /^(pc|pcs|piece|pieces|unit|suit|suits)$/i.test(String(unitShortName).trim()));
  if (isPiece && !Number.isInteger(qty)) {
    throw new BadRequestError("Whole-number quantities are required for Piece/Pcs products.");
  }
}

export class StockLifecycleService {
  /**
   * Resolves a Warehouse or Store transfer endpoint to its underlying active Warehouse record.
   * Uses persisted warehouses.store_id relationships only — never matches by name.
   */
  private async resolveTransferLocation(
    companyId: string,
    side: "source" | "destination",
    input: {
      locationType?: string;
      warehouseId?: string | null;
      storeId?: string | null;
    }
  ): Promise<{
    locationType: TransferLocationType;
    warehouse: any;
    store: { id: string; name: string; code?: string | null; isActive?: boolean } | null;
  }> {
    const rawType = String(input.locationType || "WAREHOUSE").trim().toUpperCase();
    if (rawType !== "WAREHOUSE" && rawType !== "STORE") {
      throw new BadRequestError(`Invalid ${side} location type "${input.locationType}". Expected WAREHOUSE or STORE.`);
    }
    const locationType: TransferLocationType = rawType;
    const cleanWarehouseId =
      typeof input.warehouseId === "string" && input.warehouseId.trim() ? input.warehouseId.trim() : undefined;
    const cleanStoreId =
      typeof input.storeId === "string" && input.storeId.trim() ? input.storeId.trim() : undefined;

    if (locationType === "WAREHOUSE") {
      if (!cleanWarehouseId) {
        throw new BadRequestError(`Please select a ${side} warehouse.`);
      }
      const wh = await prisma.warehouse.findFirst({
        where: { id: cleanWarehouseId, companyId },
        include: { store: { select: { id: true, name: true, code: true, isActive: true } } },
      });
      if (!wh) {
        throw new NotFoundError(
          side === "source"
            ? "Source warehouse not found for your company."
            : "Destination warehouse not found for your company."
        );
      }
      if ((wh as any).isActive === false || (wh as any).store?.isActive === false) {
        throw new ForbiddenError(
          side === "source"
            ? "Cannot transfer stock from an inactive store/branch or warehouse."
            : "Cannot transfer or allocate stock into an inactive store/branch or warehouse."
        );
      }
      return { locationType: "WAREHOUSE", warehouse: wh, store: (wh as any).store || null };
    }

    // locationType === "STORE"
    if (!cleanStoreId) {
      throw new BadRequestError(`Please select a ${side} store.`);
    }
    const store = await prisma.store.findFirst({
      where: { id: cleanStoreId, companyId },
      select: { id: true, name: true, code: true, isActive: true },
    });
    if (!store) {
      throw new NotFoundError(
        side === "source"
          ? "Source store not found for your company."
          : "Destination store not found for your company."
      );
    }
    if (store.isActive === false) {
      throw new ForbiddenError(
        side === "source"
          ? `Cannot transfer stock from inactive store "${store.name}".`
          : `Cannot transfer or allocate stock into inactive store "${store.name}".`
      );
    }

    const linkedWarehouses = await prisma.warehouse.findMany({
      where: { companyId, storeId: store.id, isActive: true },
      orderBy: { name: "asc" },
    });

    if (linkedWarehouses.length === 0) {
      throw new BadRequestError(
        `Store "${store.name}" has no active linked inventory warehouse configured. Link an active warehouse to this store in Warehouse Management before transferring stock.`
      );
    }

    if (linkedWarehouses.length === 1) {
      const onlyWh = linkedWarehouses[0];
      if (cleanWarehouseId && cleanWarehouseId !== onlyWh.id) {
        throw new BadRequestError(
          `Selected ${side} warehouse does not belong to store "${store.name}".`
        );
      }
      return { locationType: "STORE", warehouse: onlyWh, store };
    }

    // Multiple active warehouses linked to this store -> explicit selection required
    if (!cleanWarehouseId) {
      throw new BadRequestError(
        `Store "${store.name}" has multiple linked warehouses. Please explicitly select the ${side} warehouse for this store.`
      );
    }
    const matched = linkedWarehouses.find((w) => w.id === cleanWarehouseId);
    if (!matched) {
      throw new BadRequestError(
        `Selected ${side} warehouse is not an active warehouse linked to store "${store.name}".`
      );
    }
    return { locationType: "STORE", warehouse: matched, store };
  }

  /**
   * 1. Create a DRAFT Stock Transfer (does NOT deduct physical inventory)
   */
  async createDraftTransfer(
    companyId: string,
    input: {
      fromLocationType?: TransferLocationType;
      fromWarehouseId?: string;
      fromStoreId?: string;
      toLocationType?: TransferLocationType;
      toWarehouseId?: string;
      toStoreId?: string;
      shippingCharge?: number;
      expectedArrivalAt?: string | null;
      notes?: string | null;
      items: Array<{ productId: string; variantId?: string | null; quantity: number; unitCost?: number }>;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("At least one article is required for a stock transfer.");
    }

    const seen = new Set<string>();
    for (const item of input.items) {
      if (seen.has(item.productId)) {
        throw new BadRequestError("Duplicate product lines are not allowed in the same transfer.");
      }
      seen.add(item.productId);
      if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) {
        throw new BadRequestError("Transfer quantity must be greater than zero.");
      }
    }

    // Fast pre-check for identical warehouse-to-warehouse IDs before DB lookups
    if (
      (!input.fromLocationType || input.fromLocationType === "WAREHOUSE") &&
      (!input.toLocationType || input.toLocationType === "WAREHOUSE") &&
      input.fromWarehouseId &&
      input.fromWarehouseId === input.toWarehouseId
    ) {
      throw new BadRequestError("Source and destination warehouses cannot be the same.");
    }

    const fromResolved = await this.resolveTransferLocation(companyId, "source", {
      locationType: input.fromLocationType,
      warehouseId: input.fromWarehouseId,
      storeId: input.fromStoreId,
    });
    const toResolved = await this.resolveTransferLocation(companyId, "destination", {
      locationType: input.toLocationType,
      warehouseId: input.toWarehouseId,
      storeId: input.toStoreId,
    });

    const fromWh = fromResolved.warehouse;
    const toWh = toResolved.warehouse;

    if (fromWh.id === toWh.id) {
      throw new BadRequestError(
        "Source and destination resolve to the same underlying inventory warehouse. Please choose two distinct inventory locations."
      );
    }

    // Branch-level authorization check for non-admin roles
    if (actor && !isMultiBranchRole(actor.role)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      if ((fromWh as any).storeId !== assignedStoreId) {
        throw new ForbiddenError(
          "You are not authorized to initiate a stock transfer from a location outside your assigned branch."
        );
      }
    }

    const products = await prisma.product.findMany({
      where: { id: { in: input.items.map((i) => i.productId) }, companyId },
      include: { unit: true },
    });
    const prodMap = new Map(products.map((p) => [p.id, p]));

    const itemCreates = input.items.map((it) => {
      const prod = prodMap.get(it.productId);
      if (!prod) throw new NotFoundError(`Product not found for your company: ${it.productId}`);
      validateWholeNumberForPieces(Number(it.quantity), prod.unit?.shortName, prod.unit?.allowDecimal);
      const unitCost = it.unitCost !== undefined ? Number(it.unitCost) : Number(prod.costPrice || 0);
      return {
        productId: prod.id,
        ...(it.variantId ? { variantId: it.variantId } : {}),
        quantity: Number(it.quantity),
        dispatchedQty: 0,
        receivedSellableQty: 0,
        receivedDamagedQty: 0,
        missingResolvedQty: 0,
        unitCost,
        subtotal: Number(it.quantity) * unitCost,
      };
    });

    const transferNumber = `ST-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

    const created = await prisma.stockTransfer.create({
      data: {
        companyId,
        fromWarehouseId: fromWh.id,
        toWarehouseId: toWh.id,
        transferNumber,
        status: "DRAFT",
        shippingCharge: Number(input.shippingCharge || 0),
        expectedArrivalAt: input.expectedArrivalAt ? new Date(input.expectedArrivalAt) : null,
        notes: input.notes || null,
        items: { create: itemCreates },
      },
      include: {
        fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    const locationMeta: TransferLocationMeta = {
      fromLocationType: fromResolved.locationType,
      fromStoreId: fromResolved.store?.id || null,
      fromStoreName: fromResolved.store?.name || null,
      toLocationType: toResolved.locationType,
      toStoreId: toResolved.store?.id || null,
      toStoreName: toResolved.store?.name || null,
    };

    if (prisma.auditLog?.create) {
      await prisma.auditLog
        .create({
          data: {
            userId: userId || null,
            action: "STOCK_TRANSFER_DRAFT_CREATED",
            entityType: "STOCK_TRANSFER",
            entityId: created.id,
            newValues: JSON.stringify({
              transferNumber: created.transferNumber,
              status: "DRAFT",
              ...locationMeta,
            }),
          },
        })
        .catch(() => {});
    }

    return this.formatTransfer(created, locationMeta);
  }

  /**
   * 2. Dispatch a DRAFT transfer (atomically deducts source sellable stock once -> enters IN_TRANSIT).
   * Does NOT add stock to destination until Stock Receiving confirms physical arrival.
   */
  async dispatchTransfer(
    companyId: string,
    transferId: string,
    userId?: string,
    actor?: TransferActor
  ) {
    const result = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM stock_transfers WHERE id = ${transferId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const transfer = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true, isActive: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true, isActive: true } } } },
          items: { include: { product: { include: { unit: true } } } },
        },
      });
      if (!transfer) throw new NotFoundError("Stock transfer not found.");

      if (actor && !isMultiBranchRole(actor.role)) {
        const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
        if (!assignedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        if ((transfer.fromWarehouse as any)?.storeId !== assignedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to dispatch a stock transfer from a location outside your assigned branch."
          );
        }
      }

      if (
        (transfer.fromWarehouse as any)?.isActive === false ||
        (transfer.fromWarehouse as any)?.store?.isActive === false ||
        (transfer.toWarehouse as any)?.isActive === false ||
        (transfer.toWarehouse as any)?.store?.isActive === false
      ) {
        throw new ForbiddenError(
          "Cannot dispatch transfer because source or destination store/warehouse is inactive."
        );
      }

      const currentStatus = String(transfer.status || "").toUpperCase();
      if (!["DRAFT", "APPROVED", "PENDING_APPROVAL"].includes(currentStatus)) {
        throw new AppError(
          409,
          `Cannot dispatch transfer "${transfer.transferNumber}" because its status is "${transfer.status}".`
        );
      }

      let totalDispatchedQty = 0;

      for (const item of transfer.items) {
        const qty = Number(item.quantity);
        validateWholeNumberForPieces(qty, item.product?.unit?.shortName, item.product?.unit?.allowDecimal);

        const prevBal = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: item.productId,
              warehouseId: transfer.fromWarehouseId,
            },
          },
        });
        const prevQty = prevBal ? Number(prevBal.quantity) : 0;

        // Concurrency-safe atomic conditional deduction protecting reserved stock
        const deductRes = await deductAvailableSellableStockTx(tx, item.productId, transfer.fromWarehouseId, qty);

        if (!deductRes.deducted) {
          throw new BadRequestError(
            `Insufficient available sellable stock for "${item.product.name}". Source "${transfer.fromWarehouse.name}" has ${deductRes.availableQty} available (${deductRes.reservedQty} reserved), requested dispatch is ${qty}.`
          );
        }

        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { dispatchedQty: qty },
        });

        await tx.stockMovement.create({
          data: {
            productId: item.productId,
            warehouseId: transfer.fromWarehouseId,
            type: "TRANSFER_DISPATCH",
            quantity: -qty,
            previousQuantity: prevQty,
            resultingQuantity: roundQty(prevQty - qty),
            stockBucket: "SELLABLE",
            performedById: userId || null,
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.id,
            notes: `Dispatched ${transfer.transferNumber} to ${transfer.toWarehouse.name} (In Transit)`,
          },
        });

        totalDispatchedQty += qty;
      }

      const updated = await tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: "IN_TRANSIT",
          dispatchedAt: new Date(),
          dispatchedById: userId || null,
        },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { product: { include: { unit: true } } } },
          receipts: { include: { items: true } },
        },
      });

      return { updated, totalDispatchedQty };
    });

    // Post-commit In-App & optional external notification (never rolls back committed dispatch)
    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "STOCK_DISPATCHED",
      title: `Incoming Stock Transfer: ${result.updated.transferNumber}`,
      message: `Transfer ${result.updated.transferNumber} dispatched from ${result.updated.fromWarehouse.name} to ${result.updated.toWarehouse.name} (${result.updated.items.length} article(s), ${result.totalDispatchedQty} qty). Please verify and receive stock.`,
      referenceType: "STOCK_TRANSFER",
      referenceId: result.updated.id,
      transferNumber: result.updated.transferNumber,
      warehouseId: result.updated.toWarehouseId,
      actionUrl: `/stock-receiving?transferId=${result.updated.id}`,
      metadata: {
        fromWarehouse: result.updated.fromWarehouse.name,
        toWarehouse: result.updated.toWarehouse.name,
        totalArticles: result.updated.items.length,
        totalQuantity: result.totalDispatchedQty,
      },
    });

    return this.formatTransfer(result.updated);
  }

  /**
   * Convenience: Create & Dispatch directly into IN_TRANSIT in one flow.
   */
  async createAndDispatchTransfer(
    companyId: string,
    input: {
      fromLocationType?: TransferLocationType;
      fromWarehouseId?: string;
      fromStoreId?: string;
      toLocationType?: TransferLocationType;
      toWarehouseId?: string;
      toStoreId?: string;
      shippingCharge?: number;
      expectedArrivalAt?: string | null;
      notes?: string | null;
      items: Array<{ productId: string; variantId?: string | null; quantity: number; unitCost?: number }>;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    const draft = await this.createDraftTransfer(companyId, input, userId, actor);
    const dispatched = await this.dispatchTransfer(companyId, draft.id, userId, actor);
    return {
      ...dispatched,
      fromLocationType: draft.fromLocationType,
      fromStoreId: draft.fromStoreId,
      fromStoreName: draft.fromStoreName,
      fromLocationName: draft.fromLocationName,
      fromLocationLabel: draft.fromLocationLabel,
      toLocationType: draft.toLocationType,
      toStoreId: draft.toStoreId,
      toStoreName: draft.toStoreName,
      toLocationName: draft.toLocationName,
      toLocationLabel: draft.toLocationLabel,
    };
  }

  /**
   * 3. Stock Receiving (full, partial, damaged, short delivery)
   * - Actual Received Qty = Sellable + Damaged
   * - Accepted Sellable Qty = Actual Received Qty - Damaged Qty
   * - Adds ONLY acceptedSellableQty to destination StockBalance (never deducts source again!)
   * - Adds damagedQty directly to DamagedStock (never added to sellable stock first!)
   * - Retains missing qty in-transit as unresolved discrepancy until reconciled
   */
  async receiveTransfer(
    companyId: string,
    transferId: string,
    input: {
      notes?: string | null;
      items: Array<{
        transferItemId: string;
        actualReceivedQty: number;
        damagedQty?: number;
        damageReason?: string;
        remarks?: string | null;
      }>;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("Provide at least one item to receive.");
    }

    const result = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM stock_transfers WHERE id = ${transferId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const transfer = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true } } } },
          items: { include: { product: { include: { unit: true } } } },
        },
      });
      if (!transfer) throw new NotFoundError("Stock transfer not found.");

      if (actor && !isMultiBranchRole(actor.role)) {
        const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
        if (!assignedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        if ((transfer.toWarehouse as any)?.storeId !== assignedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to receive stock for a destination outside your assigned branch."
          );
        }
      }

      const allowedReceiveStatuses = ["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"];
      if (!allowedReceiveStatuses.includes(String(transfer.status || "").toUpperCase())) {
        throw new AppError(
          409,
          `Transfer "${transfer.transferNumber}" cannot be received because its status is "${transfer.status}".`
        );
      }

      const itemById = new Map(transfer.items.map((it) => [it.id, it]));
      const seenItemIds = new Set<string>();
      const receiptNumber = `RCV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

      let anyDiscrepancy = false;
      let totalReceivedNow = 0;
      let totalDamagedNow = 0;

      const receiptItemsToCreate: Array<{
        transferItemId: string;
        productId: string;
        actualReceivedQty: number;
        damagedQty: number;
        acceptedSellableQty: number;
        missingQty: number;
        remarks: string | null;
      }> = [];

      for (const reqItem of input.items) {
        if (seenItemIds.has(reqItem.transferItemId)) {
          throw new BadRequestError("Duplicate transfer item in receiving request.");
        }
        seenItemIds.add(reqItem.transferItemId);

        const trItem = itemById.get(reqItem.transferItemId);
        if (!trItem) {
          throw new NotFoundError("Transfer item does not belong to this stock transfer.");
        }

        const dispatched = Number(trItem.dispatchedQty) > 0 ? Number(trItem.dispatchedQty) : Number(trItem.quantity);
        const prevAccounted =
          Number(trItem.receivedSellableQty) +
          Number(trItem.receivedDamagedQty) +
          Number(trItem.missingResolvedQty);
        const remainingPending = roundQty(dispatched - prevAccounted);

        const actualReceived = Number(reqItem.actualReceivedQty || 0);
        const damaged = Number(reqItem.damagedQty || 0);

        validateWholeNumberForPieces(actualReceived, trItem.product?.unit?.shortName, trItem.product?.unit?.allowDecimal);
        validateWholeNumberForPieces(damaged, trItem.product?.unit?.shortName, trItem.product?.unit?.allowDecimal);

        if (actualReceived < 0 || damaged < 0) {
          throw new BadRequestError("Received and damaged quantities cannot be negative.");
        }
        if (damaged > actualReceived) {
          throw new BadRequestError(
            `Damaged quantity (${damaged}) cannot exceed actual received quantity (${actualReceived}) for "${trItem.product.name}".`
          );
        }
        if (actualReceived > remainingPending) {
          throw new BadRequestError(
            `Actual received quantity (${actualReceived}) exceeds remaining pending dispatched quantity (${remainingPending}) for "${trItem.product.name}". Unexpected excess requires an authorized discrepancy workflow.`
          );
        }
        if (actualReceived === 0) continue;

        const acceptedSellable = roundQty(actualReceived - damaged);
        const missingAfter = roundQty(remainingPending - actualReceived);
        if (damaged > 0 || missingAfter > 0) {
          anyDiscrepancy = true;
        }

        // 1. Add ONLY accepted sellable quantity to destination sellable StockBalance
        if (acceptedSellable > 0) {
          const prevDestBal = await tx.stockBalance.findUnique({
            where: {
              productId_warehouseId: {
                productId: trItem.productId,
                warehouseId: transfer.toWarehouseId,
              },
            },
          });
          const prevDestQty = prevDestBal ? Number(prevDestBal.quantity) : 0;

          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: trItem.productId,
                warehouseId: transfer.toWarehouseId,
              },
            },
            create: {
              productId: trItem.productId,
              warehouseId: transfer.toWarehouseId,
              quantity: acceptedSellable,
            },
            update: {
              quantity: { increment: acceptedSellable },
            },
          });

          await tx.stockMovement.create({
            data: {
              productId: trItem.productId,
              warehouseId: transfer.toWarehouseId,
              type: missingAfter > 0 ? "TRANSFER_PARTIAL_RECEIVE" : "TRANSFER_RECEIVE",
              quantity: acceptedSellable,
              previousQuantity: prevDestQty,
              resultingQuantity: roundQty(prevDestQty + acceptedSellable),
              stockBucket: "SELLABLE",
              performedById: userId || null,
              referenceType: "STOCK_TRANSFER_RECEIPT",
              referenceId: transfer.id,
              notes: `Received ${receiptNumber} from ${transfer.fromWarehouse.name} (Transfer ${transfer.transferNumber})`,
            },
          });
        }

        // 2. Add damaged quantity directly to DamagedStock (never added to sellable first!)
        if (damaged > 0) {
          const dmgNum = `DMG-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
          await tx.damagedStock.create({
            data: {
              companyId,
              warehouseId: transfer.toWarehouseId,
              productId: trItem.productId,
              damageNumber: dmgNum,
              quantity: damaged,
              remainingQty: damaged,
              source: "STOCK_RECEIVING",
              reason: reqItem.damageReason || "Transport Damage",
              description: reqItem.remarks || `Damaged during receipt ${receiptNumber} of transfer ${transfer.transferNumber}`,
              linkedTransferId: transfer.id,
              reportedById: userId || null,
              proposedAction: "HOLD_FOR_INSPECTION",
              approvalStatus: "APPROVED",
              resolutionStatus: "OPEN",
            },
          });

          await tx.stockMovement.create({
            data: {
              productId: trItem.productId,
              warehouseId: transfer.toWarehouseId,
              type: "DAMAGED_RECEIVE",
              quantity: damaged,
              stockBucket: "DAMAGED",
              performedById: userId || null,
              referenceType: "STOCK_TRANSFER_RECEIPT",
              referenceId: transfer.id,
              notes: `Damaged on receipt ${receiptNumber} (${reqItem.damageReason || "Transport Damage"})`,
            },
          });
        }

        // 3. Update cumulative received quantities on StockTransferItem
        await tx.stockTransferItem.update({
          where: { id: trItem.id },
          data: {
            receivedSellableQty: { increment: acceptedSellable },
            receivedDamagedQty: { increment: damaged },
          },
        });

        receiptItemsToCreate.push({
          transferItemId: trItem.id,
          productId: trItem.productId,
          actualReceivedQty: actualReceived,
          damagedQty: damaged,
          acceptedSellableQty: acceptedSellable,
          missingQty: missingAfter,
          remarks: reqItem.remarks || null,
        });

        totalReceivedNow += actualReceived;
        totalDamagedNow += damaged;
      }

      if (receiptItemsToCreate.length === 0) {
        throw new BadRequestError("At least one item must have a received quantity greater than zero.");
      }

      const receipt = await tx.stockTransferReceipt.create({
        data: {
          companyId,
          transferId: transfer.id,
          warehouseId: transfer.toWarehouseId,
          receiptNumber,
          receivedById: userId || null,
          notes: input.notes || null,
          hasDiscrepancy: anyDiscrepancy,
          discrepancyStatus: anyDiscrepancy ? "OPEN" : "NONE",
          items: { create: receiptItemsToCreate },
        },
        include: { items: true },
      });

      // Re-fetch items to compute authoritative next transfer status
      const refreshedItems = await tx.stockTransferItem.findMany({
        where: { transferId: transfer.id },
      });

      let totalPendingAcrossTransfer = 0;
      let totalDamagedAcrossTransfer = 0;
      for (const ri of refreshedItems) {
        const disp = Number(ri.dispatchedQty) > 0 ? Number(ri.dispatchedQty) : Number(ri.quantity);
        const accounted =
          Number(ri.receivedSellableQty) +
          Number(ri.receivedDamagedQty) +
          Number(ri.missingResolvedQty);
        totalPendingAcrossTransfer = roundQty(totalPendingAcrossTransfer + Math.max(0, disp - accounted));
        totalDamagedAcrossTransfer = roundQty(totalDamagedAcrossTransfer + Number(ri.receivedDamagedQty));
      }

      const nextStatus =
        totalPendingAcrossTransfer === 0
          ? "COMPLETED"
          : anyDiscrepancy || totalDamagedAcrossTransfer > 0
            ? "RECEIVING_DISCREPANCY"
            : "PARTIALLY_RECEIVED";

      const updatedTransfer = await tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: nextStatus,
          ...(nextStatus === "COMPLETED" ? { completedAt: new Date() } : {}),
        },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { product: { include: { unit: true } } } },
          receipts: { include: { items: true }, orderBy: { createdAt: "desc" } },
        },
      });

      return { updatedTransfer, receipt, totalReceivedNow, totalDamagedNow, anyDiscrepancy };
    });

    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: result.anyDiscrepancy
        ? "RECEIVING_DISCREPANCY"
        : result.updatedTransfer.status === "COMPLETED"
          ? "TRANSFER_RECEIVED"
          : "PARTIAL_RECEIPT",
      title: result.anyDiscrepancy
        ? `Receiving Discrepancy: ${result.updatedTransfer.transferNumber}`
        : `Stock Received: ${result.updatedTransfer.transferNumber}`,
      message: `Receipt ${result.receipt.receiptNumber} recorded at ${result.updatedTransfer.toWarehouse.name} (${result.totalReceivedNow} received, ${result.totalDamagedNow} damaged). Transfer status: ${result.updatedTransfer.status}.`,
      referenceType: "STOCK_TRANSFER_RECEIPT",
      referenceId: result.receipt.id,
      transferNumber: result.updatedTransfer.transferNumber,
      warehouseId: result.updatedTransfer.fromWarehouseId,
      actionUrl: `/stock-receiving?transferId=${result.updatedTransfer.id}`,
    });

    return {
      transfer: this.formatTransfer(result.updatedTransfer),
      receipt: result.receipt,
    };
  }

  /**
   * 4. Authorized Receiving Discrepancy Resolution (Return to Source or Approved Loss Write-Off)
   */
  async resolveTransferDiscrepancy(
    companyId: string,
    transferId: string,
    input: {
      resolutionType: "RETURNED_TO_SOURCE" | "APPROVED_LOSS_WRITEOFF";
      remarks: string;
      items?: Array<{ transferItemId: string; quantity: number }>;
    },
    userId?: string
  ) {
    if (!input.remarks || !input.remarks.trim()) {
      throw new BadRequestError("Resolution remarks are required for audit traceability.");
    }

    return await prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { product: true } },
        },
      });
      if (!transfer) throw new NotFoundError("Stock transfer not found.");

      const targetItems =
        input.items && input.items.length > 0
          ? input.items
          : transfer.items.map((it) => {
              const disp = Number(it.dispatchedQty) > 0 ? Number(it.dispatchedQty) : Number(it.quantity);
              const accounted =
                Number(it.receivedSellableQty) +
                Number(it.receivedDamagedQty) +
                Number(it.missingResolvedQty);
              return { transferItemId: it.id, quantity: roundQty(Math.max(0, disp - accounted)) };
            });

      let resolvedAny = false;
      for (const req of targetItems) {
        const trItem = transfer.items.find((i) => i.id === req.transferItemId);
        if (!trItem) continue;
        const disp = Number(trItem.dispatchedQty) > 0 ? Number(trItem.dispatchedQty) : Number(trItem.quantity);
        const accounted =
          Number(trItem.receivedSellableQty) +
          Number(trItem.receivedDamagedQty) +
          Number(trItem.missingResolvedQty);
        const remainingMissing = roundQty(Math.max(0, disp - accounted));
        const qty = roundQty(Math.min(Number(req.quantity || 0), remainingMissing));
        if (qty <= 0) continue;

        resolvedAny = true;

        if (input.resolutionType === "RETURNED_TO_SOURCE") {
          const prevBal = await tx.stockBalance.findUnique({
            where: {
              productId_warehouseId: {
                productId: trItem.productId,
                warehouseId: transfer.fromWarehouseId,
              },
            },
          });
          const prevQty = prevBal ? Number(prevBal.quantity) : 0;

          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: trItem.productId,
                warehouseId: transfer.fromWarehouseId,
              },
            },
            create: {
              productId: trItem.productId,
              warehouseId: transfer.fromWarehouseId,
              quantity: qty,
            },
            update: { quantity: { increment: qty } },
          });

          await tx.stockMovement.create({
            data: {
              productId: trItem.productId,
              warehouseId: transfer.fromWarehouseId,
              type: "TRANSFER_RETURN_TO_SOURCE",
              quantity: qty,
              previousQuantity: prevQty,
              resultingQuantity: roundQty(prevQty + qty),
              stockBucket: "SELLABLE",
              performedById: userId || null,
              referenceType: "STOCK_TRANSFER",
              referenceId: transfer.id,
              notes: `Discrepancy resolved (${transfer.transferNumber}): returned to source — ${input.remarks.trim()}`,
            },
          });
        } else {
          // APPROVED_LOSS_WRITEOFF: clears unresolved in-transit quantity permanently
          await tx.stockMovement.create({
            data: {
              productId: trItem.productId,
              warehouseId: transfer.toWarehouseId,
              type: "TRANSFER_LOSS_WRITEOFF",
              quantity: -qty,
              stockBucket: "IN_TRANSIT",
              performedById: userId || null,
              referenceType: "STOCK_TRANSFER",
              referenceId: transfer.id,
              notes: `Discrepancy resolved (${transfer.transferNumber}): approved transit loss write-off — ${input.remarks.trim()}`,
            },
          });
        }

        await tx.stockTransferItem.update({
          where: { id: trItem.id },
          data: { missingResolvedQty: { increment: qty } },
        });
      }

      if (!resolvedAny) {
        throw new BadRequestError("No unresolved missing quantities remain on this transfer.");
      }

      await tx.stockTransferReceipt.updateMany({
        where: { transferId: transfer.id, discrepancyStatus: "OPEN" },
        data: {
          discrepancyStatus: "RESOLVED",
          discrepancyResolution: `${input.resolutionType}: ${input.remarks.trim()}`,
          resolvedById: userId || null,
          resolvedAt: new Date(),
        },
      });

      const refreshedItems = await tx.stockTransferItem.findMany({
        where: { transferId: transfer.id },
      });
      const stillPending = refreshedItems.some((ri) => {
        const disp = Number(ri.dispatchedQty) > 0 ? Number(ri.dispatchedQty) : Number(ri.quantity);
        const accounted =
          Number(ri.receivedSellableQty) +
          Number(ri.receivedDamagedQty) +
          Number(ri.missingResolvedQty);
        return roundQty(disp - accounted) > 0;
      });

      const updated = await tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: stillPending ? "PARTIALLY_RECEIVED" : "COMPLETED",
          ...(!stillPending ? { completedAt: new Date() } : {}),
        },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { product: { include: { unit: true } } } },
          receipts: { include: { items: true }, orderBy: { createdAt: "desc" } },
        },
      });

      return this.formatTransfer(updated);
    });
  }

  /**
   * 5. List Transfers for Stock Receiving & In-Transit Dashboard
   */
  async listReceivingTransfers(
    companyId: string,
    filters: {
      status?: string;
      fromWarehouseId?: string;
      toWarehouseId?: string;
      fromStoreId?: string;
      toStoreId?: string;
      search?: string;
      onlyInTransit?: boolean;
    } = {},
    actor?: TransferActor
  ) {
    const where: any = { companyId };
    const andClauses: any[] = [];

    if (filters.fromWarehouseId) where.fromWarehouseId = filters.fromWarehouseId;
    if (filters.toWarehouseId) where.toWarehouseId = filters.toWarehouseId;
    if (filters.fromStoreId) andClauses.push({ fromWarehouse: { storeId: filters.fromStoreId } });
    if (filters.toStoreId) andClauses.push({ toWarehouse: { storeId: filters.toStoreId } });

    if (actor && !isMultiBranchRole(actor.role)) {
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

    if (filters.onlyInTransit) {
      where.status = { in: ["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"] };
    } else if (filters.status && filters.status !== "ALL") {
      where.status = filters.status;
    }
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      andClauses.push({
        OR: [
          { transferNumber: { contains: q } },
          { fromWarehouse: { name: { contains: q } } },
          { toWarehouse: { name: { contains: q } } },
          { items: { some: { product: { OR: [{ name: { contains: q } }, { articleCode: { contains: q } }, { sku: { contains: q } }] } } } },
        ],
      });
    }
    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const transfers = await prisma.stockTransfer.findMany({
      where,
      include: {
        fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
        receipts: { include: { items: true }, orderBy: { createdAt: "desc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    const locationMetaMap = new Map<string, TransferLocationMeta>();
    const transferIds = transfers.map((t) => t.id);
    if (transferIds.length > 0 && prisma.auditLog?.findMany) {
      try {
        const logs = await prisma.auditLog.findMany({
          where: {
            entityType: "STOCK_TRANSFER",
            entityId: { in: transferIds },
            action: "STOCK_TRANSFER_DRAFT_CREATED",
          },
          select: { entityId: true, newValues: true },
        });
        for (const log of logs) {
          if (log.entityId && !locationMetaMap.has(log.entityId)) {
            const parsed = parseTransferLocationMeta(log.newValues);
            if (parsed) locationMetaMap.set(log.entityId, parsed);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const formatted = transfers.map((t) => this.formatTransfer(t, locationMetaMap.get(t.id)));

    // Compute dynamic In-Transit KPIs
    const activeTransit = formatted.filter((t) =>
      ["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"].includes(t.status)
    );
    const totalInTransitQty = activeTransit.reduce((s, t) => s + t.pendingQty, 0);
    const totalInTransitArticles = activeTransit.reduce(
      (s, t) => s + t.items.filter((i: any) => i.pendingQty > 0).length,
      0
    );

    return {
      summary: {
        activeTransfers: activeTransit.length,
        totalInTransitArticles,
        totalInTransitQty: roundQty(totalInTransitQty),
        pendingReceivingCount: activeTransit.filter((t) => t.status === "IN_TRANSIT" || t.status === "DISPATCHED").length,
        partiallyReceivedCount: activeTransit.filter((t) => t.status === "PARTIALLY_RECEIVED").length,
        discrepancyCount: activeTransit.filter((t) => t.status === "RECEIVING_DISCREPANCY").length,
      },
      items: formatted,
    };
  }

  private formatTransfer(t: any, locationMeta?: TransferLocationMeta | null) {
    const fromLocationType: TransferLocationType = locationMeta?.fromLocationType || "WAREHOUSE";
    const toLocationType: TransferLocationType = locationMeta?.toLocationType || "WAREHOUSE";
    const fromStoreId = locationMeta?.fromStoreId || t.fromWarehouse?.storeId || null;
    const toStoreId = locationMeta?.toStoreId || t.toWarehouse?.storeId || null;
    const fromStoreName = locationMeta?.fromStoreName || t.fromWarehouse?.store?.name || null;
    const toStoreName = locationMeta?.toStoreName || t.toWarehouse?.store?.name || null;
    const fromDisp = formatLocationDisplay(fromLocationType, t.fromWarehouse?.name || "", fromStoreName);
    const toDisp = formatLocationDisplay(toLocationType, t.toWarehouse?.name || "", toStoreName);

    const isLegacyCompleted =
      t.status === "COMPLETED" &&
      (t.items || []).every((i: any) => Number(i.dispatchedQty || 0) === 0 && Number(i.receivedSellableQty || 0) === 0);

    const items = (t.items || []).map((i: any) => {
      const qty = Number(i.quantity || 0);
      const dispatchedQty = isLegacyCompleted ? qty : Number(i.dispatchedQty || 0);
      const receivedSellableQty = isLegacyCompleted ? qty : Number(i.receivedSellableQty || 0);
      const receivedDamagedQty = Number(i.receivedDamagedQty || 0);
      const missingResolvedQty = Number(i.missingResolvedQty || 0);
      const receivedTotalQty = roundQty(receivedSellableQty + receivedDamagedQty);
      const pendingQty =
        t.status === "DRAFT" || t.status === "CANCELLED"
          ? 0
          : roundQty(Math.max(0, dispatchedQty - receivedTotalQty - missingResolvedQty));

      return {
        id: i.id,
        productId: i.productId,
        articleCode: i.product?.articleCode || null,
        productName: i.product?.name || "Item",
        sku: i.product?.sku || "",
        unitName: i.product?.unit?.shortName || "Pcs",
        quantity: qty,
        dispatchedQty,
        receivedSellableQty,
        receivedDamagedQty,
        receivedTotalQty,
        missingResolvedQty,
        pendingQty,
        unitCost: Number(i.unitCost || 0),
        subtotal: Number(i.subtotal || 0),
      };
    });

    const dispatchedQty = items.reduce((s: number, i: any) => s + i.dispatchedQty, 0);
    const receivedQty = items.reduce((s: number, i: any) => s + i.receivedTotalQty, 0);
    const pendingQty = items.reduce((s: number, i: any) => s + i.pendingQty, 0);

    return {
      id: t.id,
      transferNumber: t.transferNumber,
      fromWarehouseId: t.fromWarehouseId,
      fromWarehouseName: t.fromWarehouse?.name || "",
      fromLocationType,
      fromStoreId,
      fromStoreName,
      fromLocationName: fromDisp.name,
      fromLocationLabel: fromDisp.label,
      toWarehouseId: t.toWarehouseId,
      toWarehouseName: t.toWarehouse?.name || "",
      toLocationType,
      toStoreId,
      toStoreName,
      toLocationName: toDisp.name,
      toLocationLabel: toDisp.label,
      status: t.status,
      shippingCharge: Number(t.shippingCharge || 0),
      notes: t.notes || "",
      totalArticles: items.length,
      totalQuantity: items.reduce((s: number, i: any) => s + i.quantity, 0),
      dispatchedQty: roundQty(dispatchedQty),
      receivedQty: roundQty(receivedQty),
      pendingQty: roundQty(pendingQty),
      dispatchedAt: t.dispatchedAt ? new Date(t.dispatchedAt).toISOString() : null,
      expectedArrivalAt: t.expectedArrivalAt ? new Date(t.expectedArrivalAt).toISOString() : null,
      completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : null,
      createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : null,
      items,
      receipts: (t.receipts || []).map((r: any) => ({
        id: r.id,
        receiptNumber: r.receiptNumber,
        hasDiscrepancy: r.hasDiscrepancy,
        discrepancyStatus: r.discrepancyStatus,
        discrepancyResolution: r.discrepancyResolution,
        notes: r.notes,
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
      })),
    };
  }

  /**
   * 6. Stock Count / Physical Audit Lifecycle
   */
  async listStockCounts(companyId: string, filters: { warehouseId?: string; status?: string } = {}) {
    const where: any = { companyId };
    if (filters.warehouseId) where.warehouseId = filters.warehouseId;
    if (filters.status && filters.status !== "ALL") where.status = filters.status;

    const counts = await prisma.stockCount.findMany({
      where,
      include: {
        warehouse: true,
        items: { include: { product: { include: { unit: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return {
      items: counts.map((c) => this.formatStockCount(c)),
    };
  }

  async createStockCount(
    companyId: string,
    input: {
      warehouseId: string;
      countType?: string;
      notes?: string | null;
      linkedTransferId?: string | null;
      items: Array<{ productId: string; physicalQty: number; remarks?: string | null }>;
    },
    userId?: string
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("Select at least one article for the stock count.");
    }
    const warehouse = await prisma.warehouse.findFirst({ where: { id: input.warehouseId, companyId } });
    if (!warehouse) throw new NotFoundError("Warehouse not found for your company.");

    const productIds = input.items.map((i) => i.productId);
    const [products, balances] = await Promise.all([
      prisma.product.findMany({ where: { id: { in: productIds }, companyId }, include: { unit: true } }),
      prisma.stockBalance.findMany({ where: { warehouseId: warehouse.id, productId: { in: productIds } } }),
    ]);
    const prodMap = new Map(products.map((p) => [p.id, p]));
    const balMap = new Map(balances.map((b) => [b.productId, Number(b.quantity)]));

    const itemCreates = input.items.map((it) => {
      const prod = prodMap.get(it.productId);
      if (!prod) throw new NotFoundError(`Product not found: ${it.productId}`);
      const physicalQty = Number(it.physicalQty || 0);
      validateWholeNumberForPieces(physicalQty, prod.unit?.shortName, prod.unit?.allowDecimal);
      const systemQty = balMap.get(prod.id) || 0;
      const variance = roundQty(physicalQty - systemQty);
      return {
        productId: prod.id,
        systemQty,
        physicalQty,
        shortageQty: variance < 0 ? Math.abs(variance) : 0,
        excessQty: variance > 0 ? variance : 0,
        variance,
        remarks: it.remarks || null,
      };
    });

    const auditNumber = `AUD-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

    const created = await prisma.stockCount.create({
      data: {
        companyId,
        warehouseId: warehouse.id,
        auditNumber,
        countType: input.countType || "SELECTED",
        status: "DRAFT",
        countedById: userId || null,
        linkedTransferId: input.linkedTransferId || null,
        baselineAt: new Date(),
        notes: input.notes || null,
        items: { create: itemCreates },
      },
      include: {
        warehouse: true,
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    return this.formatStockCount(created);
  }

  async submitStockCount(companyId: string, countId: string) {
    const existing = await prisma.stockCount.findFirst({ where: { id: countId, companyId }, include: { warehouse: true } });
    if (!existing) throw new NotFoundError("Stock count not found.");
    if (!["DRAFT", "IN_PROGRESS"].includes(existing.status)) {
      throw new AppError(409, `Cannot submit audit "${existing.auditNumber}" in status "${existing.status}".`);
    }

    const updated = await prisma.stockCount.update({
      where: { id: existing.id },
      data: { status: "SUBMITTED" },
      include: {
        warehouse: true,
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "AUDIT_SUBMITTED",
      title: `Stock Audit Submitted: ${updated.auditNumber}`,
      message: `Physical stock audit ${updated.auditNumber} at ${updated.warehouse.name} has been submitted for approval.`,
      referenceType: "STOCK_COUNT",
      referenceId: updated.id,
      warehouseId: updated.warehouseId,
      actionUrl: "/stock-count",
    });

    return this.formatStockCount(updated);
  }

  /**
   * Authorized Audit Approval:
   * - Reconciles concurrent stock movements since baselineAt so live POS sales during counting are NEVER overwritten.
   * - Posts net variance through the existing inventoryService.createAdjustment engine (zero duplicate engine!).
   */
  async approveStockCount(companyId: string, countId: string, approverId: string) {
    const count = await prisma.stockCount.findFirst({
      where: { id: countId, companyId },
      include: {
        warehouse: true,
        items: { include: { product: true } },
      },
    });
    if (!count) throw new NotFoundError("Stock count not found.");
    if (count.status === "APPROVED" || count.status === "ADJUSTMENT_POSTED" || count.status === "COMPLETED") {
      throw new AppError(409, `Audit "${count.auditNumber}" has already been approved.`);
    }
    if (!["DRAFT", "IN_PROGRESS", "SUBMITTED"].includes(count.status)) {
      throw new AppError(409, `Audit "${count.auditNumber}" cannot be approved from status "${count.status}".`);
    }

    // Reconcile concurrent movements since baselineAt
    const productIds = count.items.map((i) => i.productId);
    const subsequentMovements = await prisma.stockMovement.findMany({
      where: {
        warehouseId: count.warehouseId,
        productId: { in: productIds },
        createdAt: { gt: count.baselineAt },
      },
      select: { productId: true, quantity: true },
    });

    const deltaSinceBaseline = new Map<string, number>();
    for (const mv of subsequentMovements) {
      deltaSinceBaseline.set(
        mv.productId,
        roundQty((deltaSinceBaseline.get(mv.productId) || 0) + Number(mv.quantity || 0))
      );
    }

    const adjustmentItems: Array<{ productId: string; type: "ADD" | "SUBTRACT"; quantity: number; unitCost: number }> = [];
    for (const item of count.items) {
      const concurrentDelta = deltaSinceBaseline.get(item.productId) || 0;
      const expectedSystemNow = roundQty(Number(item.systemQty) + concurrentDelta);
      const netVariance = roundQty(Number(item.physicalQty) - expectedSystemNow);
      const unitCost = Number((item as any).product?.costPrice || 0);
      if (netVariance > 0) {
        adjustmentItems.push({ productId: item.productId, type: "ADD", quantity: netVariance, unitCost });
      } else if (netVariance < 0) {
        adjustmentItems.push({ productId: item.productId, type: "SUBTRACT", quantity: Math.abs(netVariance), unitCost });
      }
    }

    let linkedAdjustmentId: string | null = null;
    if (adjustmentItems.length > 0) {
      const adj = await inventoryService.createAdjustment(
        companyId,
        {
          warehouseId: count.warehouseId,
          type: "PHYSICAL_COUNT",
          referenceNo: count.auditNumber,
          reason: `Approved Stock Audit ${count.auditNumber}${count.notes ? `: ${count.notes}` : ""}`,
          items: adjustmentItems,
        },
        approverId
      );
      linkedAdjustmentId = adj.id;
    }

    const updated = await prisma.stockCount.update({
      where: { id: count.id },
      data: {
        status: linkedAdjustmentId ? "ADJUSTMENT_POSTED" : "COMPLETED",
        approvedById: approverId,
        approvedAt: new Date(),
        linkedAdjustmentId,
      },
      include: {
        warehouse: true,
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "AUDIT_APPROVED",
      title: `Stock Audit Approved: ${updated.auditNumber}`,
      message: `Physical stock audit ${updated.auditNumber} at ${updated.warehouse.name} has been approved${linkedAdjustmentId ? " and inventory adjustment posted" : " (zero variance)"}.`,
      referenceType: "STOCK_COUNT",
      referenceId: updated.id,
      warehouseId: updated.warehouseId,
      actionUrl: "/stock-count",
    });

    return this.formatStockCount(updated);
  }

  async rejectStockCount(companyId: string, countId: string, approverId: string, reason?: string) {
    const existing = await prisma.stockCount.findFirst({ where: { id: countId, companyId } });
    if (!existing) throw new NotFoundError("Stock count not found.");
    if (["ADJUSTMENT_POSTED", "COMPLETED"].includes(existing.status)) {
      throw new AppError(409, "Cannot reject an audit whose adjustment has already been posted.");
    }
    const updated = await prisma.stockCount.update({
      where: { id: existing.id },
      data: {
        status: "REJECTED",
        approvedById: approverId,
        approvedAt: new Date(),
        notes: reason ? `${existing.notes ? existing.notes + " | " : ""}Rejected: ${reason}` : existing.notes,
      },
      include: {
        warehouse: true,
        items: { include: { product: { include: { unit: true } } } },
      },
    });
    return this.formatStockCount(updated);
  }

  private formatStockCount(c: any) {
    return {
      id: c.id,
      auditNumber: c.auditNumber,
      warehouseId: c.warehouseId,
      warehouseName: c.warehouse?.name || "",
      countType: c.countType,
      status: c.status,
      linkedTransferId: c.linkedTransferId,
      linkedAdjustmentId: c.linkedAdjustmentId,
      baselineAt: c.baselineAt ? new Date(c.baselineAt).toISOString() : null,
      approvedAt: c.approvedAt ? new Date(c.approvedAt).toISOString() : null,
      notes: c.notes || "",
      createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : null,
      items: (c.items || []).map((i: any) => ({
        id: i.id,
        productId: i.productId,
        articleCode: i.product?.articleCode || null,
        productName: i.product?.name || "Item",
        sku: i.product?.sku || "",
        unitName: i.product?.unit?.shortName || "Pcs",
        systemQty: Number(i.systemQty || 0),
        physicalQty: Number(i.physicalQty || 0),
        shortageQty: Number(i.shortageQty || 0),
        excessQty: Number(i.excessQty || 0),
        variance: Number(i.variance || 0),
        remarks: i.remarks || "",
      })),
    };
  }

  /**
   * 7. Damaged Stock Management
   */
  async listDamagedStock(
    companyId: string,
    filters: { warehouseId?: string; source?: string; status?: string; search?: string } = {}
  ) {
    const where: any = { companyId };
    if (filters.warehouseId) where.warehouseId = filters.warehouseId;
    if (filters.source && filters.source !== "ALL") where.source = filters.source;
    if (filters.status && filters.status !== "ALL") where.resolutionStatus = filters.status;
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { damageNumber: { contains: q } },
        { reason: { contains: q } },
        { product: { OR: [{ name: { contains: q } }, { articleCode: { contains: q } }, { sku: { contains: q } }] } },
      ];
    }

    const rows = await prisma.damagedStock.findMany({
      where,
      include: {
        warehouse: true,
        product: { include: { unit: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 150,
    });

    const items = rows.map((d) => ({
      id: d.id,
      damageNumber: d.damageNumber,
      warehouseId: d.warehouseId,
      warehouseName: d.warehouse?.name || "",
      productId: d.productId,
      articleCode: d.product?.articleCode || null,
      productName: d.product?.name || "Item",
      sku: d.product?.sku || "",
      unitName: d.product?.unit?.shortName || "Pcs",
      quantity: Number(d.quantity || 0),
      remainingQty: Number(d.remainingQty || 0),
      source: d.source,
      reason: d.reason,
      description: d.description || "",
      imageUrl: d.imageUrl || null,
      linkedTransferId: d.linkedTransferId,
      linkedReturnId: d.linkedReturnId,
      proposedAction: d.proposedAction,
      approvalStatus: d.approvalStatus,
      resolutionStatus: d.resolutionStatus,
      resolvedAt: d.resolvedAt ? new Date(d.resolvedAt).toISOString() : null,
      createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : null,
    }));

    return {
      summary: {
        totalRecords: items.length,
        openDamagedQty: roundQty(items.reduce((s, i) => s + i.remainingQty, 0)),
      },
      items,
    };
  }

  /**
   * Report existing sellable warehouse stock as damaged:
   * Atomically deducts sellable StockBalance -> creates DamagedStock -> logs DAMAGED_OUT movement.
   */
  async reportDamagedStock(
    companyId: string,
    input: {
      warehouseId: string;
      productId: string;
      quantity: number;
      source?: string;
      reason: string;
      description?: string | null;
      imageUrl?: string | null;
      proposedAction?: string;
    },
    userId?: string
  ) {
    const qty = Number(input.quantity || 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BadRequestError("Damaged quantity must be greater than zero.");
    }
    if (!input.reason || !input.reason.trim()) {
      throw new BadRequestError("Damage reason is required.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const [warehouse, product] = await Promise.all([
        tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId } }),
        tx.product.findFirst({ where: { id: input.productId, companyId }, include: { unit: true } }),
      ]);
      if (!warehouse) throw new NotFoundError("Warehouse not found.");
      if (!product) throw new NotFoundError("Product not found.");
      validateWholeNumberForPieces(qty, product.unit?.shortName, product.unit?.allowDecimal);

      const prevBal = await tx.stockBalance.findUnique({
        where: { productId_warehouseId: { productId: product.id, warehouseId: warehouse.id } },
      });
      const prevQty = prevBal ? Number(prevBal.quantity) : 0;

      const deductRes = await deductAvailableSellableStockTx(tx, product.id, warehouse.id, qty);
      if (!deductRes.deducted) {
        throw new BadRequestError(
          `Insufficient available sellable stock for "${product.name}" at "${warehouse.name}". Available: ${deductRes.availableQty} (${deductRes.reservedQty} reserved), Requested damaged qty: ${qty}.`
        );
      }

      const damageNumber = `DMG-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
      const dmg = await tx.damagedStock.create({
        data: {
          companyId,
          warehouseId: warehouse.id,
          productId: product.id,
          damageNumber,
          quantity: qty,
          remainingQty: qty,
          source: input.source || "WAREHOUSE",
          reason: input.reason.trim(),
          description: input.description || null,
          imageUrl: input.imageUrl || null,
          reportedById: userId || null,
          proposedAction: input.proposedAction || "HOLD_FOR_INSPECTION",
          approvalStatus: "APPROVED",
          resolutionStatus: "OPEN",
        },
        include: { warehouse: true, product: { include: { unit: true } } },
      });

      await tx.stockMovement.create({
        data: {
          productId: product.id,
          warehouseId: warehouse.id,
          type: "DAMAGED_TRANSFER",
          quantity: -qty,
          previousQuantity: prevQty,
          resultingQuantity: roundQty(prevQty - qty),
          stockBucket: "SELLABLE",
          performedById: userId || null,
          referenceType: "DAMAGED_STOCK",
          referenceId: dmg.id,
          notes: `Moved to damaged stock (${damageNumber}): ${input.reason.trim()}`,
        },
      });

      return dmg;
    });

    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "DAMAGED_STOCK_REPORTED",
      title: `Damaged Stock Reported: ${created.damageNumber}`,
      message: `${Number(created.quantity)} ${created.product?.unit?.shortName || "Pcs"} of ${created.product?.name} reported damaged at ${created.warehouse?.name} (${created.reason}).`,
      referenceType: "DAMAGED_STOCK",
      referenceId: created.id,
      warehouseId: created.warehouseId,
      actionUrl: "/damaged-stock",
    });

    return created;
  }

  /**
   * Resolve Damaged Stock:
   * - RESTORE_TO_SELLABLE: deducts remainingQty on DamagedStock and increments sellable StockBalance
   * - WRITE_OFF / RETURN_TO_SUPPLIER: deducts remainingQty on DamagedStock WITHOUT deducting sellable again
   */
  async resolveDamagedStock(
    companyId: string,
    damageId: string,
    input: {
      action: "HOLD_FOR_INSPECTION" | "REPAIR" | "RESTORE_TO_SELLABLE" | "RETURN_TO_SUPPLIER" | "WRITE_OFF";
      quantity?: number;
      remarks?: string;
    },
    userId?: string
  ) {
    return await prisma.$transaction(async (tx) => {
      const dmg = await tx.damagedStock.findFirst({
        where: { id: damageId, companyId },
        include: { warehouse: true, product: { include: { unit: true } } },
      });
      if (!dmg) throw new NotFoundError("Damaged stock record not found.");

      const rem = Number(dmg.remainingQty || 0);
      if (rem <= 0 && !["HOLD_FOR_INSPECTION", "REPAIR"].includes(input.action)) {
        throw new AppError(409, `Damaged record "${dmg.damageNumber}" has already been fully resolved.`);
      }

      if (input.action === "HOLD_FOR_INSPECTION" || input.action === "REPAIR") {
        return await tx.damagedStock.update({
          where: { id: dmg.id },
          data: {
            resolutionStatus: input.action === "REPAIR" ? "REPAIRED" : "HOLD",
            description: input.remarks
              ? `${dmg.description ? dmg.description + " | " : ""}${input.remarks}`
              : dmg.description,
          },
        });
      }

      const qty = input.quantity !== undefined ? Number(input.quantity) : rem;
      validateWholeNumberForPieces(qty, dmg.product?.unit?.shortName, dmg.product?.unit?.allowDecimal);
      if (qty <= 0 || qty > rem) {
        throw new BadRequestError(`Resolution quantity (${qty}) must be between 1 and remaining damaged quantity (${rem}).`);
      }

      const nextRem = roundQty(rem - qty);

      if (input.action === "RESTORE_TO_SELLABLE") {
        const prevBal = await tx.stockBalance.findUnique({
          where: { productId_warehouseId: { productId: dmg.productId, warehouseId: dmg.warehouseId } },
        });
        const prevQty = prevBal ? Number(prevBal.quantity) : 0;

        await tx.stockBalance.upsert({
          where: { productId_warehouseId: { productId: dmg.productId, warehouseId: dmg.warehouseId } },
          create: { productId: dmg.productId, warehouseId: dmg.warehouseId, quantity: qty },
          update: { quantity: { increment: qty } },
        });

        await tx.stockMovement.create({
          data: {
            productId: dmg.productId,
            warehouseId: dmg.warehouseId,
            type: "DAMAGED_RESTORE",
            quantity: qty,
            previousQuantity: prevQty,
            resultingQuantity: roundQty(prevQty + qty),
            stockBucket: "SELLABLE",
            performedById: userId || null,
            referenceType: "DAMAGED_STOCK",
            referenceId: dmg.id,
            notes: `Restored from damaged stock (${dmg.damageNumber})${input.remarks ? `: ${input.remarks}` : ""}`,
          },
        });
      } else {
        // WRITE_OFF or RETURN_TO_SUPPLIER — never deduct sellable stock again!
        await tx.stockMovement.create({
          data: {
            productId: dmg.productId,
            warehouseId: dmg.warehouseId,
            type: input.action === "WRITE_OFF" ? "DAMAGED_WRITEOFF" : "DAMAGED_SUPPLIER_RETURN",
            quantity: -qty,
            stockBucket: "DAMAGED",
            performedById: userId || null,
            referenceType: "DAMAGED_STOCK",
            referenceId: dmg.id,
            notes: `${input.action} on ${dmg.damageNumber}${input.remarks ? `: ${input.remarks}` : ""}`,
          },
        });
      }

      const nextStatus =
        nextRem > 0
          ? "OPEN"
          : input.action === "RESTORE_TO_SELLABLE"
            ? "RESTORED"
            : input.action === "RETURN_TO_SUPPLIER"
              ? "RETURNED_TO_SUPPLIER"
              : "WRITTEN_OFF";

      return await tx.damagedStock.update({
        where: { id: dmg.id },
        data: {
          remainingQty: nextRem,
          resolutionStatus: nextStatus,
          resolvedById: userId || null,
          resolvedAt: nextRem === 0 ? new Date() : null,
        },
      });
    });
  }

  /**
   * 8. Enhanced Stock Movement History (reuses existing StockMovement table)
   */
  async getEnhancedMovements(
    companyId: string,
    options: {
      productId?: string;
      warehouseId?: string;
      type?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(200, Math.max(1, options.limit || 25));
    const skip = (page - 1) * limit;

    const where: any = { product: { companyId } };
    if (options.productId) where.productId = options.productId;
    if (options.warehouseId) where.warehouseId = options.warehouseId;
    if (options.type && options.type !== "ALL") where.type = options.type;
    if (options.startDate || options.endDate) {
      where.createdAt = {};
      if (options.startDate) where.createdAt.gte = new Date(options.startDate);
      if (options.endDate) {
        const end = new Date(options.endDate);
        end.setHours(23, 59, 59, 999);
        where.createdAt.lte = end;
      }
    }
    if (options.search && options.search.trim()) {
      const q = options.search.trim();
      where.OR = [
        { notes: { contains: q } },
        { referenceId: { contains: q } },
        { product: { OR: [{ name: { contains: q } }, { articleCode: { contains: q } }, { sku: { contains: q } }] } },
      ];
    }

    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        skip,
        take: limit,
        include: {
          product: { include: { unit: true, category: true, brand: true } },
          warehouse: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.stockMovement.count({ where }),
    ]);

    const performerIds = Array.from(
      new Set(movements.map((m) => m.performedById).filter(Boolean) as string[])
    );
    const performers =
      performerIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: performerIds } },
            select: { id: true, name: true, email: true },
          })
        : [];
    const performerMap = new Map(performers.map((u) => [u.id, u.name || u.email]));

    return {
      items: movements.map((m) => {
        const qty = Number(m.quantity || 0);
        return {
          id: m.id,
          productId: m.productId,
          articleCode: m.product?.articleCode || null,
          productName: m.product?.name || "",
          productSku: m.product?.sku || "",
          unitName: m.product?.unit?.shortName || "Pcs",
          categoryName: m.product?.category?.name || "",
          brandName: m.product?.brand?.name || "",
          warehouseId: m.warehouseId,
          warehouseName: m.warehouse?.name || "",
          type: m.type,
          quantity: qty,
          stockIn: qty > 0 ? qty : 0,
          stockOut: qty < 0 ? Math.abs(qty) : 0,
          previousQuantity: m.previousQuantity !== null ? Number(m.previousQuantity) : null,
          resultingQuantity: m.resultingQuantity !== null ? Number(m.resultingQuantity) : null,
          stockBucket: m.stockBucket || "SELLABLE",
          referenceType: m.referenceType || "",
          referenceId: m.referenceId || "",
          performedBy: m.performedById ? performerMap.get(m.performedById) || "Staff" : "System",
          notes: m.notes || "",
          createdAt: m.createdAt.toISOString(),
        };
      }),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * 9. Manage Stock Multi-Bucket Summary (Sellable, In-Transit, Damaged, Physical On-Hand)
   */
  async getStockBuckets(companyId: string, warehouseId?: string) {
    const [inTransitTransfers, damagedRows] = await Promise.all([
      prisma.stockTransfer.findMany({
        where: {
          companyId,
          status: { in: ["DISPATCHED", "IN_TRANSIT", "PARTIALLY_RECEIVED", "RECEIVING_DISCREPANCY"] },
          ...(warehouseId ? { toWarehouseId: warehouseId } : {}),
        },
        include: { items: true },
      }),
      prisma.damagedStock.findMany({
        where: {
          companyId,
          remainingQty: { gt: 0 },
          ...(warehouseId ? { warehouseId } : {}),
        },
      }),
    ]);

    const inTransitByProduct: Record<string, number> = {};
    for (const tr of inTransitTransfers) {
      for (const it of tr.items) {
        const disp = Number(it.dispatchedQty) > 0 ? Number(it.dispatchedQty) : Number(it.quantity);
        const accounted =
          Number(it.receivedSellableQty) +
          Number(it.receivedDamagedQty) +
          Number(it.missingResolvedQty);
        const rem = roundQty(Math.max(0, disp - accounted));
        if (rem > 0) {
          inTransitByProduct[it.productId] = roundQty((inTransitByProduct[it.productId] || 0) + rem);
        }
      }
    }

    const damagedByProduct: Record<string, number> = {};
    for (const d of damagedRows) {
      damagedByProduct[d.productId] = roundQty(
        (damagedByProduct[d.productId] || 0) + Number(d.remainingQty || 0)
      );
    }

    return { inTransitByProduct, damagedByProduct };
  }
}

export const stockLifecycleService = new StockLifecycleService();
