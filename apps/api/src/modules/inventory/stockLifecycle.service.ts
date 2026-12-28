import { prisma } from "@dreamspos/database";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import {
  deductAvailableSellableStockTx,
  isMultiBranchInventoryActor,
  isMultiBranchRole,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../../utils/branchScope";
import { inventoryService } from "./inventory.service";
import { stockNotificationsService } from "./stockNotifications.service";
import { parseKarachiDateRange } from "../finance/finance.service";
import { settingsService } from "../settings/settings.service";
import {
  getStockTransferPricingLabel,
  resolveTransferItemsPricing,
  roundMoney2,
} from "../../utils/stockTransferPricing";

export type TransferLocationType = "WAREHOUSE" | "STORE";

export interface TransferActor {
  id?: string;
  role?: string;
  storeId?: string | null;
  branchScope?: string | null;
  name?: string | null;
  email?: string | null;
}

export type MissingStockResolutionType =
  | "FOUND_AT_DESTINATION"
  | "RETURNED_TO_SOURCE"
  | "CONFIRMED_STOCK_LOSS";

const MISSING_STOCK_VIEW_ROLES = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "STORE_MANAGER",
  "CASHIER",
  "INVENTORY",
]);

const MISSING_STOCK_PRIVILEGED_RESOLVERS = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "STORE_MANAGER",
]);

