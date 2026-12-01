import { Request, Response, NextFunction } from "express";
import { purchaseService } from "./purchase.service";

export class PurchaseController {
  async listPurchases(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { supplierId, status, paymentStatus, search, page, limit } = req.query;

      const result = await purchaseService.listPurchases(companyId, {
        supplierId: supplierId as string,
        status: status as string,
        paymentStatus: paymentStatus as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getPurchaseOrderReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { dateFilter, sortBy, search, page, limit } = req.query;

      const result = await purchaseService.getPurchaseOrderReport(companyId, {
        dateFilter: dateFilter as string,
        sortBy: sortBy as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 200
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getPurchaseById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;

      const purchase = await purchaseService.getPurchaseById(companyId, id);
      if (!purchase) {
        res.status(404).json({ success: false, message: "Purchase order not found" });
        return;
      }

      res.status(200).json({ success: true, data: purchase });
    } catch (err) {
      next(err);
    }
  }

  async createPurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const purchase = await purchaseService.createPurchase(companyId, req.body);
      res.status(201).json({ success: true, data: purchase });
    } catch (err) {
      next(err);
    }
  }

  async importPurchases(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const result = await purchaseService.importPurchases(companyId, rows);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async receivePurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const result = await purchaseService.receivePurchase(companyId, id, req.body);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async cancelOrDeletePurchase(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const reason = (req.body?.reason || req.query?.reason) as string | undefined;
      const result = await purchaseService.cancelOrDeletePurchase(companyId, id, reason);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getEligiblePurchasesForReturn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const items = await purchaseService.getEligiblePurchasesForReturn(companyId);
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  }

  async createPurchaseReturn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const purchaseReturn = await purchaseService.createPurchaseReturn(companyId, req.body);
      res.status(201).json({ success: true, data: purchaseReturn });
    } catch (err) {
      next(err);
    }
  }

  async listPurchaseReturns(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { status, dateFilter, sortBy, search, page, limit } = req.query;

      const result = await purchaseService.listPurchaseReturns(companyId, {
        status: status as string,
        dateFilter: dateFilter as string,
        sortBy: sortBy as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 20
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getPurchaseReturnById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const ret = await purchaseService.getPurchaseReturnById(companyId, id);
      if (!ret) {
        res.status(404).json({ success: false, message: "Purchase return not found" });
        return;
      }
      res.status(200).json({ success: true, data: ret });
    } catch (err) {
      next(err);
    }
  }

  async cancelPurchaseReturn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const reason = (req.body?.reason || req.query?.reason) as string | undefined;
      const result = await purchaseService.cancelPurchaseReturn(companyId, id, reason);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async recordSupplierPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const payment = await purchaseService.recordSupplierPayment(companyId, req.body);
      res.status(201).json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
}

export const purchaseController = new PurchaseController();
