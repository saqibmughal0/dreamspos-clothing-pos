import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { inventoryController } from "./inventory.controller";
import { stockLifecycleController } from "./stockLifecycle.controller";
import { authenticate, requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { StockAdjustmentCreateSchema, StockTransferCreateSchema, UserRole } from "@dreamspos/shared";

export const inventoryRouter = Router();

inventoryRouter.use(authenticate);

// In-App Notifications accessible to authenticated users (backend enforces branch/role scoping)
inventoryRouter.get("/notifications", stockLifecycleController.listNotifications);
inventoryRouter.post("/notifications/:id/read", stockLifecycleController.markNotificationRead);
inventoryRouter.post("/notifications/read-all", stockLifecycleController.markAllNotificationsRead);

inventoryRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.INVENTORY,
    UserRole.WAREHOUSE_STAFF,
    UserRole.INVENTORY_CLERK,
    UserRole.CASHIER,
  ])
);

const adjustmentWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF,
  UserRole.CASHIER,
];

const adjustmentReverseRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER
];

inventoryRouter.post("/adjustments", requireRoles(adjustmentWriteRoles), validateBody(StockAdjustmentCreateSchema), inventoryController.createAdjustment);
inventoryRouter.post(
  "/adjustments/allocate",
  requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER, UserRole.INVENTORY]),
  inventoryController.allocateAdjustment
);
inventoryRouter.get("/adjustments", inventoryController.listAdjustments);
inventoryRouter.post("/adjustments/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseAdjustment);

const legacyTransferWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF
];

