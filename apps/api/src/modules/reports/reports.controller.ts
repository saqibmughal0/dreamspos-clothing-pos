import { Request, Response, NextFunction } from "express";
import { reportsService } from "./reports.service";
import { resolveReadOnlyStoreScope } from "../../utils/branchScope";

function resolveAuthorizedReportStoreId(req: Request, rawStoreId?: unknown): string | undefined {
  return resolveReadOnlyStoreScope(
    req.user?.role,
    req.user?.storeId,
    typeof rawStoreId === "string" ? rawStoreId : undefined,
    "You are not authorized to view reports for another store/branch.",
    req.user?.branchScope
  );
}

export class ReportsController {
  async getSalesReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { startDate, endDate, storeId, productId, cashierId, page, limit } = req.query;

      const report = await reportsService.getSalesReport(companyId, {
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        storeId: resolveAuthorizedReportStoreId(req, storeId),
        productId: productId as string | undefined,
        cashierId: cashierId as string | undefined,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20,
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getReturnsReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const { startDate, endDate, page, limit } = req.query;

      const report = await reportsService.getReturnsReport(companyId, {
        startDate: startDate as string,
        endDate: endDate as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getInventoryReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { startDate, endDate, categoryId, productId, unitId, page, limit } = req.query;

      const report = await reportsService.getInventoryReport(companyId, {
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        categoryId: categoryId as string | undefined,
        productId: productId as string | undefined,
        unitId: unitId as string | undefined,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 50,
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getInventoryAgingReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const report = await reportsService.getInventoryAgingReport(companyId);
      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getSellThroughRateReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const report = await reportsService.getSellThroughRateReport(companyId);
      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getPurchasesReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { startDate, endDate, storeId, productId, supplierId, page, limit } = req.query;

      const report = await reportsService.getPurchasesReport(companyId, {
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        storeId: resolveAuthorizedReportStoreId(req, storeId),
        productId: productId as string | undefined,
        supplierId: supplierId as string | undefined,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getSupplierPerformanceReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const report = await reportsService.getSupplierPerformanceReport(companyId);
      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getExpensesReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { startDate, endDate, categoryId, paymentMethod, status, page, limit } = req.query;

      const report = await reportsService.getExpensesReport(companyId, {
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        categoryId: categoryId as string | undefined,
        paymentMethod: paymentMethod as string | undefined,
        status: status as string | undefined,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 200,
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async getAnnualReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { year, storeId } = req.query;

      const report = await reportsService.getAnnualReport(companyId, {
        year: year !== undefined && year !== "" ? Number(year) : undefined,
        storeId: resolveAuthorizedReportStoreId(req, storeId),
      });

      res.status(200).json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  }

  async exportReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const type = String(req.params.type);

      const csvContent = await reportsService.exportReport(companyId, type);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="${type}-report-${Date.now()}.csv"`);
      res.status(200).send(csvContent);
    } catch (err) {
      next(err);
    }
  }
}

export const reportsController = new ReportsController();
