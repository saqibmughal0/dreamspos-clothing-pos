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

// Dynamic Branch-Based Pricing Category Access Control
const BRANCH_PRICING_ADMIN_ROLES = [UserRole.SUPER_ADMIN, UserRole.ADMIN];
settingsRouter.get(
  "/branch-pricing-access/effective",
  settingsController.getEffectiveBranchPricingAccess
);
settingsRouter.get(
  "/branch-pricing-access",
  requireRoles(BRANCH_PRICING_ADMIN_ROLES),
  settingsController.getBranchPricingAccessConfig
);
settingsRouter.put(
  "/branch-pricing-access/toggle",
  requireRoles(BRANCH_PRICING_ADMIN_ROLES),
  settingsController.toggleBranchPricingAccess
);
settingsRouter.post(
  "/branch-pricing-access/rules",
  requireRoles(BRANCH_PRICING_ADMIN_ROLES),
  settingsController.createBranchPricingAccessRule
);
settingsRouter.put(
  "/branch-pricing-access/rules/:id",
  requireRoles(BRANCH_PRICING_ADMIN_ROLES),
  settingsController.updateBranchPricingAccessRule
);
settingsRouter.delete(
  "/branch-pricing-access/rules/:id",
  requireRoles(BRANCH_PRICING_ADMIN_ROLES),
  settingsController.deleteBranchPricingAccessRule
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