inventoryRouter.post("/transfers", requireRoles(legacyTransferWriteRoles), validateBody(StockTransferCreateSchema), inventoryController.createTransfer);
inventoryRouter.get("/transfers", inventoryController.listTransfers);
inventoryRouter.post("/transfers/import", requireRoles(legacyTransferWriteRoles), inventoryController.importTransfers);
inventoryRouter.post("/transfers/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseTransfer);

inventoryRouter.get("/valuation", inventoryController.getValuation);
inventoryRouter.get("/low-stock", inventoryController.getLowStockAlerts);
inventoryRouter.get("/movements", inventoryController.getMovements);
inventoryRouter.get("/movements/history", stockLifecycleController.getEnhancedMovements);

const STANDALONE_MOVEMENT_TYPES = new Set(["ADJUSTMENT_ADD", "ADJUSTMENT_SUB", "OPENING_STOCK"]);
const LINKED_REFERENCE_TYPES = new Set([
  "SALE",
  "PURCHASE",
  "TRANSFER",
  "STOCK_TRANSFER",
  "DAMAGED",
  "DAMAGED_STOCK",
  "MISSING",
  "MISSING_STOCK",
  "STOCK_COUNT",
  "STOCK_AUDIT",
  "SALE_RETURN",
  "SALES_RETURN",
  "PURCHASE_RETURN",
  "MOVEMENT_REVERSAL",
  "MOVEMENT_CORRECTION",
]);

function isStandaloneMovementRecord(mv: { type?: string | null; referenceType?: string | null }): boolean {
  const type = String(mv.type || "").toUpperCase();
  const refType = String(mv.referenceType || "").toUpperCase();
  return STANDALONE_MOVEMENT_TYPES.has(type) && !LINKED_REFERENCE_TYPES.has(refType);
}

function resolveMovementSourceGuidance(mv: { type?: string | null; referenceType?: string | null }) {
  const type = String(mv.type || "").toUpperCase();
  const refType = String(mv.referenceType || "").toUpperCase();
  if (refType.includes("TRANSFER") || type.includes("TRANSFER")) {
    return { sourceModule: "Stock Transfer", sourceRoute: "/stock-transfer" };
  }
  if (refType.includes("DAMAGED") || type.includes("DAMAGED")) {
    return { sourceModule: "Damaged Stock", sourceRoute: "/damaged-stock" };
  }
  if (refType.includes("MISSING") || type.includes("MISSING")) {
    return { sourceModule: "Missing Stock", sourceRoute: "/missing-stock" };
  }
  if (refType === "SALE_RETURN" || refType === "SALES_RETURN" || type === "SALE_RETURN") {
    return { sourceModule: "Sales Returns", sourceRoute: "/sales-returns" };
  }
  if (refType === "PURCHASE_RETURN" || type === "PURCHASE_RETURN") {
    return { sourceModule: "Purchase Returns", sourceRoute: "/purchase-returns" };
  }
  if (refType === "SALE" || type === "SALE") {
    return { sourceModule: "Sales List", sourceRoute: "/sales-list" };
  }
  if (refType === "PURCHASE" || type === "PURCHASE") {
    return { sourceModule: "Purchases", sourceRoute: "/purchase-list" };
  }
  if (refType.includes("COUNT") || refType.includes("AUDIT") || type.includes("AUDIT")) {
    return { sourceModule: "Stock Count / Audit", sourceRoute: "/stock-count" };
  }
  return { sourceModule: "Source Transaction Module", sourceRoute: "/manage-stocks" };
}

inventoryRouter.put("/movements/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as any).user;
    const id = String(req.params.id);
    const { notes, correctedQuantity, correctionReason } = req.body || {};

    const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
    if (cleanReason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required.",
      });
    }

    const existing = await prisma.stockMovement.findFirst({
      where: { id, warehouse: { companyId: user.companyId } },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Stock movement record not found." });
    }

    const standalone = isStandaloneMovementRecord(existing);
    const hasQtyInput = correctedQuantity !== undefined && correctedQuantity !== null && correctedQuantity !== "";

    if (hasQtyInput && !standalone) {
      const guidance = resolveMovementSourceGuidance(existing);
      return res.status(409).json({
        success: false,
        code: "LINKED_MOVEMENT_GUIDANCE",
        ...guidance,
        message: `Direct quantity editing is blocked for linked ${existing.type} movements to protect inventory and accounting integrity. Edit or reverse the source transaction in ${guidance.sourceModule} (${guidance.sourceRoute}), or update remarks only.`,
      });
    }

    const existingQtyNum = Number(existing.quantity);
    let delta = 0;
    let parsedTargetQty: number | null = null;
    if (hasQtyInput) {
      const num = Number(correctedQuantity);
      if (!Number.isInteger(num) || num < 0) {
        return res.status(400).json({
          success: false,
          message: "Corrected quantity must be a whole number (0 or greater).",
        });
      }
      parsedTargetQty = num;
      const sign = existingQtyNum < 0 || String(existing.type).toUpperCase() === "ADJUSTMENT_SUB" ? -1 : 1;
      const targetSigned = sign * num;
      delta = targetSigned - existingQtyNum;
    }

    const result = await prisma.$transaction(async (tx) => {
      const updatedMovement =
        notes !== undefined
          ? await tx.stockMovement.update({
              where: { id: existing.id },
              data: { notes: typeof notes === "string" ? notes.trim() : null },
            })
          : existing;

      let correctionMovement: any = null;
      let newBalanceQty: number | null = null;

      if (delta !== 0) {
        const balance = await tx.stockBalance.findUnique({
          where: {
            productId_warehouseId: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
            },
          },
        });
        const currentQty = Number(balance?.quantity ?? 0);
        const nextQty = currentQty + delta;
        if (nextQty < 0) {
          const err: any = new Error(
            `Cannot apply quantity correction: resulting stock balance (${nextQty}) would be negative.`
          );
          err.statusCode = 409;
          throw err;
        }

        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
            },
          },
          update: { quantity: nextQty },
          create: {
            productId: existing.productId,
            warehouseId: existing.warehouseId,
            quantity: nextQty,
            reservedQuantity: 0,
          },
        });
        newBalanceQty = nextQty;

        correctionMovement = await tx.stockMovement.create({
          data: {
            warehouseId: existing.warehouseId,
            productId: existing.productId,
            type: delta > 0 ? "ADJUSTMENT_ADD" : "ADJUSTMENT_SUB",
            quantity: delta,
            previousQuantity: currentQty,
            resultingQuantity: nextQty,
            stockBucket: existing.stockBucket || "SELLABLE",
            referenceType: "MOVEMENT_CORRECTION",
            referenceId: existing.id,
            notes: `Super Admin correction of ${existing.id}: ${cleanReason}`,
            performedById: user.id,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: delta !== 0 ? "STOCK_MOVEMENT_EDITED" : "STOCK_MOVEMENT_NOTES_UPDATED",
          entityType: "StockMovement",
          entityId: existing.id,
          oldValues: JSON.stringify({ quantity: existingQtyNum, notes: existing.notes }),
          newValues: JSON.stringify({
            correctedQuantity: parsedTargetQty,
            delta,
            newBalanceQty,
            correctionMovementId: correctionMovement?.id || null,
            notes: updatedMovement.notes,
            correctionReason: cleanReason,
          }),
        },
      });

      return { updatedMovement, correctionMovement, newBalanceQty };
    });

    return res.json({
      success: true,
      message:
        delta !== 0
          ? "Stock movement corrected via audited offsetting ledger adjustment."
          : "Stock movement remarks updated.",
      data: result,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return next(err);
  }
});

