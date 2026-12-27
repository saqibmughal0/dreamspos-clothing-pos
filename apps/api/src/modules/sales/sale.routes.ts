import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { saleController } from "./sale.controller";
import { saleService } from "./sale.service";
import { quotationRouter } from "./quotation.routes";
import { salesOrderRouter } from "./salesOrder.routes";
import { authenticate, requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";
import { resolveAndValidateSaleDate } from "../../utils/saleDate";

export const saleRouter = Router();

saleRouter.use(authenticate);
saleRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.CASHIER,
    UserRole.ACCOUNTANT,
  ])
);

const saleCreateRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER
];

const saleVoidRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN
];

const saleReturnCreateRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
  UserRole.ACCOUNTANT
];

const saleReturnReverseRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER
];

saleRouter.use("/quotations", quotationRouter);
saleRouter.use("/orders", salesOrderRouter);
saleRouter.get("/create-context", requireRoles(saleCreateRoles), saleController.getCreateSaleContext);
saleRouter.get("/", saleController.list);
saleRouter.post("/", requireRoles(saleCreateRoles), saleController.createSale);
saleRouter.get("/returns/context", requireRoles(saleReturnCreateRoles), saleController.getCreateSaleContext);
saleRouter.get("/returns", saleController.listReturns);
saleRouter.get("/returns/:id", saleController.getReturnById);
saleRouter.post("/returns", requireRoles(saleReturnCreateRoles), saleController.processReturn);
saleRouter.post("/returns/:id/reverse", requireRoles(saleReturnReverseRoles), saleController.reverseReturn);

// Super Admin exclusive: Edit / Correct Sales Return
saleRouter.put("/returns/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const { reason, notes, refundMethod, status, correctionReason } = req.body || {};

    const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required.",
      });
      return;
    }

    const existing = await prisma.salesReturn.findFirst({
      where: { id, companyId },
      include: { items: true, sale: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sales return record not found." });
      return;
    }

    const currentStatus = String(existing.status || "COMPLETED").toUpperCase();
    if (status && String(status).trim().toUpperCase() !== currentStatus) {
      res.status(409).json({
        success: false,
        message: `Cannot change sales return status directly from ${currentStatus}. Use Reverse / Delete workflow to preserve stock and refund integrity.`,
      });
      return;
    }

    if (Array.isArray(req.body?.items) && !["DRAFT", "PENDING"].includes(currentStatus)) {
      res.status(409).json({
        success: false,
        message: "Returned quantities and refund totals on a completed sales return cannot be overwritten directly. Reverse this return and create a corrected replacement return.",
      });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.salesReturn.update({
        where: { id: existing.id },
        data: {
          ...(reason !== undefined ? { reason: typeof reason === "string" && reason.trim() ? reason.trim() : existing.reason } : {}),
          ...(refundMethod !== undefined && ["DRAFT", "PENDING"].includes(currentStatus)
            ? { refundMethod: String(refundMethod).trim().toUpperCase() }
            : {}),
        },
        include: { items: true, sale: true },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "SALES_RETURN_EDITED",
          entityType: "SALES_RETURN",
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
            notes: notes ?? null,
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
      message: `Sales return ${updated.returnNumber} updated with audited correction log.`,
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

// Super Admin exclusive: Safe Delete (unposted) or Audited Reversal (completed) of Sales Return
saleRouter.delete("/returns/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const rawReason = req.body?.reason ?? req.query?.reason;
    const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";

    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory reason (at least 3 characters) is required.",
      });
      return;
    }

    const existing = await prisma.salesReturn.findFirst({
      where: { id, companyId },
      include: { items: true, sale: true },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sales return record not found." });
      return;
    }

    const currentStatus = String(existing.status || "COMPLETED").toUpperCase();
    if (currentStatus === "REVERSED" || currentStatus === "CANCELLED") {
      res.status(409).json({
        success: false,
        message: `Sales return "${existing.returnNumber}" has already been ${currentStatus.toLowerCase()}. Duplicate reversals are prevented and historical audit records remain preserved.`,
      });
      return;
    }

    if (currentStatus === "DRAFT" || currentStatus === "PENDING") {
      await prisma.$transaction(async (tx) => {
        await tx.salesReturn.delete({ where: { id: existing.id } });
        await tx.auditLog.create({
          data: {
            userId,
            action: "SALES_RETURN_DELETED",
            entityType: "SALES_RETURN",
            entityId: existing.id,
            oldValues: JSON.stringify({
              returnNumber: existing.returnNumber,
              status: existing.status,
              refundAmount: Number(existing.refundAmount || 0),
            }),
            newValues: JSON.stringify({
              reason: cleanReason,
              deletedBy: userEmail,
              deletedAt: new Date().toISOString(),
            }),
          },
        });
      });

      res.json({
        success: true,
        action: "DELETED",
        message: `Unposted sales return "${existing.returnNumber}" deleted safely.`,
      });
      return;
    }

    // Completed sales return -> delegate to authoritative reverseReturn (atomic stock + refund + ledger reversal)
    const reversed = await saleService.reverseReturn(
      companyId,
      existing.id,
      cleanReason,
      userId
    );

    res.json({
      success: true,
      action: "REVERSED",
      message: reversed?.message || `Completed sales return "${existing.returnNumber}" safely reversed with full audit history.`,
      data: reversed,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});
saleRouter.post("/bulk-delete", requireGenuineSuperAdmin, (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Bulk deletion of sales records is not permitted. Manage individual sales to preserve audit history."
  });
});
saleRouter.delete("/", requireGenuineSuperAdmin, (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Bulk deletion of sales records is not permitted. Manage individual sales to preserve audit history."
  });
});
saleRouter.get("/:id", saleController.getById);

