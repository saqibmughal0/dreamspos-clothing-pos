import { Router } from "express";
import { financeController } from "./finance.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { validateBody } from "../../middleware/validate";
import {
  ExpenseCategoryCreateSchema,
  ExpenseCreateSchema,
  JournalEntryCreateSchema,
  UserRole
} from "@dreamspos/shared";
import { financeExtendedRouter } from "./finance.extended.routes";

export const financeRouter = Router();

financeRouter.use(authenticate);

const expenseViewAndCreateRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
  UserRole.ACCOUNTANT,
];
const financeManageRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
];
const financeAccountsViewRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.ACCOUNTANT];
const financeAdminRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

financeRouter.get("/expense-categories", requireRoles(expenseViewAndCreateRoles), financeController.listExpenseCategories);
financeRouter.get("/expense-categories/:id", requireRoles(expenseViewAndCreateRoles), financeController.getExpenseCategoryById);
financeRouter.post("/expense-categories", requireRoles(expenseViewAndCreateRoles), validateBody(ExpenseCategoryCreateSchema), financeController.createExpenseCategory);
financeRouter.put("/expense-categories/:id", requireRoles(financeManageRoles), financeController.updateExpenseCategory);
financeRouter.delete("/expense-categories/:id", requireRoles(financeAdminRoles), financeController.deleteExpenseCategory);

financeRouter.get("/expense-payment-sources", requireRoles(expenseViewAndCreateRoles), financeController.listExpensePaymentSources);
financeRouter.get("/expenses", requireRoles(expenseViewAndCreateRoles), financeController.listExpenses);
financeRouter.get("/expenses/:id", requireRoles(expenseViewAndCreateRoles), financeController.getExpenseById);
financeRouter.post("/expenses", requireRoles(expenseViewAndCreateRoles), validateBody(ExpenseCreateSchema), financeController.createExpense);
financeRouter.put("/expenses/:id", requireRoles(financeManageRoles), financeController.updateExpense);
financeRouter.post("/expenses/:id/cancel", requireRoles(financeManageRoles), financeController.cancelExpense);
financeRouter.delete("/expenses/:id", requireRoles(financeAdminRoles), financeController.deleteExpense);

financeRouter.get("/accounts", requireRoles(financeAccountsViewRoles), financeController.listAccounts);

financeRouter.get("/journal-entries", requireRoles(financeAdminRoles), financeController.listJournalEntries);
financeRouter.post("/journal-entries", requireRoles(financeAdminRoles), validateBody(JournalEntryCreateSchema), financeController.createJournalEntry);

financeRouter.get("/profit-loss", requireRoles([...financeManageRoles, UserRole.SUPERVISOR]), financeController.getProfitAndLoss);
financeRouter.use("/", requireRoles(financeManageRoles), financeExtendedRouter);
