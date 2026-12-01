import { Request, Response, NextFunction } from "express";
import { inventoryService } from "./inventory.service";

export class InventoryController {
  async createAdjustment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const adjustment = await inventoryService.createAdjustment(companyId, req.body, userId);
      res.status(201).json({ success: true, data: adjustment });
    } catch (err) {
      next(err);
    }
  }

  async reverseAdjustment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const adjustmentId = String(req.params.id);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (!reason || reason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A clear reversal reason (at least 3 characters) is required."
        });
        return;
      }
      const reversal = await inventoryService.reverseAdjustment(companyId, adjustmentId, reason, userId);
      res.status(201).json({
        success: true,
        message: "Stock adjustment reversed safely with compensating stock movement.",
        data: reversal
      });
    } catch (err) {
      next(err);
    }
  }

  async listAdjustments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { warehouseId, type, search, page, limit } = req.query;

      const result = await inventoryService.listAdjustments(companyId, {
        warehouseId: warehouseId as string,
        type: type as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 50
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async createTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const transfer = await inventoryService.createTransfer(companyId, req.body, userId);
      res.status(201).json({ success: true, data: transfer });
    } catch (err) {
      next(err);
    }
  }

  async reverseTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const transferId = String(req.params.id);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (!reason || reason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A clear cancellation/reversal reason (at least 3 characters) is required."
        });
        return;
      }
      const result = await inventoryService.reverseTransfer(companyId, transferId, reason, userId);
      res.status(201).json({
        success: true,
        message: result.message,
        data: result.record
      });
    } catch (err) {
      next(err);
    }
  }

  async importTransfers(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rows.length === 0) {
        res.status(400).json({ success: false, message: "At least one transfer row is required for import." });
        return;
      }
      const summary = await inventoryService.importTransfers(companyId, rows, userId);
      res.status(200).json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  }

  async listTransfers(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { fromWarehouseId, toWarehouseId, search, page, limit } = req.query;

      const result = await inventoryService.listTransfers(companyId, {
        fromWarehouseId: fromWarehouseId as string,
        toWarehouseId: toWarehouseId as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 50
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getValuation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const valuation = await inventoryService.getValuation(companyId);
      res.status(200).json({ success: true, data: valuation });
    } catch (err) {
      next(err);
    }
  }

  async getLowStockAlerts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const alerts = await inventoryService.getLowStockAlerts(companyId);
      res.status(200).json({ success: true, data: alerts });
    } catch (err) {
      next(err);
    }
  }

  async getMovements(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const { productId, warehouseId, type, page, limit } = req.query;

      const result = await inventoryService.getMovements(companyId, {
        productId: productId as string,
        warehouseId: warehouseId as string,
        type: type as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
}

export const inventoryController = new InventoryController();
