import { Request, Response, NextFunction } from "express";
import { hasPermission } from "@dreamspos/shared";
import {
  isCentralAccountantUser,
  resolveReadOnlyStoreScope,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../../utils/branchScope";
import { customerCreditService } from "./customerCredit.service";

export class CustomerCreditController {
  async getDashboard(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { search, status, onlyWithDue, onlyOverdue, onlyOverLimit, sortBy, sortDir, page, limit } = req.query;

      const data = await customerCreditService.getDashboardSummary(companyId, {
        search: typeof search === "string" ? search : undefined,
        status: typeof status === "string" ? status : undefined,
        onlyWithDue: onlyWithDue === "true",
        onlyOverdue: onlyOverdue === "true",
        onlyOverLimit: onlyOverLimit === "true",
        sortBy: typeof sortBy === "string" ? sortBy : undefined,
        sortDir: sortDir === "asc" ? "asc" : "desc",
        page: page ? Number(page) : 1,
        limit: limit ? Number(limit) : 25,
      });

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getCustomerSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const customerId = String(req.params.customerId);
      const data = await customerCreditService.getCustomerFinancialSummary(companyId, customerId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getCustomerOutstandingInvoices(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const customerId = String(req.params.customerId);
      const data = await customerCreditService.getCustomerOutstandingInvoices(companyId, customerId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getCustomerLedger(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const customerId = String(req.params.customerId);
      const { preset, startDate, endDate, storeId, entryType, paymentMethod, invoiceNumber, receiptNumber } = req.query;

      // Enforce branch isolation for read-only ledger viewing without blocking company-wide Accountant users
      const canCrossBranch =
        hasPermission(req.user!.role, "customers.credit.cross_branch") ||
        isCentralAccountantUser(req.user!.role, req.user!.branchScope);
      const effectiveStoreId = canCrossBranch
        ? typeof storeId === "string" && storeId
          ? storeId
          : undefined
        : resolveReadOnlyStoreScope(
            req.user!.role,
            req.user!.storeId,
            typeof storeId === "string" ? storeId : undefined,
            "Forbidden: You cannot view customer ledger for another store/branch."
          );

      const data = await customerCreditService.getCustomerLedger(companyId, customerId, {
        preset: typeof preset === "string" ? (preset as any) : "ALL_TIME",
        startDate: typeof startDate === "string" ? startDate : undefined,
        endDate: typeof endDate === "string" ? endDate : undefined,
        storeId: effectiveStoreId,
        entryType: typeof entryType === "string" ? entryType : undefined,
        paymentMethod: typeof paymentMethod === "string" ? paymentMethod : undefined,
        invoiceNumber: typeof invoiceNumber === "string" ? invoiceNumber : undefined,
        receiptNumber: typeof receiptNumber === "string" ? receiptNumber : undefined,
      });

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async listPayments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const customerId = typeof req.query.customerId === "string" ? req.query.customerId : undefined;
      const data = await customerCreditService.listCustomerPayments(companyId, customerId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async receivePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const canCrossBranch =
        hasPermission(req.user!.role, "customers.credit.cross_branch") ||
        isCentralAccountantUser(req.user!.role, req.user!.branchScope);
      if (!canCrossBranch && !req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: UNASSIGNED_STORE_SETUP_MESSAGE,
        });
        return;
      }
      if (!canCrossBranch && req.user!.storeId && req.body?.storeId && req.body.storeId !== req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You cannot record customer payments for another store/branch.",
        });
        return;
      }
      const storeId = canCrossBranch ? req.body?.storeId || req.user!.storeId || null : req.user!.storeId || null;

      // Enforce manual allocation permission if MANUAL method requested
      if (
        String(req.body?.allocationMethod || "").toUpperCase() === "MANUAL" &&
        !hasPermission(req.user!.role, "customers.payment.allocate_manual")
      ) {
        res.status(403).json({
          success: false,
          message: "Forbidden: Missing required permission (customers.payment.allocate_manual)",
        });
        return;
      }

      const result = await customerCreditService.receivePayment(companyId, userId, storeId, req.body);
      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        message: result.idempotentReplay
          ? "Payment already recorded (idempotent replay)."
          : "Customer payment recorded successfully.",
        data: result.payment,
      });
    } catch (err) {
      next(err);
    }
  }

  async reversePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const paymentId = String(req.params.paymentId);
      const reason = String(req.body?.reason || "");
      const data = await customerCreditService.reversePayment(companyId, userId, paymentId, reason);
      res.status(200).json({
        success: true,
        message: "Customer payment reversed successfully.",
        data,
      });
    } catch (err) {
      next(err);
    }
  }

  async updateChequeStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const paymentId = String(req.params.paymentId);
      const status = String(req.body?.status || "").toUpperCase() as "CLEARED" | "BOUNCED";
      const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
      const data = await customerCreditService.updateChequeStatus(companyId, userId, paymentId, status, reason);
      res.status(200).json({
        success: true,
        message: `Cheque marked as ${status}.`,
        data,
      });
    } catch (err) {
      next(err);
    }
  }

  async refundAdvance(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const canCrossBranch =
        hasPermission(req.user!.role, "customers.credit.cross_branch") ||
        isCentralAccountantUser(req.user!.role, req.user!.branchScope);
      if (!canCrossBranch && !req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: UNASSIGNED_STORE_SETUP_MESSAGE,
        });
        return;
      }
      if (!canCrossBranch && req.user!.storeId && req.body?.storeId && req.body.storeId !== req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You cannot record customer payments for another store/branch.",
        });
        return;
      }
      const storeId = canCrossBranch ? req.body?.storeId || req.user!.storeId || null : req.user!.storeId || null;
      const customerId = String(req.params.customerId);
      const data = await customerCreditService.refundAdvance(companyId, userId, storeId, customerId, req.body);
      res.status(200).json({
        success: true,
        message: "Customer advance refunded successfully.",
        data,
      });
    } catch (err) {
      next(err);
    }
  }

  async postLedgerAdjustment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const canCrossBranch =
        hasPermission(req.user!.role, "customers.credit.cross_branch") ||
        isCentralAccountantUser(req.user!.role, req.user!.branchScope);
      if (!canCrossBranch && !req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: UNASSIGNED_STORE_SETUP_MESSAGE,
        });
        return;
      }
      if (!canCrossBranch && req.user!.storeId && req.body?.storeId && req.body.storeId !== req.user!.storeId) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You cannot record customer payments for another store/branch.",
        });
        return;
      }
      const storeId = canCrossBranch ? req.body?.storeId || req.user!.storeId || null : req.user!.storeId || null;
      const customerId = String(req.params.customerId);
      const data = await customerCreditService.postLedgerAdjustment(companyId, userId, storeId, customerId, req.body);
      res.status(201).json({
        success: true,
        message: "Customer ledger adjustment posted successfully.",
        data,
      });
    } catch (err) {
      next(err);
    }
  }

  async updateCreditSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const customerId = String(req.params.customerId);
      const canManageOpeningBalance = hasPermission(req.user!.role, "customers.opening_balance.manage");
      const data = await customerCreditService.updateCreditSettings(
        companyId,
        userId,
        customerId,
        req.body,
        canManageOpeningBalance
      );
      res.status(200).json({
        success: true,
        message: "Customer credit settings updated successfully.",
        data,
      });
    } catch (err) {
      next(err);
    }
  }

  async getReport(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const reportType = String(req.params.reportType || "OUTSTANDING").toUpperCase();
      const { asOfDate, startDate, endDate, customerId } = req.query;
      const data = await customerCreditService.getReceivablesReport(companyId, reportType, {
        asOfDate: typeof asOfDate === "string" ? asOfDate : undefined,
        startDate: typeof startDate === "string" ? startDate : undefined,
        endDate: typeof endDate === "string" ? endDate : undefined,
        customerId: typeof customerId === "string" ? customerId : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async backfillHistoricalLedger(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const dryRun = req.body?.dryRun !== false; // default to dryRun=true for safety
      const data = await customerCreditService.backfillHistoricalLedger(companyId, {
        dryRun,
        userId: req.user!.id,
      });
      res.status(200).json({
        success: true,
        message: dryRun
          ? "Historical ledger backfill dry-run completed."
          : "Historical ledger backfill executed successfully.",
        data,
      });
    } catch (err) {
      next(err);
    }
  }
}

export const customerCreditController = new CustomerCreditController();
