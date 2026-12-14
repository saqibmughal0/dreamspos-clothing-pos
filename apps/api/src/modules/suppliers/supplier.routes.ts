import { Router } from "express";
import { supplierController } from "./supplier.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const supplierRouter = Router();

const manageRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT];
const deleteRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

supplierRouter.use(authenticate);
supplierRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.ACCOUNTANT,
    UserRole.WAREHOUSE_STAFF,
    UserRole.INVENTORY_CLERK,
  ])
);

supplierRouter.get("/", supplierController.list);
supplierRouter.get("/:id", supplierController.getById);
supplierRouter.post("/", requireRoles(manageRoles), supplierController.create);
supplierRouter.put("/:id", requireRoles(manageRoles), supplierController.update);
supplierRouter.delete("/:id", requireRoles(deleteRoles), supplierController.delete);
