import { prisma } from "@dreamspos/database";
import { addMoney, subMoney, roundMoney } from "../../utils/decimal";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { getCommittedOrderAdvanceTx } from "../../utils/branchScope";

export const ALLOWED_PAYMENT_METHODS = new Set([
  "CASH",
  "BANK_TRANSFER",
  "CHEQUE",
  "CARD",
  "JAZZCASH",
  "EASYPAISA",
  "OTHER",
]);

export interface ManualAllocationInput {
  saleId: string;
  amount: number;
}

export interface ReceivePaymentInput {
  customerId: string;
  amount: number;
  paymentMethod: string;
  allocationMethod?: "FIFO" | "MANUAL";
  allocations?: ManualAllocationInput[];
  excessHandling?: "ADVANCE" | "REJECT";
  paymentDate?: string;
  referenceNumber?: string;
  chequeNumber?: string;
  chequeStatus?: "PENDING" | "CLEARED";
  storeId?: string | null;
  notes?: string;
  idempotencyKey?: string;
}

export interface LedgerFilterInput {
  preset?:
    | "ALL_TIME"
    | "TODAY"
    | "YESTERDAY"
    | "THIS_WEEK"
    | "THIS_MONTH"
    | "LAST_MONTH"
    | "THIS_YEAR"
    | "CUSTOM";
  startDate?: string;
  endDate?: string;
  storeId?: string;
  entryType?: string;
  paymentMethod?: string;
  invoiceNumber?: string;
  receiptNumber?: string;
}

export interface UpdateCreditSettingsInput {
  allowCredit?: boolean;
  creditLimit?: number;
  paymentTerms?: string | null;
  defaultDueDays?: number;
  blockCreditIfOverdue?: boolean;
  allowCreditOverride?: boolean;
  defaultAllocationMethod?: "FIFO" | "MANUAL";
  creditAccountStatus?: "ACTIVE" | "ON_HOLD" | "BLOCKED";
  openingBalance?: number;
  creditNotes?: string | null;
}

export interface LedgerAdjustmentInput {
  type: "DEBIT" | "CREDIT";
  amount: number;
  reason: string;
  effectiveDate?: string;
  referenceNumber?: string;
  storeId?: string | null;
  idempotencyKey?: string;
}

export interface AdvanceRefundInput {
  amount: number;
  paymentMethod: string;
  referenceNumber?: string;
  reason: string;
  effectiveDate?: string;
  storeId?: string | null;
  idempotencyKey?: string;
}

function makeSequenceNumber(prefix: string): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `${prefix}-${datePart}-${rand}`;
}

export function deriveInvoicePaymentStatus(totalAmount: number, paidAmount: number, status?: string): string {
  if (status === "CANCELLED" || status === "VOIDED") return "CANCELLED";
  const total = roundMoney(Number(totalAmount || 0));
  const paid = roundMoney(Number(paidAmount || 0));
  const due = roundMoney(Math.max(0, subMoney(total, paid)));
  if (due <= 0) return "PAID";
  if (paid > 0) return "PARTIAL";
  return "DUE";
}

export function isInvoiceOverdue(dueDate: Date | string | null | undefined, dueAmount: number, now = new Date()): boolean {
  if (!dueDate || roundMoney(dueAmount) <= 0) return false;
  const parsed = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.getTime() < now.getTime();
}

export function computeDaysOverdue(dueDate: Date | string | null | undefined, dueAmount: number, now = new Date()): number {
  if (!isInvoiceOverdue(dueDate, dueAmount, now)) return 0;
  const parsed = dueDate instanceof Date ? dueDate : new Date(dueDate!);
  const diffMs = now.getTime() - parsed.getTime();
  return Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

export function resolveDateRange(preset?: string, startDate?: string, endDate?: string): { start?: Date; end?: Date } {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  const normalized = (preset || "ALL_TIME").toUpperCase();
  if (normalized === "ALL_TIME" && !startDate && !endDate) return {};
  if (normalized === "TODAY") return { start: startOfDay(now), end: endOfDay(now) };
  if (normalized === "YESTERDAY") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { start: startOfDay(y), end: endOfDay(y) };
  }
  if (normalized === "THIS_WEEK") {
    const day = now.getDay();
    const diff = day === 0 ? 6 : day - 1; // Monday start
    const monday = new Date(now);
    monday.setDate(now.getDate() - diff);
    return { start: startOfDay(monday), end: endOfDay(now) };
  }
  if (normalized === "THIS_MONTH") {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), end: endOfDay(now) };
  }
  if (normalized === "LAST_MONTH") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { start, end };
  }
  if (normalized === "THIS_YEAR") {
    return { start: new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0), end: endOfDay(now) };
  }

  const start = startDate ? new Date(startDate) : undefined;
  const end = endDate ? new Date(endDate) : undefined;
  if (start && !Number.isNaN(start.getTime())) {
    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) start.setHours(0, 0, 0, 0);
  }
  if (end && !Number.isNaN(end.getTime())) {
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) end.setHours(23, 59, 59, 999);
  }
  return {
    start: start && !Number.isNaN(start.getTime()) ? start : undefined,
    end: end && !Number.isNaN(end.getTime()) ? end : undefined,
  };
}

/**
 * Recalculates runningBalance for every ledger entry of a customer in strict chronological order,
 * and syncs customer.currentBalance to the final authoritative balance.
 */
export async function recalculateCustomerLedgerBalances(tx: any, companyId: string, customerId: string): Promise<number> {
  if (!tx.customerLedgerEntry?.findMany) {
    return 0;
  }
  const entries = await tx.customerLedgerEntry.findMany({
    where: { companyId, customerId },
    orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, debit: true, credit: true, runningBalance: true },
  });

  let running = 0;
  for (const entry of entries) {
    running = roundMoney(subMoney(addMoney(running, Number(entry.debit || 0)), Number(entry.credit || 0)));
    if (roundMoney(Number(entry.runningBalance || 0)) !== running) {
      await tx.customerLedgerEntry.update({
        where: { id: entry.id },
        data: { runningBalance: running },
      });
    }
  }

  if (tx.customer?.update) {
    await tx.customer.update({
      where: { id: customerId },
      data: { currentBalance: Math.max(0, running) },
    });
  }
  return running;
}

/**
 * Posts a single immutable ledger entry inside an existing transaction and updates customer.currentBalance.
 * Idempotent when idempotencyKey is provided.
 */
export async function postLedgerEntryTx(
  tx: any,
  params: {
    companyId: string;
    storeId?: string | null;
    customerId: string;
    createdById?: string | null;
    entryType: string;
    sourceType: string;
    sourceId: string;
    referenceNumber: string;
    idempotencyKey?: string;
    paymentMethod?: string | null;
    description: string;
    debit?: number;
    credit?: number;
    advanceDelta?: number;
    effectiveDate?: Date;
    reversedEntryId?: string | null;
  }
) {
  if (!tx.customerLedgerEntry?.create) {
    return null;
  }

  if (params.idempotencyKey) {
    const existing = await tx.customerLedgerEntry.findFirst({
      where: { companyId: params.companyId, idempotencyKey: params.idempotencyKey },
    });
    if (existing) {
      return existing;
    }
  }

  const debit = roundMoney(Math.max(0, Number(params.debit || 0)));
  const credit = roundMoney(Math.max(0, Number(params.credit || 0)));
  const advanceDelta = roundMoney(Number(params.advanceDelta || 0));
  const effectiveDate = params.effectiveDate || new Date();

  const lastEntry = await tx.customerLedgerEntry.findFirst({
    where: { companyId: params.companyId, customerId: params.customerId },
    orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { runningBalance: true, effectiveDate: true },
  });

  const prevBalance = lastEntry ? roundMoney(Number(lastEntry.runningBalance || 0)) : 0;
  const newBalance = roundMoney(subMoney(addMoney(prevBalance, debit), credit));

  const created = await tx.customerLedgerEntry.create({
    data: {
      companyId: params.companyId,
      storeId: params.storeId || null,
      customerId: params.customerId,
      createdById: params.createdById || null,
      entryNumber: makeSequenceNumber("LDG"),
      entryType: params.entryType,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      referenceNumber: params.referenceNumber,
      idempotencyKey: params.idempotencyKey || null,
      paymentMethod: params.paymentMethod || null,
      description: params.description,
      debit,
      credit,
      runningBalance: newBalance,
      advanceDelta,
      effectiveDate,
      reversedEntryId: params.reversedEntryId || null,
    },
  });

  // If backdated before the latest existing entry, recalculate full chronological running balances
  if (lastEntry && effectiveDate.getTime() < new Date(lastEntry.effectiveDate).getTime()) {
    await recalculateCustomerLedgerBalances(tx, params.companyId, params.customerId);
  } else if (tx.customer?.update) {
    await tx.customer.update({
      where: { id: params.customerId },
      data: { currentBalance: Math.max(0, newBalance) },
    });
  }

  return created;
}