inventoryRouter.delete("/movements/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as any).user;
    const id = String(req.params.id);
    const rawReason = req.body?.reason ?? req.query?.reason;
    const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";

    if (cleanReason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "A mandatory reversal reason (at least 3 characters) is required.",
      });
    }

    const existing = await prisma.stockMovement.findFirst({
      where: { id, warehouse: { companyId: user.companyId } },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Stock movement record not found." });
    }

    if (String(existing.referenceType || "").toUpperCase() === "MOVEMENT_REVERSAL") {
      return res.status(409).json({
        success: false,
        message: "This record is already a reversal entry and cannot be reversed again.",
      });
    }

    if (!isStandaloneMovementRecord(existing)) {
      const guidance = resolveMovementSourceGuidance(existing);
      return res.status(409).json({
        success: false,
        code: "LINKED_MOVEMENT_GUIDANCE",
        ...guidance,
        message: `Cannot directly delete or reverse linked ${existing.type} movement. Manage or reverse the source transaction in ${guidance.sourceModule} (${guidance.sourceRoute}) to keep stock and financial records synchronized.`,
      });
    }

    const alreadyReversed = await prisma.stockMovement.findFirst({
      where: {
        warehouse: { companyId: user.companyId },
        referenceType: "MOVEMENT_REVERSAL",
        referenceId: existing.id,
      },
    });
    if (alreadyReversed) {
      return res.status(409).json({
        success: false,
        message: "This stock movement has already been reversed.",
      });
    }

    const existingQtyNum = Number(existing.quantity);
    const reverseDelta = -existingQtyNum;

    const result = await prisma.$transaction(async (tx) => {
      const balance = await tx.stockBalance.findUnique({
        where: {
          productId_warehouseId: {
            productId: existing.productId,
            warehouseId: existing.warehouseId,
          },
        },
      });
      const currentQty = Number(balance?.quantity ?? 0);
      const nextQty = currentQty + reverseDelta;
      if (nextQty < 0) {
        const err: any = new Error(
          `Cannot reverse stock movement: resulting stock balance (${nextQty}) would become negative.`
        );
        err.statusCode = 409;
        throw err;
      }

      await tx.stockBalance.upsert({
        where: {
          productId_warehouseId: {
            productId: existing.productId,
            warehouseId: existing.warehouseId,
          },
        },
        update: { quantity: nextQty },
        create: {
          productId: existing.productId,
          warehouseId: existing.warehouseId,
          quantity: nextQty,
          reservedQuantity: 0,
        },
      });

      const reversalMovement = await tx.stockMovement.create({
        data: {
          warehouseId: existing.warehouseId,
          productId: existing.productId,
          type: reverseDelta > 0 ? "ADJUSTMENT_ADD" : "ADJUSTMENT_SUB",
          quantity: reverseDelta,
          previousQuantity: currentQty,
          resultingQuantity: nextQty,
          stockBucket: existing.stockBucket || "SELLABLE",
          referenceType: "MOVEMENT_REVERSAL",
          referenceId: existing.id,
          notes: `Super Admin reversal of ${existing.id}: ${cleanReason}`,
          performedById: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: "STOCK_MOVEMENT_REVERSED",
          entityType: "StockMovement",
          entityId: existing.id,
          oldValues: JSON.stringify({ quantity: existingQtyNum, previousBalance: currentQty }),
          newValues: JSON.stringify({
            reversalMovementId: reversalMovement.id,
            reverseDelta,
            newBalanceQty: nextQty,
            reason: cleanReason,
          }),
        },
      });

      return { reversalMovement, newBalanceQty: nextQty };
    });

    return res.json({
      success: true,
      message: "Stock movement reversed safely with an offsetting audit ledger entry.",
      data: result,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return next(err);
  }
});

inventoryRouter.get("/stock-buckets", stockLifecycleController.getStockBuckets);

const stockReceiveRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF,
  UserRole.CASHIER,
];

// Multi-Branch Stock Transfer Lifecycle (Draft -> Dispatch -> In-Transit -> Receiving -> Discrepancy Resolution)
inventoryRouter.post("/transfers/draft", requireRoles(adjustmentWriteRoles), stockLifecycleController.createDraftTransfer);
inventoryRouter.put("/transfers/:id", requireRoles(adjustmentWriteRoles), stockLifecycleController.updateDraftTransfer);
inventoryRouter.delete("/transfers/:id", requireRoles(adjustmentWriteRoles), stockLifecycleController.deleteDraftTransfer);
inventoryRouter.post("/transfers/dispatch-new", requireRoles(adjustmentWriteRoles), stockLifecycleController.createAndDispatchTransfer);
inventoryRouter.post("/transfers/:id/dispatch", requireRoles(adjustmentWriteRoles), stockLifecycleController.dispatchTransfer);
inventoryRouter.post("/transfers/:id/receive", requireRoles(stockReceiveRoles), stockLifecycleController.receiveTransfer);
inventoryRouter.post(
  "/transfers/:id/resolve-discrepancy",
  requireRoles([...adjustmentReverseRoles, UserRole.CASHIER]),
  stockLifecycleController.resolveDiscrepancy
);
inventoryRouter.get("/receiving", stockLifecycleController.listReceiving);
inventoryRouter.get("/receiving/:transferId/slip", stockLifecycleController.getReceivingSlip);

// Physical Stock Count / Audit
inventoryRouter.get("/counts", stockLifecycleController.listCounts);
inventoryRouter.post("/counts", requireRoles(adjustmentWriteRoles), stockLifecycleController.createCount);
inventoryRouter.post("/counts/:id/submit", requireRoles(adjustmentWriteRoles), stockLifecycleController.submitCount);
inventoryRouter.post("/counts/:id/approve", requireRoles(adjustmentReverseRoles), stockLifecycleController.approveCount);
inventoryRouter.post("/counts/:id/reject", requireRoles(adjustmentReverseRoles), stockLifecycleController.rejectCount);

