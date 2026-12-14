import { Router } from "express";
import { dashboardController } from "./dashboard.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const dashboardRouter = Router();

const dashboardFinancialRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
  UserRole.ACCOUNTANT,
];

dashboardRouter.use(authenticate);
dashboardRouter.use(
  requireRoles([...dashboardFinancialRoles, UserRole.INVENTORY, UserRole.SUPERVISOR])
);

dashboardRouter.get("/summary", dashboardController.getSummary);
dashboardRouter.get("/analytics", requireRoles(dashboardFinancialRoles), dashboardController.getClothingAnalytics);
dashboardRouter.get("/transactions", requireRoles(dashboardFinancialRoles), dashboardController.getRecentTransactions);
dashboardRouter.get("/overview", dashboardController.getOverview);
dashboardRouter.get("/cash-register", requireRoles(dashboardFinancialRoles), dashboardController.getCashRegister);
