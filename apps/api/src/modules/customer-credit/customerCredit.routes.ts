import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { authenticate, requirePermission, requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { customerCreditController } from "./customerCredit.controller";
import { customerCreditService } from "./customerCredit.service";

export const customerCreditRouter = Router();

customerCreditRouter.use(authenticate);

const CREDIT_ADMIN_ROLES = [UserRole.SUPER_ADMIN, UserRole.ADMIN];

// Dashboard & Receivables Overview
customerCreditRouter.get(
  "/dashboard",
  requirePermission("customers.credit.view"),
  customerCreditController.getDashboard
);

// Customer-specific Financial Summary, Outstanding Invoices & Lifetime Ledger
customerCreditRouter.get(
  "/customers/:customerId/summary",
  requirePermission("customers.credit.view"),
  customerCreditController.getCustomerSummary
);

customerCreditRouter.get(
  "/customers/:customerId/outstanding-invoices",
  requirePermission("customers.credit.view"),
  customerCreditController.getCustomerOutstandingInvoices
);

customerCreditRouter.get(
  "/customers/:customerId/ledger",
  requirePermission("customers.ledger.view"),
  customerCreditController.getCustomerLedger
);

// Credit Settings & Opening Balance (Admin / Super Admin only — strictly 403 for Cashier)
customerCreditRouter.put(
  "/customers/:customerId/credit-settings",
  requireRoles(CREDIT_ADMIN_ROLES),
  requirePermission("customers.credit.manage_limit"),
  customerCreditController.updateCreditSettings
);

// Authorized Debit / Credit Ledger Adjustments (Admin / Super Admin only — strictly 403 for Cashier)
customerCreditRouter.post(
  "/customers/:customerId/adjustments",
  requireRoles(CREDIT_ADMIN_ROLES),
  requirePermission("customers.ledger.adjust"),
  customerCreditController.postLedgerAdjustment
);

// Customer Advance Refund (Admin / Super Admin only — strictly 403 for Cashier)
customerCreditRouter.post(
  "/customers/:customerId/advance-refund",
  requireRoles(CREDIT_ADMIN_ROLES),
  requirePermission("customers.advance.refund"),
  customerCreditController.refundAdvance
);

// Payment Collection, Listing, Cheque Clearing & Reversal
customerCreditRouter.get(
  "/payments",
  requirePermission("customers.credit.view"),
  customerCreditController.listPayments
);

customerCreditRouter.post(
  "/payments",
  requirePermission("customers.payment.receive"),
  customerCreditController.receivePayment
);

customerCreditRouter.post(
  "/payments/:paymentId/reverse",
  requirePermission("customers.payment.reverse"),
  customerCreditController.reversePayment
);

customerCreditRouter.post(
  "/payments/:paymentId/cheque-status",
  requirePermission("customers.payment.receive"),
  customerCreditController.updateChequeStatus
);

// Receivables & Aging Reports (OUTSTANDING, OVERDUE, COLLECTION, AGING, ADVANCE, CREDIT_LIMIT, RECONCILIATION)
customerCreditRouter.get(
  "/reports/:reportType",
  requirePermission("reports.receivables.view"),
  customerCreditController.getReport
);

// Historical Data Backfill (Dry-Run & Execution — Admin only)
customerCreditRouter.post(
  "/backfill",
  requireRoles(CREDIT_ADMIN_ROLES),
  requirePermission("customers.ledger.adjust"),
  customerCreditController.backfillHistoricalLedger
);

// Super Admin Exclusive: Edit Customer Credit Account Settings (preserves calculated balances)
customerCreditRouter.put(
  "/customers/:customerId/account",
  requireGenuineSuperAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const userEmail = req.user!.email || "Super Admin";
      const customerId = String(req.params.customerId);
      const {
        creditLimit,
        creditAccountStatus,
        paymentTerms,
        defaultDueDays,
        creditNotes,
        allowCredit,
        blockCreditIfOverdue,
        allowCreditOverride,
        correctionReason,
      } = req.body || {};

      const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
      if (cleanReason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A mandatory correction reason (at least 3 characters) is required.",
        });
        return;
      }

      const existing = await prisma.customer.findFirst({
        where: { id: customerId, companyId },
      });
      if (!existing) {
        res.status(404).json({ success: false, message: "Customer credit account not found." });
        return;
      }

      const normalizedStatus =
        creditAccountStatus !== undefined ? String(creditAccountStatus).toUpperCase() : undefined;
      if (normalizedStatus && !["ACTIVE", "ON_HOLD", "BLOCKED"].includes(normalizedStatus)) {
        res.status(400).json({ success: false, message: "Invalid credit account status." });
        return;
      }

      const updated = await customerCreditService.updateCreditSettings(
        companyId,
        userId,
        customerId,
        {
          ...(creditLimit !== undefined ? { creditLimit: Number(creditLimit) } : {}),
          ...(normalizedStatus ? { creditAccountStatus: normalizedStatus as "ACTIVE" | "ON_HOLD" | "BLOCKED" } : {}),
          ...(paymentTerms !== undefined ? { paymentTerms: typeof paymentTerms === "string" ? paymentTerms.trim() : undefined } : {}),
          ...(defaultDueDays !== undefined ? { defaultDueDays: Number(defaultDueDays) } : {}),
          ...(creditNotes !== undefined ? { creditNotes: typeof creditNotes === "string" ? creditNotes.trim() : undefined } : {}),
          ...(allowCredit !== undefined ? { allowCredit: Boolean(allowCredit) } : {}),
          ...(blockCreditIfOverdue !== undefined ? { blockCreditIfOverdue: Boolean(blockCreditIfOverdue) } : {}),
          ...(allowCreditOverride !== undefined ? { allowCreditOverride: Boolean(allowCreditOverride) } : {}),
        },
        true
      );

      await prisma.auditLog
        .create({
          data: {
            userId,
            action: "CUSTOMER_CREDIT_ACCOUNT_EDITED",
            entityType: "CUSTOMER_CREDIT",
            entityId: customerId,
            oldValues: JSON.stringify({
              customerId,
              name: existing.name,
              creditLimit: Number(existing.creditLimit || 0),
              creditAccountStatus: existing.creditAccountStatus,
              paymentTerms: existing.paymentTerms,
              defaultDueDays: existing.defaultDueDays,
              creditNotes: existing.creditNotes,
              currentBalance: Number(existing.currentBalance || 0),
              advanceBalance: Number(existing.advanceBalance || 0),
            }),
            newValues: JSON.stringify({
              customerId,
              creditLimit: creditLimit !== undefined ? Number(creditLimit) : Number(existing.creditLimit || 0),
              creditAccountStatus: creditAccountStatus || existing.creditAccountStatus,
              paymentTerms: paymentTerms ?? existing.paymentTerms,
              defaultDueDays: defaultDueDays !== undefined ? Number(defaultDueDays) : existing.defaultDueDays,
              creditNotes: creditNotes ?? existing.creditNotes,
              correctionReason: cleanReason,
              editedBy: userEmail,
              editedAt: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});

      res.json({
        success: true,
        message: `Customer credit account for "${existing.name}" updated safely.`,
        data: updated,
      });
    } catch (err: any) {
      if (err?.statusCode) {
        res.status(err.statusCode).json({ success: false, message: err.message });
        return;
      }
      next(err);
    }
  }
);

