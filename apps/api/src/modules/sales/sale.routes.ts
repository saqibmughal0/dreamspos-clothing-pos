import { Router } from "express";
import { saleController } from "./sale.controller";
import { quotationRouter } from "./quotation.routes";
import { salesOrderRouter } from "./salesOrder.routes";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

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
saleRouter.get("/", saleController.list);
saleRouter.post("/", requireRoles(saleCreateRoles), saleController.createSale);
saleRouter.get("/returns", saleController.listReturns);
saleRouter.get("/returns/:id", saleController.getReturnById);
saleRouter.post("/returns", requireRoles(saleReturnCreateRoles), saleController.processReturn);
saleRouter.post("/returns/:id/reverse", requireRoles(saleReturnReverseRoles), saleController.reverseReturn);
saleRouter.delete("/returns/:id", requireRoles(saleReturnReverseRoles), saleController.reverseReturn);
saleRouter.post("/bulk-delete", requireRoles(saleVoidRoles), (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Bulk deletion of sales records is not permitted. Use Void Sale or Sales Return to preserve audit history."
  });
});
saleRouter.delete("/", requireRoles(saleVoidRoles), (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Bulk deletion of sales records is not permitted. Use Void Sale or Sales Return to preserve audit history."
  });
});
saleRouter.get("/:id", saleController.getById);
saleRouter.put("/:id", requireRoles(saleVoidRoles), (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Completed sales cannot be directly edited. Use Void Sale or Sales Return instead."
  });
});
saleRouter.patch("/:id", requireRoles(saleVoidRoles), (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Completed sales cannot be directly edited. Use Void Sale or Sales Return instead."
  });
});
saleRouter.delete("/:id", requireRoles(saleVoidRoles), (_req, res) => {
  res.status(405).json({
    success: false,
    message: "Direct deletion of sales records is not permitted. Use Void Sale or Sales Return instead."
  });
});
saleRouter.post("/:id/void", requireRoles(saleVoidRoles), saleController.voidSale);
saleRouter.post("/exchange", requireRoles(saleReturnCreateRoles), saleController.processExchange);
