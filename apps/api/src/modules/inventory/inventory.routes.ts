import { Router } from "express";
import { inventoryController } from "./inventory.controller";
import { stockLifecycleController } from "./stockLifecycle.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { StockAdjustmentCreateSchema, StockTransferCreateSchema, UserRole } from "@dreamspos/shared";

export const inventoryRouter = Router();

inventoryRouter.use(authenticate);

// In-App Notifications accessible to authenticated users (backend enforces branch/role scoping)
inventoryRouter.get("/notifications", stockLifecycleController.listNotifications);
inventoryRouter.post("/notifications/:id/read", stockLifecycleController.markNotificationRead);
inventoryRouter.post("/notifications/read-all", stockLifecycleController.markAllNotificationsRead);

inventoryRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.INVENTORY,
    UserRole.WAREHOUSE_STAFF,
    UserRole.INVENTORY_CLERK,
    UserRole.CASHIER,
  ])
);

const adjustmentWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF,
  UserRole.CASHIER,
];

const adjustmentReverseRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER
];

inventoryRouter.post("/adjustments", requireRoles(adjustmentWriteRoles), validateBody(StockAdjustmentCreateSchema), inventoryController.createAdjustment);
inventoryRouter.post(
  "/adjustments/allocate",
  requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER, UserRole.INVENTORY]),
  inventoryController.allocateAdjustment
);
inventoryRouter.get("/adjustments", inventoryController.listAdjustments);
inventoryRouter.post("/adjustments/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseAdjustment);

const legacyTransferWriteRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF
];

inventoryRouter.post("/transfers", requireRoles(legacyTransferWriteRoles), validateBody(StockTransferCreateSchema), inventoryController.createTransfer);
inventoryRouter.get("/transfers", inventoryController.listTransfers);
inventoryRouter.post("/transfers/import", requireRoles(legacyTransferWriteRoles), inventoryController.importTransfers);
inventoryRouter.post("/transfers/:id/reverse", requireRoles(adjustmentReverseRoles), inventoryController.reverseTransfer);

inventoryRouter.get("/valuation", inventoryController.getValuation);
inventoryRouter.get("/low-stock", inventoryController.getLowStockAlerts);
inventoryRouter.get("/movements", inventoryController.getMovements);
inventoryRouter.get("/movements/history", stockLifecycleController.getEnhancedMovements);
inventoryRouter.get("/stock-buckets", stockLifecycleController.getStockBuckets);

// Multi-Branch Stock Transfer Lifecycle (Draft -> Dispatch -> In-Transit -> Receiving -> Discrepancy Resolution)
inventoryRouter.post("/transfers/draft", requireRoles(adjustmentWriteRoles), stockLifecycleController.createDraftTransfer);
inventoryRouter.put("/transfers/:id", requireRoles(adjustmentWriteRoles), stockLifecycleController.updateDraftTransfer);
inventoryRouter.delete("/transfers/:id", requireRoles(adjustmentWriteRoles), stockLifecycleController.deleteDraftTransfer);
inventoryRouter.post("/transfers/dispatch-new", requireRoles(adjustmentWriteRoles), stockLifecycleController.createAndDispatchTransfer);
inventoryRouter.post("/transfers/:id/dispatch", requireRoles(adjustmentWriteRoles), stockLifecycleController.dispatchTransfer);
inventoryRouter.post("/transfers/:id/receive", requireRoles(adjustmentWriteRoles), stockLifecycleController.receiveTransfer);
inventoryRouter.post(
  "/transfers/:id/resolve-discrepancy",
  requireRoles([...adjustmentReverseRoles, UserRole.CASHIER]),
  stockLifecycleController.resolveDiscrepancy
);
inventoryRouter.get("/receiving", stockLifecycleController.listReceiving);
inventoryRouter.get("/receiving/:transferId/slip", stockLifecycleController.getReceivingSlip);

// Physical Stock Count / Audit
inventoryRouter.get("/counts", stockLifecycleController.listCounts);
inventoryRouter.post("/counts", requireRoles(adjustmentWriteRoles), stockLifecycleController.createCount);
inventoryRouter.post("/counts/:id/submit", requireRoles(adjustmentWriteRoles), stockLifecycleController.submitCount);
inventoryRouter.post("/counts/:id/approve", requireRoles(adjustmentReverseRoles), stockLifecycleController.approveCount);
inventoryRouter.post("/counts/:id/reject", requireRoles(adjustmentReverseRoles), stockLifecycleController.rejectCount);

// Damaged Stock Management
inventoryRouter.get("/damaged", stockLifecycleController.listDamaged);
inventoryRouter.post("/damaged", requireRoles(adjustmentWriteRoles), stockLifecycleController.reportDamaged);
inventoryRouter.post("/damaged/:id/resolve", requireRoles(adjustmentReverseRoles), stockLifecycleController.resolveDamaged);

// Dedicated Missing Stock Management
inventoryRouter.get(
  "/missing-stock",
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.CASHIER,
    UserRole.INVENTORY,
  ]),
  stockLifecycleController.listMissingStock
);
inventoryRouter.post(
  "/missing-stock/:id/resolve",
  requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER, UserRole.CASHIER]),
  stockLifecycleController.resolveMissingStock
);

// Notification Settings (Admin / Super Admin only)
inventoryRouter.get("/notification-settings", requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN]), stockLifecycleController.getNotificationSettings);
inventoryRouter.put("/notification-settings", requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN]), stockLifecycleController.updateNotificationSettings);