export class CustomerCreditService {
  /**
   * Computes a comprehensive financial summary for a single customer.
   */
  async getCustomerFinancialSummary(companyId: string, customerId: string) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId },
      include: {
        sales: {
          where: { status: { notIn: ["CANCELLED", "VOIDED"] } },
          select: {
            id: true,
            invoiceNumber: true,
            totalAmount: true,
            paidAmount: true,
            dueAmount: true,
            paymentStatus: true,
            dueDate: true,
            createdAt: true,
            returns: {
              where: { status: "COMPLETED" },
              select: { refundAmount: true },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!customer) {
      throw new NotFoundError("Customer not found for your company.");
    }

    const [postedPaymentsAgg, lastPayment] = await Promise.all([
      prisma.customerPayment.aggregate({
        where: { companyId, customerId, status: "POSTED" },
        _sum: { amount: true, allocatedAmount: true, advanceAmount: true },
        _count: { id: true },
      }),
      prisma.customerPayment.findFirst({
        where: { companyId, customerId, status: "POSTED" },
        orderBy: { paymentDate: "desc" },
        select: { paymentDate: true, amount: true, receiptNumber: true },
      }),
    ]);

    const now = new Date();
    let totalPurchases = 0;
    let totalSalesReturns = 0;
    let totalInvoicePaid = 0;
    let totalInvoiceDue = 0;
    let totalOverdue = 0;
    let openInvoicesCount = 0;
    let overdueInvoicesCount = 0;

    for (const s of customer.sales) {
      const total = roundMoney(Number(s.totalAmount || 0));
      const paid = roundMoney(Number(s.paidAmount || 0));
      const due = roundMoney(Number(s.dueAmount || 0));
      totalPurchases = addMoney(totalPurchases, total);
      totalInvoicePaid = addMoney(totalInvoicePaid, paid);
      totalInvoiceDue = addMoney(totalInvoiceDue, due);
      if (due > 0) {
        openInvoicesCount++;
        if (isInvoiceOverdue(s.dueDate, due, now)) {
          totalOverdue = addMoney(totalOverdue, due);
          overdueInvoicesCount++;
        }
      }
      for (const r of s.returns || []) {
        totalSalesReturns = addMoney(totalSalesReturns, roundMoney(Number(r.refundAmount || 0)));
      }
    }

    const netPurchases = roundMoney(Math.max(0, subMoney(totalPurchases, totalSalesReturns)));
    const openingBalance = roundMoney(Number(customer.openingBalance || 0));
    const currentBalance = roundMoney(Number(customer.currentBalance || 0));
    const totalOutstanding = currentBalance > 0 || openingBalance > 0 ? currentBalance : totalInvoiceDue;
    const advanceBalance = roundMoney(Number((customer as any).advanceBalance || 0));
    const creditLimit = roundMoney(Number(customer.creditLimit || 0));
    const availableCredit = creditLimit > 0 ? roundMoney(Math.max(0, subMoney(creditLimit, totalOutstanding))) : null;

    const lastPurchaseDate = customer.sales.length > 0 ? customer.sales[0].createdAt.toISOString() : null;
    const lastPaymentDate = lastPayment?.paymentDate ? lastPayment.paymentDate.toISOString() : null;

    return {
      customer: {
        id: customer.id,
        name: customer.name,
        customerType: customer.customerType || null,
        email: customer.email,
        phone: customer.phone,
        address: customer.address,
        taxNumber: customer.taxNumber,
        discountType: (customer as any).discountType || "PERCENTAGE",
        discountPercent: Number((customer as any).discountPercent || 0),
        createdAt: customer.createdAt.toISOString(),
      },
      summary: {
        totalPurchases: roundMoney(totalPurchases),
        totalSalesReturns: roundMoney(totalSalesReturns),
        netPurchases,
        totalPaymentsReceived: roundMoney(totalInvoicePaid),
        customerPaymentReceiptsTotal: roundMoney(Number(postedPaymentsAgg._sum.amount || 0)),
        customerPaymentReceiptsCount: postedPaymentsAgg._count.id || 0,
        openingBalance,
        totalOutstanding: roundMoney(totalOutstanding),
        totalInvoiceDue: roundMoney(totalInvoiceDue),
        totalOverdue: roundMoney(totalOverdue),
        openInvoicesCount,
        overdueInvoicesCount,
        availableAdvance: advanceBalance,
        creditLimit,
        availableCredit,
        isOverCreditLimit: creditLimit > 0 && totalOutstanding > creditLimit,
        lastPurchaseDate,
        lastPaymentDate,
        accountStatus: (customer as any).creditAccountStatus || "ACTIVE",
      },
      creditSettings: {
        allowCredit: (customer as any).allowCredit !== false,
        creditLimit,
        paymentTerms: (customer as any).paymentTerms || null,
        defaultDueDays: Number((customer as any).defaultDueDays ?? 30),
        blockCreditIfOverdue: Boolean((customer as any).blockCreditIfOverdue),
        allowCreditOverride: (customer as any).allowCreditOverride !== false,
        defaultAllocationMethod: (customer as any).defaultAllocationMethod || "FIFO",
        creditAccountStatus: (customer as any).creditAccountStatus || "ACTIVE",
        openingBalance,
        creditNotes: (customer as any).creditNotes || "",
      },
    };
  }

  /**
   * Customer Credit Management Dashboard: KPI summary cards + paginated/filterable customer receivables table.
   */
  async getDashboardSummary(
    companyId: string,
    query: {
      search?: string;
      status?: string;
      onlyWithDue?: boolean;
      onlyOverdue?: boolean;
      onlyOverLimit?: boolean;
      sortBy?: string;
      sortDir?: "asc" | "desc";
      page?: number;
      limit?: number;
    }
  ) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const [customers, todayCollectionsAgg, todayPosPaymentsAgg] = await Promise.all([
      prisma.customer.findMany({
        where: { companyId },
        include: {
          sales: {
            where: { status: { notIn: ["CANCELLED", "VOIDED"] } },
            select: {
              id: true,
              totalAmount: true,
              paidAmount: true,
              dueAmount: true,
              dueDate: true,
              createdAt: true,
            },
          },
          customerPayments: {
            where: { status: "POSTED" },
            orderBy: { paymentDate: "desc" },
            take: 1,
            select: { paymentDate: true, amount: true },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.customerPayment.aggregate({
        where: {
          companyId,
          status: "POSTED",
          paymentDate: { gte: startOfToday, lte: endOfToday },
        },
        _sum: { amount: true },
      }),
      prisma.payment.aggregate({
        where: {
          sale: { companyId, status: "COMPLETED" },
          createdAt: { gte: startOfToday, lte: endOfToday },
        },
        _sum: { amount: true },
      }),
    ]);

    let totalOutstandingReceivables = 0;
    let totalOverdueReceivables = 0;
    let customersWithOutstanding = 0;
    let customersExceedingCreditLimit = 0;
    let totalAvailableAdvances = 0;

    const allRows = customers.map((c, idx) => {
      let totalPurchases = 0;
      let totalReceived = 0;
      let invoiceDue = 0;
      let overdueBalance = 0;

      for (const s of c.sales) {
        totalPurchases = addMoney(totalPurchases, Number(s.totalAmount || 0));
        totalReceived = addMoney(totalReceived, Number(s.paidAmount || 0));
        const due = roundMoney(Number(s.dueAmount || 0));
        invoiceDue = addMoney(invoiceDue, due);
        if (isInvoiceOverdue(s.dueDate, due, now)) {
          overdueBalance = addMoney(overdueBalance, due);
        }
      }

      const currentBalance = roundMoney(Number(c.currentBalance || 0));
      const outstandingBalance = currentBalance > 0 || Number(c.openingBalance || 0) > 0 ? currentBalance : invoiceDue;
      const advanceBalance = roundMoney(Number((c as any).advanceBalance || 0));
      const creditLimit = roundMoney(Number(c.creditLimit || 0));
      const isOverLimit = creditLimit > 0 && outstandingBalance > creditLimit;

      totalOutstandingReceivables = addMoney(totalOutstandingReceivables, outstandingBalance);
      totalOverdueReceivables = addMoney(totalOverdueReceivables, overdueBalance);
      totalAvailableAdvances = addMoney(totalAvailableAdvances, advanceBalance);
      if (outstandingBalance > 0) customersWithOutstanding++;
      if (isOverLimit) customersExceedingCreditLimit++;

      const lastPay = c.customerPayments[0] || null;

      return {
        id: c.id,
        code: `CU${String(idx + 1).padStart(3, "0")}`,
        name: c.name,
        phone: c.phone || "",
        email: c.email || "",
        customerType: c.customerType || null,
        totalPurchases: roundMoney(totalPurchases),
        totalReceivedPayments: roundMoney(totalReceived),
        outstandingBalance: roundMoney(outstandingBalance),
        overdueBalance: roundMoney(overdueBalance),
        advanceBalance,
        creditLimit,
        availableCredit: creditLimit > 0 ? roundMoney(Math.max(0, subMoney(creditLimit, outstandingBalance))) : null,
        isOverLimit,
        lastPaymentDate: lastPay?.paymentDate ? lastPay.paymentDate.toISOString() : null,
        lastPaymentAmount: lastPay ? roundMoney(Number(lastPay.amount)) : null,
        accountStatus: (c as any).creditAccountStatus || "ACTIVE",
        allowCredit: (c as any).allowCredit !== false,
      };
    });

    // Apply search & filters
    let filtered = allRows;
    const search = (query.search || "").trim().toLowerCase();
    if (search) {
      filtered = filtered.filter(
        (r) =>
          r.name.toLowerCase().includes(search) ||
          r.code.toLowerCase().includes(search) ||
          r.phone.toLowerCase().includes(search) ||
          r.email.toLowerCase().includes(search)
      );
    }
    if (query.status && query.status !== "ALL") {
      filtered = filtered.filter((r) => r.accountStatus === query.status);
    }
    if (query.onlyWithDue) {
      filtered = filtered.filter((r) => r.outstandingBalance > 0);
    }
    if (query.onlyOverdue) {
      filtered = filtered.filter((r) => r.overdueBalance > 0);
    }
    if (query.onlyOverLimit) {
      filtered = filtered.filter((r) => r.isOverLimit);
    }

    // Sorting
    const sortBy = query.sortBy || "outstandingBalance";
    const sortDir = query.sortDir === "asc" ? 1 : -1;
    filtered = [...filtered].sort((a: any, b: any) => {
      const av = a[sortBy] ?? "";
      const bv = b[sortBy] ?? "";
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * sortDir;
      return String(av).localeCompare(String(bv)) * sortDir;
    });

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit || 25)));
    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);

    return {
      kpis: {
        totalOutstandingReceivables: roundMoney(totalOutstandingReceivables),
        totalOverdueReceivables: roundMoney(totalOverdueReceivables),
        todayPaymentCollections: roundMoney(Number(todayCollectionsAgg._sum.amount || 0)),
        todayPosPayments: roundMoney(Number(todayPosPaymentsAgg._sum.amount || 0)),
        customersWithOutstanding,
        customersExceedingCreditLimit,
        totalAvailableAdvances: roundMoney(totalAvailableAdvances),
        totalCustomers: customers.length,
      },
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Lists outstanding (unpaid & partially paid) invoices for a customer with overdue metadata.
   */
  async getCustomerOutstandingInvoices(companyId: string, customerId: string) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId },
      select: { id: true, name: true },
    });
    if (!customer) throw new NotFoundError("Customer not found for your company.");

    const sales = await prisma.sale.findMany({
      where: {
        companyId,
        customerId,
        status: { notIn: ["CANCELLED", "VOIDED"] },
        dueAmount: { gt: 0 },
      },
      include: {
        store: { select: { id: true, name: true } },
        paymentAllocations: {
          where: { status: "ACTIVE" },
          include: {
            customerPayment: {
              select: { id: true, receiptNumber: true, paymentDate: true, paymentMethod: true },
            },
          },
        },
      },
      orderBy: [{ saleDate: "asc" }, { createdAt: "asc" }],
    });

    const now = new Date();
    return sales.map((s) => {
      const totalAmount = roundMoney(Number(s.totalAmount || 0));
      const paidAmount = roundMoney(Number(s.paidAmount || 0));
      const dueAmount = roundMoney(Number(s.dueAmount || 0));
      const overdue = isInvoiceOverdue(s.dueDate, dueAmount, now);
      const daysOverdue = computeDaysOverdue(s.dueDate, dueAmount, now);
      return {
        id: s.id,
        invoiceNumber: s.invoiceNumber,
        storeId: s.storeId,
        storeName: s.store?.name || "",
        saleDate: (s.saleDate || s.createdAt).toISOString(),
        createdAt: s.createdAt.toISOString(),
        dueDate: s.dueDate ? s.dueDate.toISOString() : null,
        totalAmount,
        paidAmount,
        dueAmount,
        paymentStatus: deriveInvoicePaymentStatus(totalAmount, paidAmount, s.status),
        isOverdue: overdue,
        daysOverdue,
        allocations: s.paymentAllocations.map((a) => ({
          id: a.id,
          amount: roundMoney(Number(a.amount)),
          receiptNumber: a.customerPayment?.receiptNumber,
          paymentDate: a.customerPayment?.paymentDate?.toISOString(),
          paymentMethod: a.customerPayment?.paymentMethod,
        })),
      };
    });
  }

  /**
   * Fetches the continuous lifetime customer ledger with date-range opening/closing balance calculation.
   */
  async getCustomerLedger(companyId: string, customerId: string, filters: LedgerFilterInput) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        address: true,
        openingBalance: true,
        currentBalance: true,
        advanceBalance: true,
        creditLimit: true,
        createdAt: true,
      },
    });
    if (!customer) throw new NotFoundError("Customer not found for your company.");

    const { start, end } = resolveDateRange(filters.preset, filters.startDate, filters.endDate);

    // Calculate authoritative opening balance from all entries strictly before startDate
    let openingBalance = 0;
    if (start) {
      const priorAgg = await prisma.customerLedgerEntry.aggregate({
        where: {
          companyId,
          customerId,
          effectiveDate: { lt: start },
          ...(filters.storeId ? { storeId: filters.storeId } : {}),
        },
        _sum: { debit: true, credit: true },
      });
      openingBalance = roundMoney(
        subMoney(Number(priorAgg._sum.debit || 0), Number(priorAgg._sum.credit || 0))
      );
    }

    const where: any = { companyId, customerId };
    if (start || end) {
      where.effectiveDate = {};
      if (start) where.effectiveDate.gte = start;
      if (end) where.effectiveDate.lte = end;
    }
    if (filters.storeId) where.storeId = filters.storeId;
    if (filters.entryType && filters.entryType !== "ALL") where.entryType = filters.entryType;
    if (filters.paymentMethod && filters.paymentMethod !== "ALL") where.paymentMethod = filters.paymentMethod;
    if (filters.invoiceNumber) {
      where.referenceNumber = { contains: filters.invoiceNumber.trim() };
    }
    if (filters.receiptNumber) {
      where.referenceNumber = { contains: filters.receiptNumber.trim() };
    }

    const entries = await prisma.customerLedgerEntry.findMany({
      where,
      include: {
        store: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: [{ effectiveDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    let running = openingBalance;
    let totalDebit = 0;
    let totalCredit = 0;

    const rows = entries.map((e) => {
      const debit = roundMoney(Number(e.debit || 0));
      const credit = roundMoney(Number(e.credit || 0));
      totalDebit = addMoney(totalDebit, debit);
      totalCredit = addMoney(totalCredit, credit);
      running = roundMoney(subMoney(addMoney(running, debit), credit));
      return {
        id: e.id,
        entryNumber: e.entryNumber,
        entryType: e.entryType,
        sourceType: e.sourceType,
        sourceId: e.sourceId,
        referenceNumber: e.referenceNumber,
        paymentMethod: e.paymentMethod,
        description: e.description,
        debit,
        credit,
        runningBalance: running,
        advanceDelta: roundMoney(Number(e.advanceDelta || 0)),
        effectiveDate: e.effectiveDate.toISOString(),
        createdAt: e.createdAt.toISOString(),
        storeName: e.store?.name || "",
        createdByName: e.createdBy?.name || "System",
        reversedEntryId: e.reversedEntryId || null,
      };
    });

    return {
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        currentBalance: roundMoney(Number(customer.currentBalance || 0)),
        advanceBalance: roundMoney(Number(customer.advanceBalance || 0)),
        creditLimit: roundMoney(Number(customer.creditLimit || 0)),
        createdAt: customer.createdAt.toISOString(),
      },
      period: {
        preset: filters.preset || "ALL_TIME",
        startDate: start ? start.toISOString() : customer.createdAt.toISOString(),
        endDate: end ? end.toISOString() : new Date().toISOString(),
      },
      openingBalance: roundMoney(openingBalance),
      totalDebit: roundMoney(totalDebit),
      totalCredit: roundMoney(totalCredit),
      closingBalance: roundMoney(running),
      advanceBalance: roundMoney(Number(customer.advanceBalance || 0)),
      entries: rows,
    };
  }

  /**
   * Lists customer payment receipts (installment collections).
   */
  async listCustomerPayments(companyId: string, customerId?: string) {
    const payments = await prisma.customerPayment.findMany({
      where: {
        companyId,
        ...(customerId ? { customerId } : {}),
      },
      include: {
        customer: { select: { id: true, name: true, phone: true, address: true, customerType: true } },
        receivedBy: { select: { id: true, name: true, role: { select: { name: true } } } },
        reversedBy: { select: { id: true, name: true } },
        store: { select: { id: true, name: true, code: true } },
        allocations: {
          include: {
            sale: { select: { id: true, invoiceNumber: true, totalAmount: true, dueAmount: true, paymentStatus: true } },
          },
        },
      },
      orderBy: { paymentDate: "desc" },
      take: 200,
    });

    return payments.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      customerId: p.customerId,
      customerName: p.customer?.name || "",
      customerPhone: p.customer?.phone || "",
      customerAddress: p.customer?.address || "",
      customerType: (p.customer as any)?.customerType || "WALK_IN",
      storeName: p.store?.name || "",
      storeCode: p.store?.code || "",
      receivedByName: p.receivedBy?.name || "",
      receivedByRole: (p.receivedBy as any)?.role?.name || null,
      reversedByName: p.reversedBy?.name || null,
      amount: roundMoney(Number(p.amount)),
      allocatedAmount: roundMoney(Number(p.allocatedAmount)),
      advanceAmount: roundMoney(Number(p.advanceAmount)),
      paymentMethod: p.paymentMethod,
      allocationMethod: p.allocationMethod,
      paymentDate: p.paymentDate.toISOString(),
      referenceNumber: p.referenceNumber || "",
      chequeNumber: p.chequeNumber || "",
      chequeStatus: p.chequeStatus || null,
      status: p.status,
      previousBalance: roundMoney(Number(p.previousBalance)),
      newBalance: roundMoney(Number(p.newBalance)),
      notes: p.notes || "",
      reversalReason: p.reversalReason || null,
      reversedAt: p.reversedAt ? p.reversedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      allocations: p.allocations.map((a) => ({
        id: a.id,
        saleId: a.saleId,
        invoiceNumber: a.sale?.invoiceNumber || "",
        invoiceStatus: a.sale?.paymentStatus || "UPDATED",
        amount: roundMoney(Number(a.amount)),
        status: a.status,
      })),
    }));
  }

  /**
   * Receives a customer payment without creating a new sale or stock movement.
   * Supports FIFO & Manual invoice allocation, explicit overpayment-to-advance handling,
   * pending/cleared cheques, idempotency, and full atomic ledger + audit posting.
   */
  async receivePayment(companyId: string, userId: string, defaultStoreId: string | null, input: ReceivePaymentInput) {
    const amount = roundMoney(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Payment amount must be greater than zero.");
    }

    const method = String(input.paymentMethod || "").trim().toUpperCase();
    if (!ALLOWED_PAYMENT_METHODS.has(method)) {
      throw new BadRequestError("Unsupported payment method.");
    }

    const allocationMethod: "FIFO" | "MANUAL" =
      String(input.allocationMethod || "FIFO").toUpperCase() === "MANUAL" ? "MANUAL" : "FIFO";
    const excessHandling: "ADVANCE" | "REJECT" =
      String(input.excessHandling || "ADVANCE").toUpperCase() === "REJECT" ? "REJECT" : "ADVANCE";
    const isPendingCheque = method === "CHEQUE" && String(input.chequeStatus || "CLEARED").toUpperCase() === "PENDING";

    const paymentDate = input.paymentDate ? new Date(input.paymentDate) : new Date();
    if (Number.isNaN(paymentDate.getTime())) {
      throw new BadRequestError("Invalid payment date.");
    }

    return await prisma.$transaction(async (tx) => {
      // Idempotency guard: return existing receipt if already processed
      if (input.idempotencyKey) {
        const existing = await tx.customerPayment.findFirst({
          where: { companyId, idempotencyKey: input.idempotencyKey },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
            receivedBy: { select: { id: true, name: true } },
            allocations: { include: { sale: { select: { id: true, invoiceNumber: true } } } },
          },
        });
        if (existing) {
          return {
            idempotentReplay: true,
            payment: existing,
          };
        }
      }

      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, companyId },
      });
      if (!customer) {
        throw new NotFoundError("Selected customer was not found for your company.");
      }

      const previousBalance = roundMoney(Number(customer.currentBalance || 0));
      const receiptNumber = makeSequenceNumber("RCP");

      // Pending cheque: record without settling invoices or reducing customer balance yet
      if (isPendingCheque) {
        const pendingPayment = await tx.customerPayment.create({
          data: {
            companyId,
            storeId: input.storeId ?? defaultStoreId ?? null,
            customerId: customer.id,
            receivedById: userId,
            receiptNumber,
            idempotencyKey: input.idempotencyKey || null,
            amount,
            allocatedAmount: 0,
            advanceAmount: 0,
            paymentMethod: method,
            allocationMethod,
            paymentDate,
            referenceNumber: input.referenceNumber?.trim() || null,
            chequeNumber: input.chequeNumber?.trim() || null,
            chequeStatus: "PENDING",
            status: "PENDING",
            previousBalance,
            newBalance: previousBalance,
            notes: input.notes?.trim() || null,
          },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
            receivedBy: { select: { id: true, name: true } },
            allocations: true,
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: "CUSTOMER_PAYMENT_PENDING_CHEQUE",
            entityType: "CUSTOMER_PAYMENT",
            entityId: pendingPayment.id,
            newValues: JSON.stringify({ receiptNumber, customerId: customer.id, amount, chequeNumber: input.chequeNumber }),
          },
        });

        return { idempotentReplay: false, payment: pendingPayment };
      }

      // Compute invoice allocations (FIFO or MANUAL)
      const plannedAllocations: Array<{ saleId: string; invoiceNumber: string; amount: number; currentPaid: number; totalAmount: number }> = [];
      let remaining = amount;

      if (allocationMethod === "MANUAL") {
        const requested = Array.isArray(input.allocations) ? input.allocations : [];
        if (requested.length === 0) {
          throw new BadRequestError("Manual allocation requires at least one invoice allocation.");
        }

        const seenSaleIds = new Set<string>();
        let manualTotal = 0;
        for (const alloc of requested) {
          const allocAmt = roundMoney(Number(alloc.amount));
          if (!alloc.saleId || !Number.isFinite(allocAmt) || allocAmt <= 0) {
            throw new BadRequestError("Each manual allocation must have a valid invoice and positive amount.");
          }
          if (seenSaleIds.has(alloc.saleId)) {
            throw new BadRequestError("Duplicate invoice in manual allocation is not allowed.");
          }
          seenSaleIds.add(alloc.saleId);
          manualTotal = addMoney(manualTotal, allocAmt);

          const sale = await tx.sale.findFirst({
            where: {
              id: alloc.saleId,
              companyId,
              customerId: customer.id,
              status: { notIn: ["CANCELLED", "VOIDED"] },
            },
          });
          if (!sale) {
            throw new BadRequestError("One or more allocated invoices do not belong to this customer.");
          }
          const saleDue = roundMoney(Number(sale.dueAmount || 0));
          if (allocAmt > saleDue) {
            throw new BadRequestError(
              `Allocation of ${allocAmt} exceeds remaining due (${saleDue}) on invoice ${sale.invoiceNumber}.`
            );
          }

          plannedAllocations.push({
            saleId: sale.id,
            invoiceNumber: sale.invoiceNumber,
            amount: allocAmt,
            currentPaid: roundMoney(Number(sale.paidAmount || 0)),
            totalAmount: roundMoney(Number(sale.totalAmount || 0)),
          });
        }

        if (manualTotal > amount) {
          throw new BadRequestError("Total manual allocations cannot exceed the received payment amount.");
        }
        remaining = roundMoney(subMoney(amount, manualTotal));
      } else {
        // Automatic FIFO: oldest unpaid/partially paid invoices first
        const openSales = await tx.sale.findMany({
          where: {
            companyId,
            customerId: customer.id,
            status: { notIn: ["CANCELLED", "VOIDED"] },
            dueAmount: { gt: 0 },
          },
          orderBy: [{ saleDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        });

        for (const sale of openSales) {
          if (remaining <= 0) break;
          const saleDue = roundMoney(Number(sale.dueAmount || 0));
          if (saleDue <= 0) continue;
          const take = roundMoney(Math.min(remaining, saleDue));
          plannedAllocations.push({
            saleId: sale.id,
            invoiceNumber: sale.invoiceNumber,
            amount: take,
            currentPaid: roundMoney(Number(sale.paidAmount || 0)),
            totalAmount: roundMoney(Number(sale.totalAmount || 0)),
          });
          remaining = roundMoney(subMoney(remaining, take));
        }
      }

      // Apply remaining against any non-invoice opening/adjustment receivable balance first, then excess -> advance
      const allocatedToInvoices = plannedAllocations.reduce((sum, a) => addMoney(sum, a.amount), 0);
      const nonInvoiceReceivable = roundMoney(Math.max(0, subMoney(previousBalance, allocatedToInvoices)));
      const appliedToGeneralReceivable = roundMoney(Math.min(remaining, nonInvoiceReceivable));
      const receivableCreditTotal = roundMoney(addMoney(allocatedToInvoices, appliedToGeneralReceivable));
      const excessAdvance = roundMoney(Math.max(0, subMoney(amount, receivableCreditTotal)));

      if (excessAdvance > 0 && excessHandling === "REJECT") {
        throw new BadRequestError(
          `Payment exceeds outstanding receivable balance by ${excessAdvance}. Choose Advance handling or reduce the payment amount.`
        );
      }

      const newBalance = roundMoney(Math.max(0, subMoney(previousBalance, receivableCreditTotal)));

      // Link physical counter CASH receipt to cashier's active open register session when applicable
      const paymentStoreId = input.storeId ?? defaultStoreId ?? null;
      let linkedRegisterSessionId: string | null = null;
      if (method === "CASH" && (input as any).recordInActiveRegister !== false && tx.cashRegisterSession?.findFirst) {
        const activeRegSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId,
            status: "OPEN",
            register: {
              ...(paymentStoreId ? { storeId: paymentStoreId } : {}),
              store: { companyId },
            },
          },
          select: { id: true },
          orderBy: { openedAt: "desc" },
        });
        linkedRegisterSessionId = activeRegSession?.id || null;
      }

      // 1. Create CustomerPayment record
      const createdPayment = await tx.customerPayment.create({
        data: {
          companyId,
          storeId: input.storeId ?? defaultStoreId ?? null,
          registerSessionId: linkedRegisterSessionId,
          customerId: customer.id,
          receivedById: userId,
          receiptNumber,
          idempotencyKey: input.idempotencyKey || null,
          amount,
          allocatedAmount: allocatedToInvoices,
          advanceAmount: excessAdvance,
          paymentMethod: method,
          allocationMethod,
          paymentDate,
          referenceNumber: input.referenceNumber?.trim() || null,
          chequeNumber: input.chequeNumber?.trim() || null,
          chequeStatus: method === "CHEQUE" ? "CLEARED" : null,
          status: "POSTED",
          previousBalance,
          newBalance,
          notes: input.notes?.trim() || null,
        },
      });

      // 2. Create allocations & update affected sales atomically
      for (const alloc of plannedAllocations) {
        await tx.customerPaymentAllocation.create({
          data: {
            companyId,
            customerPaymentId: createdPayment.id,
            saleId: alloc.saleId,
            amount: alloc.amount,
            status: "ACTIVE",
          },
        });

        const updatedPaid = roundMoney(addMoney(alloc.currentPaid, alloc.amount));
        const updatedDue = roundMoney(Math.max(0, subMoney(alloc.totalAmount, updatedPaid)));
        const updatedPaymentStatus = deriveInvoicePaymentStatus(alloc.totalAmount, updatedPaid);

        await tx.sale.update({
          where: { id: alloc.saleId },
          data: {
            paidAmount: updatedPaid,
            dueAmount: updatedDue,
            paymentStatus: updatedPaymentStatus,
          },
        });
      }

      // 3. Post ledger entry for receivable settlement (credit)
      if (receivableCreditTotal > 0) {
        const invoiceRefs = plannedAllocations.map((a) => a.invoiceNumber).join(", ");
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: input.storeId ?? defaultStoreId ?? null,
          customerId: customer.id,
          createdById: userId,
          entryType: "PAYMENT_RECEIPT",
          sourceType: "CUSTOMER_PAYMENT",
          sourceId: createdPayment.id,
          referenceNumber: receiptNumber,
          idempotencyKey: `PAY-CREDIT-${createdPayment.id}`,
          paymentMethod: method,
          description: invoiceRefs
            ? `Payment Receipt ${receiptNumber} (${method}) allocated to ${invoiceRefs}`
            : `Payment Receipt ${receiptNumber} (${method})`,
          debit: 0,
          credit: receivableCreditTotal,
          effectiveDate: paymentDate,
        });
      }

      // 4. Handle overpayment as separately identifiable Customer Advance
      if (excessAdvance > 0) {
        await tx.customer.update({
          where: { id: customer.id },
          data: { advanceBalance: { increment: excessAdvance } },
        });

        await postLedgerEntryTx(tx, {
          companyId,
          storeId: input.storeId ?? defaultStoreId ?? null,
          customerId: customer.id,
          createdById: userId,
          entryType: "ADVANCE_DEPOSIT",
          sourceType: "CUSTOMER_PAYMENT",
          sourceId: createdPayment.id,
          referenceNumber: receiptNumber,
          idempotencyKey: `PAY-ADVANCE-${createdPayment.id}`,
          paymentMethod: method,
          description: `Customer Advance Deposit from Receipt ${receiptNumber} (${method})`,
          debit: 0,
          credit: 0,
          advanceDelta: excessAdvance,
          effectiveDate: paymentDate,
        });
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: "CUSTOMER_PAYMENT_RECEIVED",
          entityType: "CUSTOMER_PAYMENT",
          entityId: createdPayment.id,
          newValues: JSON.stringify({
            receiptNumber,
            customerId: customer.id,
            amount,
            allocatedAmount: allocatedToInvoices,
            advanceAmount: excessAdvance,
            previousBalance,
            newBalance,
            paymentMethod: method,
          }),
        },
      });

      const fullPayment = await tx.customerPayment.findUnique({
        where: { id: createdPayment.id },
        include: {
          customer: { select: { id: true, name: true, phone: true, currentBalance: true, advanceBalance: true } },
          receivedBy: { select: { id: true, name: true, role: { select: { name: true } } } },
          store: { select: { id: true, name: true, code: true } },
          allocations: {
            include: { sale: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, dueAmount: true, paymentStatus: true } } },
          },
        },
      });

      const enrichedPayment = fullPayment
        ? {
            ...fullPayment,
            receivedByRole: (fullPayment as any).receivedBy?.role?.name || null,
            storeName: (fullPayment as any).store?.name || "",
            storeCode: (fullPayment as any).store?.code || "",
            remainingAdvance: roundMoney(Number((fullPayment as any).customer?.advanceBalance ?? 0)),
          }
        : fullPayment;

      return { idempotentReplay: false, payment: enrichedPayment };
    });
  }

  /**
   * Reverses a posted customer payment atomically, restoring invoice balances, customer balance,
   * and customer advance balance, and posting a PAYMENT_REVERSAL ledger entry.
   */
  async reversePayment(companyId: string, userId: string, paymentId: string, reason: string) {
    const cleanReason = String(reason || "").trim();
    if (!cleanReason) {
      throw new BadRequestError("A reversal reason is required.");
    }

    return await prisma.$transaction(async (tx) => {
      const payment = await tx.customerPayment.findFirst({
        where: { id: paymentId, companyId },
        include: {
          customer: true,
          allocations: { where: { status: "ACTIVE" }, include: { sale: true } },
        },
      });
      if (!payment) {
        throw new NotFoundError("Customer payment receipt not found.");
      }
      if (payment.status === "REVERSED" || payment.status === "BOUNCED") {
        throw new BadRequestError(`Payment ${payment.receiptNumber} has already been ${payment.status.toLowerCase()}.`);
      }

      const advanceAmount = roundMoney(Number(payment.advanceAmount || 0));
      if (advanceAmount > 0) {
        const currentAdv = roundMoney(Number(payment.customer.advanceBalance || 0));
        if (currentAdv < advanceAmount) {
          throw new BadRequestError(
            "Cannot reverse payment because part or all of its customer advance has already been utilized or refunded."
          );
        }
      }

      // Restore invoice paid/due amounts for each active allocation
      let totalReversedReceivable = 0;
      for (const alloc of payment.allocations) {
        const allocAmt = roundMoney(Number(alloc.amount));
        totalReversedReceivable = addMoney(totalReversedReceivable, allocAmt);

        const restoredPaid = roundMoney(Math.max(0, subMoney(Number(alloc.sale.paidAmount || 0), allocAmt)));
        const restoredDue = roundMoney(Math.max(0, subMoney(Number(alloc.sale.totalAmount || 0), restoredPaid)));
        const restoredStatus = deriveInvoicePaymentStatus(Number(alloc.sale.totalAmount || 0), restoredPaid, alloc.sale.status);

        await tx.sale.update({
          where: { id: alloc.saleId },
          data: {
            paidAmount: restoredPaid,
            dueAmount: restoredDue,
            paymentStatus: restoredStatus,
          },
        });

        await tx.customerPaymentAllocation.update({
          where: { id: alloc.id },
          data: { status: "REVERSED" },
        });
      }

      // Also account for any non-invoice receivable portion that was credited
      const paymentTotal = roundMoney(Number(payment.amount || 0));
      const receivableCreditedOriginally = roundMoney(Math.max(0, subMoney(paymentTotal, advanceAmount)));
      const debitToRestore = Math.max(totalReversedReceivable, receivableCreditedOriginally);

      if (payment.status === "POSTED") {
        if (debitToRestore > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: payment.storeId,
            customerId: payment.customerId,
            createdById: userId,
            entryType: "PAYMENT_REVERSAL",
            sourceType: "CUSTOMER_PAYMENT",
            sourceId: payment.id,
            referenceNumber: payment.receiptNumber,
            idempotencyKey: `PAY-REV-${payment.id}`,
            paymentMethod: payment.paymentMethod,
            description: `Reversal of Payment Receipt ${payment.receiptNumber}: ${cleanReason}`,
            debit: debitToRestore,
            credit: 0,
            effectiveDate: new Date(),
          });
        }

        if (advanceAmount > 0) {
          await tx.customer.update({
            where: { id: payment.customerId },
            data: { advanceBalance: { decrement: advanceAmount } },
          });

          await postLedgerEntryTx(tx, {
            companyId,
            storeId: payment.storeId,
            customerId: payment.customerId,
            createdById: userId,
            entryType: "PAYMENT_REVERSAL",
            sourceType: "CUSTOMER_PAYMENT",
            sourceId: payment.id,
            referenceNumber: payment.receiptNumber,
            idempotencyKey: `PAY-REV-ADV-${payment.id}`,
            paymentMethod: payment.paymentMethod,
            description: `Reversal of Advance from Receipt ${payment.receiptNumber}: ${cleanReason}`,
            debit: 0,
            credit: 0,
            advanceDelta: -advanceAmount,
            effectiveDate: new Date(),
          });
        }
      }

      const updated = await tx.customerPayment.update({
        where: { id: payment.id },
        data: {
          status: "REVERSED",
          reversedAt: new Date(),
          reversedById: userId,
          reversalReason: cleanReason,
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "CUSTOMER_PAYMENT_REVERSED",
          entityType: "CUSTOMER_PAYMENT",
          entityId: payment.id,
          newValues: JSON.stringify({ receiptNumber: payment.receiptNumber, reason: cleanReason, debitToRestore, advanceAmount }),
        },
      });

      return updated;
    });
  }

  /**
   * Clears or bounces a pending cheque payment.
   */
  async updateChequeStatus(
    companyId: string,
    userId: string,
    paymentId: string,
    nextStatus: "CLEARED" | "BOUNCED",
    reason?: string
  ) {
    const payment = await prisma.customerPayment.findFirst({
      where: { id: paymentId, companyId },
    });
    if (!payment) throw new NotFoundError("Payment record not found.");
    if (payment.paymentMethod !== "CHEQUE") {
      throw new BadRequestError("Cheque status updates are only valid for cheque payments.");
    }

    if (nextStatus === "BOUNCED") {
      if (payment.status === "POSTED") {
        await this.reversePayment(companyId, userId, paymentId, reason || "Cheque bounced");
      }
      return await prisma.customerPayment.update({
        where: { id: paymentId },
        data: { status: "BOUNCED", chequeStatus: "BOUNCED", reversalReason: reason || "Cheque bounced" },
      });
    }

    // CLEARED from PENDING -> settle via FIFO allocation inside transaction
    if (payment.status !== "PENDING") {
      throw new BadRequestError("Only pending cheques can be marked cleared.");
    }

    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: payment.customerId, companyId } });
      if (!customer) throw new NotFoundError("Customer not found.");

      const amount = roundMoney(Number(payment.amount));
      const previousBalance = roundMoney(Number(customer.currentBalance || 0));

      const openSales = await tx.sale.findMany({
        where: { companyId, customerId: customer.id, status: { notIn: ["CANCELLED", "VOIDED"] }, dueAmount: { gt: 0 } },
        orderBy: [{ saleDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      });

      let remaining = amount;
      let allocatedTotal = 0;
      const invoiceRefs: string[] = [];

      for (const sale of openSales) {
        if (remaining <= 0) break;
        const saleDue = roundMoney(Number(sale.dueAmount || 0));
        if (saleDue <= 0) continue;
        const take = roundMoney(Math.min(remaining, saleDue));
        await tx.customerPaymentAllocation.create({
          data: { companyId, customerPaymentId: payment.id, saleId: sale.id, amount: take, status: "ACTIVE" },
        });
        const newPaid = roundMoney(addMoney(Number(sale.paidAmount || 0), take));
        const newDue = roundMoney(Math.max(0, subMoney(Number(sale.totalAmount || 0), newPaid)));
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            paidAmount: newPaid,
            dueAmount: newDue,
            paymentStatus: deriveInvoicePaymentStatus(Number(sale.totalAmount || 0), newPaid),
          },
        });
        allocatedTotal = addMoney(allocatedTotal, take);
        remaining = roundMoney(subMoney(remaining, take));
        invoiceRefs.push(sale.invoiceNumber);
      }

      const nonInvoiceReceivable = roundMoney(Math.max(0, subMoney(previousBalance, allocatedTotal)));
      const generalCredit = roundMoney(Math.min(remaining, nonInvoiceReceivable));
      const receivableCreditTotal = roundMoney(addMoney(allocatedTotal, generalCredit));
      const excessAdvance = roundMoney(Math.max(0, subMoney(amount, receivableCreditTotal)));
      const newBalance = roundMoney(Math.max(0, subMoney(previousBalance, receivableCreditTotal)));

      if (receivableCreditTotal > 0) {
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: payment.storeId,
          customerId: customer.id,
          createdById: userId,
          entryType: "PAYMENT_RECEIPT",
          sourceType: "CUSTOMER_PAYMENT",
          sourceId: payment.id,
          referenceNumber: payment.receiptNumber,
          idempotencyKey: `PAY-CLEAR-${payment.id}`,
          paymentMethod: "CHEQUE",
          description: `Cheque Cleared ${payment.receiptNumber}${invoiceRefs.length ? ` (${invoiceRefs.join(", ")})` : ""}`,
          debit: 0,
          credit: receivableCreditTotal,
          effectiveDate: new Date(),
        });
      }

      if (excessAdvance > 0) {
        await tx.customer.update({
          where: { id: customer.id },
          data: { advanceBalance: { increment: excessAdvance } },
        });
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: payment.storeId,
          customerId: customer.id,
          createdById: userId,
          entryType: "ADVANCE_DEPOSIT",
          sourceType: "CUSTOMER_PAYMENT",
          sourceId: payment.id,
          referenceNumber: payment.receiptNumber,
          idempotencyKey: `PAY-CLEAR-ADV-${payment.id}`,
          paymentMethod: "CHEQUE",
          description: `Customer Advance from Cleared Cheque ${payment.receiptNumber}`,
          debit: 0,
          credit: 0,
          advanceDelta: excessAdvance,
          effectiveDate: new Date(),
        });
      }

      return await tx.customerPayment.update({
        where: { id: payment.id },
        data: {
          status: "POSTED",
          chequeStatus: "CLEARED",
          allocatedAmount: allocatedTotal,
          advanceAmount: excessAdvance,
          previousBalance,
          newBalance,
        },
      });
    });
  }

  /**
   * Refunds available customer advance (money paid out, requires authorization).
   */
  async refundAdvance(
    companyId: string,
    userId: string,
    defaultStoreId: string | null,
    customerId: string,
    input: AdvanceRefundInput
  ) {
    const amount = roundMoney(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Refund amount must be greater than zero.");
    }
    const cleanReason = String(input.reason || "").trim();
    if (!cleanReason) {
      throw new BadRequestError("A reason is required for advance refunds.");
    }
    const method = String(input.paymentMethod || "CASH").trim().toUpperCase();
    if (!ALLOWED_PAYMENT_METHODS.has(method)) {
      throw new BadRequestError("Unsupported refund payment method.");
    }

    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: customerId, companyId } });
      if (!customer) throw new NotFoundError("Customer not found.");

      const totalAdvance = roundMoney(Number(customer.advanceBalance || 0));
      const committedOrderAdvance = await getCommittedOrderAdvanceTx(tx, companyId, customer.id);
      const available = roundMoney(Math.max(0, subMoney(totalAdvance, committedOrderAdvance)));
      if (amount > available) {
        throw new BadRequestError(
          committedOrderAdvance > 0
            ? `Refund amount (${amount}) exceeds freely available customer advance (${available}). Rs ${committedOrderAdvance} is committed to active Sales Orders.`
            : `Refund amount (${amount}) exceeds available customer advance (${available}).`
        );
      }

      await tx.customer.update({
        where: { id: customer.id },
        data: { advanceBalance: { decrement: amount } },
      });

      const refNo = input.referenceNumber?.trim() || makeSequenceNumber("ADV-REF");
      const entry = await postLedgerEntryTx(tx, {
        companyId,
        storeId: input.storeId ?? defaultStoreId ?? null,
        customerId: customer.id,
        createdById: userId,
        entryType: "ADVANCE_REFUND",
        sourceType: "ADVANCE_REFUND",
        sourceId: customer.id,
        referenceNumber: refNo,
        idempotencyKey: input.idempotencyKey || undefined,
        paymentMethod: method,
        description: `Advance Refund (${method}): ${cleanReason}`,
        debit: 0,
        credit: 0,
        advanceDelta: -amount,
        effectiveDate: input.effectiveDate ? new Date(input.effectiveDate) : new Date(),
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "CUSTOMER_ADVANCE_REFUNDED",
          entityType: "CUSTOMER",
          entityId: customer.id,
          newValues: JSON.stringify({ amount, method, reason: cleanReason, referenceNumber: refNo }),
        },
      });

      return {
        entry,
        remainingAdvance: roundMoney(subMoney(available, amount)),
      };
    });
  }

  /**
   * Posts an authorized Debit or Credit Adjustment to a customer's ledger.
   */
  async postLedgerAdjustment(
    companyId: string,
    userId: string,
    defaultStoreId: string | null,
    customerId: string,
    input: LedgerAdjustmentInput
  ) {
    const amount = roundMoney(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Adjustment amount must be greater than zero.");
    }
    const cleanReason = String(input.reason || "").trim();
    if (!cleanReason) {
      throw new BadRequestError("An adjustment reason is required.");
    }
    const adjType = String(input.type || "").toUpperCase();
    if (adjType !== "DEBIT" && adjType !== "CREDIT") {
      throw new BadRequestError("Adjustment type must be DEBIT or CREDIT.");
    }

    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: customerId, companyId } });
      if (!customer) throw new NotFoundError("Customer not found.");

      const refNo = input.referenceNumber?.trim() || makeSequenceNumber("ADJ");
      const entry = await postLedgerEntryTx(tx, {
        companyId,
        storeId: input.storeId ?? defaultStoreId ?? null,
        customerId: customer.id,
        createdById: userId,
        entryType: adjType === "DEBIT" ? "DEBIT_ADJUSTMENT" : "CREDIT_ADJUSTMENT",
        sourceType: "ADJUSTMENT",
        sourceId: customer.id,
        referenceNumber: refNo,
        idempotencyKey: input.idempotencyKey || undefined,
        description: `${adjType === "DEBIT" ? "Debit" : "Credit"} Adjustment: ${cleanReason}`,
        debit: adjType === "DEBIT" ? amount : 0,
        credit: adjType === "CREDIT" ? amount : 0,
        effectiveDate: input.effectiveDate ? new Date(input.effectiveDate) : new Date(),
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "CUSTOMER_LEDGER_ADJUSTMENT",
          entityType: "CUSTOMER",
          entityId: customer.id,
          newValues: JSON.stringify({ type: adjType, amount, reason: cleanReason, referenceNumber: refNo }),
        },
      });

      return entry;
    });
  }

  /**
   * Updates customer credit settings & optional opening balance.
   */
  async updateCreditSettings(
    companyId: string,
    userId: string,
    customerId: string,
    input: UpdateCreditSettingsInput,
    canManageOpeningBalance: boolean
  ) {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: customerId, companyId } });
      if (!customer) throw new NotFoundError("Customer not found.");

      const data: any = {};
      if (input.allowCredit !== undefined) data.allowCredit = Boolean(input.allowCredit);
      if (input.creditLimit !== undefined) {
        const cl = roundMoney(Number(input.creditLimit));
        if (!Number.isFinite(cl) || cl < 0) throw new BadRequestError("Credit limit cannot be negative.");
        data.creditLimit = cl;
      }
      if (input.paymentTerms !== undefined) data.paymentTerms = input.paymentTerms ? String(input.paymentTerms).trim() : null;
      if (input.defaultDueDays !== undefined) {
        const days = Math.floor(Number(input.defaultDueDays));
        if (!Number.isFinite(days) || days < 0 || days > 3650) {
          throw new BadRequestError("Default due days must be between 0 and 3650.");
        }
        data.defaultDueDays = days;
      }
      if (input.blockCreditIfOverdue !== undefined) data.blockCreditIfOverdue = Boolean(input.blockCreditIfOverdue);
      if (input.allowCreditOverride !== undefined) data.allowCreditOverride = Boolean(input.allowCreditOverride);
      if (input.defaultAllocationMethod !== undefined) {
        const m = String(input.defaultAllocationMethod).toUpperCase();
        if (m !== "FIFO" && m !== "MANUAL") throw new BadRequestError("Default allocation method must be FIFO or MANUAL.");
        data.defaultAllocationMethod = m;
      }
      if (input.creditAccountStatus !== undefined) {
        const st = String(input.creditAccountStatus).toUpperCase();
        if (!["ACTIVE", "ON_HOLD", "BLOCKED"].includes(st)) {
          throw new BadRequestError("Account status must be ACTIVE, ON_HOLD, or BLOCKED.");
        }
        data.creditAccountStatus = st;
      }
      if (input.creditNotes !== undefined) data.creditNotes = input.creditNotes ? String(input.creditNotes).trim() : null;

      // Opening balance change requires explicit permission & posts an OPENING_BALANCE ledger entry
      if (input.openingBalance !== undefined) {
        const newOb = roundMoney(Number(input.openingBalance));
        const prevOb = roundMoney(Number(customer.openingBalance || 0));
        if (newOb !== prevOb) {
          if (!canManageOpeningBalance) {
            throw new ForbiddenError("You do not have permission to manage customer opening balances.");
          }
          if (!Number.isFinite(newOb) || newOb < 0) {
            throw new BadRequestError("Opening balance cannot be negative.");
          }
          data.openingBalance = newOb;
          const diff = roundMoney(subMoney(newOb, prevOb));
          await postLedgerEntryTx(tx, {
            companyId,
            customerId: customer.id,
            createdById: userId,
            entryType: "OPENING_BALANCE",
            sourceType: "CUSTOMER",
            sourceId: customer.id,
            referenceNumber: `OB-${customer.id.slice(0, 8).toUpperCase()}`,
            description: prevOb === 0 ? "Customer Opening Balance" : `Opening Balance updated from ${prevOb} to ${newOb}`,
            debit: diff > 0 ? diff : 0,
            credit: diff < 0 ? Math.abs(diff) : 0,
            effectiveDate: customer.createdAt,
          });
        }
      }

      const updated = await tx.customer.update({
        where: { id: customer.id },
        data,
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: "CUSTOMER_CREDIT_SETTINGS_UPDATED",
          entityType: "CUSTOMER",
          entityId: customer.id,
          newValues: JSON.stringify(data),
        },
      });

      return updated;
    });
  }

  /**
   * Generates all 9 Receivables & Aging reports respecting reporting dates and valid due dates.
   */
  async getReceivablesReport(
    companyId: string,
    reportType: string,
    filters: { asOfDate?: string; startDate?: string; endDate?: string; customerId?: string }
  ) {
    const type = String(reportType || "OUTSTANDING").toUpperCase();
    const asOf = filters.asOfDate ? new Date(filters.asOfDate) : new Date();
    const refDate = Number.isNaN(asOf.getTime()) ? new Date() : asOf;

    if (type === "AGING") {
      const sales = await prisma.sale.findMany({
        where: {
          companyId,
          customerId: filters.customerId || { not: null },
          status: { notIn: ["CANCELLED", "VOIDED"] },
          dueAmount: { gt: 0 },
          saleDate: { lte: refDate },
        },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
        },
        orderBy: { createdAt: "asc" },
      });

      const buckets = {
        notDue: 0,
        days1To30: 0,
        days31To60: 0,
        days61To90: 0,
        over90Days: 0,
        total: 0,
      };

      const rows = sales.map((s) => {
        const due = roundMoney(Number(s.dueAmount || 0));
        const days = computeDaysOverdue(s.dueDate, due, refDate);
        let bucket: string = "NOT_DUE";
        if (days === 0) {
          bucket = "NOT_DUE";
          buckets.notDue = addMoney(buckets.notDue, due);
        } else if (days <= 30) {
          bucket = "DAYS_1_30";
          buckets.days1To30 = addMoney(buckets.days1To30, due);
        } else if (days <= 60) {
          bucket = "DAYS_31_60";
          buckets.days31To60 = addMoney(buckets.days31To60, due);
        } else if (days <= 90) {
          bucket = "DAYS_61_90";
          buckets.days61To90 = addMoney(buckets.days61To90, due);
        } else {
          bucket = "DAYS_90_PLUS";
          buckets.over90Days = addMoney(buckets.over90Days, due);
        }
        buckets.total = addMoney(buckets.total, due);

        return {
          saleId: s.id,
          invoiceNumber: s.invoiceNumber,
          customerId: s.customerId,
          customerName: s.customer?.name || "",
          customerPhone: s.customer?.phone || "",
          invoiceDate: s.createdAt.toISOString(),
          dueDate: s.dueDate ? s.dueDate.toISOString() : null,
          totalAmount: roundMoney(Number(s.totalAmount)),
          paidAmount: roundMoney(Number(s.paidAmount)),
          dueAmount: due,
          daysOverdue: days,
          bucket,
        };
      });

      return { reportType: "AGING", asOfDate: refDate.toISOString(), buckets, rows };
    }

    if (type === "COLLECTION") {
      const range = resolveDateRange("CUSTOM", filters.startDate, filters.endDate);
      const payments = await prisma.customerPayment.findMany({
        where: {
          companyId,
          status: "POSTED",
          ...(filters.customerId ? { customerId: filters.customerId } : {}),
          ...(range.start || range.end
            ? { paymentDate: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lte: range.end } : {}) } }
            : {}),
        },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          receivedBy: { select: { id: true, name: true } },
        },
        orderBy: { paymentDate: "desc" },
      });

      const totalCollected = payments.reduce((sum, p) => addMoney(sum, Number(p.amount)), 0);
      const totalAllocated = payments.reduce((sum, p) => addMoney(sum, Number(p.allocatedAmount)), 0);
      const totalAdvances = payments.reduce((sum, p) => addMoney(sum, Number(p.advanceAmount)), 0);

      return {
        reportType: "COLLECTION",
        summary: {
          count: payments.length,
          totalCollected: roundMoney(totalCollected),
          totalAllocated: roundMoney(totalAllocated),
          totalAdvances: roundMoney(totalAdvances),
        },
        rows: payments.map((p) => ({
          id: p.id,
          receiptNumber: p.receiptNumber,
          paymentDate: p.paymentDate.toISOString(),
          customerName: p.customer?.name || "",
          paymentMethod: p.paymentMethod,
          referenceNumber: p.referenceNumber || "",
          amount: roundMoney(Number(p.amount)),
          allocatedAmount: roundMoney(Number(p.allocatedAmount)),
          advanceAmount: roundMoney(Number(p.advanceAmount)),
          receivedBy: p.receivedBy?.name || "",
        })),
      };
    }

    if (type === "RECONCILIATION") {
      const customers = await prisma.customer.findMany({
        where: { companyId, ...(filters.customerId ? { id: filters.customerId } : {}) },
        include: {
          sales: {
            where: { status: { notIn: ["CANCELLED", "VOIDED"] } },
            select: { dueAmount: true },
          },
          ledgerEntries: {
            select: { debit: true, credit: true },
          },
        },
      });

      const rows = customers.map((c) => {
        const cachedBalance = roundMoney(Number(c.currentBalance || 0));
        const invoiceDueSum = roundMoney(c.sales.reduce((sum, s) => addMoney(sum, Number(s.dueAmount || 0)), 0));
        const ledgerDebit = c.ledgerEntries.reduce((sum, e) => addMoney(sum, Number(e.debit || 0)), 0);
        const ledgerCredit = c.ledgerEntries.reduce((sum, e) => addMoney(sum, Number(e.credit || 0)), 0);
        const ledgerBalance = roundMoney(Math.max(0, subMoney(ledgerDebit, ledgerCredit)));
        const variance = roundMoney(subMoney(cachedBalance, ledgerBalance));
        return {
          customerId: c.id,
          customerName: c.name,
          cachedBalance,
          ledgerBalance,
          invoiceDueSum,
          advanceBalance: roundMoney(Number(c.advanceBalance || 0)),
          variance,
          isReconciled: Math.abs(variance) < 0.01,
        };
      });

      return {
        reportType: "RECONCILIATION",
        summary: {
          totalCustomers: rows.length,
          reconciledCount: rows.filter((r) => r.isReconciled).length,
          discrepancyCount: rows.filter((r) => !r.isReconciled).length,
        },
        rows,
      };
    }

    // OUTSTANDING, OVERDUE, ADVANCE, CREDIT_LIMIT
    const dash = await this.getDashboardSummary(companyId, {
      onlyWithDue: type === "OUTSTANDING",
      onlyOverdue: type === "OVERDUE",
      onlyOverLimit: type === "CREDIT_LIMIT",
      limit: 500,
    });

    const rows = type === "ADVANCE" ? dash.items.filter((r) => r.advanceBalance > 0) : dash.items;

    return {
      reportType: type,
      asOfDate: refDate.toISOString(),
      summary: dash.kpis,
      rows,
    };
  }

  /**
   * Idempotent historical ledger backfill with dry-run & reconciliation reporting.
   * Never invents missing payment data, never recreates stock movements, and never modifies historical revenue.
   */
  async backfillHistoricalLedger(companyId: string, options: { dryRun: boolean; userId?: string }) {
    const customers = await prisma.customer.findMany({
      where: { companyId },
      include: {
        sales: {
          where: { status: { notIn: ["CANCELLED", "VOIDED"] } },
          include: {
            payments: true,
            paymentAllocations: { where: { status: "ACTIVE" } },
            returns: { where: { status: "COMPLETED" } },
          },
          orderBy: { createdAt: "asc" },
        },
        ledgerEntries: {
          select: { idempotencyKey: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    let plannedEntries = 0;
    let createdEntries = 0;
    let skippedExisting = 0;
    const warnings: Array<{ customerId: string; customerName: string; issue: string }> = [];
    const customerReports: Array<{
      customerId: string;
      customerName: string;
      salesCount: number;
      plannedNewEntries: number;
      computedBalance: number;
      existingCachedBalance: number;
    }> = [];

    for (const c of customers) {
      const existingKeys = new Set(c.ledgerEntries.map((e) => e.idempotencyKey).filter(Boolean));
      const toCreate: Array<Parameters<typeof postLedgerEntryTx>[1]> = [];
      let computedBalance = 0;

      const ob = roundMoney(Number(c.openingBalance || 0));
      if (ob > 0) {
        const key = `BACKFILL-OB-${c.id}`;
        computedBalance = addMoney(computedBalance, ob);
        if (existingKeys.has(key)) {
          skippedExisting++;
        } else {
          toCreate.push({
            companyId,
            customerId: c.id,
            createdById: options.userId || null,
            entryType: "OPENING_BALANCE",
            sourceType: "CUSTOMER",
            sourceId: c.id,
            referenceNumber: `OB-${c.id.slice(0, 8).toUpperCase()}`,
            idempotencyKey: key,
            description: "Historical Opening Balance",
            debit: ob,
            credit: 0,
            effectiveDate: c.createdAt,
          });
        }
      }

      for (const s of c.sales) {
        const total = roundMoney(Number(s.totalAmount || 0));
        const paid = roundMoney(Number(s.paidAmount || 0));
        const due = roundMoney(Number(s.dueAmount || 0));

        // Determine checkout-time payment without double-counting installment allocations
        const allocatedFromReceipts = roundMoney(
          ((s as any).paymentAllocations || []).reduce((sum: number, a: any) => addMoney(sum, Number(a.amount || 0)), 0)
        );
        const paymentsSum = roundMoney((s.payments || []).reduce((sum, p) => addMoney(sum, Number(p.amount || 0)), 0));
        const checkoutPaid = paymentsSum > 0
          ? roundMoney(Math.min(total, paymentsSum))
          : roundMoney(Math.max(0, subMoney(paid, allocatedFromReceipts)));

        if (checkoutPaid > 0 && paymentsSum === 0) {
          warnings.push({
            customerId: c.id,
            customerName: c.name,
            issue: `Invoice ${s.invoiceNumber} has checkout paidAmount=${checkoutPaid} without Payment rows; using sale.paidAmount minus receipt allocations.`,
          });
        }
        if (Math.abs(roundMoney(subMoney(total, paid)) - due) > 0.05) {
          warnings.push({
            customerId: c.id,
            customerName: c.name,
            issue: `Invoice ${s.invoiceNumber} has mismatch: total(${total}) - paid(${paid}) != due(${due}). Requires review.`,
          });
        }

        const invKey = `SALE-INV-${s.id}`;
        computedBalance = addMoney(computedBalance, total);
        if (existingKeys.has(invKey)) {
          skippedExisting++;
        } else {
          toCreate.push({
            companyId,
            storeId: s.storeId,
            customerId: c.id,
            createdById: s.cashierId,
            entryType: "SALE_INVOICE",
            sourceType: "SALE",
            sourceId: s.id,
            referenceNumber: s.invoiceNumber,
            idempotencyKey: invKey,
            description: `Sales Invoice ${s.invoiceNumber}`,
            debit: total,
            credit: 0,
            effectiveDate: s.createdAt,
          });
        }

        if (checkoutPaid > 0) {
          const payKey = `SALE-PAY-${s.id}`;
          computedBalance = roundMoney(Math.max(0, subMoney(computedBalance, checkoutPaid)));
          if (existingKeys.has(payKey)) {
            skippedExisting++;
          } else {
            const method = s.payments?.[0]?.method || "CASH";
            toCreate.push({
              companyId,
              storeId: s.storeId,
              customerId: c.id,
              createdById: s.cashierId,
              entryType: "CHECKOUT_PAYMENT",
              sourceType: "SALE",
              sourceId: s.id,
              referenceNumber: s.invoiceNumber,
              idempotencyKey: payKey,
              paymentMethod: method,
              description: `Payment against Invoice ${s.invoiceNumber} (${method})`,
              debit: 0,
              credit: checkoutPaid,
              effectiveDate: new Date(s.createdAt.getTime() + 1000),
            });
          }
        }

        for (const r of s.returns || []) {
          const retAmt = roundMoney(Number(r.refundAmount || 0));
          if (retAmt <= 0) continue;
          const retKey = `SALE-RET-${r.id}`;
          if (existingKeys.has(retKey)) {
            skippedExisting++;
          } else {
            toCreate.push({
              companyId,
              storeId: r.storeId,
              customerId: c.id,
              createdById: options.userId || null,
              entryType: "SALES_RETURN_CREDIT",
              sourceType: "SALES_RETURN",
              sourceId: r.id,
              referenceNumber: r.returnNumber,
              idempotencyKey: retKey,
              paymentMethod: r.refundMethod,
              description: `Sales Return ${r.returnNumber} against ${s.invoiceNumber}`,
              debit: 0,
              credit: r.refundMethod === "STORE_CREDIT" ? retAmt : 0,
              effectiveDate: r.createdAt,
            });
          }
        }
      }

      plannedEntries += toCreate.length;
      customerReports.push({
        customerId: c.id,
        customerName: c.name,
        salesCount: c.sales.length,
        plannedNewEntries: toCreate.length,
        computedBalance: roundMoney(computedBalance),
        existingCachedBalance: roundMoney(Number(c.currentBalance || 0)),
      });

      if (!options.dryRun && toCreate.length > 0) {
        await prisma.$transaction(async (tx) => {
          for (const entry of toCreate) {
            await postLedgerEntryTx(tx, entry);
            createdEntries++;
          }
          await recalculateCustomerLedgerBalances(tx, companyId, c.id);
        });
      }
    }

    return {
      dryRun: options.dryRun,
      customersInspected: customers.length,
      plannedEntries,
      createdEntries,
      skippedExisting,
      warnings,
      customerReports,
    };
  }
}

export const customerCreditService = new CustomerCreditService();