// Super Admin Exclusive: Safe Deactivate / Archive Customer Credit Account (never deletes Customer master record)
customerCreditRouter.delete(
  "/customers/:customerId/account",
  requireGenuineSuperAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const userEmail = req.user!.email || "Super Admin";
      const customerId = String(req.params.customerId);
      const rawReason = req.body?.reason ?? req.query?.reason;
      const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";

      if (cleanReason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A mandatory reason (at least 3 characters) is required.",
        });
        return;
      }

      const existing = await prisma.customer.findFirst({
        where: { id: customerId, companyId },
        include: {
          _count: {
            select: { sales: true, customerPayments: true, ledgerEntries: true },
          },
        },
      });
      if (!existing) {
        res.status(404).json({ success: false, message: "Customer credit account not found." });
        return;
      }

      const outstandingBalance = Math.round(Number(existing.currentBalance || 0) * 100) / 100;
      const advanceBalance = Math.round(Number(existing.advanceBalance || 0) * 100) / 100;

      if (outstandingBalance > 0 || advanceBalance > 0) {
        res.status(409).json({
          success: false,
          code: "BALANCE_RECONCILIATION_REQUIRED",
          outstandingBalance,
          advanceBalance,
          message: `Cannot deactivate or archive credit account for "${existing.name}" while Outstanding Balance (Rs ${outstandingBalance.toLocaleString("en-PK")}) or Available Advance (Rs ${advanceBalance.toLocaleString("en-PK")}) is non-zero. Reconcile or reverse payments/advances first.`,
        });
        return;
      }

      const txCount =
        (existing._count?.sales || 0) +
        (existing._count?.customerPayments || 0) +
        (existing._count?.ledgerEntries || 0);
      const hasHistory = txCount > 0;
      const targetStatus = hasHistory ? "ARCHIVED" : "INACTIVE";

      await prisma.$transaction(async (tx) => {
        await tx.customer.update({
          where: { id: existing.id },
          data: {
            allowCredit: false,
            creditLimit: hasHistory ? existing.creditLimit : 0,
            creditAccountStatus: targetStatus,
            creditNotes: `${existing.creditNotes ? existing.creditNotes + " | " : ""}${hasHistory ? "Credit Account Archived" : "Credit Account Deactivated"} by Super Admin: ${cleanReason}`,
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: hasHistory ? "CUSTOMER_CREDIT_ACCOUNT_ARCHIVED" : "CUSTOMER_CREDIT_ACCOUNT_REMOVED",
            entityType: "CUSTOMER_CREDIT",
            entityId: existing.id,
            oldValues: JSON.stringify({
              customerId: existing.id,
              name: existing.name,
              creditAccountStatus: existing.creditAccountStatus,
              creditLimit: Number(existing.creditLimit || 0),
              outstandingBalance,
              advanceBalance,
              transactionDependencies: txCount,
            }),
            newValues: JSON.stringify({
              customerId: existing.id,
              creditAccountStatus: targetStatus,
              allowCredit: false,
              customerMasterPreserved: true,
              reason: cleanReason,
              performedBy: userEmail,
              performedAt: new Date().toISOString(),
            }),
          },
        });
      });

      res.json({
        success: true,
        action: hasHistory ? "ARCHIVED" : "DEACTIVATED",
        message: hasHistory
          ? `Credit account for "${existing.name}" archived safely. Customer master record and historical transactions remain preserved.`
          : `Unused credit configuration for "${existing.name}" deactivated safely. Customer master record remains preserved in People → Customers.`,
      });
    } catch (err: any) {
      if (err?.statusCode) {
        res.status(err.statusCode).json({ success: false, message: err.message });
        return;
      }
      next(err);
    }
  }
);