// Super Admin exclusive: Audited Edit / Correction of Sale
const handleSuperAdminEditSale = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const { saleDate, customerId, notes, dueDate, status, correctionReason } = req.body || {};

    const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory correction reason (at least 3 characters) is required.",
      });
      return;
    }

    const existing = await prisma.sale.findFirst({
      where: { id, companyId },
      include: {
        items: true,
        payments: true,
        returns: true,
        customer: true,
        store: true,
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sale record not found." });
      return;
    }

    const currentStatus = String(existing.status || "COMPLETED").toUpperCase();
    const isVoidedOrCancelled = ["VOIDED", "CANCELLED", "ARCHIVED"].includes(currentStatus);

    if (status && String(status).trim().toUpperCase() !== currentStatus) {
      if (isVoidedOrCancelled) {
        res.status(409).json({
          success: false,
          message: `Cannot reactivate a ${currentStatus.toLowerCase()} sale by changing its status. Create a linked corrected replacement sale instead.`,
        });
        return;
      }
      res.status(409).json({
        success: false,
        message: "Sale status cannot be changed arbitrarily. Use Void Sale or Delete/Archive workflow.",
      });
      return;
    }

    if (Array.isArray(req.body?.items) && !["DRAFT", "PENDING"].includes(currentStatus)) {
      res.status(409).json({
        success: false,
        message: `Line items on a ${currentStatus.toLowerCase()} sale cannot be directly overwritten. Use Void Sale / Sales Return and create a corrected replacement sale.`,
      });
      return;
    }

    let resolvedSaleDate: Date | undefined;
    if (saleDate !== undefined && saleDate !== null && String(saleDate).trim() !== "") {
      const validated = await resolveAndValidateSaleDate(String(saleDate), {
        companyId,
        role: req.user!.role,
        userId,
        channel: existing.channel,
      });
      resolvedSaleDate = validated.saleDate;
    }

    let nextCustomerId: string | null | undefined = undefined;
    if (customerId !== undefined) {
      const normalizedCid = customerId ? String(customerId).trim() : null;
      if (normalizedCid !== (existing.customerId || null)) {
        if (Number(existing.dueAmount || 0) > 0 && !["DRAFT", "PENDING"].includes(currentStatus)) {
          res.status(409).json({
            success: false,
            message: "Cannot change customer on a posted sale with an unpaid credit/due balance. Void or return and create a replacement sale to preserve customer credit ledgers.",
          });
          return;
        }
        if (normalizedCid) {
          const cust = await prisma.customer.findFirst({ where: { id: normalizedCid, companyId } });
          if (!cust) {
            res.status(404).json({ success: false, message: "Selected customer was not found." });
            return;
          }
        }
        nextCustomerId = normalizedCid;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.sale.update({
        where: { id: existing.id },
        data: {
          ...(resolvedSaleDate ? { saleDate: resolvedSaleDate } : {}),
          ...(nextCustomerId !== undefined ? { customerId: nextCustomerId } : {}),
          ...(notes !== undefined ? { notes: typeof notes === "string" && notes.trim() ? notes.trim() : null } : {}),
          ...(dueDate !== undefined ? { dueDate: dueDate ? new Date(dueDate) : null } : {}),
        },
        include: {
          store: { select: { id: true, name: true, code: true } },
          customer: true,
          cashier: { select: { id: true, name: true, email: true } },
          items: { include: { product: true, variant: true } },
          payments: true,
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "SALE_EDITED",
          entityType: "SALE",
          entityId: existing.id,
          oldValues: JSON.stringify({
            invoiceNumber: existing.invoiceNumber,
            status: existing.status,
            saleDate: existing.saleDate,
            customerId: existing.customerId,
            notes: existing.notes,
            dueDate: existing.dueDate,
          }),
          newValues: JSON.stringify({
            invoiceNumber: saved.invoiceNumber,
            status: saved.status,
            saleDate: saved.saleDate,
            customerId: saved.customerId,
            notes: saved.notes,
            dueDate: saved.dueDate,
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
      message: `Sale ${updated.invoiceNumber} updated with audited correction log.`,
      data: updated,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
};

saleRouter.put("/:id", requireGenuineSuperAdmin, handleSuperAdminEditSale);
saleRouter.patch("/:id", requireGenuineSuperAdmin, handleSuperAdminEditSale);

// Super Admin exclusive: Safe Delete (unposted) / Void & Archive (active) / Archive-Only (already voided — zero duplicate reversals)
saleRouter.delete("/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const userId = req.user!.id;
    const userEmail = req.user!.email || "Super Admin";
    const id = String(req.params.id);
    const rawReason = req.body?.reason ?? req.query?.reason;
    const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";

    if (cleanReason.length < 3) {
      res.status(400).json({
        success: false,
        message: "A mandatory reason (at least 3 characters) is required for deleting or archiving a sale.",
      });
      return;
    }

    const existing = await prisma.sale.findFirst({
      where: { id, companyId },
      include: {
        items: true,
        payments: true,
        returns: true,
        registerSession: true,
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sale record not found." });
      return;
    }

    const currentStatus = String(existing.status || "COMPLETED").toUpperCase();

    if (currentStatus === "ARCHIVED") {
      res.status(409).json({
        success: false,
        message: `Sale "${existing.invoiceNumber}" is already archived. Original transaction and audit history are preserved.`,
      });
      return;
    }

    // Case 1: Eligible unposted Draft/Pending sale with no payments and no returns -> safe permanent delete
    if (
      ["DRAFT", "PENDING"].includes(currentStatus) &&
      Number(existing.paidAmount || 0) === 0 &&
      (existing.payments?.length || 0) === 0 &&
      (existing.returns?.length || 0) === 0
    ) {
      await prisma.$transaction(async (tx) => {
        await tx.sale.delete({ where: { id: existing.id } });
        await tx.auditLog.create({
          data: {
            userId,
            action: "SALE_DELETED",
            entityType: "SALE",
            entityId: existing.id,
            oldValues: JSON.stringify({
              invoiceNumber: existing.invoiceNumber,
              status: existing.status,
              totalAmount: Number(existing.totalAmount),
            }),
            newValues: JSON.stringify({
              reason: cleanReason,
              deletedBy: userEmail,
              deletedAt: new Date().toISOString(),
            }),
          },
        });
      });

      res.json({
        success: true,
        action: "DELETED",
        message: `Unposted ${currentStatus.toLowerCase()} sale "${existing.invoiceNumber}" deleted safely.`,
      });
      return;
    }

    // Case 2: Already VOIDED or CANCELLED sale -> archive ONLY (ZERO duplicate stock/payment/ledger reversals!)
    if (currentStatus === "VOIDED" || currentStatus === "CANCELLED") {
      const existingVoidMovements =
        typeof prisma.stockMovement?.findMany === "function"
          ? await prisma.stockMovement.findMany({
              where: { referenceId: existing.id, type: "SALE_VOID" },
              select: { id: true },
            })
          : [];

      await prisma.$transaction(async (tx) => {
        await tx.sale.update({
          where: { id: existing.id },
          data: {
            status: "ARCHIVED",
            notes: `${existing.notes ? existing.notes + " | " : ""}Archived by Super Admin: ${cleanReason}`,
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: "SALE_ARCHIVED",
            entityType: "SALE",
            entityId: existing.id,
            oldValues: JSON.stringify({
              invoiceNumber: existing.invoiceNumber,
              status: existing.status,
              paymentStatus: existing.paymentStatus,
              totalAmount: Number(existing.totalAmount),
              existingVoidMovementIds: (existingVoidMovements || []).map((m) => m.id),
            }),
            newValues: JSON.stringify({
              invoiceNumber: existing.invoiceNumber,
              status: "ARCHIVED",
              duplicateReversalPrevented: true,
              reason: cleanReason,
              archivedBy: userEmail,
              archivedAt: new Date().toISOString(),
            }),
          },
        });
      });

      res.json({
        success: true,
        action: "ARCHIVED",
        duplicateReversalPrevented: true,
        message: `Already ${currentStatus.toLowerCase()} sale "${existing.invoiceNumber}" archived from active Sales List (zero duplicate stock or financial reversals).`,
      });
      return;
    }

    // Case 3: Active COMPLETED sale -> safe void (single atomic reversal) + archive
    await saleService.voidSale(
      companyId,
      existing.id,
      cleanReason,
      userId,
      req.user!.role,
      req.user!.storeId
    );

    await prisma.$transaction(async (tx) => {
      await tx.sale.update({
        where: { id: existing.id },
        data: { status: "ARCHIVED" },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: "SALE_VOIDED_AND_ARCHIVED",
          entityType: "SALE",
          entityId: existing.id,
          oldValues: JSON.stringify({
            invoiceNumber: existing.invoiceNumber,
            status: currentStatus,
            totalAmount: Number(existing.totalAmount),
          }),
          newValues: JSON.stringify({
            invoiceNumber: existing.invoiceNumber,
            status: "ARCHIVED",
            reason: cleanReason,
            archivedBy: userEmail,
            archivedAt: new Date().toISOString(),
          }),
        },
      });
    });

    res.json({
      success: true,
      action: "VOIDED_AND_ARCHIVED",
      message: `Sale "${existing.invoiceNumber}" voided safely, inventory reconciled once, and archived from active Sales List.`,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    next(err);
  }
});

saleRouter.post("/:id/void", requireRoles(saleVoidRoles), saleController.voidSale);
saleRouter.post("/exchange", requireRoles(saleReturnCreateRoles), saleController.processExchange);
