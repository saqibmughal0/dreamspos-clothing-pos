import { Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { inventoryService } from "./inventory.service";
import { ForbiddenError } from "../../utils/errors";
import { isMultiBranchInventoryActor, resolveAuthorizedStoreScope } from "../../utils/branchScope";

export class InventoryController {
  async allocateAdjustment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user?.id;
      const result = await inventoryService.allocateStockAcrossWarehouses(
        companyId,
        req.body,
        {
          id: userId,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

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
      const {
        fromWarehouseId,
        toWarehouseId,
        fromStoreId,
        toStoreId,
        search,
        fromDate,
        toDate,
        startDate,
        endDate,
        sortBy,
        exportAll,
        page,
        limit
      } = req.query;

      const result = await inventoryService.listTransfers(
        companyId,
        {
          fromWarehouseId: fromWarehouseId as string,
          toWarehouseId: toWarehouseId as string,
          fromStoreId: fromStoreId as string,
          toStoreId: toStoreId as string,
          search: search as string,
          fromDate: (fromDate || startDate) as string,
          toDate: (toDate || endDate) as string,
          sortBy: sortBy as string,
          exportAll: String(exportAll || "").toLowerCase() === "true",
          page: page ? parseInt(page as string, 10) : 1,
          limit: limit ? parseInt(limit as string, 10) : 50
        },
        { id: req.user?.id, role: req.user?.role, storeId: req.user?.storeId, branchScope: req.user?.branchScope }
      );

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getValuation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const rawStoreId = typeof req.query.storeId === "string" ? req.query.storeId.trim() : "";
      const rawWarehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId.trim() : "";

      const requestedStoreId = rawStoreId && rawStoreId !== "ALL" ? rawStoreId : undefined;
      const requestedWarehouseId = rawWarehouseId && rawWarehouseId !== "ALL" ? rawWarehouseId : undefined;

      const effectiveStoreId = resolveAuthorizedStoreScope(
        req.user?.role,
        req.user?.storeId,
        requestedStoreId,
        "You are not authorized to view inventory for another store/branch.",
        req.user?.branchScope
      );

      if (!isMultiBranchInventoryActor(req.user?.role, req.user?.branchScope) && requestedWarehouseId) {
        const warehouse = await prisma.warehouse.findFirst({
          where: { id: requestedWarehouseId, companyId },
          select: { id: true, storeId: true },
        });
        if (!warehouse || warehouse.storeId !== effectiveStoreId) {
          throw new ForbiddenError(
            "You are not authorized to view inventory for a warehouse outside your assigned branch."
          );
        }
      }

      const valuation = await inventoryService.getValuation(companyId, {
        storeId: effectiveStoreId,
        warehouseId: requestedWarehouseId,
      });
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
