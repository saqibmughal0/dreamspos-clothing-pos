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

posRouter.post("/checkout", requireRoles(POS_BILLING_ROLES), validateBody(PosCheckoutSchema), posController.checkout);
posRouter.get("/receipt/latest", requireRoles(POS_BILLING_ROLES), posController.getLatestReceiptData);
posRouter.get("/receipt/:saleId", posController.getReceiptData);

// Real-time Daily POS Summaries (company & store scoped, timezone-aware)
posRouter.get("/today-sales-summary", requireRoles(POS_BILLING_ROLES), posController.getTodaySalesSummary);
posRouter.get("/today-profit-summary", requireRoles(POS_BILLING_ROLES), posController.getTodayProfitSummary);

// Cash Register Shift endpoints
posRouter.get("/register/context", posController.getRegisterContext);
posRouter.post("/register/open", posController.openRegister);
posRouter.post("/register/close", posController.closeRegister);
posRouter.post("/register/cash-movement", posController.recordCashMovement);
posRouter.get("/register/active", posController.getActiveRegister);
posRouter.get("/register/history", posController.getRegisterHistory);
