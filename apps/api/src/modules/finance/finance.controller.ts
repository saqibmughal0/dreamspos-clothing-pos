import { Request, Response, NextFunction } from "express";
import { financeService } from "./finance.service";

export class FinanceController {
  async listExpenseCategories(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { status, dateFilter, sortBy, search } = req.query;
      const categories = await financeService.listExpenseCategories(companyId, {
        status: status as string,
        dateFilter: dateFilter as string,
        sortBy: sortBy as string,
        search: search as string
      });
      res.status(200).json({ success: true, data: categories });
    } catch (err) {
      next(err);
    }
  }

  async getExpenseCategoryById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const category = await financeService.getExpenseCategoryById(companyId, id);
      if (!category) {
        res.status(404).json({ success: false, message: "Expense category not found" });
        return;
      }
      res.status(200).json({ success: true, data: category });
    } catch (err) {
      next(err);
    }
  }

  async createExpenseCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const category = await financeService.createExpenseCategory(companyId, req.body);
      res.status(201).json({ success: true, data: category });
    } catch (err) {
      next(err);
    }
  }

  async updateExpenseCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const category = await financeService.updateExpenseCategory(companyId, id, req.body);
      res.status(200).json({ success: true, data: category });
    } catch (err) {
      next(err);
    }
  }

  async deleteExpenseCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const result = await financeService.deleteExpenseCategory(companyId, id);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async listExpenses(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { categoryId, status, search, fromDate, toDate, startDate, endDate, page, limit } = req.query;

      const result = await financeService.listExpenses(
        companyId,
        {
          categoryId: categoryId as string,
          status: status as string,
          search: search as string,
          fromDate: (fromDate || startDate) as string,
          toDate: (toDate || endDate) as string,
          page: page ? parseInt(page as string, 10) : 1,
          limit: limit ? parseInt(limit as string, 10) : 20
        },
        {
          userId: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId || null,
          branchScope: req.user!.branchScope || null
        }
      );

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getExpenseById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const expense = await financeService.getExpenseById(companyId, id);
      if (!expense) {
        res.status(404).json({ success: false, message: "Expense not found" });
        return;
      }
      res.status(200).json({ success: true, data: expense });
    } catch (err) {
      next(err);
    }
  }

  async listExpensePaymentSources(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const result = await financeService.listExpensePaymentSources(companyId, {
        userId: req.user!.id,
        role: req.user!.role,
        storeId: req.user!.storeId || null,
        branchScope: req.user!.branchScope || null
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async createExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const expense = await financeService.createExpense(companyId, req.body, {
        userId: req.user!.id,
        role: req.user!.role,
        storeId: req.user!.storeId || null,
        branchScope: req.user!.branchScope || null
      });
      res.status(201).json({ success: true, data: expense });
    } catch (err) {
      next(err);
    }
  }

  async updateExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const expense = await financeService.updateExpense(companyId, id, req.body, {
        userId: req.user!.id,
        role: req.user!.role,
        storeId: req.user!.storeId || null,
        branchScope: req.user!.branchScope || null
      });
      res.status(200).json({ success: true, data: expense });
    } catch (err) {
      next(err);
    }
  }

  async cancelExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const expense = await financeService.cancelExpense(companyId, id, {
        userId: req.user!.id,
        role: req.user!.role,
        storeId: req.user!.storeId || null,
        branchScope: req.user!.branchScope || null
      });
      res.status(200).json({ success: true, data: expense });
    } catch (err) {
      next(err);
    }
  }

  async deleteExpense(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const result = await financeService.deleteExpense(companyId, id, {
        userId: req.user!.id,
        role: req.user!.role,
        storeId: req.user!.storeId || null,
        branchScope: req.user!.branchScope || null
      });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async listAccounts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const accounts = await financeService.listAccounts(companyId);
      res.status(200).json({ success: true, data: accounts });
    } catch (err) {
      next(err);
    }
  }

  async createJournalEntry(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const entry = await financeService.createJournalEntry(companyId, req.body);
      res.status(201).json({ success: true, data: entry });
    } catch (err) {
      next(err);
    }
  }

  async listJournalEntries(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const { page, limit } = req.query;

      const result = await financeService.listJournalEntries(companyId, {
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getProfitAndLoss(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const statement = await financeService.getProfitAndLoss(companyId);
      res.status(200).json({ success: true, data: statement });
    } catch (err) {
      next(err);
    }
  }
}

export const financeController = new FinanceController();
