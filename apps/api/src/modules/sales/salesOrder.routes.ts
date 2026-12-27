import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { salesOrderController } from "./salesOrder.controller";

export const salesOrderRouter = Router();

const orderAccessRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];

const orderWriteRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];

const orderManageRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
];

salesOrderRouter.use(requireRoles(orderAccessRoles));

salesOrderRouter.get("/", salesOrderController.list);
salesOrderRouter.post("/", requireRoles(orderWriteRoles), salesOrderController.create);
salesOrderRouter.post("/:id/confirm", requireRoles(orderManageRoles), salesOrderController.confirm);
salesOrderRouter.post("/:id/advance", requireRoles(orderWriteRoles), salesOrderController.receiveAdvance);
salesOrderRouter.post("/:id/fulfill", requireRoles(orderWriteRoles), salesOrderController.fulfill);
salesOrderRouter.post("/:id/cancel", requireRoles(orderManageRoles), salesOrderController.cancel);

// Super Admin exclusive: Delete eligible DRAFT/CANCELLED Sales Order (zero fulfillments & zero active advances)
salesOrderRouter.delete("/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.salesOrder.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { _count: { select: { fulfillments: true } } },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sales order not found." });
      return;
    }
    const status = String(existing.status || "").toUpperCase();
    if (!["DRAFT", "CANCELLED"].includes(status)) {
      res.status(409).json({
        success: false,
        message: `Cannot delete a ${status} sales order. Cancel the order first to release reserved stock and advances.`,
      });
      return;
    }
    const recordedAdvance = Number((existing as any).advancePaid ?? (existing as any).advanceReceived ?? 0);
    if ((existing._count?.fulfillments || 0) > 0 || recordedAdvance > 0.005) {
      res.status(409).json({
        success: false,
        message: "Cannot permanently delete a sales order with linked fulfillments or recorded advance payments.",
      });
      return;
    }
    await prisma.salesOrder.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "SALES_ORDER_DELETED",
        entityType: "SALES_ORDER",
        entityId: existing.id,
        oldValues: JSON.stringify({ orderNumber: existing.orderNumber, status: existing.status }),
      },
    }).catch(() => {});
    res.json({ success: true, message: `Sales order ${existing.orderNumber} deleted.` });
  } catch (err) { next(err); }
});
