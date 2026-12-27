import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { purchaseController } from "./purchase.controller";
import { authenticate, requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import {
  PurchaseCreateSchema,
  PurchaseReceiveSchema,
  PurchaseReturnCreateSchema,
  SupplierPaymentCreateSchema,
  UserRole
} from "@dreamspos/shared";

export const purchaseRouter = Router();

purchaseRouter.use(authenticate);
purchaseRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.ACCOUNTANT,
    UserRole.WAREHOUSE_STAFF,
    UserRole.INVENTORY_CLERK,
  ])
);

const purchaseWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF
];

const purchaseAdminRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN
];

purchaseRouter.get("/", purchaseController.listPurchases);
purchaseRouter.get("/orders-report", purchaseController.getPurchaseOrderReport);
purchaseRouter.post("/", requireRoles(purchaseWriteRoles), validateBody(PurchaseCreateSchema), purchaseController.createPurchase);
purchaseRouter.post("/import", requireRoles(purchaseWriteRoles), purchaseController.importPurchases);
purchaseRouter.get("/returns/eligible-purchases", purchaseController.getEligiblePurchasesForReturn);
purchaseRouter.get("/returns", purchaseController.listPurchaseReturns);
purchaseRouter.get("/returns/:id", purchaseController.getPurchaseReturnById);
purchaseRouter.post("/returns", requireRoles(purchaseWriteRoles), validateBody(PurchaseReturnCreateSchema), purchaseController.createPurchaseReturn);