// Super Admin exclusive: Edit Draft/Submitted/Rejected Stock Count OR Reconcile Completed/Posted Stock Count
inventoryRouter.put("/counts/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const { countType, notes, items, correctionReason } = req.body || {};

    const existing = await prisma.stockCount.findFirst({
      where: { id, companyId },
      include: {
        warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
        items: { include: { product: { include: { unit: true } } } },
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Stock count audit not found." });
      return;
    }

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ success: false, message: "At least one article item is required." });
      return;
    }

    const seenProductIds = new Set<string>();
    for (const it of items) {
      const pid = String(it?.productId || "").trim();
      if (!pid) {
        res.status(400).json({ success: false, message: "Every stock count row must select a valid article." });
        return;
      }
      if (seenProductIds.has(pid)) {
        res.status(400).json({ success: false, message: "Duplicate articles are not allowed in the same stock count." });
        return;
      }
      seenProductIds.add(pid);

      const qty = Number(it.physicalQty);
      if (!Number.isFinite(qty) || qty < 0) {
        res.status(400).json({ success: false, message: "Physical counted quantity must be 0 or greater." });
        return;
      }
    }

    const currentStatus = String(existing.status || "DRAFT").toUpperCase();
    const isFinalized = ["COMPLETED", "ADJUSTMENT_POSTED", "APPROVED"].includes(currentStatus);

    if (!isFinalized) {
      // DRAFT / SUBMITTED / REJECTED / IN_PROGRESS — edit without modifying inventory
      const productIds = Array.from(seenProductIds);
      const [products, balances] = await Promise.all([
        prisma.product.findMany({ where: { id: { in: productIds }, companyId }, include: { unit: true } }),
        prisma.stockBalance.findMany({ where: { warehouseId: existing.warehouseId, productId: { in: productIds } } }),
      ]);
      const prodMap = new Map(products.map((p) => [p.id, p]));
      const balMap = new Map(balances.map((b) => [b.productId, Number(b.quantity || 0)]));
      const existingItemMap = new Map(existing.items.map((it) => [it.productId, it]));

      const itemCreates = items.map((it: any) => {
        const pid = String(it.productId);
        const prod = prodMap.get(pid);
        if (!prod) {
          const err: any = new Error(`Product not found: ${pid}`);
          err.statusCode = 404;
          throw err;
        }
        const physicalQty = Math.round(Number(it.physicalQty) * 10000) / 10000;
        const prevItem = existingItemMap.get(pid);
        const systemQty = prevItem ? Number(prevItem.systemQty) : (balMap.get(pid) ?? 0);
        const variance = Math.round((physicalQty - systemQty) * 10000) / 10000;
        return {
          productId: pid,
          systemQty,
          physicalQty,
          shortageQty: variance < 0 ? Math.abs(variance) : 0,
          excessQty: variance > 0 ? variance : 0,
          variance,
          remarks: typeof it.remarks === "string" && it.remarks.trim() ? it.remarks.trim() : null,
        };
      });

      const updated = await prisma.$transaction(async (tx) => {
        await tx.stockCountItem.deleteMany({ where: { stockCountId: existing.id } });
        const saved = await tx.stockCount.update({
          where: { id: existing.id },
          data: {
            countType: typeof countType === "string" && countType.trim() ? countType.trim() : existing.countType,
            notes: notes !== undefined ? (typeof notes === "string" && notes.trim() ? notes.trim() : null) : existing.notes,
            items: { create: itemCreates },
          },
          include: {
            warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
            items: { include: { product: { include: { unit: true } } } },
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: "STOCK_COUNT_EDITED",
            entityType: "STOCK_COUNT",
            entityId: existing.id,
            oldValues: JSON.stringify({
              auditNumber: existing.auditNumber,
              status: existing.status,
              countType: existing.countType,
              notes: existing.notes,
              items: existing.items.map((i) => ({
                productId: i.productId,
                systemQty: Number(i.systemQty),
                physicalQty: Number(i.physicalQty),
                variance: Number(i.variance),
              })),
            }),
            newValues: JSON.stringify({
              auditNumber: saved.auditNumber,
              status: saved.status,
              countType: saved.countType,
              notes: saved.notes,
              items: itemCreates.map((i) => ({
                productId: i.productId,
                systemQty: i.systemQty,
                physicalQty: i.physicalQty,
                variance: i.variance,
              })),
            }),
          },
        });

        return saved;
      });

      res.json({
        success: true,
        message: `Stock count ${updated.auditNumber} updated successfully (no inventory modified).`,
        data: updated,
      });
      return;
    }

    // FINALIZED (COMPLETED / ADJUSTMENT_POSTED / APPROVED) — Controlled Reconciliation Workflow
    const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required for completed stock count corrections.",
      });
      return;
    }

    const existingItemMap = new Map(existing.items.map((it) => [it.productId, it]));
    for (const it of items) {
      if (!existingItemMap.has(String(it.productId))) {
        res.status(400).json({
          success: false,
          message: "Completed stock counts can only correct quantities/remarks on existing audited articles.",
        });
        return;
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const movementRefs: Array<{
        productId: string;
        movementId: string;
        reconciliationDelta: number;
        previousBalance: number;
        resultingBalance: number;
      }> = [];
      const correctedAuditTrail: Array<{
        productId: string;
        systemQty: number;
        previousPhysicalQty: number;
        correctedPhysicalQty: number;
        previousVariance: number;
        correctedVariance: number;
        reconciliationDelta: number;
      }> = [];

      for (const it of items) {
        const pid = String(it.productId);
        const prevItem = existingItemMap.get(pid)!;
        const systemQty = Number(prevItem.systemQty);
        const prevPhysical = Number(prevItem.physicalQty);
        const nextPhysical = Math.round(Number(it.physicalQty) * 10000) / 10000;
        const prevVariance = Number(prevItem.variance);
        const nextVariance = Math.round((nextPhysical - systemQty) * 10000) / 10000;
        const reconciliationDelta = Math.round((nextPhysical - prevPhysical) * 10000) / 10000;

        if (reconciliationDelta !== 0) {
          const bal = await tx.stockBalance.findUnique({
            where: {
              productId_warehouseId: {
                productId: pid,
                warehouseId: existing.warehouseId,
              },
            },
          });
          const currentQty = Number(bal?.quantity ?? 0);
          const nextQty = Math.round((currentQty + reconciliationDelta) * 10000) / 10000;
          if (nextQty < 0) {
            const prodLabel = prevItem.product?.name || pid;
            const err: any = new Error(
              `Cannot apply stock count correction for ${prodLabel}: resulting inventory (${nextQty}) would become negative.`
            );
            err.statusCode = 409;
            throw err;
          }

          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: pid,
                warehouseId: existing.warehouseId,
              },
            },
            update: { quantity: nextQty },
            create: {
              productId: pid,
              warehouseId: existing.warehouseId,
              quantity: nextQty,
              reservedQuantity: 0,
            },
          });

          const mv = await tx.stockMovement.create({
            data: {
              warehouseId: existing.warehouseId,
              productId: pid,
              type: reconciliationDelta > 0 ? "ADJUSTMENT_ADD" : "ADJUSTMENT_SUB",
              quantity: reconciliationDelta,
              previousQuantity: currentQty,
              resultingQuantity: nextQty,
              stockBucket: "SELLABLE",
              referenceType: "STOCK_COUNT_CORRECTION",
              referenceId: existing.auditNumber,
              notes: `Super Admin correction of ${existing.auditNumber}: ${cleanReason}`,
              performedById: userId,
            },
          });

          movementRefs.push({
            productId: pid,
            movementId: mv.id,
            reconciliationDelta,
            previousBalance: currentQty,
            resultingBalance: nextQty,
          });
        }

        await tx.stockCountItem.update({
          where: { id: prevItem.id },
          data: {
            physicalQty: nextPhysical,
            shortageQty: nextVariance < 0 ? Math.abs(nextVariance) : 0,
            excessQty: nextVariance > 0 ? nextVariance : 0,
            variance: nextVariance,
            remarks: it.remarks !== undefined ? (typeof it.remarks === "string" && it.remarks.trim() ? it.remarks.trim() : null) : prevItem.remarks,
          },
        });

        correctedAuditTrail.push({
          productId: pid,
          systemQty,
          previousPhysicalQty: prevPhysical,
          correctedPhysicalQty: nextPhysical,
          previousVariance: prevVariance,
          correctedVariance: nextVariance,
          reconciliationDelta,
        });
      }

      const saved = await tx.stockCount.update({
        where: { id: existing.id },
        data: {
          status: movementRefs.length > 0 ? "ADJUSTMENT_POSTED" : existing.status,
          notes: notes !== undefined ? (typeof notes === "string" && notes.trim() ? notes.trim() : null) : existing.notes,
        },
        include: {
          warehouse: { include: { store: { select: { id: true, name: true, code: true } } } },
          items: { include: { product: { include: { unit: true } } } },
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "STOCK_COUNT_CORRECTED",
          entityType: "STOCK_COUNT",
          entityId: existing.id,
          oldValues: JSON.stringify({
            auditNumber: existing.auditNumber,
            status: existing.status,
            notes: existing.notes,
            items: correctedAuditTrail.map((c) => ({
              productId: c.productId,
              systemQty: c.systemQty,
              physicalQty: c.previousPhysicalQty,
              variance: c.previousVariance,
            })),
          }),
          newValues: JSON.stringify({
            auditNumber: saved.auditNumber,
            status: saved.status,
            notes: saved.notes,
            correctionReason: cleanReason,
            correctedBy: userEmail,
            correctedAt: new Date().toISOString(),
            items: correctedAuditTrail,
            stockAdjustments: movementRefs,
          }),
        },
      });

      return { count: saved, movementRefs };
    });

    res.json({
      success: true,
      message:
        result.movementRefs.length > 0
          ? `Completed stock audit ${existing.auditNumber} corrected and inventory reconciled (${result.movementRefs.length} ledger adjustment(s) posted).`
          : `Completed stock audit ${existing.auditNumber} remarks updated (no inventory delta required).`,
      data: result,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});

