import { Router } from "express";
import { saleController } from "./sale.controller";
import { quotationRouter } from "./quotation.routes";
import { salesOrderRouter } from "./salesOrder.routes";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const saleRouter = Router();

saleRouter.use(authenticate);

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
  UserRole.CASHIER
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
saleRouter.get("/:id", saleController.getById);
saleRouter.post("/:id/void", requireRoles(saleVoidRoles), saleController.voidSale);
saleRouter.post("/exchange", requireRoles(saleReturnCreateRoles), saleController.processExchange);
