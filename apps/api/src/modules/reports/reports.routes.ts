import { Router } from "express";
import { reportsController } from "./reports.controller";
import { reportsExtendedRouter } from "./reports.extended.routes";
import { reportsMuazzamRouter } from "./reports.muazzam.routes";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const reportsRouter = Router();

const reportAdminRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
  UserRole.SUPERVISOR,
];
const reportCashierAllowedRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
  UserRole.ACCOUNTANT,
  UserRole.SUPERVISOR,
];
const reportInventoryAllowedRoles = [
  ...reportCashierAllowedRoles,
  UserRole.INVENTORY,
];

reportsRouter.use(authenticate);
reportsRouter.use(requireRoles(reportInventoryAllowedRoles));

reportsRouter.use("/", reportsExtendedRouter);
reportsRouter.use("/", reportsMuazzamRouter);

reportsRouter.get("/sales", requireRoles(reportCashierAllowedRoles), reportsController.getSalesReport);
reportsRouter.get("/returns", requireRoles(reportAdminRoles), reportsController.getReturnsReport);
reportsRouter.get("/annual", requireRoles(reportAdminRoles), reportsController.getAnnualReport);
reportsRouter.get("/inventory", requireRoles(reportInventoryAllowedRoles), reportsController.getInventoryReport);
reportsRouter.get("/inventory-aging", requireRoles(reportAdminRoles), reportsController.getInventoryAgingReport);
reportsRouter.get("/sell-through", requireRoles(reportAdminRoles), reportsController.getSellThroughRateReport);
reportsRouter.get("/purchases", requireRoles(reportCashierAllowedRoles), reportsController.getPurchasesReport);
reportsRouter.get("/supplier-performance", requireRoles(reportCashierAllowedRoles), reportsController.getSupplierPerformanceReport);
reportsRouter.get("/expenses", requireRoles(reportCashierAllowedRoles), reportsController.getExpensesReport);
reportsRouter.get("/export/:type", (req, res, next) => {
  if (req.user?.role === UserRole.INVENTORY && String(req.params.type || "").toLowerCase() !== "inventory") {
    res.status(403).json({
      success: false,
      message: "Forbidden: Inventory role can only export Inventory reports.",
    });
    return;
  }
  next();
}, reportsController.exportReport);