// Super Admin exclusive: Delete DRAFT or REJECTED Stock Count
inventoryRouter.delete("/counts/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.stockCount.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Stock count audit not found." }); return; }
    const st = String(existing.status || "").toUpperCase();
    if (!["DRAFT", "REJECTED"].includes(st)) {
      res.status(409).json({
        success: false,
        message: `Cannot delete a ${st} stock audit. Only DRAFT or REJECTED audits can be deleted.`,
      });
      return;
    }
    await prisma.stockCount.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "STOCK_COUNT_DELETED",
        entityType: "STOCK_COUNT",
        entityId: existing.id,
        oldValues: JSON.stringify({ auditNumber: existing.auditNumber, status: existing.status }),
      },
    }).catch(() => {});
    res.json({ success: true, message: `Stock audit ${existing.auditNumber} deleted.` });
  } catch (err) { next(err); }
});

// Damaged Stock Management
inventoryRouter.get("/damaged", stockLifecycleController.listDamaged);
inventoryRouter.post("/damaged", requireRoles(adjustmentWriteRoles), stockLifecycleController.reportDamaged);
inventoryRouter.post("/damaged/:id/resolve", requireRoles(adjustmentReverseRoles), stockLifecycleController.resolveDamaged);

const SUPPORTED_DAMAGE_STATUSES = new Set([
  "OPEN",
  "HOLD",
  "REPAIRED",
  "RESTORED",
  "RETURNED_TO_SUPPLIER",
  "WRITTEN_OFF",
]);

