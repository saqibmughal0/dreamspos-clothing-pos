import { Request, Response, NextFunction } from "express";
import { salesOrderService } from "./salesOrder.service";

export class SalesOrderController {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { status, storeId, search, fromDate, toDate, startDate, endDate, page, limit } = req.query;
      const data = await salesOrderService.listOrders(
        req.user!.companyId,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          branchScope: req.user!.branchScope || null,
          isSystemRole: req.user!.isSystemRole === true,
        },
        {
          status: status as string | undefined,
          storeId: storeId as string | undefined,
          search: search as string | undefined,
          fromDate: (fromDate || startDate) as string | undefined,
          toDate: (toDate || endDate) as string | undefined,
          page: page ? parseInt(String(page), 10) : 1,
          limit: limit ? parseInt(String(limit), 10) : 150,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await salesOrderService.createOrder(
        req.user!.companyId,
        req.user!.id,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          isSystemRole: req.user!.isSystemRole === true,
        },
        req.body
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async confirm(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await salesOrderService.confirmOrder(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          isSystemRole: req.user!.isSystemRole === true,
        }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async receiveAdvance(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await salesOrderService.receiveAdvance(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          isSystemRole: req.user!.isSystemRole === true,
        },
        req.body
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async fulfill(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await salesOrderService.fulfillOrder(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          isSystemRole: req.user!.isSystemRole === true,
        },
        req.body
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async cancel(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await salesOrderService.cancelOrder(
        req.user!.companyId,
        String(req.params.id),
        req.user!.id,
        {
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
          isSystemRole: req.user!.isSystemRole === true,
        },
        req.body?.reason
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
}

export const salesOrderController = new SalesOrderController();