// Super Admin Exclusive: Correct an Incorrect Customer Payment or Advance Payment (Audited Reverse-and-Replace)
customerCreditRouter.put(
  "/payments/:paymentId/correct",
  requireGenuineSuperAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const userEmail = req.user!.email || "Super Admin";
      const paymentId = String(req.params.paymentId);
      const { correctedAmount, paymentMethod, referenceNumber, notes, correctionReason } = req.body || {};

      const cleanReason = typeof correctionReason === "string" ? correctionReason.trim() : "";
      if (cleanReason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A mandatory correction reason (at least 3 characters) is required.",
        });
        return;
      }

      const existing = await prisma.customerPayment.findFirst({
        where: { id: paymentId, companyId },
        include: { customer: true, allocations: { where: { status: "ACTIVE" } } },
      });
      if (!existing) {
        res.status(404).json({ success: false, message: "Customer payment record not found." });
        return;
      }
      if (existing.status === "REVERSED" || existing.status === "BOUNCED") {
        res.status(409).json({
          success: false,
          message: `Payment ${existing.receiptNumber} has already been ${existing.status.toLowerCase()} and cannot be corrected again.`,
        });
        return;
      }

      const origAmount = Math.round(Number(existing.amount || 0) * 100) / 100;
      const hasAmountChange =
        correctedAmount !== undefined &&
        correctedAmount !== null &&
        correctedAmount !== "" &&
        Math.round(Number(correctedAmount) * 100) / 100 !== origAmount;

      if (!hasAmountChange) {
        // Metadata-only correction
        const updated = await prisma.$transaction(async (tx) => {
          const saved = await tx.customerPayment.update({
            where: { id: existing.id },
            data: {
              ...(referenceNumber !== undefined ? { referenceNumber: typeof referenceNumber === "string" && referenceNumber.trim() ? referenceNumber.trim() : null } : {}),
              ...(notes !== undefined ? { notes: typeof notes === "string" && notes.trim() ? notes.trim() : null } : {}),
            },
          });
          await tx.auditLog.create({
            data: {
              userId,
              action: "CUSTOMER_PAYMENT_EDITED",
              entityType: "CUSTOMER_PAYMENT",
              entityId: existing.id,
              oldValues: JSON.stringify({
                receiptNumber: existing.receiptNumber,
                referenceNumber: existing.referenceNumber,
                notes: existing.notes,
              }),
              newValues: JSON.stringify({
                receiptNumber: existing.receiptNumber,
                referenceNumber: saved.referenceNumber,
                notes: saved.notes,
                correctionReason: cleanReason,
                editedBy: userEmail,
                editedAt: new Date().toISOString(),
              }),
            },
          });
          return saved;
        });

        res.json({
          success: true,
          action: "METADATA_UPDATED",
          message: `Payment receipt ${existing.receiptNumber} metadata updated with audit trail.`,
          data: updated,
        });
        return;
      }

      const nextAmount = Math.round(Number(correctedAmount) * 100) / 100;
      if (!Number.isFinite(nextAmount) || nextAmount < 0) {
        res.status(400).json({ success: false, message: "Corrected amount must be 0 or greater." });
        return;
      }

      // Check advance utilization before reversing
      const origAdvance = Math.round(Number(existing.advanceAmount || 0) * 100) / 100;
      const currentCustomerAdvance = Math.round(Number(existing.customer?.advanceBalance || 0) * 100) / 100;
      if (origAdvance > 0 && currentCustomerAdvance < origAdvance) {
        res.status(409).json({
          success: false,
          message: `Cannot correct payment ${existing.receiptNumber}: part or all of its Rs ${origAdvance.toLocaleString("en-PK")} advance has already been allocated or refunded.`,
        });
        return;
      }

      // Step 1: Reverse the original incorrect payment atomically
      const reversal = await customerCreditService.reversePayment(
        companyId,
        userId,
        existing.id,
        `Super Admin Correction (${origAmount} -> ${nextAmount}): ${cleanReason}`
      );

      // Step 2: If correctedAmount > 0, post the replacement payment atomically
      let replacement: any = null;
      if (nextAmount > 0) {
        replacement = await customerCreditService.receivePayment(
          companyId,
          userId,
          existing.storeId || req.user!.storeId || null,
          {
            customerId: existing.customerId,
            storeId: existing.storeId || undefined,
            amount: nextAmount,
            paymentMethod: String(paymentMethod || existing.paymentMethod || "CASH").toUpperCase(),
            allocationMethod: (existing.allocationMethod as any) || "FIFO",
            referenceNumber:
              referenceNumber !== undefined
                ? String(referenceNumber || "").trim() || undefined
                : existing.referenceNumber || undefined,
            notes: `Corrected replacement for ${existing.receiptNumber}: ${cleanReason}`,
          }
        );
      }

      await prisma.auditLog
        .create({
          data: {
            userId,
            action: "CUSTOMER_PAYMENT_CORRECTED",
            entityType: "CUSTOMER_PAYMENT",
            entityId: existing.id,
            oldValues: JSON.stringify({
              customerId: existing.customerId,
              receiptNumber: existing.receiptNumber,
              originalAmount: origAmount,
              originalAdvanceAmount: origAdvance,
              paymentMethod: existing.paymentMethod,
            }),
            newValues: JSON.stringify({
              customerId: existing.customerId,
              correctedAmount: nextAmount,
              difference: Math.round((nextAmount - origAmount) * 100) / 100,
              replacementReceiptNumber: replacement?.payment?.receiptNumber || replacement?.receiptNumber || null,
              correctionReason: cleanReason,
              correctedBy: userEmail,
              correctedAt: new Date().toISOString(),
            }),
          },
        })
        .catch(() => {});

      res.json({
        success: true,
        action: nextAmount > 0 ? "REVERSED_AND_REPLACED" : "REVERSED",
        message:
          nextAmount > 0
            ? `Payment ${existing.receiptNumber} corrected from Rs ${origAmount.toLocaleString("en-PK")} to Rs ${nextAmount.toLocaleString("en-PK")} via audited reversal and replacement.`
            : `Payment ${existing.receiptNumber} fully reversed.`,
        data: { reversal, replacement, difference: Math.round((nextAmount - origAmount) * 100) / 100 },
      });
    } catch (err: any) {
      if (err?.statusCode) {
        res.status(err.statusCode).json({ success: false, message: err.message });
        return;
      }
      next(err);
    }
  }
);

