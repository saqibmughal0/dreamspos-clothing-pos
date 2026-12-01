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
financeRouter.use(requireRoles([UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STORE_MANAGER]));

financeRouter.get("/expense-categories", financeController.listExpenseCategories);
financeRouter.get("/expense-categories/:id", financeController.getExpenseCategoryById);
financeRouter.post("/expense-categories", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), validateBody(ExpenseCategoryCreateSchema), financeController.createExpenseCategory);
financeRouter.put("/expense-categories/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), financeController.updateExpenseCategory);
financeRouter.delete("/expense-categories/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), financeController.deleteExpenseCategory);

financeRouter.get("/expenses", financeController.listExpenses);
financeRouter.get("/expenses/:id", financeController.getExpenseById);
financeRouter.post("/expenses", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), validateBody(ExpenseCreateSchema), financeController.createExpense);
financeRouter.put("/expenses/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), financeController.updateExpense);
financeRouter.delete("/expenses/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), financeController.deleteExpense);

financeRouter.get("/accounts", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), financeController.listAccounts);

financeRouter.get("/journal-entries", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), financeController.listJournalEntries);
financeRouter.post("/journal-entries", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), validateBody(JournalEntryCreateSchema), financeController.createJournalEntry);

financeRouter.get("/profit-loss", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), financeController.getProfitAndLoss);
financeRouter.use("/", financeExtendedRouter);