// Super Admin exclusive: Edit / Correct Purchase Return
purchaseRouter.put("/returns/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const { reason, status, correctionReason } = req.body || {};

    const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required.",
      });
      return;
    }

    const existing = await prisma.purchaseReturn.findFirst({
      where: { id, companyId },
      include: { purchase: true, items: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Purchase return record not found." });
      return;
    }

    const currentStatus = String(existing.status || "COMPLETED").toUpperCase();
    if (status && String(status).trim().toUpperCase() !== currentStatus) {
      res.status(409).json({
        success: false,
        message: `Cannot change purchase return status directly from ${currentStatus}. Use Cancel / Replace workflow to preserve supplier credits and stock history.`,
      });
      return;
    }

    if (Array.isArray(req.body?.items) && !["DRAFT", "PENDING"].includes(currentStatus)) {
      res.status(409).json({
        success: false,
        message: "Returned quantities and supplier credit amounts on a completed purchase return cannot be overwritten directly. Cancel this return and record a corrected replacement return.",
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.purchaseReturn.update({
        where: { id: existing.id },
        data: {
          ...(reason !== undefined ? { reason: typeof reason === "string" && reason.trim() ? reason.trim() : existing.reason } : {}),
        },
        include: { purchase: true, items: true },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "PURCHASE_RETURN_EDITED",
          entityType: "PURCHASE_RETURN",
          entityId: existing.id,
          oldValues: JSON.stringify({
            returnNumber: existing.returnNumber,
            status: existing.status,
            reason: existing.reason,
            refundAmount: Number(existing.refundAmount || 0),
          }),
          newValues: JSON.stringify({
            returnNumber: saved.returnNumber,
            status: saved.status,
            reason: saved.reason,
            correctionReason: cleanReason,
            editedBy: userEmail,
            editedAt: new Date().toISOString(),
          }),
        },
      });

      return saved;
    });

    res.json({
      success: true,
      message: `Purchase return ${updated.returnNumber} updated with audited correction log.`,
      data: updated,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});

purchaseRouter.post("/returns/:id/cancel", requireGenuineSuperAdmin, purchaseController.cancelPurchaseReturn);
purchaseRouter.delete("/returns/:id", requireGenuineSuperAdmin, purchaseController.cancelPurchaseReturn);
purchaseRouter.post("/payments", requireRoles(purchaseWriteRoles), validateBody(SupplierPaymentCreateSchema), purchaseController.recordSupplierPayment);
purchaseRouter.get("/:id", purchaseController.getPurchaseById);

// Super Admin exclusive: Edit Purchase (Full draft/ordered edit + Audited metadata correction for Received/Cancelled)
purchaseRouter.put("/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const existing = await prisma.purchase.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Purchase record not found." });
      return;
    }

    const currentStatus = String(existing.status || "").toUpperCase();
    const isUnreceived = ["PENDING", "ORDERED", "DRAFT"].includes(currentStatus);
    const cleanReason = typeof req.body?.correctionReason === "string" ? req.body.correctionReason.trim() : "";

    if (!isUnreceived && cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required when correcting a received or cancelled purchase.",
      });
      return;
    }

    if (req.body?.status && String(req.body.status).trim().toUpperCase() !== currentStatus) {
      res.status(409).json({
        success: false,
        message: `Cannot reactivate or arbitrarily change a ${currentStatus} purchase status. Use Receive, Purchase Return, or Cancel workflow.`,
      });
      return;
    }

    if (!isUnreceived && (Array.isArray(req.body?.items) || (req.body?.taxAmount !== undefined && Number(req.body.taxAmount) !== Number(existing.taxAmount || 0)))) {
      res.status(409).json({
        success: false,
        message: `Cannot overwrite stock quantities or financial totals on a ${currentStatus} purchase. Update audited notes below, or use Purchase Return / Cancel to preserve inventory and supplier balances.`,
      });
      return;
    }

    const notes = req.body.notes !== undefined ? (req.body.notes ? String(req.body.notes).trim() : null) : existing.notes;
    const taxAmount = isUnreceived && req.body.taxAmount !== undefined
      ? Math.max(0, Number(req.body.taxAmount || 0))
      : Number(existing.taxAmount || 0);
    const subtotal = Number(existing.subtotal || 0);
    const totalAmount = isUnreceived ? Math.max(0, subtotal + taxAmount) : Number(existing.totalAmount || 0);
    const paidAmount = Number(existing.paidAmount || 0);
    const dueAmount = Math.max(0, totalAmount - paidAmount);
    const paymentStatus = isUnreceived
      ? (dueAmount <= 0 ? "PAID" : paidAmount > 0 ? "PARTIAL" : "DUE")
      : existing.paymentStatus;

    const updated = await prisma.purchase.update({
      where: { id: existing.id },
      data: {
        notes,
        ...(isUnreceived ? { taxAmount, totalAmount, paymentStatus } : {}),
      },
      include: { supplier: true, warehouse: true, items: { include: { product: true } } },
    });
    await prisma.auditLog.create({
      data: {
        userId,
        action: "PURCHASE_UPDATED",
        entityType: "PURCHASE",
        entityId: updated.id,
        oldValues: JSON.stringify({
          purchaseNumber: existing.purchaseNumber,
          status: existing.status,
          notes: existing.notes,
          taxAmount: Number(existing.taxAmount),
          totalAmount: Number(existing.totalAmount),
        }),
        newValues: JSON.stringify({
          purchaseNumber: updated.purchaseNumber,
          status: updated.status,
          notes,
          taxAmount,
          totalAmount,
          correctionReason: cleanReason || null,
          editedBy: userEmail,
          editedAt: new Date().toISOString(),
        }),
      },
    }).catch(() => {});
    res.json({
      success: true,
      message: `Purchase ${updated.purchaseNumber} updated with audited log.`,
      data: updated,
    });
  } catch (err) { next(err); }
});
purchaseRouter.post("/:id/receive", requireRoles(purchaseWriteRoles), validateBody(PurchaseReceiveSchema), purchaseController.receivePurchase);
purchaseRouter.post("/:id/cancel", requireGenuineSuperAdmin, purchaseController.cancelOrDeletePurchase);
purchaseRouter.delete("/:id", requireGenuineSuperAdmin, purchaseController.cancelOrDeletePurchase);