// Super Admin Exclusive: Reverse an individual Customer Ledger Entry
customerCreditRouter.post(
  "/ledger/:entryId/reverse",
  requireGenuineSuperAdmin,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const entryId = String(req.params.entryId);
      const cleanReason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

      if (cleanReason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A mandatory reversal reason (at least 3 characters) is required.",
        });
        return;
      }

      const entry = await prisma.customerLedgerEntry.findFirst({
        where: { id: entryId, companyId },
      });
      if (!entry) {
        res.status(404).json({ success: false, message: "Customer ledger entry not found." });
        return;
      }

      const type = String(entry.entryType || "").toUpperCase();
      if (type.includes("REVERSAL")) {
        res.status(409).json({ success: false, message: "This ledger entry is already a reversal and cannot be reversed again." });
        return;
      }

      if (String(entry.sourceType || "").toUpperCase() === "CUSTOMER_PAYMENT" && entry.sourceId) {
        const reversed = await customerCreditService.reversePayment(companyId, userId, entry.sourceId, cleanReason);
        res.json({
          success: true,
          message: `Linked customer payment ${entry.referenceNumber} reversed safely.`,
          data: reversed,
        });
        return;
      }

      if (String(entry.sourceType || "").toUpperCase() === "SALE") {
        res.status(409).json({
          success: false,
          message: `Sale invoice ${entry.referenceNumber} must be voided or returned from Sales List (/sales-list) so inventory and financial ledgers stay synchronized.`,
        });
        return;
      }

      const alreadyReversed = await prisma.customerLedgerEntry.findFirst({
        where: { companyId, reversedEntryId: entry.id },
      });
      if (alreadyReversed) {
        res.status(409).json({ success: false, message: "This ledger entry has already been reversed." });
        return;
      }

      const debit = Math.round(Number(entry.debit || 0) * 100) / 100;
      const credit = Math.round(Number(entry.credit || 0) * 100) / 100;
      const amount = debit > 0 ? debit : credit;
      if (amount <= 0) {
        res.status(409).json({ success: false, message: "This ledger entry has zero debit/credit impact to reverse." });
        return;
      }

      const adjType: "DEBIT" | "CREDIT" = debit > 0 ? "CREDIT" : "DEBIT";
      const result = await customerCreditService.postLedgerAdjustment(
        companyId,
        userId,
        entry.storeId || req.user!.storeId || null,
        entry.customerId,
        {
          type: adjType,
          amount,
          reason: `Super Admin Reversal of ${entry.entryNumber} (${entry.entryType}): ${cleanReason}`,
        }
      );

      res.json({
        success: true,
        message: `Ledger entry ${entry.entryNumber} reversed via audited offsetting ${adjType.toLowerCase()} adjustment.`,
        data: result,
      });
    } catch (err: any) {
      if (err?.statusCode) {
        res.status(err.statusCode).json({ success: false, message: err.message });
        return;
      }
      next(err);
    }
  }
);
