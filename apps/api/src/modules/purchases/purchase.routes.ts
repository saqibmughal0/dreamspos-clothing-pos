import { Router } from "express";
import { purchaseController } from "./purchase.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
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
purchaseRouter.post("/returns/:id/cancel", requireRoles(purchaseAdminRoles), purchaseController.cancelPurchaseReturn);
purchaseRouter.delete("/returns/:id", requireRoles(purchaseAdminRoles), purchaseController.cancelPurchaseReturn);
purchaseRouter.post("/payments", requireRoles(purchaseWriteRoles), validateBody(SupplierPaymentCreateSchema), purchaseController.recordSupplierPayment);
purchaseRouter.get("/:id", purchaseController.getPurchaseById);
purchaseRouter.post("/:id/receive", requireRoles(purchaseWriteRoles), validateBody(PurchaseReceiveSchema), purchaseController.receivePurchase);
purchaseRouter.post("/:id/cancel", requireRoles(purchaseAdminRoles), purchaseController.cancelOrDeletePurchase);
purchaseRouter.delete("/:id", requireRoles(purchaseAdminRoles), purchaseController.cancelOrDeletePurchase);
