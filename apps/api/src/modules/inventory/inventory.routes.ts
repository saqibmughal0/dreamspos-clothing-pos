import { Router } from "express";
import { inventoryController } from "./inventory.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { StockAdjustmentCreateSchema, StockTransferCreateSchema, UserRole } from "@dreamspos/shared";

export const inventoryRouter = Router();

inventoryRouter.use(authenticate);
inventoryRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.WAREHOUSE_STAFF,
    UserRole.INVENTORY_CLERK,
  ])
);

const adjustmentWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF
];

const adjustmentReverseRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER
];

inventoryRouter.post("/adjustments", requireRoles(adjustmentWriteRoles), validateBody(StockAdjustmentCreateSchema), inventoryController.createAdjustment);
inventoryRouter.get("/adjustments", inventoryController.listAdjustments);
inventoryRouter.post("/adjustments/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseAdjustment);

inventoryRouter.post("/transfers", requireRoles(adjustmentWriteRoles), validateBody(StockTransferCreateSchema), inventoryController.createTransfer);
inventoryRouter.get("/transfers", inventoryController.listTransfers);
inventoryRouter.post("/transfers/import", requireRoles(adjustmentWriteRoles), inventoryController.importTransfers);
inventoryRouter.post("/transfers/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseTransfer);

inventoryRouter.get("/valuation", inventoryController.getValuation);
inventoryRouter.get("/low-stock", inventoryController.getLowStockAlerts);
inventoryRouter.get("/movements", inventoryController.getMovements);
