import { Router } from "express";
import { posController } from "./pos.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import { PosCheckoutSchema, UserRole } from "@dreamspos/shared";

export const posRouter = Router();

posRouter.use(authenticate);
posRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.CASHIER,
    UserRole.ACCOUNTANT,
  ])
);

const POS_BILLING_ROLES = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
];

const POS_PROFIT_ROLES = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
];

posRouter.post("/checkout", requireRoles(POS_BILLING_ROLES), validateBody(PosCheckoutSchema), posController.checkout);
posRouter.get("/receipt/latest", requireRoles(POS_BILLING_ROLES), posController.getLatestReceiptData);
posRouter.get("/receipt/:saleId", posController.getReceiptData);

// Real-time Daily POS Summaries (company & store scoped, timezone-aware)
posRouter.get("/today-sales-summary", requireRoles([...POS_BILLING_ROLES, UserRole.ACCOUNTANT]), posController.getTodaySalesSummary);
posRouter.get("/today-profit-summary", requireRoles(POS_PROFIT_ROLES), posController.getTodayProfitSummary);

// Cash Register Shift endpoints (restricted from ACCOUNTANT; authorized for POS/Store roles)
posRouter.get("/register/context", requireRoles(POS_BILLING_ROLES), posController.getRegisterContext);
posRouter.post("/register/open", requireRoles(POS_BILLING_ROLES), posController.openRegister);
posRouter.post("/register/close", requireRoles(POS_BILLING_ROLES), posController.closeRegister);
posRouter.post("/register/cash-movement", requireRoles(POS_BILLING_ROLES), posController.recordCashMovement);
posRouter.get("/register/active", requireRoles(POS_BILLING_ROLES), posController.getActiveRegister);
posRouter.get("/register/history", requireRoles(POS_BILLING_ROLES), posController.getRegisterHistory);
