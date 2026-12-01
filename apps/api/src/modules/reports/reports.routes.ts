import { Router } from "express";
import { reportsController } from "./reports.controller";
import { reportsExtendedRouter } from "./reports.extended.routes";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const reportsRouter = Router();

reportsRouter.use(authenticate);
reportsRouter.use(requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER]));

reportsRouter.use("/", reportsExtendedRouter);

reportsRouter.get("/sales", reportsController.getSalesReport);
reportsRouter.get("/returns", reportsController.getReturnsReport);
reportsRouter.get("/annual", reportsController.getAnnualReport);
reportsRouter.get("/inventory", reportsController.getInventoryReport);
reportsRouter.get("/inventory-aging", reportsController.getInventoryAgingReport);
reportsRouter.get("/sell-through", reportsController.getSellThroughRateReport);
reportsRouter.get("/purchases", reportsController.getPurchasesReport);
reportsRouter.get("/supplier-performance", reportsController.getSupplierPerformanceReport);
reportsRouter.get("/expenses", reportsController.getExpensesReport);
reportsRouter.get("/export/:type", reportsController.exportReport);
