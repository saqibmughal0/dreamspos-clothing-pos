import { Router } from "express";
import { dashboardController } from "./dashboard.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const dashboardRouter = Router();

dashboardRouter.use(authenticate);
dashboardRouter.use(requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER]));

dashboardRouter.get("/summary", dashboardController.getSummary);
dashboardRouter.get("/analytics", dashboardController.getClothingAnalytics);
dashboardRouter.get("/transactions", dashboardController.getRecentTransactions);
dashboardRouter.get("/overview", dashboardController.getOverview);
dashboardRouter.get("/cash-register", dashboardController.getCashRegister);
