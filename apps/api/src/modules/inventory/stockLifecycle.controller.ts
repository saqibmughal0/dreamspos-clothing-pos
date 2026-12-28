import { Request, Response, NextFunction } from "express";
import { stockLifecycleService } from "./stockLifecycle.service";
import { stockNotificationsService } from "./stockNotifications.service";

export class StockLifecycleController {
  // --- TRANSFER LIFECYCLE & RECEIVING ---
  async createDraftTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.createDraftTransfer(
        req.user!.companyId,
        req.body,
        req.user!.id,
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope }
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async updateDraftTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.updateDraftTransfer(
        req.user!.companyId,
        String(req.params.id),
        req.body,
        req.user!.id,
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async deleteDraftTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.deleteDraftTransfer(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope }
      );
      res.status(200).json({ success: true, data, message: data.message });
    } catch (err) {
      next(err);
    }
  }

  async createAndDispatchTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.createAndDispatchTransfer(
        req.user!.companyId,
        req.body,
        req.user!.id,
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope }
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async dispatchTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.dispatchTransfer(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope },
        { confirmUpdatedPrices: Boolean(req.body?.confirmUpdatedPrices) }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async receiveTransfer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.receiveTransfer(
        req.user!.companyId,
        String(req.params.id),
        req.body,
        req.user!.id,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
          name: (req.user as any)?.name || null,
          email: req.user!.email || null,
        }
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async resolveDiscrepancy(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.resolveTransferDiscrepancy(
        req.user!.companyId,
        String(req.params.id),
        req.body,
        req.user!.id,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
          name: (req.user as any)?.name || null,
          email: req.user!.email || null,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async listReceiving(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { status, fromWarehouseId, toWarehouseId, fromStoreId, toStoreId, search, onlyInTransit } = req.query;
      const data = await stockLifecycleService.listReceivingTransfers(
        req.user!.companyId,
        {
          status: status as string | undefined,
          fromWarehouseId: fromWarehouseId as string | undefined,
          toWarehouseId: toWarehouseId as string | undefined,
          fromStoreId: fromStoreId as string | undefined,
          toStoreId: toStoreId as string | undefined,
          search: search as string | undefined,
          onlyInTransit: onlyInTransit === "true",
        },
        { id: req.user!.id, role: req.user!.role, storeId: req.user!.storeId, branchScope: req.user!.branchScope }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- READ-ONLY STOCK RECEIVING SLIP ---
  async getReceivingSlip(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.getReceivingSlipData(
        req.user!.companyId,
        String(req.params.transferId),
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- DEDICATED MISSING STOCK MODULE ---
  async listMissingStock(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { status, fromWarehouseId, toWarehouseId, fromStoreId, toStoreId, search } = req.query;
      const data = await stockLifecycleService.listMissingStockCases(
        req.user!.companyId,
        {
          status: status as string | undefined,
          fromWarehouseId: fromWarehouseId as string | undefined,
          toWarehouseId: toWarehouseId as string | undefined,
          fromStoreId: fromStoreId as string | undefined,
          toStoreId: toStoreId as string | undefined,
          search: search as string | undefined,
        },
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
          name: (req.user as any)?.name || null,
          email: req.user!.email || null,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async resolveMissingStock(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.resolveMissingStockCase(
        req.user!.companyId,
        String(req.params.id),
        req.body,
        req.user!.id,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
          name: (req.user as any)?.name || null,
          email: req.user!.email || null,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- STOCK COUNT / AUDIT ---
  async listCounts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { warehouseId, storeId, status, search, fromDate, toDate, startDate, endDate, page, limit } = req.query;
      const data = await stockLifecycleService.listStockCounts(
        req.user!.companyId,
        {
          warehouseId: warehouseId as string | undefined,
          storeId: storeId as string | undefined,
          status: status as string | undefined,
          search: search as string | undefined,
          fromDate: (fromDate || startDate) as string | undefined,
          toDate: (toDate || endDate) as string | undefined,
          page: page ? parseInt(String(page), 10) : 1,
          limit: limit ? parseInt(String(limit), 10) : 200,
        },
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async createCount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.createStockCount(
        req.user!.companyId,
        req.body,
        req.user!.id,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async submitCount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.submitStockCount(
        req.user!.companyId,
        String(req.params.id),
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async approveCount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.approveStockCount(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async rejectCount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.rejectStockCount(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        req.body?.reason,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- DAMAGED STOCK ---
  async listDamaged(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { warehouseId, source, status, search } = req.query;
      const data = await stockLifecycleService.listDamagedStock(req.user!.companyId, {
        warehouseId: warehouseId as string | undefined,
        source: source as string | undefined,
        status: status as string | undefined,
        search: search as string | undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async reportDamaged(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.reportDamagedStock(
        req.user!.companyId,
        req.body,
        req.user!.id
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async resolveDamaged(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockLifecycleService.resolveDamagedStock(
        req.user!.companyId,
        String(req.params.id),
        req.body,
        req.user!.id
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- ENHANCED MOVEMENTS & BUCKETS ---
  async getEnhancedMovements(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { productId, warehouseId, storeId, type, stockBucket, search, startDate, endDate, page, limit, exportAll } = req.query;
      const data = await stockLifecycleService.getEnhancedMovements(
        req.user!.companyId,
        {
          productId: productId as string | undefined,
          warehouseId: warehouseId as string | undefined,
          storeId: storeId as string | undefined,
          type: type as string | undefined,
          stockBucket: stockBucket as string | undefined,
          search: search as string | undefined,
          startDate: startDate as string | undefined,
          endDate: endDate as string | undefined,
          page: page ? parseInt(page as string, 10) : 1,
          limit: limit ? parseInt(limit as string, 10) : 25,
          exportAll: exportAll === "true",
        },
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId,
          branchScope: req.user!.branchScope,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getStockBuckets(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const warehouseId = typeof req.query.warehouseId === "string" && req.query.warehouseId.trim()
        ? req.query.warehouseId.trim()
        : undefined;
      const data = await stockLifecycleService.getStockBuckets(req.user!.companyId, warehouseId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  // --- IN-APP NOTIFICATIONS & SETTINGS ---
  async listNotifications(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const unreadOnly = req.query.unreadOnly === "true";
      const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : 25;
      const data = await stockNotificationsService.listForUser(
        req.user!.companyId,
        req.user!.id,
        req.user!.role,
        req.user!.storeId || null,
        { unreadOnly, limit }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async markNotificationRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const updated = await stockNotificationsService.markAsRead(
        req.user!.companyId,
        String(req.params.id)
      );
      if (!updated) {
        res.status(404).json({ success: false, message: "Notification not found." });
        return;
      }
      res.status(200).json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }

  async markAllNotificationsRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockNotificationsService.markAllAsRead(
        req.user!.companyId,
        req.user!.role,
        req.user!.storeId || null
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getNotificationSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockNotificationsService.getSettings(req.user!.companyId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async updateNotificationSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await stockNotificationsService.updateSettings(req.user!.companyId, req.body);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
}

export const stockLifecycleController = new StockLifecycleController();