const FINALIZED_DAMAGE_STATUSES = new Set([
  "RETURNED_TO_SUPPLIER",
  "WRITTEN_OFF",
  "RESTORED",
  "REVERSED",
]);

// Super Admin exclusive: Edit Damaged Stock & safely correct/reopen finalized resolutions
inventoryRouter.put("/damaged/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.damagedStock.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { warehouse: true, product: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Damaged stock record not found." });
      return;
    }

    const currentStatus = String(existing.resolutionStatus || "OPEN").trim().toUpperCase();
    const targetStatus = req.body.resolutionStatus
      ? String(req.body.resolutionStatus).trim().toUpperCase()
      : currentStatus;

    if (!SUPPORTED_DAMAGE_STATUSES.has(targetStatus)) {
      res.status(400).json({
        success: false,
        message: `Unsupported damaged stock status "${targetStatus}".`,
      });
      return;
    }

    const isStatusChanging = targetStatus !== currentStatus;
    const isFinalizedCurrent = FINALIZED_DAMAGE_STATUSES.has(currentStatus);
    const correctionReason = String(req.body.correctionReason || "").trim();

    if ((isFinalizedCurrent || isStatusChanging) && isFinalizedCurrent && correctionReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required when modifying a finalized damaged stock record.",
      });
      return;
    }

    const originalQty = Number(existing.quantity || 0);
    const currentRem = Number(existing.remainingQty || 0);
    const nextReason =
      req.body.reason !== undefined && String(req.body.reason).trim()
        ? String(req.body.reason).trim()
        : existing.reason;
    const nextDescription =
      req.body.description !== undefined
        ? (req.body.description ? String(req.body.description).trim() : null)
        : existing.description;

    const result = await prisma.$transaction(async (tx) => {
      let nextRemainingQty = currentRem;
      let nextResolvedAt: Date | null = existing.resolvedAt;
      let nextResolvedById: string | null = existing.resolvedById;
      let movementId: string | null = null;

      // Case 1: Reopening / Undoing a finalized resolution back to an open damaged state (OPEN / HOLD / REPAIRED)
      if (isFinalizedCurrent && ["OPEN", "HOLD", "REPAIRED"].includes(targetStatus)) {
        const qtyToReopen = Math.max(0, originalQty - currentRem);

        if (currentStatus === "RESTORED" && qtyToReopen > 0) {
          // Previously restored to sellable stock -> must deduct from sellable stock (prevent negative inventory)
          const bal = await tx.stockBalance.findFirst({
            where: { productId: existing.productId, warehouseId: existing.warehouseId },
          });
          const availQty = Number(bal?.quantity || 0);
          if (availQty < qtyToReopen) {
            throw Object.assign(
              new Error(
                `Cannot reverse RESTORED status because only ${availQty} unit(s) remain in sellable stock (need ${qtyToReopen}).`
              ),
              { statusCode: 409 }
            );
          }
          await tx.stockBalance.update({
            where: { id: bal!.id },
            data: { quantity: { decrement: qtyToReopen } },
          });
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: "DAMAGED_RESTORE_REVERSAL",
              quantity: -qtyToReopen,
              previousQuantity: availQty,
              resultingQuantity: availQty - qtyToReopen,
              stockBucket: "SELLABLE",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin reversed RESTORED on ${existing.damageNumber}: ${correctionReason}`,
            },
          });
          movementId = mv.id;
        } else if ((currentStatus === "RETURNED_TO_SUPPLIER" || currentStatus === "WRITTEN_OFF") && qtyToReopen > 0) {
          // Previously written off or returned to supplier -> restore ONLY to DAMAGED bucket (never increment sellable!)
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: "DAMAGED_RESOLUTION_REVERSAL",
              quantity: qtyToReopen,
              stockBucket: "DAMAGED",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin reversed ${currentStatus} on ${existing.damageNumber}: ${correctionReason}`,
            },
          });
          movementId = mv.id;
        }

        nextRemainingQty = originalQty;
        nextResolvedAt = null;
        nextResolvedById = null;
      } else if (!isFinalizedCurrent && ["RETURNED_TO_SUPPLIER", "WRITTEN_OFF", "RESTORED"].includes(targetStatus) && currentRem > 0) {
        // Case 2: Transitioning an open record to a finalized status via Super Admin Edit
        if (targetStatus === "RESTORED") {
          const bal = await tx.stockBalance.findFirst({
            where: { productId: existing.productId, warehouseId: existing.warehouseId },
          });
          const prevQty = Number(bal?.quantity || 0);
          await tx.stockBalance.upsert({
            where: { productId_warehouseId: { productId: existing.productId, warehouseId: existing.warehouseId } },
            create: { productId: existing.productId, warehouseId: existing.warehouseId, quantity: currentRem },
            update: { quantity: { increment: currentRem } },
          });
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: "DAMAGED_RESTORE",
              quantity: currentRem,
              previousQuantity: prevQty,
              resultingQuantity: prevQty + currentRem,
              stockBucket: "SELLABLE",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin restored ${existing.damageNumber}${correctionReason ? `: ${correctionReason}` : ""}`,
            },
          });
          movementId = mv.id;
        } else {
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: targetStatus === "WRITTEN_OFF" ? "DAMAGED_WRITEOFF" : "DAMAGED_SUPPLIER_RETURN",
              quantity: -currentRem,
              stockBucket: "DAMAGED",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin set ${targetStatus} on ${existing.damageNumber}${correctionReason ? `: ${correctionReason}` : ""}`,
            },
          });
          movementId = mv.id;
        }
        nextRemainingQty = 0;
        nextResolvedAt = new Date();
        nextResolvedById = req.user!.id;
      }

      const updated = await tx.damagedStock.update({
        where: { id: existing.id },
        data: {
          reason: nextReason,
          description: nextDescription,
          resolutionStatus: targetStatus,
          remainingQty: nextRemainingQty,
          resolvedAt: nextResolvedAt,
          resolvedById: nextResolvedById,
        },
        include: { warehouse: true, product: true },
      });

      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: isStatusChanging ? "DAMAGED_STOCK_CORRECTED" : "DAMAGED_STOCK_UPDATED",
          entityType: "DAMAGED_STOCK",
          entityId: updated.id,
          oldValues: JSON.stringify({
            damageNumber: existing.damageNumber,
            resolutionStatus: currentStatus,
            remainingQty: currentRem,
            quantity: originalQty,
            reason: existing.reason,
          }),
          newValues: JSON.stringify({
            damageNumber: updated.damageNumber,
            resolutionStatus: targetStatus,
            remainingQty: nextRemainingQty,
            quantity: originalQty,
            reason: nextReason,
            correctionReason: correctionReason || null,
            movementId,
          }),
        },
      });

      return { updated, movementId };
    });

    res.json({
      success: true,
      message: isStatusChanging
        ? `Damaged stock ${existing.damageNumber} corrected from ${currentStatus.replace(/_/g, " ")} to ${targetStatus.replace(/_/g, " ")}.`
        : `Damaged stock ${existing.damageNumber} updated.`,
      data: result.updated,
    });
  } catch (err: any) {
    if (err?.statusCode === 409) {
      res.status(409).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});

