import { Router } from "express";
import { customerController } from "./customer.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const customerRouter = Router();

const manageRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER];
const createRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.CASHIER];
const deleteRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

customerRouter.use(authenticate);

customerRouter.get("/", customerController.list);
customerRouter.get("/:id", customerController.getById);
customerRouter.post("/", requireRoles(createRoles), customerController.create);
customerRouter.put("/:id", requireRoles(manageRoles), customerController.update);
customerRouter.delete("/:id", requireRoles(deleteRoles), customerController.delete);
