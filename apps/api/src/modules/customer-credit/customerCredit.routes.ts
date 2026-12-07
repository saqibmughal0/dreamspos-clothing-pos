import { Router } from "express";
import { authenticate, requirePermission } from "../../middleware/auth";
import { customerCreditController } from "./customerCredit.controller";

export const customerCreditRouter = Router();

customerCreditRouter.use(authenticate);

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

// Credit Settings & Opening Balance
customerCreditRouter.put(
  "/customers/:customerId/credit-settings",
  requirePermission("customers.credit.manage_limit"),
  customerCreditController.updateCreditSettings
);

// Authorized Debit / Credit Ledger Adjustments
customerCreditRouter.post(
  "/customers/:customerId/adjustments",
  requirePermission("customers.ledger.adjust"),
  customerCreditController.postLedgerAdjustment
);

// Customer Advance Refund
customerCreditRouter.post(
  "/customers/:customerId/advance-refund",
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
  requirePermission("customers.ledger.adjust"),
  customerCreditController.backfillHistoricalLedger
);