function deriveMissingCaseStatus(
  missingQty: number,
  resolvedQty: number
): "UNRESOLVED" | "PARTIALLY_RESOLVED" | "RESOLVED" {
  if (resolvedQty >= missingQty && missingQty > 0) return "RESOLVED";
  if (resolvedQty > 0) return "PARTIALLY_RESOLVED";
  return "UNRESOLVED";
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
      items: Array<{
        productId: string;
        variantId?: string | null;
        quantity: number;
        unitCost?: number;
        unitPrice?: number | null;
      }>;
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
    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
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

    const [products, pricingConfig] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: input.items.map((i) => i.productId) }, companyId },
        include: { unit: true },
      }),
      settingsService.getStockTransferPricingConfig(companyId),
    ]);
    const prodMap = new Map(products.map((p) => [p.id, p]));

    for (const it of input.items) {
      const prod = prodMap.get(it.productId);
      if (!prod) throw new NotFoundError(`Product not found for your company: ${it.productId}`);
      validateWholeNumberForPieces(Number(it.quantity), prod.unit?.shortName, prod.unit?.allowDecimal);
      if (!pricingConfig.enabled && it.unitPrice !== undefined && it.unitPrice !== null) {
        const parsedPrice = Number(it.unitPrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          throw new BadRequestError("Transfer item price must be a valid non-negative number.");
        }
      }
    }

    const pricingResolution = resolveTransferItemsPricing(pricingConfig, prodMap, input.items);

    const itemCreates = input.items.map((it) => {
      const prod = prodMap.get(it.productId)!;
      const resolvedPricing = pricingResolution.resolvedByProductId.get(prod.id)!;
      return {
        productId: prod.id,
        ...(it.variantId ? { variantId: it.variantId } : {}),
        quantity: Number(it.quantity),
        dispatchedQty: 0,
        receivedSellableQty: 0,
        receivedDamagedQty: 0,
        missingResolvedQty: 0,
        unitCost: resolvedPricing.unitCost,
        unitPrice: resolvedPricing.unitPrice,
        appliedPricingCategory: resolvedPricing.appliedPricingCategory,
        subtotal: resolvedPricing.subtotal,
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
        pricingBasis: pricingResolution.pricingBasis,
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
   * 1b. Update an existing DRAFT Stock Transfer (strictly DRAFT-only, atomic, zero physical stock deduction).
   * Preserves original transfer ID, transferNumber, creator, and createdAt.
   */
  async updateDraftTransfer(
    companyId: string,
    transferId: string,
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
      items: Array<{
        productId: string;
        variantId?: string | null;
        quantity: number;
        unitCost?: number;
        unitPrice?: number | null;
      }>;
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

    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      if ((fromWh as any).storeId !== assignedStoreId) {
        throw new ForbiddenError(
          "You are not authorized to set a transfer source location outside your assigned branch."
        );
      }
    }

    const [products, pricingConfig] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: input.items.map((i) => i.productId) }, companyId },
        include: { unit: true },
      }),
      settingsService.getStockTransferPricingConfig(companyId),
    ]);
    const prodMap = new Map(products.map((p) => [p.id, p]));

    for (const it of input.items) {
      const prod = prodMap.get(it.productId);
      if (!prod) throw new NotFoundError(`Product not found for your company: ${it.productId}`);
      validateWholeNumberForPieces(Number(it.quantity), prod.unit?.shortName, prod.unit?.allowDecimal);
      if (!pricingConfig.enabled && it.unitPrice !== undefined && it.unitPrice !== null) {
        const parsedPrice = Number(it.unitPrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          throw new BadRequestError("Transfer item price must be a valid non-negative number.");
        }
      }
    }

    const pricingResolution = resolveTransferItemsPricing(pricingConfig, prodMap, input.items);

    const itemCreates = input.items.map((it) => {
      const prod = prodMap.get(it.productId)!;
      const resolvedPricing = pricingResolution.resolvedByProductId.get(prod.id)!;
      return {
        transferId,
        productId: prod.id,
        ...(it.variantId ? { variantId: it.variantId } : {}),
        quantity: Number(it.quantity),
        dispatchedQty: 0,
        receivedSellableQty: 0,
        receivedDamagedQty: 0,
        missingResolvedQty: 0,
        unitCost: resolvedPricing.unitCost,
        unitPrice: resolvedPricing.unitPrice,
        appliedPricingCategory: resolvedPricing.appliedPricingCategory,
        subtotal: resolvedPricing.subtotal,
      };
    });

    const locationMeta: TransferLocationMeta = {
      fromLocationType: fromResolved.locationType,
      fromStoreId: fromResolved.store?.id || null,
      fromStoreName: fromResolved.store?.name || null,
      toLocationType: toResolved.locationType,
      toStoreId: toResolved.store?.id || null,
      toStoreName: toResolved.store?.name || null,
    };

    const updatedAtIso = new Date().toISOString();

    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM stock_transfers WHERE id = ${transferId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const existing = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true, isActive: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true, isActive: true } } } },
          items: true,
        },
      });
      if (!existing) {
        throw new NotFoundError("Stock transfer not found.");
      }

      if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
        const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
        if (!assignedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        if ((existing.fromWarehouse as any)?.storeId !== assignedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to edit a stock transfer belonging to another branch."
          );
        }
      }

      const currentStatus = String(existing.status || "").toUpperCase();
      if (currentStatus !== "DRAFT") {
        throw new AppError(
          409,
          `Only DRAFT stock transfers can be edited. Transfer "${existing.transferNumber}" currently has status "${existing.status}".`
        );
      }

      const [movementCount, receiptCount, missingCount] = await Promise.all([
        typeof (tx as any).stockMovement?.count === "function"
          ? (tx as any).stockMovement.count({
              where: { referenceType: "STOCK_TRANSFER", referenceId: transferId },
            })
          : Promise.resolve(0),
        typeof (tx as any).stockTransferReceipt?.count === "function"
          ? (tx as any).stockTransferReceipt.count({ where: { transferId } })
          : Promise.resolve(0),
        typeof (tx as any).missingStockCase?.count === "function"
          ? (tx as any).missingStockCase.count({ where: { transferId } })
          : Promise.resolve(0),
      ]);

      if (movementCount > 0 || receiptCount > 0 || missingCount > 0) {
        throw new AppError(
          409,
          `Transfer "${existing.transferNumber}" already has posted inventory transactions and cannot be edited.`
        );
      }

      await tx.stockTransferItem.deleteMany({ where: { transferId: existing.id } });

      const saved = await tx.stockTransfer.update({
        where: { id: existing.id },
        data: {
          fromWarehouseId: fromWh.id,
          toWarehouseId: toWh.id,
          status: "DRAFT",
          shippingCharge: Number(input.shippingCharge || 0),
          pricingBasis: pricingResolution.pricingBasis,
          expectedArrivalAt: input.expectedArrivalAt ? new Date(input.expectedArrivalAt) : null,
          notes: input.notes !== undefined ? (input.notes || null) : existing.notes,
          items: {
            create: itemCreates.map(({ transferId: _tid, ...rest }) => rest),
          },
        },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          items: { include: { product: { include: { unit: true } } } },
        },
      });

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: userId || null,
            action: "STOCK_TRANSFER_DRAFT_UPDATED",
            entityType: "STOCK_TRANSFER",
            entityId: saved.id,
            oldValues: JSON.stringify({
              transferNumber: existing.transferNumber,
              fromWarehouseId: existing.fromWarehouseId,
              toWarehouseId: existing.toWarehouseId,
              shippingCharge: Number(existing.shippingCharge || 0),
              notes: existing.notes || null,
              itemCount: existing.items.length,
            }),
            newValues: JSON.stringify({
              transferNumber: saved.transferNumber,
              status: "DRAFT",
              updatedAt: updatedAtIso,
              fromWarehouseId: saved.fromWarehouseId,
              toWarehouseId: saved.toWarehouseId,
              shippingCharge: Number(saved.shippingCharge || 0),
              notes: saved.notes || null,
              itemCount: saved.items.length,
              totalQuantity: saved.items.reduce((s: number, i: any) => s + Number(i.quantity || 0), 0),
              ...locationMeta,
            }),
          },
        });
      }

      return saved;
    });

    return {
      ...this.formatTransfer(updated, locationMeta),
      updatedAt: updatedAtIso,
    };
  }

  /**
   * 1c. Delete an existing DRAFT Stock Transfer (strictly DRAFT-only, atomic, zero physical stock impact).
   */
  async deleteDraftTransfer(
    companyId: string,
    transferId: string,
    userId?: string,
    actor?: TransferActor
  ) {
    return prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM stock_transfers WHERE id = ${transferId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const existing = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true } } } },
          items: true,
        },
      });

      if (!existing) {
        throw new NotFoundError("Stock transfer not found.");
      }

      if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
        const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
        if (!assignedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        if ((existing.fromWarehouse as any)?.storeId !== assignedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to delete a stock transfer belonging to another branch."
          );
        }
      }

      const currentStatus = String(existing.status || "").toUpperCase();
      if (currentStatus !== "DRAFT") {
        throw new AppError(
          409,
          `Only DRAFT stock transfers can be deleted. Transfer "${existing.transferNumber}" currently has status "${existing.status}".`
        );
      }

      const [movementCount, receiptCount, missingCount] = await Promise.all([
        typeof (tx as any).stockMovement?.count === "function"
          ? (tx as any).stockMovement.count({
              where: { referenceType: "STOCK_TRANSFER", referenceId: transferId },
            })
          : Promise.resolve(0),
        typeof (tx as any).stockTransferReceipt?.count === "function"
          ? (tx as any).stockTransferReceipt.count({ where: { transferId } })
          : Promise.resolve(0),
        typeof (tx as any).missingStockCase?.count === "function"
          ? (tx as any).missingStockCase.count({ where: { transferId } })
          : Promise.resolve(0),
      ]);

      if (movementCount > 0 || receiptCount > 0 || missingCount > 0) {
        throw new AppError(
          409,
          `Transfer "${existing.transferNumber}" already has posted inventory transactions and cannot be deleted.`
        );
      }

      const deletedAtIso = new Date().toISOString();
      const itemCount = existing.items.length;
      const totalQuantity = existing.items.reduce((s: number, i: any) => s + Number(i.quantity || 0), 0);

      await tx.stockTransferItem.deleteMany({ where: { transferId: existing.id } });
      await tx.stockTransfer.delete({ where: { id: existing.id } });

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: userId || null,
            action: "STOCK_TRANSFER_DRAFT_DELETED",
            entityType: "STOCK_TRANSFER",
            entityId: existing.id,
            oldValues: JSON.stringify({
              transferNumber: existing.transferNumber,
              status: "DRAFT",
              fromWarehouseId: existing.fromWarehouseId,
              toWarehouseId: existing.toWarehouseId,
              itemCount,
              totalQuantity,
            }),
            newValues: JSON.stringify({
              transferNumber: existing.transferNumber,
              deleted: true,
              deletedAt: deletedAtIso,
            }),
          },
        });
      }

      return {
        deleted: true,
        id: existing.id,
        transferNumber: existing.transferNumber,
        deletedAt: deletedAtIso,
        message: "Draft stock transfer deleted successfully.",
      };
    });
  }

  /**
   * 2. Dispatch a DRAFT transfer (atomically deducts source sellable stock once -> enters IN_TRANSIT).
   * Does NOT add stock to destination until Stock Receiving confirms physical arrival.
   */
  async dispatchTransfer(
    companyId: string,
    transferId: string,
    userId?: string,
    actor?: TransferActor,
    options?: { confirmUpdatedPrices?: boolean }
  ) {
    const pricingConfig = await settingsService.getStockTransferPricingConfig(companyId);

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

      if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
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

      // Validate current pricing configuration & applicable product prices at draft confirmation
      let updatedPricingResolution: ReturnType<typeof resolveTransferItemsPricing> | null = null;
      if (pricingConfig.enabled) {
        const prodMap = new Map(transfer.items.map((it) => [it.productId, it.product]));
        updatedPricingResolution = resolveTransferItemsPricing(
          pricingConfig,
          prodMap,
          transfer.items.map((it) => ({
            productId: it.productId,
            quantity: Number(it.quantity),
            unitCost: Number(it.unitCost || 0),
          }))
        );

        const changes: Array<{
          productId: string;
          articleCode: string | null;
          productName: string;
          quantity: number;
          previousPrice: number | null;
          updatedPrice: number | null;
          previousBasis: string | null;
          updatedBasis: string | null;
        }> = [];

        const existingTransferBasis = (transfer as any).pricingBasis || null;
        for (const it of transfer.items) {
          const resolved = updatedPricingResolution.resolvedByProductId.get(it.productId)!;
          const prevPrice =
            it.unitPrice !== null && it.unitPrice !== undefined ? roundMoney2(Number(it.unitPrice)) : null;
          const nextPrice = resolved.unitPrice !== null ? roundMoney2(resolved.unitPrice) : null;
          const prevBasis = (it as any).appliedPricingCategory || existingTransferBasis || null;
          const nextBasis = resolved.appliedPricingCategory || null;

          if (prevPrice !== nextPrice || prevBasis !== nextBasis) {
            changes.push({
              productId: it.productId,
              articleCode: it.product?.articleCode || it.product?.sku || null,
              productName: it.product?.name || "Product",
              quantity: Number(it.quantity),
              previousPrice: prevPrice,
              updatedPrice: nextPrice,
              previousBasis: prevBasis,
              updatedBasis: nextBasis,
            });
          }
        }

        if (changes.length > 0 && !options?.confirmUpdatedPrices) {
          const basisLabel = getStockTransferPricingLabel(pricingConfig.defaultPricingCategory) || pricingConfig.defaultPricingCategory;
          const err: any = new Error(
            `Transfer prices or pricing basis (${basisLabel}) have changed since this draft was saved. Please review the updated prices before confirming.`
          );
          err.statusCode = 409;
          err.code = "DRAFT_PRICES_CHANGED";
          err.pricingBasis = pricingConfig.defaultPricingCategory;
          err.pricingBasisLabel = basisLabel;
          err.changes = changes;
          throw err;
        }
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

        const resolvedItemPricing = updatedPricingResolution?.resolvedByProductId.get(item.productId);
        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: {
            dispatchedQty: qty,
            ...(resolvedItemPricing
              ? {
                  unitPrice: resolvedItemPricing.unitPrice,
                  appliedPricingCategory: resolvedItemPricing.appliedPricingCategory,
                  subtotal: resolvedItemPricing.subtotal,
                }
              : {}),
          },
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
          ...(updatedPricingResolution
            ? { pricingBasis: updatedPricingResolution.pricingBasis }
            : {}),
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
      items: Array<{
        productId: string;
        variantId?: string | null;
        quantity: number;
        unitCost?: number;
        unitPrice?: number | null;
      }>;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    const draft = await this.createDraftTransfer(companyId, input, userId, actor);
    const dispatched = await this.dispatchTransfer(companyId, draft.id, userId, actor, {
      confirmUpdatedPrices: true,
    });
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
      confirmMissing?: boolean;
      receiverType?: "SELF" | "OTHER" | string;
      physicalReceiverName?: string | null;
      physicalReceiverDesignation?: string | null;
      items: Array<{
        transferItemId: string;
        actualReceivedQty: number;
        damagedQty?: number;
        missingQty?: number;
        confirmMissing?: boolean;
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

    const formatRoleDisplay = (roleCode?: string | null): string | null => {
      if (!roleCode) return null;
      const clean = String(roleCode).trim().replace(/_/g, " ").toLowerCase();
      if (!clean) return null;
      return clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
    };

    const rawReceiverType = input.receiverType !== undefined && input.receiverType !== null && String(input.receiverType).trim() !== ""
      ? String(input.receiverType).trim().toUpperCase()
      : "SELF";
    if (rawReceiverType !== "SELF" && rawReceiverType !== "OTHER") {
      throw new BadRequestError("Invalid receiver type. Must be SELF or OTHER.");
    }

    // Automatically derive authenticated recorder identity & active status from session/DB (never trust client-submitted user IDs)
    let recordedByName: string | null = actor?.name || actor?.email || null;
    let recordedByRole: string | null = actor?.role ? String(actor.role).trim() : null;
    let resolvedStoreId = actor?.storeId ? String(actor.storeId).trim() : "";
    let isActiveUser = true;
    if (userId && typeof (prisma as any).user?.findUnique === "function") {
      try {
        const dbUser = await (prisma as any).user.findUnique({
          where: { id: userId },
          select: { name: true, email: true, storeId: true, isActive: true, role: { select: { name: true } } },
        });
        if (dbUser) {
          recordedByName = dbUser.name || dbUser.email || recordedByName;
          if (dbUser.role?.name) recordedByRole = String(dbUser.role.name).trim();
          if (!resolvedStoreId && dbUser.storeId) resolvedStoreId = String(dbUser.storeId).trim();
          if (dbUser.isActive === false) isActiveUser = false;
        }
      } catch {
        // Non-fatal in mocked unit tests
      }
    }
    if (!isActiveUser) {
      throw new ForbiddenError("Your user account is inactive and cannot receive stock.");
    }

    // INVENTORY role (including Central All Stores) has view/monitoring access only to Stock Receiving
    const effectiveActorRole = String(recordedByRole || actor?.role || "").trim().toUpperCase();
    if (effectiveActorRole === "INVENTORY") {
      throw new ForbiddenError(
        "Users with the INVENTORY role have view-only access to Stock Receiving and are not authorized to receive stock."
      );
    }

    let physicalReceiverName: string;
    let physicalReceiverDesignation: string | null;
    if (rawReceiverType === "SELF") {
      physicalReceiverName = recordedByName || "Not Recorded";
      physicalReceiverDesignation = formatRoleDisplay(recordedByRole);
    } else {
      const trimmedManualName =
        typeof input.physicalReceiverName === "string" ? input.physicalReceiverName.trim() : "";
      if (!trimmedManualName) {
        throw new BadRequestError("Receiver Full Name is required when Other Person is selected.");
      }
      if (trimmedManualName.length > 120) {
        throw new BadRequestError("Receiver Full Name must be 120 characters or fewer.");
      }
      const trimmedManualDesig =
        typeof input.physicalReceiverDesignation === "string"
          ? input.physicalReceiverDesignation.trim()
          : "";
      physicalReceiverName = trimmedManualName;
      physicalReceiverDesignation = trimmedManualDesig ? trimmedManualDesig.slice(0, 120) : null;
    }

    const receiverName = recordedByName;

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

      if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
        if (!resolvedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        const destStoreId = (transfer.toWarehouse as any)?.storeId
          ? String((transfer.toWarehouse as any).storeId).trim()
          : "";
        if (!destStoreId || destStoreId !== resolvedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to receive stock for a destination outside your assigned store."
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
      let totalMissingReportedNow = 0;

      const receiptItemsToCreate: Array<{
        transferItemId: string;
        productId: string;
        actualReceivedQty: number;
        damagedQty: number;
        acceptedSellableQty: number;
        missingQty: number;
        remarks: string | null;
      }> = [];

      const missingCasesToCreate: Array<{
        transferItemId: string;
        productId: string;
        transferredQty: number;
        receivedQty: number;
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
        const prevReceived = roundQty(
          Number(trItem.receivedSellableQty || 0) + Number(trItem.receivedDamagedQty || 0)
        );
        const prevMissingAccounted = Math.max(
          Number((trItem as any).missingReportedQty || 0),
          Number(trItem.missingResolvedQty || 0)
        );
        const prevAccounted = roundQty(prevReceived + prevMissingAccounted);
        const remainingPending = roundQty(Math.max(0, dispatched - prevAccounted));

        const actualReceived = Number(reqItem.actualReceivedQty || 0);
        const damaged = Number(reqItem.damagedQty || 0);
        const confirmedMissing = Number(reqItem.missingQty || 0);

        validateWholeNumberForPieces(actualReceived, trItem.product?.unit?.shortName, trItem.product?.unit?.allowDecimal);
        validateWholeNumberForPieces(damaged, trItem.product?.unit?.shortName, trItem.product?.unit?.allowDecimal);
        validateWholeNumberForPieces(confirmedMissing, trItem.product?.unit?.shortName, trItem.product?.unit?.allowDecimal);

        if (actualReceived < 0 || damaged < 0 || confirmedMissing < 0) {
          throw new BadRequestError("Received, damaged, and missing quantities cannot be negative.");
        }
        if (damaged > actualReceived) {
          throw new BadRequestError(
            `Damaged quantity (${damaged}) cannot exceed actual received quantity (${actualReceived}) for "${trItem.product.name}".`
          );
        }
        if (confirmedMissing > 0 && reqItem.confirmMissing !== true && input.confirmMissing !== true) {
          throw new BadRequestError(
            `Explicit confirmation is required before reporting ${confirmedMissing} missing unit(s) for "${trItem.product.name}".`
          );
        }
        if (roundQty(actualReceived + confirmedMissing) > remainingPending) {
          throw new BadRequestError(
            `Actual received (${actualReceived}) plus confirmed missing (${confirmedMissing}) exceeds remaining pending dispatched quantity (${remainingPending}) for "${trItem.product.name}". Unexpected excess requires an authorized discrepancy workflow.`
          );
        }
        if (actualReceived === 0 && confirmedMissing === 0) continue;

        const acceptedSellable = roundQty(actualReceived - damaged);
        const stillInTransitAfter = roundQty(Math.max(0, remainingPending - actualReceived - confirmedMissing));
        if (damaged > 0 || confirmedMissing > 0) {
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
              type: stillInTransitAfter > 0 ? "TRANSFER_PARTIAL_RECEIVE" : "TRANSFER_RECEIVE",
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

        // 3. Explicit confirmed missing quantity (never added to sellable, never deducts source again, removed from In-Transit)
        if (confirmedMissing > 0) {
          missingCasesToCreate.push({
            transferItemId: trItem.id,
            productId: trItem.productId,
            transferredQty: dispatched,
            receivedQty: roundQty(prevReceived + actualReceived),
            missingQty: confirmedMissing,
            remarks: (reqItem.remarks && reqItem.remarks.trim()) || (input.notes && input.notes.trim()) || null,
          });

          await tx.stockMovement.create({
            data: {
              productId: trItem.productId,
              warehouseId: transfer.toWarehouseId,
              type: "MISSING_STOCK_REPORTED",
              quantity: confirmedMissing,
              stockBucket: "MISSING",
              performedById: userId || null,
              referenceType: "STOCK_TRANSFER_RECEIPT",
              referenceId: transfer.id,
              notes: `Confirmed missing on receipt ${receiptNumber} (${transfer.transferNumber})${reqItem.remarks ? ` — ${reqItem.remarks.trim()}` : ""}`,
            },
          });
        }

        // 4. Update cumulative received & explicitly reported missing quantities on StockTransferItem
        await tx.stockTransferItem.update({
          where: { id: trItem.id },
          data: {
            ...(acceptedSellable > 0 ? { receivedSellableQty: { increment: acceptedSellable } } : {}),
            ...(damaged > 0 ? { receivedDamagedQty: { increment: damaged } } : {}),
            ...(confirmedMissing > 0 ? { missingReportedQty: { increment: confirmedMissing } } : {}),
          },
        });

        receiptItemsToCreate.push({
          transferItemId: trItem.id,
          productId: trItem.productId,
          actualReceivedQty: actualReceived,
          damagedQty: damaged,
          acceptedSellableQty: acceptedSellable,
          missingQty: confirmedMissing,
          remarks: reqItem.remarks || null,
        });

        totalReceivedNow += actualReceived;
        totalDamagedNow += damaged;
        totalMissingReportedNow += confirmedMissing;
      }

      if (receiptItemsToCreate.length === 0) {
        throw new BadRequestError("At least one item must have a received or confirmed missing quantity greater than zero.");
      }

      const receipt = await tx.stockTransferReceipt.create({
        data: {
          companyId,
          transferId: transfer.id,
          warehouseId: transfer.toWarehouseId,
          receiptNumber,
          receivedById: userId || null,
          receivedByName: recordedByName,
          recordedByRole: recordedByRole || null,
          receiverType: rawReceiverType,
          physicalReceiverName,
          physicalReceiverDesignation,
          notes: input.notes || null,
          hasDiscrepancy: anyDiscrepancy,
          discrepancyStatus: anyDiscrepancy ? "OPEN" : "NONE",
          items: { create: receiptItemsToCreate },
        },
        include: { items: true },
      });

      const createdMissingCases: any[] = [];
      if (missingCasesToCreate.length > 0 && (tx as any).missingStockCase?.create) {
        for (let idx = 0; idx < missingCasesToCreate.length; idx++) {
          const mc = missingCasesToCreate[idx];
          const caseNumber = `MIS-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}-${idx + 1}`;
          const createdCase = await (tx as any).missingStockCase.create({
            data: {
              caseNumber,
              companyId,
              transferId: transfer.id,
              transferItemId: mc.transferItemId,
              receiptId: receipt.id,
              productId: mc.productId,
              fromWarehouseId: transfer.fromWarehouseId,
              toWarehouseId: transfer.toWarehouseId,
              transferredQty: mc.transferredQty,
              receivedQty: mc.receivedQty,
              missingQty: mc.missingQty,
              resolvedQty: 0,
              reportedById: userId || null,
              reportedByName: receiverName,
              reportedAt: new Date(),
              remarks: mc.remarks,
              status: "UNRESOLVED",
            },
          });
          createdMissingCases.push(createdCase);
        }
      }

      if ((tx as any).auditLog?.create) {
        await (tx as any).auditLog.create({
          data: {
            userId: userId || null,
            action: "STOCK_TRANSFER_RECEIVED",
            entityType: "STOCK_TRANSFER_RECEIPT",
            entityId: receipt.id,
            newValues: JSON.stringify({
              receiptNumber,
              transferId: transfer.id,
              transferNumber: transfer.transferNumber,
              destinationWarehouseId: transfer.toWarehouseId,
              destinationStoreId: (transfer.toWarehouse as any)?.storeId || null,
              receivedById: userId || null,
              receivedByName: recordedByName,
              recordedByRole: recordedByRole || null,
              receiverType: rawReceiverType,
              physicalReceiverName,
              physicalReceiverDesignation,
              totalReceivedNow,
              totalDamagedNow,
              totalMissingReportedNow,
            }),
          },
        });
      }

      // Re-fetch items to compute authoritative next transfer status
      const refreshedItems = await tx.stockTransferItem.findMany({
        where: { transferId: transfer.id },
      });

      let totalPendingReceiving = 0;
      let totalUnresolvedMissing = 0;
      let totalDamagedAcrossTransfer = 0;
      for (const ri of refreshedItems) {
        const disp = Number(ri.dispatchedQty) > 0 ? Number(ri.dispatchedQty) : Number(ri.quantity);
        const recTotal = Number(ri.receivedSellableQty || 0) + Number(ri.receivedDamagedQty || 0);
        const missRep = Number((ri as any).missingReportedQty || 0);
        const missRes = Number(ri.missingResolvedQty || 0);
        const missAccounted = Math.max(missRep, missRes);
        totalPendingReceiving = roundQty(totalPendingReceiving + Math.max(0, disp - recTotal - missAccounted));
        totalUnresolvedMissing = roundQty(totalUnresolvedMissing + Math.max(0, missRep - missRes));
        totalDamagedAcrossTransfer = roundQty(totalDamagedAcrossTransfer + Number(ri.receivedDamagedQty || 0));
      }

      const nextStatus =
        totalPendingReceiving === 0 && totalUnresolvedMissing === 0
          ? "COMPLETED"
          : totalUnresolvedMissing > 0 || anyDiscrepancy || totalDamagedAcrossTransfer > 0
            ? "RECEIVING_DISCREPANCY"
            : "PARTIALLY_RECEIVED";

      const updatedTransfer = await tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: nextStatus,
          ...(nextStatus === "COMPLETED" ? { completedAt: new Date() } : {}),
        },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          items: { include: { product: { include: { unit: true } } } },
          receipts: { include: { items: true }, orderBy: { createdAt: "desc" } },
        },
      });

      return {
        updatedTransfer,
        receipt,
        createdMissingCases,
        totalReceivedNow,
        totalDamagedNow,
        totalMissingReportedNow,
        anyDiscrepancy,
      };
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
      message: `Receipt ${result.receipt.receiptNumber} recorded at ${result.updatedTransfer.toWarehouse.name} (${result.totalReceivedNow} received, ${result.totalDamagedNow} damaged, ${result.totalMissingReportedNow} missing). Transfer status: ${result.updatedTransfer.status}.`,
      referenceType: "STOCK_TRANSFER_RECEIPT",
      referenceId: result.receipt.id,
      transferNumber: result.updatedTransfer.transferNumber,
      warehouseId: result.updatedTransfer.fromWarehouseId,
      actionUrl:
        result.totalMissingReportedNow > 0
          ? `/missing-stock`
          : `/stock-receiving?transferId=${result.updatedTransfer.id}`,
    });

    return {
      transfer: this.formatTransfer(result.updatedTransfer),
      receipt: result.receipt,
      missingCases: result.createdMissingCases,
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
    userId?: string,
    actor?: TransferActor
  ) {
    if (!input.remarks || !input.remarks.trim()) {
      throw new BadRequestError("Resolution remarks are required for audit traceability.");
    }

    let resolverName: string | null = actor?.name || actor?.email || null;
    let resolvedStoreId = actor?.storeId ? String(actor.storeId).trim() : "";
    let isActiveUser = true;
    if (userId && typeof (prisma as any).user?.findUnique === "function") {
      try {
        const dbUser = await (prisma as any).user.findUnique({
          where: { id: userId },
          select: { name: true, email: true, storeId: true, isActive: true },
        });
        if (dbUser) {
          resolverName = dbUser.name || dbUser.email || resolverName;
          if (!resolvedStoreId && dbUser.storeId) resolvedStoreId = String(dbUser.storeId).trim();
          if (dbUser.isActive === false) isActiveUser = false;
        }
      } catch {
        // Non-fatal in mocked unit tests
      }
    }
    if (!isActiveUser) {
      throw new ForbiddenError("Your user account is inactive and cannot resolve missing stock.");
    }

    return await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM stock_transfers WHERE id = ${transferId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const transfer = await tx.stockTransfer.findFirst({
        where: { id: transferId, companyId },
        include: {
          fromWarehouse: { include: { store: { select: { id: true, name: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true } } } },
          items: { include: { product: true } },
        },
      });
      if (!transfer) throw new NotFoundError("Stock transfer not found.");

      // Enforce destination-store authorization for store-scoped roles (e.g., CASHIER)
      if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
        if (!resolvedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        const destStoreId = (transfer.toWarehouse as any)?.storeId
          ? String((transfer.toWarehouse as any).storeId).trim()
          : "";
        if (!destStoreId || destStoreId !== resolvedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to resolve missing quantities on behalf of another store."
          );
        }
      }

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

      if ((tx as any).auditLog?.create) {
        await (tx as any).auditLog.create({
          data: {
            userId: userId || null,
            action: "STOCK_TRANSFER_DISCREPANCY_RESOLVED",
            entityType: "STOCK_TRANSFER",
            entityId: transfer.id,
            newValues: JSON.stringify({
              transferNumber: transfer.transferNumber,
              resolutionType: input.resolutionType,
              remarks: input.remarks.trim(),
              resolvedById: userId || null,
              resolvedByName: resolverName,
              destinationStoreId: (transfer.toWarehouse as any)?.storeId || null,
            }),
          },
        });
      }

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

    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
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

  /**
   * 5A-2. Read-only Stock Receiving Slip payload for a transfer's saved receiving receipt(s).
   * Enforces company and branch isolation, resolves authentic historical user identities
   * (Transferred By, Dispatched By, Received By + Role + Location, Verified By), and never mutates stock.
   */
  async getReceivingSlipData(
    companyId: string,
    transferId: string,
    actor?: TransferActor
  ) {
    const transfer = await prisma.stockTransfer.findFirst({
      where: { id: transferId, companyId },
      include: {
        fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
        receipts: {
          include: {
            items: {
              include: {
                product: { include: { unit: true } },
                transferItem: true,
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!transfer) {
      throw new NotFoundError("Stock transfer not found for your company.");
    }

    // Enforce branch isolation for non-multi-branch actors (e.g., branch-specific CASHIER / single-store INVENTORY)
    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      const fromStoreId = (transfer.fromWarehouse as any)?.storeId || null;
      const toStoreId = (transfer.toWarehouse as any)?.storeId || null;
      if (fromStoreId !== assignedStoreId && toStoreId !== assignedStoreId) {
        throw new ForbiddenError(
          "Forbidden: You are not authorized to view receiving slips for another store/branch."
        );
      }
    }

    const rawReceipts = Array.isArray((transfer as any).receipts) ? (transfer as any).receipts : [];
    if (rawReceipts.length === 0) {
      throw new NotFoundError(
        "No stock receiving record exists for this transfer yet. Receive stock before generating a receiving slip."
      );
    }

    // Fetch transfer location metadata & audit actors (creator / dispatcher)
    let locationMeta: TransferLocationMeta | null = null;
    let auditCreatorId: string | null = null;
    let auditDispatcherId: string | null = null;
    if (prisma.auditLog?.findMany) {
      try {
        const logs = await prisma.auditLog.findMany({
          where: {
            entityType: "STOCK_TRANSFER",
            entityId: transfer.id,
            action: { in: ["STOCK_TRANSFER_DRAFT_CREATED", "STOCK_TRANSFER_CREATED", "STOCK_TRANSFER_DISPATCHED"] },
          },
          orderBy: { createdAt: "asc" },
          select: { action: true, userId: true, newValues: true },
        });
        for (const log of logs) {
          if (log.action === "STOCK_TRANSFER_DRAFT_CREATED" || log.action === "STOCK_TRANSFER_CREATED") {
            if (!auditCreatorId && log.userId) auditCreatorId = log.userId;
            if (!locationMeta) {
              const parsed = parseTransferLocationMeta(log.newValues);
              if (parsed) locationMeta = parsed;
            }
          }
          if (log.action === "STOCK_TRANSFER_DISPATCHED" && log.userId) {
            auditDispatcherId = log.userId;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const creatorUserId = (transfer as any).createdById || auditCreatorId || null;
    const dispatcherUserId = (transfer as any).dispatchedById || auditDispatcherId || null;

    // Collect all user IDs referenced across transfer & receipts for a single lookup
    const userIdSet = new Set<string>();
    if (creatorUserId) userIdSet.add(creatorUserId);
    if (dispatcherUserId) userIdSet.add(dispatcherUserId);
    for (const r of rawReceipts) {
      if (r.receivedById) userIdSet.add(r.receivedById);
      if (r.resolvedById) userIdSet.add(r.resolvedById);
    }

    const userMap = new Map<string, { id: string; name: string; role: string; storeName: string | null; branchScope: string }>();
    if (userIdSet.size > 0 && prisma.user?.findMany) {
      try {
        const users = await prisma.user.findMany({
          where: { id: { in: Array.from(userIdSet) } },
          select: {
            id: true,
            name: true,
            branchScope: true,
            role: { select: { name: true } },
            store: { select: { name: true } },
          },
        });
        for (const u of users) {
          const roleName = u.role?.name || "";
          const scope = String((u as any).branchScope || "SINGLE_STORE").toUpperCase();
          userMap.set(u.id, {
            id: u.id,
            name: u.name,
            role: roleName,
            storeName: scope === "CENTRAL" && roleName === "INVENTORY" ? "Central (All Stores)" : (u.store?.name || null),
            branchScope: scope,
          });
        }
      } catch {
        // Non-fatal
      }
    }

    const formatted = this.formatTransfer(transfer, locationMeta);
    const creatorUser = creatorUserId ? userMap.get(creatorUserId) || null : null;
    const dispatcherUser = dispatcherUserId ? userMap.get(dispatcherUserId) || null : null;

    const transferItemsById = new Map<string, any>();
    for (const ti of formatted.items) {
      transferItemsById.set(ti.id, ti);
    }

    const receipts = rawReceipts.map((r: any, idx: number) => {
      const receiverDb = r.receivedById ? userMap.get(r.receivedById) || null : null;
      const verifierDb = r.resolvedById ? userMap.get(r.resolvedById) || null : null;
      const recordedByName =
        receiverDb?.name || (r.receivedByName ? String(r.receivedByName).trim() : "") || "Not Recorded";
      const recordedByRole =
        (r.recordedByRole ? String(r.recordedByRole).trim() : null) || receiverDb?.role || null;

      const receiverType = r.receiverType ? String(r.receiverType).trim().toUpperCase() : null;
      const rawPhysicalName = r.physicalReceiverName ? String(r.physicalReceiverName).trim() : "";
      const rawPhysicalDesignation = r.physicalReceiverDesignation
        ? String(r.physicalReceiverDesignation).trim()
        : "";
      const physicalReceiverSeparatelyRecorded = Boolean(receiverType || rawPhysicalName);
      const physicalReceiverName = physicalReceiverSeparatelyRecorded
        ? rawPhysicalName || recordedByName
        : null;
      const physicalReceiverDesignation = physicalReceiverSeparatelyRecorded
        ? rawPhysicalDesignation || null
        : null;

      const receiverLocation =
        receiverDb?.storeName ||
        (formatted.toLocationType === "STORE" ? formatted.toLocationName : formatted.toWarehouseName) ||
        null;

      const receiptItems = (r.items || []).map((ri: any, itemIdx: number) => {
        const ti = transferItemsById.get(ri.transferItemId) || null;
        const dispatchedQty = ti ? Number(ti.dispatchedQty || 0) : Number(ri.transferItem?.dispatchedQty || ri.transferItem?.quantity || 0);
        const receiptGoodQty = roundQty(Number(ri.acceptedSellableQty ?? ri.actualReceivedQty ?? 0));
        const receiptActualQty = roundQty(Number(ri.actualReceivedQty || 0));
        const receiptDamagedQty = roundQty(Number(ri.damagedQty || 0));
        const receiptMissingQty = roundQty(Number(ri.missingQty || 0));
        const cumulativeReceivedQty = ti ? Number(ti.receivedSellableQty || 0) : receiptGoodQty;
        const cumulativeDamagedQty = ti ? Number(ti.receivedDamagedQty || 0) : receiptDamagedQty;
        const cumulativeMissingQty = ti ? Number(ti.missingReportedQty || 0) : receiptMissingQty;
        const pendingQty = ti ? Number(ti.pendingQty || 0) : 0;

        return {
          srNo: itemIdx + 1,
          transferItemId: ri.transferItemId,
          productId: ri.productId,
          articleCode: ri.product?.articleCode || ti?.articleCode || ri.product?.sku || "—",
          productName: ri.product?.name || ti?.productName || "Item",
          sku: ri.product?.sku || ti?.sku || "",
          unitName: ri.product?.unit?.shortName || ti?.unitName || "Pcs",
          dispatchedQty: roundQty(dispatchedQty),
          receiptReceivedQty: receiptGoodQty,
          receiptActualReceivedQty: receiptActualQty,
          receiptDamagedQty,
          receiptMissingQty,
          cumulativeReceivedQty: roundQty(cumulativeReceivedQty),
          cumulativeDamagedQty: roundQty(cumulativeDamagedQty),
          cumulativeMissingQty: roundQty(cumulativeMissingQty),
          pendingQty: roundQty(pendingQty),
          remarks: ri.remarks || "",
        };
      });

      const summary = {
        totalArticles: receiptItems.length,
        totalDispatchedQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.dispatchedQty, 0)),
        totalReceivedQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.receiptReceivedQty, 0)),
        totalDamagedQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.receiptDamagedQty, 0)),
        totalMissingQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.receiptMissingQty, 0)),
        totalPendingQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.pendingQty, 0)),
        cumulativeReceivedQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.cumulativeReceivedQty, 0)),
        cumulativeDamagedQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.cumulativeDamagedQty, 0)),
        cumulativeMissingQty: roundQty(receiptItems.reduce((s: number, it: any) => s + it.cumulativeMissingQty, 0)),
      };

      return {
        id: r.id,
        batchNumber: idx + 1,
        receiptNumber: r.receiptNumber,
        receivedAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
        receiverType,
        physicalReceiverSeparatelyRecorded,
        physicalReceiverName,
        physicalReceiverDesignation,
        recordedById: r.receivedById || null,
        recordedByName,
        recordedByRole,
        // Backward-compatible fields:
        receivedById: r.receivedById || null,
        receivedByName: physicalReceiverName || recordedByName,
        receivedByRole: recordedByRole,
        receivingLocation: receiverLocation,
        verifiedByName: verifierDb?.name || null,
        verifiedAt: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null,
        hasDiscrepancy: Boolean(r.hasDiscrepancy),
        discrepancyStatus: r.discrepancyStatus || "NONE",
        discrepancyResolution: r.discrepancyResolution || "",
        notes: r.notes || "",
        items: receiptItems,
        summary,
      };
    });

    return {
      transferId: formatted.id,
      transferNumber: formatted.transferNumber,
      status: formatted.status,
      fromLocationName: formatted.fromLocationName,
      fromLocationType: formatted.fromLocationType,
      fromLocationLabel: formatted.fromLocationLabel,
      toLocationName: formatted.toLocationName,
      toLocationType: formatted.toLocationType,
      toLocationLabel: formatted.toLocationLabel,
      dispatchedAt: formatted.dispatchedAt,
      completedAt: formatted.completedAt,
      createdAt: formatted.createdAt,
      transferredByName: creatorUser?.name || "Not Recorded",
      dispatchedByName: dispatcherUser?.name || creatorUser?.name || null,
      transferNotes: formatted.notes || "",
      cumulativeSummary: {
        totalArticles: formatted.totalArticles,
        totalDispatchedQty: formatted.dispatchedQty,
        totalReceivedQty: roundQty(formatted.items.reduce((s: number, i: any) => s + Number(i.receivedSellableQty || 0), 0)),
        totalDamagedQty: roundQty(formatted.items.reduce((s: number, i: any) => s + Number(i.receivedDamagedQty || 0), 0)),
        totalMissingQty: roundQty(formatted.items.reduce((s: number, i: any) => s + Number(i.missingReportedQty || 0), 0)),
        totalPendingQty: formatted.pendingQty,
      },
      receiptCount: receipts.length,
      latestReceiptId: receipts[receipts.length - 1].id,
      receipts,
    };
  }

  /**
   * 5B. List Missing Stock Cases (RBAC & Branch-Scoped, prevents double counting with In-Transit)
   */
  async listMissingStockCases(
    companyId: string,
    filters: {
      status?: string;
      fromWarehouseId?: string;
      toWarehouseId?: string;
      fromStoreId?: string;
      toStoreId?: string;
      search?: string;
    } = {},
    actor?: TransferActor
  ) {
    const role = String(actor?.role || "").toUpperCase();
    if (actor && role && !MISSING_STOCK_VIEW_ROLES.has(role)) {
      throw new ForbiddenError("You are not authorized to access the Missing Stock module.");
    }

    const where: any = { companyId };
    const andClauses: any[] = [];

    if (filters.fromWarehouseId) where.fromWarehouseId = filters.fromWarehouseId;
    if (filters.toWarehouseId) where.toWarehouseId = filters.toWarehouseId;
    if (filters.fromStoreId) andClauses.push({ fromWarehouse: { storeId: filters.fromStoreId } });
    if (filters.toStoreId) andClauses.push({ toWarehouse: { storeId: filters.toStoreId } });

    // Branch scoping: CASHIER sees both incoming and outgoing transfers for their assigned store
    if (actor && !isMultiBranchInventoryActor(role, (actor as any).branchScope)) {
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

    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      andClauses.push({
        OR: [
          { caseNumber: { contains: q } },
          { remarks: { contains: q } },
          { reportedByName: { contains: q } },
          { transfer: { transferNumber: { contains: q } } },
          { product: { OR: [{ articleCode: { contains: q } }, { sku: { contains: q } }] } },
          { fromWarehouse: { name: { contains: q } } },
          { toWarehouse: { name: { contains: q } } },
        ],
      });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const rows = await (prisma as any).missingStockCase.findMany({
      where,
      include: {
        transfer: { select: { id: true, transferNumber: true, status: true, dispatchedAt: true } },
        product: { select: { id: true, name: true, sku: true, articleCode: true, unit: { select: { shortName: true } } } },
        fromWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        toWarehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
      },
      orderBy: { reportedAt: "desc" },
      take: 300,
    });

    let items = rows.map((row: any) => {
      const fromType: TransferLocationType = row.fromWarehouse?.storeId ? "STORE" : "WAREHOUSE";
      const toType: TransferLocationType = row.toWarehouse?.storeId ? "STORE" : "WAREHOUSE";
      const fromDisp = formatLocationDisplay(fromType, row.fromWarehouse?.name || "", row.fromWarehouse?.store?.name);
      const toDisp = formatLocationDisplay(toType, row.toWarehouse?.name || "", row.toWarehouse?.store?.name);

      const missingQty = Number(row.missingQty || 0);
      const resolvedQty = Number(row.resolvedQty || 0);
      const pendingMissingQty = roundQty(Math.max(0, missingQty - resolvedQty));
      const normalizedStatus = deriveMissingCaseStatus(missingQty, resolvedQty);

      return {
        id: row.id,
        caseNumber: row.caseNumber,
        transferId: row.transferId,
        transferNumber: row.transfer?.transferNumber || "—",
        transferItemId: row.transferItemId,
        receiptId: row.receiptId || null,
        productId: row.productId,
        articleCode: row.product?.articleCode || row.product?.sku || "—",
        unitName: row.product?.unit?.shortName || "Pcs",
        fromWarehouseId: row.fromWarehouseId,
        fromStoreId: row.fromWarehouse?.storeId || null,
        fromLocationLabel: fromDisp.label,
        toWarehouseId: row.toWarehouseId,
        toStoreId: row.toWarehouse?.storeId || null,
        toLocationLabel: toDisp.label,
        transferredQty: Number(row.transferredQty || 0),
        receivedQty: Number(row.receivedQty || 0),
        missingQty,
        resolvedQty,
        pendingMissingQty,
        reportedById: row.reportedById || null,
        reportedByName: row.reportedByName || "—",
        reportedAt: row.reportedAt ? new Date(row.reportedAt).toISOString() : new Date(row.createdAt).toISOString(),
        remarks: row.remarks || "",
        status: normalizedStatus,
        resolutionType: row.resolutionType || null,
        resolvedById: row.resolvedById || null,
        resolvedByName: row.resolvedByName || null,
        resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null,
        resolutionRemarks: row.resolutionRemarks || "",
      };
    });

    if (filters.status && filters.status !== "ALL") {
      const targetStatus = String(filters.status).toUpperCase();
      items = items.filter((i: any) => i.status === targetStatus);
    }

    const summary = {
      totalMissingQty: roundQty(items.reduce((sum: number, i: any) => sum + i.missingQty, 0)),
      unresolvedMissingQty: roundQty(items.reduce((sum: number, i: any) => sum + i.pendingMissingQty, 0)),
      resolvedMissingQty: roundQty(items.reduce((sum: number, i: any) => sum + i.resolvedQty, 0)),
      totalRecords: items.length,
    };

    return { summary, items };
  }

  /**
   * 5C. Resolve Missing Stock Case (supports partial & full resolution; enforces role & destination permissions)
   * - FOUND_AT_DESTINATION: destination CASHIER, SUPER_ADMIN, ADMIN, STORE_MANAGER -> +qty to destination sellable StockBalance
   * - RETURNED_TO_SOURCE: destination CASHIER, SUPER_ADMIN, ADMIN, STORE_MANAGER -> +qty to source sellable StockBalance
   * - CONFIRMED_STOCK_LOSS: ONLY SUPER_ADMIN, ADMIN, STORE_MANAGER (Cashiers CANNOT approve write-offs!) -> logs loss movement only, never deducts source again
   */
  async resolveMissingStockCase(
    companyId: string,
    caseId: string,
    input: {
      resolutionType: MissingStockResolutionType;
      resolvedQty: number;
      remarks: string;
      confirmed?: boolean;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    const role = String(actor?.role || "").toUpperCase();
    const isPrivileged = MISSING_STOCK_PRIVILEGED_RESOLVERS.has(role);
    const isCashier = role === "CASHIER";

    if (actor && !isPrivileged && !isCashier) {
      throw new ForbiddenError("You are not authorized to resolve Missing Stock records.");
    }

    const allowedOutcomes = new Set<MissingStockResolutionType>([
      "FOUND_AT_DESTINATION",
      "RETURNED_TO_SOURCE",
      "CONFIRMED_STOCK_LOSS",
    ]);
    if (!allowedOutcomes.has(input.resolutionType)) {
      throw new BadRequestError("Invalid resolution type.");
    }
    if (isCashier && input.resolutionType === "CONFIRMED_STOCK_LOSS") {
      throw new ForbiddenError(
        "Cashiers are not authorized to approve inventory write-offs. Only Super Admin, Admin, or Store Manager can confirm stock loss."
      );
    }
    if (!input.remarks || !input.remarks.trim()) {
      throw new BadRequestError("Resolution remarks / reason are required.");
    }
    if (input.confirmed !== true) {
      throw new BadRequestError("Explicit confirmation is required to complete resolution.");
    }

    const qty = roundQty(Number(input.resolvedQty || 0));
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BadRequestError("Resolution quantity must be greater than zero.");
    }

    let resolverName: string | null = actor?.name || actor?.email || null;
    let resolvedStoreId = actor?.storeId ? String(actor.storeId).trim() : "";
    let isActiveUser = true;
    if (userId && typeof (prisma as any).user?.findUnique === "function") {
      try {
        const dbUser = await (prisma as any).user.findUnique({
          where: { id: userId },
          select: { name: true, email: true, storeId: true, isActive: true },
        });
        if (dbUser) {
          resolverName = dbUser.name || dbUser.email || resolverName;
          if (!resolvedStoreId && dbUser.storeId) resolvedStoreId = String(dbUser.storeId).trim();
          if (dbUser.isActive === false) isActiveUser = false;
        }
      } catch {
        // Non-fatal in mocked unit tests
      }
    }
    if (!isActiveUser) {
      throw new ForbiddenError("Your user account is inactive and cannot resolve missing stock.");
    }

    return await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM missing_stock_cases WHERE id = ${caseId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const missingCase = await (tx as any).missingStockCase.findFirst({
        where: { id: caseId, companyId },
        include: {
          transfer: true,
          product: { include: { unit: true } },
          fromWarehouse: { include: { store: { select: { id: true, name: true } } } },
          toWarehouse: { include: { store: { select: { id: true, name: true } } } },
        },
      });
      if (!missingCase) {
        throw new NotFoundError("Missing stock record not found.");
      }

      // Cashiers can ONLY resolve shortages for their own destination store (never outgoing transfers or other stores)
      if (isCashier) {
        if (!resolvedStoreId) {
          throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
        }
        const destStoreId = missingCase.toWarehouse?.storeId
          ? String(missingCase.toWarehouse.storeId).trim()
          : "";
        if (!destStoreId || destStoreId !== resolvedStoreId) {
          throw new ForbiddenError(
            "You are not authorized to resolve missing quantities on behalf of another store."
          );
        }
      }

      validateWholeNumberForPieces(
        qty,
        missingCase.product?.unit?.shortName,
        missingCase.product?.unit?.allowDecimal
      );

      const missingQty = Number(missingCase.missingQty || 0);
      const alreadyResolved = Number(missingCase.resolvedQty || 0);
      const remaining = roundQty(Math.max(0, missingQty - alreadyResolved));

      if (missingCase.status === "RESOLVED" || remaining <= 0) {
        throw new AppError(409, "This missing stock record is already fully resolved.");
      }
      if (qty > remaining) {
        throw new BadRequestError(
          `Resolution quantity (${qty}) exceeds remaining unresolved missing quantity (${remaining}).`
        );
      }

      if (input.resolutionType === "FOUND_AT_DESTINATION") {
        const prevBal = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: missingCase.productId,
              warehouseId: missingCase.toWarehouseId,
            },
          },
        });
        const prevQty = prevBal ? Number(prevBal.quantity) : 0;
        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: missingCase.productId,
              warehouseId: missingCase.toWarehouseId,
            },
          },
          create: {
            productId: missingCase.productId,
            warehouseId: missingCase.toWarehouseId,
            quantity: qty,
          },
          update: { quantity: { increment: qty } },
        });

        await tx.stockMovement.create({
          data: {
            productId: missingCase.productId,
            warehouseId: missingCase.toWarehouseId,
            type: "MISSING_FOUND_AT_DESTINATION",
            quantity: qty,
            previousQuantity: prevQty,
            resultingQuantity: roundQty(prevQty + qty),
            stockBucket: "SELLABLE",
            performedById: userId || null,
            referenceType: "MISSING_STOCK_CASE",
            referenceId: missingCase.id,
            notes: `Missing stock ${missingCase.caseNumber} (${missingCase.transfer?.transferNumber}): found & received — ${input.remarks.trim()}`,
          },
        });
      } else if (input.resolutionType === "RETURNED_TO_SOURCE") {
        const prevBal = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: missingCase.productId,
              warehouseId: missingCase.fromWarehouseId,
            },
          },
        });
        const prevQty = prevBal ? Number(prevBal.quantity) : 0;
        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: missingCase.productId,
              warehouseId: missingCase.fromWarehouseId,
            },
          },
          create: {
            productId: missingCase.productId,
            warehouseId: missingCase.fromWarehouseId,
            quantity: qty,
          },
          update: { quantity: { increment: qty } },
        });

        await tx.stockMovement.create({
          data: {
            productId: missingCase.productId,
            warehouseId: missingCase.fromWarehouseId,
            type: "MISSING_RETURNED_TO_SOURCE",
            quantity: qty,
            previousQuantity: prevQty,
            resultingQuantity: roundQty(prevQty + qty),
            stockBucket: "SELLABLE",
            performedById: userId || null,
            referenceType: "MISSING_STOCK_CASE",
            referenceId: missingCase.id,
            notes: `Missing stock ${missingCase.caseNumber} (${missingCase.transfer?.transferNumber}): returned to source — ${input.remarks.trim()}`,
          },
        });
      } else {
        // CONFIRMED_STOCK_LOSS: source already deducted at dispatch; do NOT deduct source a second time
        await tx.stockMovement.create({
          data: {
            productId: missingCase.productId,
            warehouseId: missingCase.toWarehouseId,
            type: "MISSING_CONFIRMED_LOSS",
            quantity: -qty,
            stockBucket: "MISSING",
            performedById: userId || null,
            referenceType: "MISSING_STOCK_CASE",
            referenceId: missingCase.id,
            notes: `Missing stock ${missingCase.caseNumber} (${missingCase.transfer?.transferNumber}): confirmed lost / write-off — ${input.remarks.trim()}`,
          },
        });
      }

      const nextResolvedQty = roundQty(alreadyResolved + qty);
      const nextCaseStatus = deriveMissingCaseStatus(missingQty, nextResolvedQty);
      const now = new Date();

      const updatedCase = await (tx as any).missingStockCase.update({
        where: { id: missingCase.id },
        data: {
          resolvedQty: nextResolvedQty,
          status: nextCaseStatus,
          resolutionType: input.resolutionType,
          resolvedById: userId || null,
          resolvedByName: resolverName,
          resolvedAt: now,
          resolutionRemarks: input.remarks.trim(),
        },
      });

      await tx.stockTransferItem.update({
        where: { id: missingCase.transferItemId },
        data: { missingResolvedQty: { increment: qty } },
      });

      const refreshedItems = await tx.stockTransferItem.findMany({
        where: { transferId: missingCase.transferId },
      });
      let stillPendingReceiving = false;
      let stillUnresolvedMissing = false;
      for (const ri of refreshedItems) {
        const disp = Number(ri.dispatchedQty) > 0 ? Number(ri.dispatchedQty) : Number(ri.quantity);
        const recTotal = Number(ri.receivedSellableQty || 0) + Number(ri.receivedDamagedQty || 0);
        const missRep = Number((ri as any).missingReportedQty || 0);
        const missRes = Number(ri.missingResolvedQty || 0);
        const missAccounted = Math.max(missRep, missRes);
        if (roundQty(Math.max(0, disp - recTotal - missAccounted)) > 0) stillPendingReceiving = true;
        if (roundQty(Math.max(0, missRep - missRes)) > 0) stillUnresolvedMissing = true;
      }

      if (!stillPendingReceiving && !stillUnresolvedMissing) {
        await tx.stockTransfer.update({
          where: { id: missingCase.transferId },
          data: { status: "COMPLETED", completedAt: now },
        });
      }

      if ((tx as any).auditLog?.create) {
        await (tx as any).auditLog.create({
          data: {
            userId: userId || null,
            action: "MISSING_STOCK_RESOLVED",
            entityType: "MISSING_STOCK_CASE",
            entityId: missingCase.id,
            newValues: JSON.stringify({
              caseNumber: missingCase.caseNumber,
              transferId: missingCase.transferId,
              resolutionType: input.resolutionType,
              resolvedQty: qty,
              totalResolvedQty: nextResolvedQty,
              status: nextCaseStatus,
              resolvedById: userId || null,
              resolvedByName: resolverName,
              remarks: input.remarks.trim(),
            }),
          },
        });
      }

      return updatedCase;
    });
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
      const missingReportedQty = Number(i.missingReportedQty || 0);
      const missingResolvedQty = Number(i.missingResolvedQty || 0);
      const receivedTotalQty = roundQty(receivedSellableQty + receivedDamagedQty);
      const missingAccountedQty = Math.max(missingReportedQty, missingResolvedQty);
      const pendingQty =
        t.status === "DRAFT" || t.status === "CANCELLED"
          ? 0
          : roundQty(Math.max(0, dispatchedQty - receivedTotalQty - missingAccountedQty));
      const unresolvedMissingQty = roundQty(Math.max(0, missingReportedQty - missingResolvedQty));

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
        missingReportedQty,
        missingResolvedQty,
        unresolvedMissingQty,
        pendingQty,
        unitCost: Number(i.unitCost || 0),
        unitPrice:
          i.unitPrice !== null && i.unitPrice !== undefined ? Number(i.unitPrice) : null,
        appliedPricingCategory: (i as any).appliedPricingCategory || null,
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
      pricingBasis: (t as any).pricingBasis || null,
      pricingBasisLabel: getStockTransferPricingLabel((t as any).pricingBasis),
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
   * 6. Stock Count / Physical Audit Lifecycle (supports both Warehouses and Stores)
   */
  private assertStockCountLocationAccess(actor: TransferActor | undefined, warehouse: any, actionLabel: string) {
    if (!actor || isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
      return;
    }
    const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
    if (!assignedStoreId) {
      throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
    }
    if ((warehouse as any)?.storeId !== assignedStoreId) {
      throw new ForbiddenError(
        `You are not authorized to ${actionLabel} a stock count for a location outside your assigned branch.`
      );
    }
  }

  async listStockCounts(
    companyId: string,
    filters: {
      warehouseId?: string;
      storeId?: string;
      status?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
      page?: number;
      limit?: number;
    } = {},
    actor?: TransferActor
  ) {
    const dateRange = parseKarachiDateRange(filters.fromDate, filters.toDate);
    const page = Math.max(1, filters.page || 1);
    const limit = Math.min(500, Math.max(1, filters.limit || 200));
    const skip = (page - 1) * limit;

    const where: any = { companyId };
    if (filters.warehouseId) where.warehouseId = filters.warehouseId;
    if (filters.storeId) where.warehouse = { ...(where.warehouse || {}), storeId: filters.storeId };
    if (filters.status && filters.status !== "ALL") where.status = filters.status;
    if (dateRange.gte || dateRange.lte) {
      where.createdAt = {
        ...(dateRange.gte ? { gte: dateRange.gte } : {}),
        ...(dateRange.lte ? { lte: dateRange.lte } : {}),
      };
    }
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { auditNumber: { contains: q } },
        { warehouse: { name: { contains: q } } },
        { warehouse: { store: { name: { contains: q } } } },
      ];
    }

    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      where.warehouse = { ...(where.warehouse || {}), storeId: assignedStoreId };
    }

    const [counts, total] = await Promise.all([
      prisma.stockCount.findMany({
        where,
        include: {
          warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          items: { include: { product: { include: { unit: true } } } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      typeof prisma.stockCount.count === "function"
        ? prisma.stockCount.count({ where })
        : Promise.resolve(0),
    ]);

    const locationMetaByCountId = new Map<string, { locationType: TransferLocationType; storeId?: string | null; storeName?: string | null }>();
    const countIds = counts.map((c) => c.id);
    if (countIds.length > 0 && typeof (prisma as any).auditLog?.findMany === "function") {
      try {
        const logs = await (prisma as any).auditLog.findMany({
          where: { entityType: "STOCK_COUNT", entityId: { in: countIds }, action: "STOCK_COUNT_CREATED" },
          select: { entityId: true, newValues: true },
        });
        for (const l of logs || []) {
          if (!l.entityId || !l.newValues) continue;
          try {
            const parsed = JSON.parse(l.newValues);
            if (parsed?.locationType) {
              locationMetaByCountId.set(l.entityId, {
                locationType: String(parsed.locationType).toUpperCase() === "STORE" ? "STORE" : "WAREHOUSE",
                storeId: parsed.storeId || null,
                storeName: parsed.storeName || null,
              });
            }
          } catch {
            // ignore malformed JSON
          }
        }
      } catch {
        // non-fatal
      }
    }

    const totalCount = total || counts.length;
    return {
      items: counts.map((c) => this.formatStockCount(c, locationMetaByCountId.get(c.id))),
      meta: {
        total: totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
        fromDate: dateRange.fromDate || null,
        toDate: dateRange.toDate || null,
        timezone: "Asia/Karachi",
      },
    };
  }

  async createStockCount(
    companyId: string,
    input: {
      locationType?: TransferLocationType;
      warehouseId?: string;
      storeId?: string;
      countType?: string;
      notes?: string | null;
      linkedTransferId?: string | null;
      items: Array<{ productId: string; physicalQty: number; remarks?: string | null }>;
    },
    userId?: string,
    actor?: TransferActor
  ) {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestError("Select at least one article for the stock count.");
    }

    const inferredLocationType: TransferLocationType =
      input.locationType && String(input.locationType).trim().toUpperCase() === "STORE"
        ? "STORE"
        : !input.locationType && input.storeId && !input.warehouseId
          ? "STORE"
          : "WAREHOUSE";

    const resolvedLocation = await this.resolveTransferLocation(companyId, "source", {
      locationType: inferredLocationType,
      warehouseId: input.warehouseId,
      storeId: input.storeId,
    });
    const warehouse = resolvedLocation.warehouse;

    this.assertStockCountLocationAccess(actor, warehouse, "create");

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
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    const locMeta = {
      locationType: resolvedLocation.locationType,
      storeId: resolvedLocation.store?.id || null,
      storeName: resolvedLocation.store?.name || null,
    };

    if (typeof (prisma as any).auditLog?.create === "function") {
      await (prisma as any).auditLog
        .create({
          data: {
            userId: userId || null,
            action: "STOCK_COUNT_CREATED",
            entityType: "STOCK_COUNT",
            entityId: created.id,
            newValues: JSON.stringify({
              auditNumber: created.auditNumber,
              warehouseId: warehouse.id,
              warehouseName: warehouse.name,
              ...locMeta,
            }),
          },
        })
        .catch(() => {});
    }

    return this.formatStockCount(created, locMeta);
  }

  async submitStockCount(companyId: string, countId: string, actor?: TransferActor) {
    const existing = await prisma.stockCount.findFirst({
      where: { id: countId, companyId },
      include: { warehouse: { include: { store: { select: { id: true, name: true, code: true } } } } },
    });
    if (!existing) throw new NotFoundError("Stock count not found.");
    this.assertStockCountLocationAccess(actor, existing.warehouse, "submit");
    if (!["DRAFT", "IN_PROGRESS"].includes(existing.status)) {
      throw new AppError(409, `Cannot submit audit "${existing.auditNumber}" in status "${existing.status}".`);
    }

    const updated = await prisma.stockCount.update({
      where: { id: existing.id },
      data: { status: "SUBMITTED" },
      include: {
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    const formatted = this.formatStockCount(updated);
    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "AUDIT_SUBMITTED",
      title: `Stock Audit Submitted: ${updated.auditNumber}`,
      message: `Physical stock audit ${updated.auditNumber} at ${formatted.locationLabel} has been submitted for approval.`,
      referenceType: "STOCK_COUNT",
      referenceId: updated.id,
      warehouseId: updated.warehouseId,
      actionUrl: "/stock-count",
    });

    return formatted;
  }

  /**
   * Authorized Audit Approval:
   * - Reconciles concurrent stock movements since baselineAt so live POS sales during counting are NEVER overwritten.
   * - Posts net variance through the existing inventoryService.createAdjustment engine (zero duplicate engine!).
   */
  async approveStockCount(companyId: string, countId: string, approverId: string, actor?: TransferActor) {
    const count = await prisma.stockCount.findFirst({
      where: { id: countId, companyId },
      include: {
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: true } },
      },
    });
    if (!count) throw new NotFoundError("Stock count not found.");
    this.assertStockCountLocationAccess(actor, count.warehouse, "approve");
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
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });

    const formatted = this.formatStockCount(updated);
    await stockNotificationsService.dispatchPostCommit({
      companyId,
      eventType: "AUDIT_APPROVED",
      title: `Stock Audit Approved: ${updated.auditNumber}`,
      message: `Physical stock audit ${updated.auditNumber} at ${formatted.locationLabel} has been approved${linkedAdjustmentId ? " and inventory adjustment posted" : " (zero variance)"}.`,
      referenceType: "STOCK_COUNT",
      referenceId: updated.id,
      warehouseId: updated.warehouseId,
      actionUrl: "/stock-count",
    });

    return formatted;
  }

  async rejectStockCount(companyId: string, countId: string, approverId: string, reason?: string, actor?: TransferActor) {
    const existing = await prisma.stockCount.findFirst({
      where: { id: countId, companyId },
      include: { warehouse: { include: { store: { select: { id: true, name: true, code: true } } } } },
    });
    if (!existing) throw new NotFoundError("Stock count not found.");
    this.assertStockCountLocationAccess(actor, existing.warehouse, "reject");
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
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });
    return this.formatStockCount(updated);
  }

  private formatStockCount(
    c: any,
    locationMeta?: { locationType: TransferLocationType; storeId?: string | null; storeName?: string | null }
  ) {
    const wh = c.warehouse || null;
    const isInternalStoreWh = Boolean(
      wh?.storeId &&
        String(wh?.code || "")
          .trim()
          .toUpperCase()
          .startsWith("STR-INV-")
    );
    const locationType: TransferLocationType =
      locationMeta?.locationType || (isInternalStoreWh ? "STORE" : "WAREHOUSE");
    const storeId = locationMeta?.storeId || wh?.store?.id || wh?.storeId || null;
    const storeName = locationMeta?.storeName || wh?.store?.name || null;
    const display = formatLocationDisplay(locationType, wh?.name || "", storeName);

    return {
      id: c.id,
      auditNumber: c.auditNumber,
      warehouseId: c.warehouseId,
      warehouseName: wh?.name || "",
      storeId,
      storeName,
      locationType,
      locationName: display.name,
      locationLabel: display.label,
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
   * 8. Enhanced Stock Movement History (reuses existing StockMovement table, read-only auditable ledger)
   */
  async getEnhancedMovements(
    companyId: string,
    options: {
      productId?: string;
      warehouseId?: string;
      storeId?: string;
      type?: string;
      stockBucket?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
      exportAll?: boolean;
    },
    actor?: TransferActor
  ) {
    const isExportAll = Boolean(options.exportAll);
    const page = isExportAll ? 1 : Math.max(1, options.page || 1);
    const limit = isExportAll ? 5000 : Math.min(200, Math.max(1, options.limit || 25));
    const skip = (page - 1) * limit;

    const where: any = { product: { companyId } };
    if (options.productId) where.productId = options.productId;
    if (options.warehouseId) where.warehouseId = options.warehouseId;
    if (options.storeId) {
      where.warehouse = { ...(where.warehouse || {}), storeId: options.storeId };
    }
    if (options.type && options.type !== "ALL") where.type = options.type;
    if (options.stockBucket && options.stockBucket !== "ALL") {
      where.stockBucket = options.stockBucket;
    }

    // Enforce backend role & branch scope
    if (actor && !isMultiBranchInventoryActor(actor.role, (actor as any).branchScope)) {
      const assignedStoreId = actor.storeId ? String(actor.storeId).trim() : "";
      if (!assignedStoreId) {
        throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
      }
      if (options.storeId && options.storeId !== assignedStoreId) {
        throw new ForbiddenError("You are not authorized to view stock movements for another branch.");
      }
      if (options.warehouseId) {
        const reqWh = await prisma.warehouse.findFirst({
          where: { id: options.warehouseId, companyId },
          select: { id: true, storeId: true },
        });
        if (reqWh && reqWh.storeId !== assignedStoreId) {
          throw new ForbiddenError("You are not authorized to view stock movements for another location.");
        }
      }
      where.warehouse = { ...(where.warehouse || {}), storeId: assignedStoreId };
    }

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
        {
          product: {
            OR: [
              { name: { contains: q } },
              { articleCode: { contains: q } },
              { sku: { contains: q } },
              { barcode: { contains: q } },
            ],
          },
        },
      ];
    }

    const [movements, total, allFilteredForSummary] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        skip,
        take: limit,
        include: {
          product: { include: { unit: true, category: true, brand: true } },
          warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.stockMovement.count({ where }),
      prisma.stockMovement.findMany({
        where,
        select: {
          type: true,
          quantity: true,
          product: { select: { unit: { select: { shortName: true } } } },
        },
      }),
    ]);

    // Calculate accurate summaries across the ENTIRE filtered dataset, grouped by product unit
    const unitMap = new Map<string, { unitName: string; totalIn: number; totalOut: number; netMovement: number }>();
    let hasInternalTransfers = false;
    for (const row of allFilteredForSummary) {
      const uName = row.product?.unit?.shortName || "Pcs";
      const q = Number(row.quantity || 0);
      const tUpper = String(row.type || "").toUpperCase();
      if (tUpper.startsWith("TRANSFER_")) {
        hasInternalTransfers = true;
      }
      const acc = unitMap.get(uName) || { unitName: uName, totalIn: 0, totalOut: 0, netMovement: 0 };
      if (q > 0) acc.totalIn = roundQty(acc.totalIn + q);
      else if (q < 0) acc.totalOut = roundQty(acc.totalOut + Math.abs(q));
      acc.netMovement = roundQty(acc.totalIn - acc.totalOut);
      unitMap.set(uName, acc);
    }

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
        const wh: any = m.warehouse || null;
        const isInternalStoreWh = Boolean(
          wh?.storeId &&
            String(wh?.code || "")
              .trim()
              .toUpperCase()
              .startsWith("STR-INV-")
        );
        const locationType: TransferLocationType = isInternalStoreWh ? "STORE" : "WAREHOUSE";
        const storeName = wh?.store?.name || null;
        const display = formatLocationDisplay(locationType, wh?.name || "", storeName);

        return {
          id: m.id,
          productId: m.productId,
          articleCode: m.product?.articleCode || null,
          productName: m.product?.name || "",
          productSku: m.product?.sku || "",
          productBarcode: (m.product as any)?.barcode || null,
          unitName: m.product?.unit?.shortName || "Pcs",
          categoryName: m.product?.category?.name || "",
          brandName: m.product?.brand?.name || "",
          warehouseId: m.warehouseId,
          warehouseName: wh?.name || "",
          storeId: wh?.storeId || null,
          storeName,
          locationType,
          locationName: display.name,
          locationLabel: display.label,
          type: m.type,
          quantity: qty,
          stockIn: qty > 0 ? qty : 0,
          stockOut: qty < 0 ? Math.abs(qty) : 0,
          previousQuantity: m.previousQuantity !== null ? Number(m.previousQuantity) : null,
          resultingQuantity: m.resultingQuantity !== null ? Number(m.resultingQuantity) : null,
          stockBucket: m.stockBucket || "SELLABLE",
          referenceType: m.referenceType || "",
          referenceId: m.referenceId || "",
          performedBy: m.performedById ? performerMap.get(m.performedById) || null : null,
          notes: m.notes || "",
          createdAt: m.createdAt.toISOString(),
        };
      }),
      summary: {
        totalMovements: total,
        byUnit: Array.from(unitMap.values()),
        hasInternalTransfers,
      },
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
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
