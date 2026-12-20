import { Router } from "express";
import { UserRole } from "@dreamspos/shared";
import { requireRoles } from "../../middleware/auth";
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
