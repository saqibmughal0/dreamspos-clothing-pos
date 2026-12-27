import { Request, Response, NextFunction } from "express";
import { settingsService, SettingsValidationError } from "./settings.service";
import { storeInvoiceSettingsService } from "./storeInvoiceSettings.service";
import { branchPricingAccessService } from "./branchPricingAccess.service";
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

  async getBranchPricingAccessConfig(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await branchPricingAccessService.getAdminConfig(req.user!.companyId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getEffectiveBranchPricingAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const requestedStoreId = typeof req.query.storeId === "string" ? req.query.storeId.trim() : null;
      const data = await branchPricingAccessService.getEffectiveAccessForUser(
        req.user!.companyId,
        {
          id: req.user!.id,
          role: req.user!.role,
          storeId: req.user!.storeId || null,
        },
        requestedStoreId
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async toggleBranchPricingAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const enabled = Boolean(req.body?.enabled);
      const data = await branchPricingAccessService.setFeatureEnabled(req.user!.companyId, enabled, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
        role: req.user!.role,
      });
      res.status(200).json({
        success: true,
        data,
        message: `Branch-Based Pricing Category Access ${enabled ? "enabled" : "disabled"} successfully.`,
      });
    } catch (err) {
      next(err);
    }
  }

  async createBranchPricingAccessRule(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await branchPricingAccessService.createRule(req.user!.companyId, req.body || {}, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
        role: req.user!.role,
      });
      res.status(201).json({
        success: true,
        data,
        message: `Pricing access rule created for ${data.storeName} (${data.roleName}).`,
      });
    } catch (err) {
      next(err);
    }
  }

  async updateBranchPricingAccessRule(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ruleId = String(req.params.id || "").trim();
      const data = await branchPricingAccessService.updateRule(req.user!.companyId, ruleId, req.body || {}, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
        role: req.user!.role,
      });
      res.status(200).json({
        success: true,
        data,
        message: `Pricing access rule updated for ${data.storeName} (${data.roleName}).`,
      });
    } catch (err) {
      next(err);
    }
  }

  async deleteBranchPricingAccessRule(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ruleId = String(req.params.id || "").trim();
      const data = await branchPricingAccessService.deleteRule(req.user!.companyId, ruleId, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
        role: req.user!.role,
      });
      res.status(200).json({
        success: true,
        data,
        message: "Branch pricing access rule deleted successfully.",
      });
    } catch (err) {
      next(err);
    }
  }
}

export const settingsController = new SettingsController();
