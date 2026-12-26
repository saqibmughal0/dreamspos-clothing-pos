import { Router } from "express";
import { settingsController } from "./settings.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const settingsRouter = Router();

settingsRouter.use(authenticate);

settingsRouter.get("/", settingsController.getSettings);
settingsRouter.put("/", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), settingsController.updateSettings);
settingsRouter.get(
  "/customer-pricing/readiness",
  requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN]),
  settingsController.getCustomerPricingReadiness
);

// Dedicated Store-Wise Invoice Settings (Role & Branch Isolated; no DELETE route)
const STORE_INVOICE_ROLES = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];
settingsRouter.get(
  "/invoice-stores",
  requireRoles(STORE_INVOICE_ROLES),
  settingsController.listStoreInvoiceSettings
);
settingsRouter.get(
  "/invoice-stores/:storeId",
  requireRoles(STORE_INVOICE_ROLES),
  settingsController.getStoreInvoiceSettings
);
settingsRouter.put(
  "/invoice-stores/:storeId",
  requireRoles(STORE_INVOICE_ROLES),
  settingsController.updateStoreInvoiceSettings
);
settingsRouter.delete(
  "/invoice-stores/:storeId",
  (_req, res) => {
    res.status(403).json({
      success: false,
      message: "Forbidden: Deleting store invoice settings is not permitted.",
    });
  }
);
