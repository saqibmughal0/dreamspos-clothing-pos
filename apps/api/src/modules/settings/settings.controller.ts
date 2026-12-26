import { Request, Response, NextFunction } from "express";
import { settingsService, SettingsValidationError } from "./settings.service";
import { storeInvoiceSettingsService } from "./storeInvoiceSettings.service";
import { validateCustomerPricingActivationReadiness } from "../../utils/customerPricing";

export class SettingsController {
  async getSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId;
      if (!companyId) {
        res.status(401).json({ success: false, message: "Unauthorized: missing company context" });
        return;
      }
      const settings = await settingsService.getSettings(companyId);
      res.status(200).json({ success: true, data: settings });
    } catch (err) {
      next(err);
    }
  }

  async updateSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId;
      if (!companyId) {
        res.status(401).json({ success: false, message: "Unauthorized: missing company context" });
        return;
      }
      const updated = await settingsService.updateSettings(companyId, req.body, {
        id: req.user?.id,
        role: req.user?.role,
      });
      res.status(200).json({ success: true, data: updated, message: "Settings updated successfully" });
    } catch (err: any) {
      if (err instanceof SettingsValidationError) {
        res.status(400).json({
          success: false,
          message: err.message,
          ...(err.readiness ? { readiness: err.readiness } : {}),
        });
        return;
      }
      next(err);
    }
  }

  async getCustomerPricingReadiness(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId;
      if (!companyId) {
        res.status(401).json({ success: false, message: "Unauthorized: missing company context" });
        return;
      }
      const readiness = await validateCustomerPricingActivationReadiness(companyId);
      const enabled = await settingsService.isCustomerPricingEnabled(companyId);
      res.status(200).json({
        success: true,
        data: { enabled, ...readiness },
      });
    } catch (err) {
      next(err);
    }
  }

  async listStoreInvoiceSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await storeInvoiceSettingsService.listAuthorizedStores(req.user!.companyId, {
        userId: req.user!.id,
        role: req.user!.role,
        userStoreId: req.user!.storeId || null,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getStoreInvoiceSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const storeId = String(req.params.storeId || "").trim();
      const data = await storeInvoiceSettingsService.getForStore(req.user!.companyId, storeId, {
        userId: req.user!.id,
        role: req.user!.role,
        userStoreId: req.user!.storeId || null,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async updateStoreInvoiceSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const storeId = String(req.params.storeId || "").trim();
      const data = await storeInvoiceSettingsService.upsertForStore(
        req.user!.companyId,
        storeId,
        req.body || {},
        {
          userId: req.user!.id,
          role: req.user!.role,
          userStoreId: req.user!.storeId || null,
        }
      );
      res.status(200).json({
        success: true,
        data,
        message: `Invoice settings saved for ${data.storeName}.`,
      });
    } catch (err) {
      next(err);
    }
  }
}

export const settingsController = new SettingsController();