// Super Admin exclusive: Safe Reversal / Cancellation of Damaged Stock (open OR finalized)
inventoryRouter.delete("/damaged/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const reason = String(req.body?.reason || req.query?.reason || "").trim();
    const existing = await prisma.damagedStock.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Damaged stock record not found." });
      return;
    }

    const currentStatus = String(existing.resolutionStatus || "OPEN").trim().toUpperCase();
    if (currentStatus === "REVERSED") {
      res.status(409).json({ success: false, message: "This damaged stock record has already been reversed." });
      return;
    }

    const isFinalized = FINALIZED_DAMAGE_STATUSES.has(currentStatus);
    if (isFinalized && reason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory reversal reason (at least 3 characters) is required for finalized damaged stock records.",
      });
      return;
    }

    const effectiveReason = reason || "Super Admin reversal of damaged stock entry";
    const originalQty = Number(existing.quantity || 0);
    const currentRem = Number(existing.remainingQty || 0);

    // For finalized RETURNED_TO_SUPPLIER or WRITTEN_OFF: undo the accidental resolution and reopen damaged balance (do NOT add to sellable)
    if (currentStatus === "RETURNED_TO_SUPPLIER" || currentStatus === "WRITTEN_OFF") {
      const reopenedQty = Math.max(0, originalQty - currentRem);
      const updated = await prisma.$transaction(async (tx) => {
        let movementId: string | null = null;
        if (reopenedQty > 0) {
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: "DAMAGED_RESOLUTION_REVERSAL",
              quantity: reopenedQty,
              stockBucket: "DAMAGED",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin reversed ${currentStatus} on ${existing.damageNumber}: ${effectiveReason}`,
            },
          });
          movementId = mv.id;
        }
        const upd = await tx.damagedStock.update({
          where: { id: existing.id },
          data: {
            remainingQty: originalQty,
            resolutionStatus: "OPEN",
            resolvedAt: null,
            resolvedById: null,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: req.user!.id,
            action: "DAMAGED_RESOLUTION_REVERSED",
            entityType: "DAMAGED_STOCK",
            entityId: existing.id,
            oldValues: JSON.stringify({ damageNumber: existing.damageNumber, resolutionStatus: currentStatus, remainingQty: currentRem }),
            newValues: JSON.stringify({ resolutionStatus: "OPEN", remainingQty: originalQty, reason: effectiveReason, movementId }),
          },
        });
        return upd;
      });
      res.json({
        success: true,
        message: `Reversed ${currentStatus.replace(/_/g, " ")} on ${existing.damageNumber}. Restored ${reopenedQty} unit(s) back to Open Damaged Stock (sellable stock unchanged).`,
        data: updated,
      });
      return;
    }

    // For RESTORED: prevent reversing if sellable stock is insufficient, otherwise deduct from sellable and reopen damaged stock
    if (currentStatus === "RESTORED") {
      const qtyToReopen = Math.max(0, originalQty - currentRem);
      const updated = await prisma.$transaction(async (tx) => {
        let movementId: string | null = null;
        if (qtyToReopen > 0) {
          const bal = await tx.stockBalance.findFirst({
            where: { productId: existing.productId, warehouseId: existing.warehouseId },
          });
          const availQty = Number(bal?.quantity || 0);
          if (availQty < qtyToReopen) {
            throw Object.assign(
              new Error(`Cannot reverse RESTORED status because only ${availQty} unit(s) remain in sellable stock (need ${qtyToReopen}).`),
              { statusCode: 409 }
            );
          }
          await tx.stockBalance.update({
            where: { id: bal!.id },
            data: { quantity: { decrement: qtyToReopen } },
          });
          const mv = await tx.stockMovement.create({
            data: {
              productId: existing.productId,
              warehouseId: existing.warehouseId,
              type: "DAMAGED_RESTORE_REVERSAL",
              quantity: -qtyToReopen,
              previousQuantity: availQty,
              resultingQuantity: availQty - qtyToReopen,
              stockBucket: "SELLABLE",
              performedById: req.user!.id,
              referenceType: "DAMAGED_STOCK",
              referenceId: existing.id,
              notes: `Super Admin reversed RESTORED on ${existing.damageNumber}: ${effectiveReason}`,
            },
          });
          movementId = mv.id;
        }
        const upd = await tx.damagedStock.update({
          where: { id: existing.id },
          data: {
            remainingQty: originalQty,
            resolutionStatus: "OPEN",
            resolvedAt: null,
            resolvedById: null,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: req.user!.id,
            action: "DAMAGED_RESOLUTION_REVERSED",
            entityType: "DAMAGED_STOCK",
            entityId: existing.id,
            oldValues: JSON.stringify({ damageNumber: existing.damageNumber, resolutionStatus: currentStatus, remainingQty: currentRem }),
            newValues: JSON.stringify({ resolutionStatus: "OPEN", remainingQty: originalQty, reason: effectiveReason, movementId }),
          },
        });
        return upd;
      });
      res.json({
        success: true,
        message: `Reversed RESTORED status on ${existing.damageNumber}. Moved ${qtyToReopen} unit(s) back to Open Damaged Stock.`,
        data: updated,
      });
      return;
    }

    // For OPEN / HOLD / REPAIRED: reverse the damage report itself, restoring remainingQty back to sellable stock and marking REVERSED
    const restoreQty = currentRem;
    await prisma.$transaction(async (tx) => {
      let movementId: string | null = null;
      if (restoreQty > 0) {
        const balance = await tx.stockBalance.findFirst({
          where: { productId: existing.productId, warehouseId: existing.warehouseId },
        });
        const prevQty = Number(balance?.quantity || 0);
        await tx.stockBalance.upsert({
          where: { productId_warehouseId: { productId: existing.productId, warehouseId: existing.warehouseId } },
          create: { productId: existing.productId, warehouseId: existing.warehouseId, quantity: restoreQty },
          update: { quantity: { increment: restoreQty } },
        });
        const mv = await tx.stockMovement.create({
          data: {
            productId: existing.productId,
            warehouseId: existing.warehouseId,
            type: "ADJUSTMENT_ADD",
            quantity: restoreQty,
            previousQuantity: prevQty,
            resultingQuantity: prevQty + restoreQty,
            stockBucket: "SELLABLE",
            performedById: req.user!.id,
            referenceType: "DAMAGED_STOCK_REVERSAL",
            referenceId: existing.id,
            notes: `Reversed ${existing.damageNumber}: ${effectiveReason}`,
          },
        });
        movementId = mv.id;
      }
      await tx.damagedStock.update({
        where: { id: existing.id },
        data: {
          remainingQty: 0,
          resolutionStatus: "REVERSED",
          approvalStatus: "REVERSED",
          resolvedById: req.user!.id,
          resolvedAt: new Date(),
          description: `${existing.description ? existing.description + " | " : ""}REVERSED: ${effectiveReason}`,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: "DAMAGED_STOCK_REVERSED",
          entityType: "DAMAGED_STOCK",
          entityId: existing.id,
          oldValues: JSON.stringify({ damageNumber: existing.damageNumber, resolutionStatus: currentStatus, remainingQty: restoreQty }),
          newValues: JSON.stringify({ resolutionStatus: "REVERSED", restoredToSellable: restoreQty, reason: effectiveReason, movementId }),
        },
      });
    });
    res.json({
      success: true,
      message: `Damaged stock ${existing.damageNumber} reversed and ${restoreQty} unit(s) restored to sellable inventory.`,
    });
  } catch (err: any) {
    if (err?.statusCode === 409) {
      res.status(409).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});

// Dedicated Missing Stock Management
inventoryRouter.get(
  "/missing-stock",
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.CASHIER,
    UserRole.INVENTORY,
  ]),
  stockLifecycleController.listMissingStock
);
inventoryRouter.post(
  "/missing-stock/:id/resolve",
  requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER, UserRole.CASHIER]),
  stockLifecycleController.resolveMissingStock
);

// Notification Settings (Admin / Super Admin only)
inventoryRouter.get("/notification-settings", requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN]), stockLifecycleController.getNotificationSettings);
inventoryRouter.put("/notification-settings", requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN]), stockLifecycleController.updateNotificationSettings);
