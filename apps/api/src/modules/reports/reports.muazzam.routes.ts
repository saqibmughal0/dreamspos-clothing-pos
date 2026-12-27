import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { requireRoles } from "../../middleware/auth";
import { AppError } from "../../utils/errors";
import { resolveReadOnlyStoreScope, hasMultiBranchReadAccess } from "../../utils/branchScope";
import { storeInvoiceSettingsService } from "../settings/storeInvoiceSettings.service";
import { settingsService } from "../settings/settings.service";

export const reportsMuazzamRouter = Router();

const reportFinancialRoles = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
  UserRole.SUPERVISOR,
];
const reportCashierAllowedRoles = [
  ...reportFinancialRoles,
  UserRole.CASHIER,
];
const reportInventoryAllowedRoles = [
  ...reportCashierAllowedRoles,
  UserRole.INVENTORY,
];

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function getPakistanTodayStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function toPakistanDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function resolveReportDateBounds(query: any): {
  start?: Date;
  end?: Date;
  period: string;
  startDateStr: string;
  endDateStr: string;
} {
  const period = String(query?.period || "ALL").trim().toUpperCase();
  const rawStart = query?.startDate ? String(query.startDate).trim() : "";
  const rawEnd = query?.endDate ? String(query.endDate).trim() : "";

  if (period === "DAILY") {
    const today = getPakistanTodayStr();
    return {
      period,
      startDateStr: today,
      endDateStr: today,
      start: new Date(`${today}T00:00:00.000+05:00`),
      end: new Date(`${today}T23:59:59.999+05:00`),
    };
  }

  if (period === "WEEKLY") {
    const today = getPakistanTodayStr();
    const end = new Date(`${today}T23:59:59.999+05:00`);
    const startMs = end.getTime() - 6 * 24 * 60 * 60 * 1000;
    const startStr = toPakistanDateKey(new Date(startMs));
    return {
      period,
      startDateStr: startStr,
      endDateStr: today,
      start: new Date(`${startStr}T00:00:00.000+05:00`),
      end,
    };
  }

  if (period === "MONTHLY") {
    const today = getPakistanTodayStr();
    const monthStart = `${today.slice(0, 7)}-01`;
    return {
      period,
      startDateStr: monthStart,
      endDateStr: today,
      start: new Date(`${monthStart}T00:00:00.000+05:00`),
      end: new Date(`${today}T23:59:59.999+05:00`),
    };
  }

  let start: Date | undefined;
  let end: Date | undefined;
  if (rawStart) {
    start = DATE_ONLY_RE.test(rawStart)
      ? new Date(`${rawStart}T00:00:00.000+05:00`)
      : new Date(rawStart);
    if (Number.isNaN(start.getTime())) throw new AppError(400, "Invalid From Date.");
  }
  if (rawEnd) {
    end = DATE_ONLY_RE.test(rawEnd)
      ? new Date(`${rawEnd}T23:59:59.999+05:00`)
      : new Date(rawEnd);
    if (Number.isNaN(end.getTime())) throw new AppError(400, "Invalid To Date.");
  }
  if (start && end && start.getTime() > end.getTime()) {
    throw new AppError(400, "From Date cannot be later than To Date.");
  }

  return {
    period: start || end ? "CUSTOM" : "ALL",
    startDateStr: rawStart,
    endDateStr: rawEnd,
    start,
    end,
  };
}

async function resolveReportBranding(companyId: string, storeId?: string) {
  const companySettings = await settingsService.getSettings(companyId).catch(() => null);
  if (storeId) {
    try {
      const snap = await storeInvoiceSettingsService.resolveSaleInvoiceSnapshot(
        prisma,
        companyId,
        storeId
      );
      return {
        scope: "STORE",
        companyName: companySettings?.shopName || companySettings?.brandName || "M. Bilal Collection",
        storeName: snap.invoiceSettings.storeName,
        address: snap.invoiceSettings.storeAddress,
        phone: snap.invoiceSettings.phone,
        whatsapp: snap.invoiceSettings.whatsapp,
        email: snap.invoiceSettings.email || companySettings?.email || "",
        website: snap.invoiceSettings.website || companySettings?.website || "",
        logo: snap.invoiceSettings.logo || companySettings?.logo || "",
      };
    } catch {
      // fallback to company
    }
  }
  return {
    scope: "CONSOLIDATED",
    companyName: companySettings?.shopName || companySettings?.brandName || "M. Bilal Collection",
    storeName: "All Stores (Consolidated)",
    address: companySettings?.address || "",
    phone: companySettings?.phone || "",
    whatsapp: (companySettings as any)?.whatsapp || "",
    email: companySettings?.email || "",
    website: companySettings?.website || "",
    logo: companySettings?.logo || "",
  };
}

function canViewSensitiveFinancials(role: UserRole): boolean {
  return role !== UserRole.CASHIER && role !== UserRole.INVENTORY;
}

// ============================================================================
// PHASE 4: UPGRADED SALES REPORT (GET /api/reports/sales-detailed)
// ============================================================================
reportsMuazzamRouter.get(
  "/sales-detailed",
  requireRoles(reportCashierAllowedRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const showFinancials = canViewSensitiveFinancials(role);
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view sales reports for another store/branch."
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const customerId = req.query.customerId ? String(req.query.customerId).trim() : "";
      const cashierId = req.query.cashierId ? String(req.query.cashierId).trim() : "";
      const productId = req.query.productId ? String(req.query.productId).trim() : "";
      const articleCode = req.query.articleCode ? String(req.query.articleCode).trim().toLowerCase() : "";
      const paymentStatus = req.query.paymentStatus ? String(req.query.paymentStatus).trim().toUpperCase() : "";
      const paymentMethod = req.query.paymentMethod ? String(req.query.paymentMethod).trim().toUpperCase() : "";
      const registerId = req.query.registerId ? String(req.query.registerId).trim() : "";

      const where: any = {
        companyId,
        status: { notIn: ["VOIDED", "CANCELLED"] },
        ...(storeId ? { storeId } : {}),
        ...(start || end ? { saleDate: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
        ...(customerId ? { customerId: customerId === "WALK_IN" ? null : customerId } : {}),
        ...(cashierId ? { cashierId } : {}),
        ...(paymentStatus ? { paymentStatus } : {}),
        ...(registerId ? { registerSession: { registerId } } : {}),
        ...(paymentMethod ? { payments: { some: { method: paymentMethod } } } : {}),
        ...(productId ? { items: { some: { productId } } } : {}),
      };

      const [sales, stores, customers, cashiers, products, registers, reportBranding] = await Promise.all([
        prisma.sale.findMany({
          where,
          orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
          include: {
            store: { select: { id: true, name: true } },
            customer: { select: { id: true, name: true, phone: true } },
            cashier: { select: { id: true, name: true, email: true } },
            registerSession: { include: { register: { select: { id: true, name: true, terminalId: true } } } },
            items: {
              include: {
                product: { select: { id: true, name: true, sku: true, articleCode: true, costPrice: true } },
                variant: { select: { id: true, costPrice: true } },
              },
            },
            payments: true,
            returns: {
              where: { status: { notIn: ["CANCELLED", "REVERSED"] } },
              include: { items: true },
            },
          },
        }),
        prisma.store.findMany({
          where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.customer.findMany({
          where: { companyId },
          select: { id: true, name: true, phone: true },
          orderBy: { name: "asc" },
        }),
        prisma.user.findMany({
          where: { companyId, isActive: true },
          select: { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        }),
        prisma.product.findMany({
          where: { companyId, isActive: true },
          select: { id: true, name: true, sku: true, articleCode: true },
          orderBy: { name: "asc" },
        }),
        prisma.cashRegister.findMany({
          where: { store: { companyId, ...(storeId ? { id: storeId } : {}) } },
          select: { id: true, name: true, terminalId: true, storeId: true },
          orderBy: { name: "asc" },
        }),
        resolveReportBranding(companyId, storeId),
      ]);

      const filteredSales = articleCode
        ? sales.filter((s) =>
            s.items.some((it) =>
              (it.product?.articleCode || it.product?.sku || "").toLowerCase().includes(articleCode)
            )
          )
        : sales;

      let totalQuantitySold = 0;
      let grossSales = 0;
      let productDiscount = 0;
      let customerDiscount = 0;
      let overallDiscount = 0;
      let salesTax = 0;
      let salesReturns = 0;
      let receivedAmount = 0;
      let outstandingAmount = 0;
      let cogs = 0;

      const trendMap = new Map<string, { date: string; invoices: number; netSales: number; grossSales: number; received: number }>();
      const storeMap = new Map<string, { storeId: string; storeName: string; invoices: number; qty: number; grossSales: number; totalDiscount: number; returns: number; netSales: number; received: number; outstanding: number }>();

      const rows = filteredSales.map((s) => {
        const saleQty = s.items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
        const saleGross = round2(s.items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0));
        const saleProdDisc = round2(s.items.reduce((sum, it) => sum + Number(it.discountAmount || 0), 0));
        const orderDisc = round2(Number(s.discountAmount || 0));
        const isCustDisc = Number(s.customerDiscountPercent || 0) > 0;
        const saleCustDisc = isCustDisc ? orderDisc : 0;
        const saleOverallDisc = isCustDisc ? 0 : orderDisc;
        const saleTotalDisc = round2(saleProdDisc + saleCustDisc + saleOverallDisc);
        const saleTax = round2(Number(s.taxAmount || 0));
        const saleReturnAmt = round2(s.returns.reduce((sum, r) => sum + Number(r.refundAmount || 0), 0));
        const saleNet = round2(saleGross - saleTotalDisc - saleReturnAmt);
        const saleReceived = round2(Number(s.paidAmount || 0));
        const saleOutstanding = round2(Number(s.dueAmount || 0));

        // Returned qty per saleItemId for accurate net COGS
        const retQtyMap = new Map<string, number>();
        for (const r of s.returns) {
          for (const ri of r.items) {
            retQtyMap.set(ri.saleItemId, (retQtyMap.get(ri.saleItemId) || 0) + Number(ri.quantity || 0));
          }
        }
        const saleCogs = round2(
          s.items.reduce((sum, it) => {
            const netQty = Math.max(0, Number(it.quantity || 0) - (retQtyMap.get(it.id) || 0));
            const unitCost = Number(it.variant?.costPrice ?? it.product?.costPrice ?? 0);
            return sum + netQty * unitCost;
          }, 0)
        );

        totalQuantitySold += saleQty;
        grossSales = round2(grossSales + saleGross);
        productDiscount = round2(productDiscount + saleProdDisc);
        customerDiscount = round2(customerDiscount + saleCustDisc);
        overallDiscount = round2(overallDiscount + saleOverallDisc);
        salesTax = round2(salesTax + saleTax);
        salesReturns = round2(salesReturns + saleReturnAmt);
        receivedAmount = round2(receivedAmount + saleReceived);
        outstandingAmount = round2(outstandingAmount + saleOutstanding);
        cogs = round2(cogs + saleCogs);

        const dateKey = toPakistanDateKey(s.saleDate || s.createdAt);
        const tEntry = trendMap.get(dateKey) || { date: dateKey, invoices: 0, netSales: 0, grossSales: 0, received: 0 };
        tEntry.invoices += 1;
        tEntry.netSales = round2(tEntry.netSales + saleNet);
        tEntry.grossSales = round2(tEntry.grossSales + saleGross);
        tEntry.received = round2(tEntry.received + saleReceived);
        trendMap.set(dateKey, tEntry);

        const stId = s.storeId || "unknown";
        const stName = s.store?.name || "Unknown Store";
        const stEntry = storeMap.get(stId) || {
          storeId: stId,
          storeName: stName,
          invoices: 0,
          qty: 0,
          grossSales: 0,
          totalDiscount: 0,
          returns: 0,
          netSales: 0,
          received: 0,
          outstanding: 0,
        };
        stEntry.invoices += 1;
        stEntry.qty += saleQty;
        stEntry.grossSales = round2(stEntry.grossSales + saleGross);
        stEntry.totalDiscount = round2(stEntry.totalDiscount + saleTotalDisc);
        stEntry.returns = round2(stEntry.returns + saleReturnAmt);
        stEntry.netSales = round2(stEntry.netSales + saleNet);
        stEntry.received = round2(stEntry.received + saleReceived);
        stEntry.outstanding = round2(stEntry.outstanding + saleOutstanding);
        storeMap.set(stId, stEntry);

        return {
          id: s.id,
          invoiceNumber: s.invoiceNumber,
          saleDate: (s.saleDate || s.createdAt).toISOString(),
          dateTime: (s.saleDate || s.createdAt).toISOString(),
          createdAt: s.createdAt.toISOString(),
          storeId: stId,
          storeName: stName,
          customerName: s.customer?.name || "Walk-in Customer",
          cashierName: s.cashier?.name || s.cashier?.email || "—",
          totalQuantity: saleQty,
          grossAmount: saleGross,
          discount: saleTotalDisc,
          tax: saleTax,
          returnAmount: saleReturnAmt,
          netAmount: saleNet,
          receivedAmount: saleReceived,
          outstandingAmount: saleOutstanding,
          paymentStatus: s.paymentStatus,
        };
      });

      const totalDiscount = round2(productDiscount + customerDiscount + overallDiscount);
      const netSales = round2(grossSales - totalDiscount - salesReturns);
      const grossProfit = round2(netSales - cogs);

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          showFinancials,
          summary: {
            totalInvoices: rows.length,
            totalQuantitySold,
            grossSales,
            productDiscount,
            customerDiscount,
            overallDiscount,
            totalDiscount,
            salesTax,
            salesReturns,
            netSales,
            receivedAmount,
            outstandingAmount,
            ...(showFinancials ? { cogs, grossProfit } : { cogs: null, grossProfit: null }),
          },
          rows,
          trend: Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
          storeComparison: Array.from(storeMap.values()).sort((a, b) => b.netSales - a.netSales),
          filterOptions: { stores, customers, cashiers, products, registers },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// PHASE 5: DEDICATED PAYMENT REPORT (GET /api/reports/payments)
// ============================================================================
reportsMuazzamRouter.get(
  "/payments",
  requireRoles(reportFinancialRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view payment reports for another store/branch."
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const customerId = req.query.customerId ? String(req.query.customerId).trim() : "";
      const cashierId = req.query.cashierId ? String(req.query.cashierId).trim() : "";
      const paymentMethodFilter = req.query.paymentMethod ? String(req.query.paymentMethod).trim().toUpperCase() : "";
      const paymentStatusFilter = req.query.paymentStatus ? String(req.query.paymentStatus).trim().toUpperCase() : "";
      const registerId = req.query.registerId ? String(req.query.registerId).trim() : "";

      const dateCondition = start || end ? { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } : undefined;

      const [salePayments, creditCollections, refunds, salesInPeriod, stores, customers, cashiers, registers, reportBranding] =
        await Promise.all([
          prisma.payment.findMany({
            where: {
              ...(dateCondition ? { createdAt: dateCondition } : {}),
              ...(paymentMethodFilter ? { method: paymentMethodFilter } : {}),
              sale: {
                companyId,
                status: { notIn: ["VOIDED", "CANCELLED"] },
                ...(storeId ? { storeId } : {}),
                ...(customerId ? { customerId: customerId === "WALK_IN" ? null : customerId } : {}),
                ...(cashierId ? { cashierId } : {}),
                ...(paymentStatusFilter ? { paymentStatus: paymentStatusFilter } : {}),
                ...(registerId ? { registerSession: { registerId } } : {}),
              },
            },
            include: {
              sale: {
                include: {
                  store: { select: { id: true, name: true } },
                  customer: { select: { id: true, name: true, phone: true } },
                  cashier: { select: { id: true, name: true, email: true } },
                  registerSession: { include: { register: { select: { id: true, name: true, terminalId: true } } } },
                },
              },
            },
            orderBy: { createdAt: "desc" },
          }),
          prisma.customerPayment.findMany({
            where: {
              companyId,
              status: { in: ["POSTED", "COMPLETED"] },
              ...(storeId ? { storeId } : {}),
              ...(dateCondition ? { paymentDate: dateCondition } : {}),
              ...(customerId && customerId !== "WALK_IN" ? { customerId } : {}),
              ...(cashierId ? { receivedById: cashierId } : {}),
              ...(paymentMethodFilter ? { paymentMethod: paymentMethodFilter } : {}),
            },
            include: {
              store: { select: { id: true, name: true } },
              customer: { select: { id: true, name: true, phone: true } },
              receivedBy: { select: { id: true, name: true, email: true } },
              allocations: { include: { sale: { select: { id: true, invoiceNumber: true, totalAmount: true, dueAmount: true, paymentStatus: true } } } },
            },
            orderBy: { paymentDate: "desc" },
          }),
          prisma.salesReturn.findMany({
            where: {
              companyId,
              status: { notIn: ["CANCELLED", "REVERSED"] },
              ...(storeId ? { storeId } : {}),
              ...(dateCondition ? { createdAt: dateCondition } : {}),
            },
            select: { refundAmount: true, refundMethod: true },
          }),
          prisma.sale.findMany({
            where: {
              companyId,
              status: { notIn: ["VOIDED", "CANCELLED"] },
              ...(storeId ? { storeId } : {}),
              ...(dateCondition ? { saleDate: dateCondition } : {}),
              ...(customerId ? { customerId: customerId === "WALK_IN" ? null : customerId } : {}),
            },
            select: { id: true, totalAmount: true, paidAmount: true, dueAmount: true, paymentStatus: true },
          }),
          prisma.store.findMany({
            where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          }),
          prisma.customer.findMany({ where: { companyId }, select: { id: true, name: true, phone: true }, orderBy: { name: "asc" } }),
          prisma.user.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
          prisma.cashRegister.findMany({
            where: { store: { companyId, ...(storeId ? { id: storeId } : {}) } },
            select: { id: true, name: true, terminalId: true, storeId: true },
            orderBy: { name: "asc" },
          }),
          resolveReportBranding(companyId, storeId),
        ]);

      const methodBreakdownMap = new Map<string, { method: string; count: number; amount: number }>();
      const addMethod = (methodRaw: string, amt: number) => {
        const m = String(methodRaw || "CASH").trim().toUpperCase();
        if (m === "CREDIT" || m === "PARTIAL" || m === "PARTIALLY_PAID") return;
        const cur = methodBreakdownMap.get(m) || { method: m, count: 0, amount: 0 };
        cur.count += 1;
        cur.amount = round2(cur.amount + amt);
        methodBreakdownMap.set(m, cur);
      };

      const rows: any[] = [];
      let totalPaymentsReceived = 0;

      for (const p of salePayments) {
        const amt = round2(Number(p.amount || 0));
        totalPaymentsReceived = round2(totalPaymentsReceived + amt);
        addMethod(p.method, amt);
        rows.push({
          id: `sp-${p.id}`,
          paymentReference: p.referenceNumber || `PAY-${p.id.slice(0, 8).toUpperCase()}`,
          invoiceNumber: p.sale?.invoiceNumber || "—",
          customerName: p.sale?.customer?.name || "Walk-in Customer",
          storeName: p.sale?.store?.name || "—",
          registerName: p.sale?.registerSession?.register?.name || "—",
          cashierName: p.sale?.cashier?.name || p.sale?.cashier?.email || "—",
          paymentDate: p.createdAt.toISOString(),
          paymentMethod: p.method,
          invoiceAmount: round2(Number(p.sale?.totalAmount || 0)),
          receivedAmount: amt,
          outstandingAmount: round2(Number(p.sale?.dueAmount || 0)),
          paymentStatus: p.sale?.paymentStatus || "PAID",
          sourceType: "SALE_PAYMENT",
        });
      }

      const cpSessionIds = Array.from(
        new Set(creditCollections.map((cp) => cp.registerSessionId).filter((id): id is string => Boolean(id)))
      );
      const cpSessionRegMap = new Map<string, { registerId: string; registerName: string }>();
      if (cpSessionIds.length > 0) {
        const sessions = await prisma.cashRegisterSession.findMany({
          where: { id: { in: cpSessionIds } },
          select: { id: true, registerId: true, register: { select: { name: true } } },
        });
        for (const sess of sessions) {
          cpSessionRegMap.set(sess.id, {
            registerId: sess.registerId,
            registerName: sess.register?.name || "—",
          });
        }
      }

      if (customerId !== "WALK_IN") {
        for (const cp of creditCollections) {
          const regInfo = cp.registerSessionId ? cpSessionRegMap.get(cp.registerSessionId) : undefined;
          if (registerId && regInfo?.registerId !== registerId) continue;

          const amt = round2(Number(cp.amount || 0));
          const linkedInvoices = (cp.allocations || [])
            .map((a) => a.sale?.invoiceNumber)
            .filter(Boolean)
            .join(", ");
          const linkedTotal = round2(
            (cp.allocations || []).reduce((s, a) => s + Number(a.sale?.totalAmount || 0), 0)
          );
          const linkedDue = round2(
            (cp.allocations || []).reduce((s, a) => s + Number(a.sale?.dueAmount || 0), 0)
          );
          const status = linkedDue > 0 ? "PARTIAL" : "PAID";
          if (paymentStatusFilter && status !== paymentStatusFilter) continue;

          totalPaymentsReceived = round2(totalPaymentsReceived + amt);
          addMethod(cp.paymentMethod, amt);
          rows.push({
            id: `cp-${cp.id}`,
            paymentReference: cp.receiptNumber,
            invoiceNumber: linkedInvoices || "Previous Credit Settlement",
            customerName: cp.customer?.name || "Customer",
            storeName: cp.store?.name || "—",
            registerName: regInfo?.registerName || "—",
            cashierName: cp.receivedBy?.name || cp.receivedBy?.email || "—",
            paymentDate: cp.paymentDate.toISOString(),
            paymentMethod: cp.paymentMethod,
            invoiceAmount: linkedTotal,
            receivedAmount: amt,
            outstandingAmount: linkedDue,
            paymentStatus: status,
            sourceType: "CREDIT_COLLECTION",
          });
        }
      }

      rows.sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime());

      const totalRefunds = round2(
        refunds
          .filter((r) => String(r.refundMethod || "").toUpperCase() !== "STORE_CREDIT")
          .reduce((s, r) => s + Number(r.refundAmount || 0), 0)
      );
      const netPaymentsReceived = round2(totalPaymentsReceived - totalRefunds);

      let fullyPaidCount = 0;
      let fullyPaidAmount = 0;
      let partialCount = 0;
      let partialSalesTotal = 0;
      let creditCount = 0;
      let creditSalesTotal = 0;
      let totalOutstandingBalance = 0;

      for (const s of salesInPeriod) {
        const tot = round2(Number(s.totalAmount || 0));
        const due = round2(Number(s.dueAmount || 0));
        const st = String(s.paymentStatus || "").toUpperCase();
        totalOutstandingBalance = round2(totalOutstandingBalance + due);
        if (st === "PAID" || due <= 0) {
          fullyPaidCount += 1;
          fullyPaidAmount = round2(fullyPaidAmount + tot);
        } else if (st === "PARTIAL" || Number(s.paidAmount || 0) > 0) {
          partialCount += 1;
          partialSalesTotal = round2(partialSalesTotal + tot);
        } else {
          creditCount += 1;
          creditSalesTotal = round2(creditSalesTotal + tot);
        }
      }

      const methodBreakdownList = Array.from(methodBreakdownMap.values()).sort((a, b) => b.amount - a.amount);
      const statusBreakdownObj = {
        fullyPaid: { count: fullyPaidCount, amount: fullyPaidAmount },
        partiallyPaid: { count: partialCount, amount: partialSalesTotal },
        creditUnpaid: { count: creditCount, amount: creditSalesTotal },
      };

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          summary: {
            totalPaymentsReceived,
            totalRefunds,
            netPaymentsReceived,
            totalCreditSales: creditSalesTotal,
            totalPartiallyPaidSales: partialSalesTotal,
            totalOutstandingBalance,
          },
          methodBreakdown: methodBreakdownList,
          paymentMethodBreakdown: methodBreakdownList,
          statusBreakdown: [
            { status: "Fully Paid", count: fullyPaidCount, amount: fullyPaidAmount },
            { status: "Partially Paid", count: partialCount, amount: partialSalesTotal },
            { status: "Credit / Unpaid", count: creditCount, amount: creditSalesTotal },
          ],
          paymentStatusBreakdown: statusBreakdownObj,
          rows,
          filterOptions: { stores, customers, cashiers, registers },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// PHASE 6: DEDICATED DISCOUNT REPORT (GET /api/reports/discounts)
// ============================================================================
reportsMuazzamRouter.get(
  "/discounts",
  requireRoles(reportFinancialRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view discount reports for another store/branch."
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const cashierId = req.query.cashierId ? String(req.query.cashierId).trim() : "";
      const customerId = req.query.customerId ? String(req.query.customerId).trim() : "";
      const productId = req.query.productId ? String(req.query.productId).trim() : "";
      const articleCode = req.query.articleCode ? String(req.query.articleCode).trim().toLowerCase() : "";

      const [sales, stores, customers, cashiers, products, reportBranding] = await Promise.all([
        prisma.sale.findMany({
          where: {
            companyId,
            status: { notIn: ["VOIDED", "CANCELLED"] },
            ...(storeId ? { storeId } : {}),
            ...(start || end ? { saleDate: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
            ...(cashierId ? { cashierId } : {}),
            ...(customerId ? { customerId: customerId === "WALK_IN" ? null : customerId } : {}),
            ...(productId ? { items: { some: { productId } } } : {}),
          },
          orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
          include: {
            store: { select: { id: true, name: true } },
            customer: { select: { id: true, name: true } },
            cashier: { select: { id: true, name: true, email: true } },
            items: {
              include: {
                product: { select: { id: true, name: true, sku: true, articleCode: true } },
              },
            },
            returns: {
              where: { status: { notIn: ["CANCELLED", "REVERSED"] } },
              include: { items: true },
            },
          },
        }),
        prisma.store.findMany({
          where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.customer.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        prisma.user.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
        prisma.product.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, sku: true, articleCode: true }, orderBy: { name: "asc" } }),
        resolveReportBranding(companyId, storeId),
      ]);

      let totalProductDiscounts = 0;
      let totalCustomerDiscounts = 0;
      let totalOverallInvoiceDiscounts = 0;
      let grossSalesBeforeDiscount = 0;
      let netSalesAfterDiscount = 0;
      const rows: any[] = [];

      for (const s of sales) {
        // Track returned qty per saleItemId so full returns don't inflate net discount totals
        const retQtyMap = new Map<string, number>();
        for (const r of s.returns) {
          for (const ri of r.items) {
            retQtyMap.set(ri.saleItemId, (retQtyMap.get(ri.saleItemId) || 0) + Number(ri.quantity || 0));
          }
        }

        const saleSubtotalAfterItemDisc = round2(
          s.items.reduce((sum, it) => {
            const netQty = Math.max(0, Number(it.quantity || 0) - (retQtyMap.get(it.id) || 0));
            const origQty = Number(it.quantity || 0);
            const ratio = origQty > 0 ? netQty / origQty : 0;
            const gross = netQty * Number(it.unitPrice || 0);
            const itemDisc = round2(Number(it.discountAmount || 0) * ratio);
            return sum + Math.max(0, gross - itemDisc);
          }, 0)
        );
        const origSaleSubtotal = Number(s.subtotal || 0);
        const retainedSaleRatio =
          origSaleSubtotal > 0 ? Math.min(1, saleSubtotalAfterItemDisc / origSaleSubtotal) : 0;
        const retainedOrderDisc = round2(Number(s.discountAmount || 0) * retainedSaleRatio);
        const isCustomerDisc = Number(s.customerDiscountPercent || 0) > 0;

        for (const it of s.items) {
          if (productId && it.productId !== productId) continue;
          const artCode = it.product?.articleCode || it.product?.sku || "—";
          if (articleCode && !artCode.toLowerCase().includes(articleCode)) continue;

          const origQty = Number(it.quantity || 0);
          const netQty = Math.max(0, origQty - (retQtyMap.get(it.id) || 0));
          if (netQty <= 0) continue;

          const ratio = origQty > 0 ? netQty / origQty : 0;
          const unitPrice = round2(Number(it.unitPrice || 0));
          const lineGross = round2(netQty * unitPrice);
          const lineProdDisc = round2(Number(it.discountAmount || 0) * ratio);
          const lineAfterProd = Math.max(0, round2(lineGross - lineProdDisc));
          const allocatedOrderDisc =
            saleSubtotalAfterItemDisc > 0 && retainedOrderDisc > 0
              ? round2((lineAfterProd / saleSubtotalAfterItemDisc) * retainedOrderDisc)
              : 0;
          const lineTotalDisc = round2(lineProdDisc + allocatedOrderDisc);
          const finalSellingAmount = Math.max(0, round2(lineGross - lineTotalDisc));

          grossSalesBeforeDiscount = round2(grossSalesBeforeDiscount + lineGross);
          netSalesAfterDiscount = round2(netSalesAfterDiscount + finalSellingAmount);

          if (lineProdDisc > 0) {
            totalProductDiscounts = round2(totalProductDiscounts + lineProdDisc);
            rows.push({
              id: `${it.id}-prod`,
              invoiceNumber: s.invoiceNumber,
              date: s.createdAt.toISOString(),
              storeName: s.store?.name || "—",
              cashierName: s.cashier?.name || s.cashier?.email || "—",
              customerName: s.customer?.name || "Walk-in Customer",
              articleCode: artCode,
              originalSellingPrice: unitPrice,
              quantity: netQty,
              discountType: "Product Discount",
              discountAmount: lineProdDisc,
              finalSellingAmount: lineAfterProd,
            });
          }

          if (allocatedOrderDisc > 0) {
            if (isCustomerDisc) {
              totalCustomerDiscounts = round2(totalCustomerDiscounts + allocatedOrderDisc);
            } else {
              totalOverallInvoiceDiscounts = round2(totalOverallInvoiceDiscounts + allocatedOrderDisc);
            }
            rows.push({
              id: `${it.id}-ord`,
              invoiceNumber: s.invoiceNumber,
              date: s.createdAt.toISOString(),
              storeName: s.store?.name || "—",
              cashierName: s.cashier?.name || s.cashier?.email || "—",
              customerName: s.customer?.name || "Walk-in Customer",
              articleCode: artCode,
              originalSellingPrice: unitPrice,
              quantity: netQty,
              discountType: isCustomerDisc ? "Customer Discount" : "Overall Invoice Discount",
              discountAmount: allocatedOrderDisc,
              finalSellingAmount,
            });
          }
        }
      }

      const totalDiscountAmount = round2(
        totalProductDiscounts + totalCustomerDiscounts + totalOverallInvoiceDiscounts
      );
      const effectiveDiscountPercentage =
        grossSalesBeforeDiscount > 0
          ? round2((totalDiscountAmount / grossSalesBeforeDiscount) * 100)
          : 0;

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          summary: {
            totalProductDiscounts,
            totalCustomerDiscounts,
            totalOverallInvoiceDiscounts,
            totalDiscountAmount,
            grossSalesBeforeDiscount,
            netSalesAfterDiscount,
            effectiveDiscountPercentage,
          },
          rows,
          filterOptions: { stores, customers, cashiers, products },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// PHASE 7: UPGRADED CUSTOMER REPORT (GET /api/reports/customers-detailed)
// ============================================================================
reportsMuazzamRouter.get(
  "/customers-detailed",
  requireRoles(reportCashierAllowedRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view customer reports for another store/branch."
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const customerIdFilter = req.query.customerId ? String(req.query.customerId).trim() : "";
      const search = req.query.search ? String(req.query.search).trim().toLowerCase() : "";

      const [customers, ledgerEntries, sales, stores, reportBranding] = await Promise.all([
        prisma.customer.findMany({
          where: {
            companyId,
            ...(customerIdFilter && customerIdFilter !== "WALK_IN" ? { id: customerIdFilter } : {}),
          },
          orderBy: { name: "asc" },
        }),
        prisma.customerLedgerEntry.findMany({
          where: {
            companyId,
            ...(storeId ? { storeId } : {}),
            ...(customerIdFilter && customerIdFilter !== "WALK_IN" ? { customerId: customerIdFilter } : {}),
          },
          orderBy: { effectiveDate: "asc" },
        }),
        prisma.sale.findMany({
          where: {
            companyId,
            status: { notIn: ["VOIDED", "CANCELLED"] },
            ...(storeId ? { storeId } : {}),
            ...(start || end ? { saleDate: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
            ...(customerIdFilter ? { customerId: customerIdFilter === "WALK_IN" ? null : customerIdFilter } : {}),
          },
          include: {
            items: { select: { discountAmount: true } },
            returns: { where: { status: { notIn: ["CANCELLED", "REVERSED"] } }, select: { refundAmount: true } },
          },
        }),
        prisma.store.findMany({
          where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        resolveReportBranding(companyId, storeId),
      ]);

      // Group ledger entries by customerId (authoritative balances without duplicating across branches)
      const ledgerByCust = new Map<string, any[]>();
      for (const e of ledgerEntries) {
        const list = ledgerByCust.get(e.customerId) || [];
        list.push(e);
        ledgerByCust.set(e.customerId, list);
      }

      // Group period sales by customerId (and WALK_IN)
      const salesByCust = new Map<string, { totalSales: number; totalReturns: number; totalDiscounts: number; totalPaidAtSale: number; totalInvoices: number }>();
      for (const s of sales) {
        const key = s.customerId || "WALK_IN";
        const cur = salesByCust.get(key) || { totalSales: 0, totalReturns: 0, totalDiscounts: 0, totalPaidAtSale: 0, totalInvoices: 0 };
        const itemDisc = s.items.reduce((sum, it) => sum + Number(it.discountAmount || 0), 0);
        const orderDisc = Number(s.discountAmount || 0);
        const retAmt = s.returns.reduce((sum, r) => sum + Number(r.refundAmount || 0), 0);
        cur.totalSales = round2(cur.totalSales + Number(s.totalAmount || 0));
        cur.totalReturns = round2(cur.totalReturns + retAmt);
        cur.totalDiscounts = round2(cur.totalDiscounts + itemDisc + orderDisc);
        cur.totalPaidAtSale = round2(cur.totalPaidAtSale + Number(s.paidAmount || 0));
        cur.totalInvoices += 1;
        salesByCust.set(key, cur);
      }

      const rows: any[] = [];

      if (customerIdFilter !== "WALK_IN") {
        for (const c of customers) {
          if (search && !c.name.toLowerCase().includes(search) && !(c.phone || "").toLowerCase().includes(search)) {
            continue;
          }
          const entries = ledgerByCust.get(c.id) || [];
          let openingBalance = 0;
          let closingBalance = 0;
          let periodPaymentsReceived = 0;

          for (const e of entries) {
            const dt = new Date(e.effectiveDate || e.createdAt);
            const delta = round2(Number(e.debit || 0) - Number(e.credit || 0));
            if (start && dt.getTime() < start.getTime()) {
              openingBalance = round2(openingBalance + delta);
            }
            if (!end || dt.getTime() <= end.getTime()) {
              closingBalance = round2(closingBalance + delta);
            }
            const inPeriod = (!start || dt.getTime() >= start.getTime()) && (!end || dt.getTime() <= end.getTime());
            if (inPeriod && (e.entryType === "CHECKOUT_PAYMENT" || e.entryType === "CUSTOMER_PAYMENT" || e.entryType === "PAYMENT_RECEIVED")) {
              periodPaymentsReceived = round2(periodPaymentsReceived + Number(e.credit || 0));
            }
          }

          // When no date filter & no store filter, align closing/outstanding with authoritative customer.currentBalance if ledger is empty
          const periodSales = salesByCust.get(c.id) || { totalSales: 0, totalReturns: 0, totalDiscounts: 0, totalPaidAtSale: 0, totalInvoices: 0 };
          const effectiveClosing = entries.length > 0 ? closingBalance : (!storeId ? round2(Number(c.currentBalance || 0)) : 0);
          const effectivePayments = periodPaymentsReceived > 0 ? periodPaymentsReceived : periodSales.totalPaidAtSale;

          rows.push({
            id: c.id,
            customerName: c.name,
            phone: c.phone || "—",
            openingBalance,
            totalSales: periodSales.totalSales,
            totalReturns: periodSales.totalReturns,
            totalDiscounts: periodSales.totalDiscounts,
            totalPaymentsReceived: effectivePayments,
            outstandingBalance: Math.max(0, effectiveClosing),
            closingBalance: effectiveClosing,
            totalInvoices: periodSales.totalInvoices,
          });
        }
      }

      // Include Walk-in Customer aggregate row when applicable
      const walkInStats = salesByCust.get("WALK_IN");
      if (walkInStats && walkInStats.totalInvoices > 0 && (!search || "walk-in customer".includes(search))) {
        rows.push({
          id: "WALK_IN",
          customerName: "Walk-in Customer",
          phone: "—",
          openingBalance: 0,
          totalSales: walkInStats.totalSales,
          totalReturns: walkInStats.totalReturns,
          totalDiscounts: walkInStats.totalDiscounts,
          totalPaymentsReceived: walkInStats.totalPaidAtSale,
          outstandingBalance: 0,
          closingBalance: 0,
          totalInvoices: walkInStats.totalInvoices,
        });
      }

      const grandTotals = rows.reduce(
        (acc, r) => ({
          openingBalance: round2(acc.openingBalance + r.openingBalance),
          totalSales: round2(acc.totalSales + r.totalSales),
          totalReturns: round2(acc.totalReturns + r.totalReturns),
          totalDiscounts: round2(acc.totalDiscounts + r.totalDiscounts),
          totalPaymentsReceived: round2(acc.totalPaymentsReceived + r.totalPaymentsReceived),
          outstandingBalance: round2(acc.outstandingBalance + r.outstandingBalance),
          closingBalance: round2(acc.closingBalance + r.closingBalance),
          totalInvoices: acc.totalInvoices + r.totalInvoices,
        }),
        {
          openingBalance: 0,
          totalSales: 0,
          totalReturns: 0,
          totalDiscounts: 0,
          totalPaymentsReceived: 0,
          outstandingBalance: 0,
          closingBalance: 0,
          totalInvoices: 0,
        }
      );

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          rows,
          grandTotals,
          filterOptions: { stores, customers: customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone })) },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// PHASE 8: BRANCH-WISE INVENTORY REPORT (GET /api/reports/inventory-branch)
// ============================================================================
reportsMuazzamRouter.get(
  "/inventory-branch",
  requireRoles(reportInventoryAllowedRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const showCost = canViewSensitiveFinancials(role);
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view inventory reports for another store/branch.",
        req.user!.branchScope
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const productIdFilter = req.query.productId ? String(req.query.productId).trim() : "";
      const articleCodeFilter = req.query.articleCode ? String(req.query.articleCode).trim().toLowerCase() : "";

      // Strictly store-linked warehouses ONLY (never mix central warehouse stock with store stock)
      const [stores, storeWarehouses, products, reportBranding] = await Promise.all([
        prisma.store.findMany({
          where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.warehouse.findMany({
          where: {
            companyId,
            isActive: true,
            storeId: storeId ? storeId : { not: null },
          },
          include: { store: { select: { id: true, name: true } } },
        }),
        prisma.product.findMany({
          where: {
            companyId,
            isActive: true,
            ...(productIdFilter ? { id: productIdFilter } : {}),
          },
          include: {
            category: { select: { name: true } },
            stockBalances: true,
          },
          orderBy: { name: "asc" },
        }),
        resolveReportBranding(companyId, storeId),
      ]);

      const warehouseIds = storeWarehouses.map((w) => w.id);
      const [movements, damagedRecords, missingCases] = warehouseIds.length > 0
        ? await Promise.all([
            prisma.stockMovement.findMany({
              where: {
                warehouseId: { in: warehouseIds },
                ...(productIdFilter ? { productId: productIdFilter } : {}),
              },
              orderBy: { createdAt: "asc" },
            }),
            prisma.damagedStock.findMany({
              where: {
                companyId,
                warehouseId: { in: warehouseIds },
                ...(start || end ? { createdAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
              },
              select: { productId: true, warehouseId: true, quantity: true },
            }),
            prisma.missingStockCase.findMany({
              where: {
                companyId,
                toWarehouseId: { in: warehouseIds },
                ...(start || end ? { reportedAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
              },
              select: { productId: true, toWarehouseId: true, missingQty: true },
            }),
          ])
        : [[], [], []];

      // Index movements by `${productId}:${warehouseId}`
      const movMap = new Map<string, any[]>();
      for (const m of movements) {
        const k = `${m.productId}:${m.warehouseId}`;
        const list = movMap.get(k) || [];
        list.push(m);
        movMap.set(k, list);
      }
      const dmgMap = new Map<string, number>();
      for (const d of damagedRecords) {
        const k = `${d.productId}:${d.warehouseId}`;
        dmgMap.set(k, (dmgMap.get(k) || 0) + Number(d.quantity || 0));
      }
      const missMap = new Map<string, number>();
      for (const ms of missingCases) {
        const k = `${ms.productId}:${ms.toWarehouseId}`;
        missMap.set(k, (missMap.get(k) || 0) + Number(ms.missingQty || 0));
      }

      // Group warehouses by storeId
      const whByStore = new Map<string, { storeName: string; whIds: string[] }>();
      for (const w of storeWarehouses) {
        if (!w.storeId) continue;
        const cur = whByStore.get(w.storeId) || { storeName: w.store?.name || w.name, whIds: [] };
        cur.whIds.push(w.id);
        whByStore.set(w.storeId, cur);
      }

      const rows: any[] = [];
      const branchSummaryMap = new Map<string, { storeId: string; storeName: string; totalClosingStock: number; totalAvailableStock: number; totalCostValue: number; totalRetailValue: number }>();

      const filteredProducts = articleCodeFilter
        ? products.filter((p) => (p.articleCode || p.sku || "").toLowerCase().includes(articleCodeFilter))
        : products;

      for (const [stId, stInfo] of whByStore.entries()) {
        for (const p of filteredProducts) {
          const balances = p.stockBalances.filter((b) => stInfo.whIds.includes(b.warehouseId));
          const currentPhysical = balances.reduce((s, b) => s + Number(b.quantity || 0), 0);
          const currentReserved = balances.reduce((s, b) => s + Number((b as any).reservedQuantity || 0), 0);
          const currentAvailable = Math.max(0, currentPhysical - currentReserved);

          let purchasedStock = 0;
          let soldStock = 0;
          let salesReturns = 0;
          let purchaseReturns = 0;
          let transferIn = 0;
          let transferOut = 0;
          let adjustmentIn = 0;
          let adjustmentOut = 0;
          let damagedStock = 0;
          let missingStock = 0;
          let hasAnyMovement = false;
          let netSignedBeforeStart = 0;
          let netSignedInPeriod = 0;

          for (const whId of stInfo.whIds) {
            const k = `${p.id}:${whId}`;
            damagedStock += dmgMap.get(k) || 0;
            missingStock += missMap.get(k) || 0;
            const mList = movMap.get(k) || [];
            if (mList.length > 0) hasAnyMovement = true;

            for (const m of mList) {
              const qty = Number(m.quantity || 0);
              const t = String(m.type || "").toUpperCase();
              const isOut = t === "SALE" || t === "PURCHASE_RETURN" || t === "TRANSFER_OUT" || t === "ADJUSTMENT_SUB" || t === "DAMAGE";
              const signed = isOut ? -Math.abs(qty) : Math.abs(qty);
              const dt = new Date(m.createdAt);

              if (start && dt.getTime() < start.getTime()) {
                netSignedBeforeStart += signed;
              }
              const inPeriod = (!start || dt.getTime() >= start.getTime()) && (!end || dt.getTime() <= end.getTime());
              if (inPeriod) {
                netSignedInPeriod += signed;
                if (t === "PURCHASE") purchasedStock += Math.abs(qty);
                else if (t === "SALE") soldStock += Math.abs(qty);
                else if (t === "SALE_RETURN") salesReturns += Math.abs(qty);
                else if (t === "PURCHASE_RETURN") purchaseReturns += Math.abs(qty);
                else if (t === "TRANSFER_IN") transferIn += Math.abs(qty);
                else if (t === "TRANSFER_OUT") transferOut += Math.abs(qty);
                else if (t === "ADJUSTMENT_ADD") adjustmentIn += Math.abs(qty);
                else if (t === "ADJUSTMENT_SUB") adjustmentOut += Math.abs(qty);
              }
            }
          }

          if (currentPhysical === 0 && !hasAnyMovement && damagedStock === 0 && missingStock === 0) {
            continue;
          }

          // Reconstruct historical opening/closing strictly from movement history; never substitute current stock when historical range has no movements
          const openingStock = start
            ? hasAnyMovement ? Math.max(0, netSignedBeforeStart) : null
            : hasAnyMovement ? Math.max(0, currentPhysical - netSignedInPeriod) : null;
          const closingStock = end
            ? hasAnyMovement && openingStock !== null ? Math.max(0, openingStock + netSignedInPeriod) : null
            : currentPhysical;

          const effectiveClosingForVal = closingStock ?? currentPhysical;
          const costPrice = round2(Number(p.costPrice || 0));
          const sellingPrice = round2(Number(p.sellingPrice || 0));
          const totalCostVal = round2(effectiveClosingForVal * costPrice);
          const totalRetailVal = round2(effectiveClosingForVal * sellingPrice);

          rows.push({
            id: `${p.id}-${stId}`,
            articleCode: p.articleCode || p.sku || "—",
            sku: p.sku || "—",
            productName: p.name,
            category: p.category?.name || "—",
            storeId: stId,
            storeName: stInfo.storeName,
            openingStock,
            purchasedStock,
            soldStock,
            salesReturns,
            purchaseReturns,
            transferIn,
            transferOut,
            adjustmentIn,
            adjustmentOut,
            damagedStock,
            missingStock,
            closingStock,
            availableSellableStock: currentAvailable,
            ...(showCost ? { costPrice, totalStockCostValue: totalCostVal } : { costPrice: null, totalStockCostValue: null }),
            sellingPrice,
            totalStockRetailValue: totalRetailVal,
          });

          const bCur = branchSummaryMap.get(stId) || {
            storeId: stId,
            storeName: stInfo.storeName,
            totalClosingStock: 0,
            totalAvailableStock: 0,
            totalCostValue: 0,
            totalRetailValue: 0,
          };
          bCur.totalClosingStock += effectiveClosingForVal;
          bCur.totalAvailableStock += currentAvailable;
          bCur.totalCostValue = round2(bCur.totalCostValue + totalCostVal);
          bCur.totalRetailValue = round2(bCur.totalRetailValue + totalRetailVal);
          branchSummaryMap.set(stId, bCur);
        }
      }

      const branchComparison = Array.from(branchSummaryMap.values()).map((b) => ({
        ...b,
        ...(showCost ? {} : { totalCostValue: null }),
      }));

      const consolidatedTotals = rows.reduce(
        (acc, r) => ({
          closingStock: acc.closingStock + (r.closingStock ?? 0),
          availableSellableStock: acc.availableSellableStock + r.availableSellableStock,
          totalStockCostValue: showCost ? round2(acc.totalStockCostValue + (r.totalStockCostValue || 0)) : null,
          totalStockRetailValue: round2(acc.totalStockRetailValue + r.totalStockRetailValue),
        }),
        { closingStock: 0, availableSellableStock: 0, totalStockCostValue: showCost ? 0 : null as number | null, totalStockRetailValue: 0 }
      );

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          showCost,
          rows,
          branchComparison,
          consolidatedTotals,
          filterOptions: { stores, products: products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, articleCode: p.articleCode })) },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// PHASE 9: DEDICATED STOCK AUDIT REPORT (GET /api/reports/stock-audit)
// ============================================================================
reportsMuazzamRouter.get(
  "/stock-audit",
  requireRoles(reportInventoryAllowedRoles),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = req.user!.companyId;
      const role = req.user!.role;
      const showCost = canViewSensitiveFinancials(role);
      const storeId = resolveReadOnlyStoreScope(
        role,
        req.user!.storeId,
        req.query.storeId ? String(req.query.storeId) : undefined,
        "Forbidden: You cannot view stock audit reports for another store/branch.",
        req.user!.branchScope
      );
      const { start, end, period, startDateStr, endDateStr } = resolveReportDateBounds(req.query);
      const statusFilter = req.query.status ? String(req.query.status).trim().toUpperCase() : "";
      const articleCodeFilter = req.query.articleCode ? String(req.query.articleCode).trim().toLowerCase() : "";

      const [counts, stores, users, reportBranding] = await Promise.all([
        prisma.stockCount.findMany({
          where: {
            companyId,
            ...(storeId ? { warehouse: { storeId } } : {}),
            ...(start || end ? { createdAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}),
            ...(statusFilter ? { status: statusFilter } : {}),
          },
          orderBy: { createdAt: "desc" },
          include: {
            warehouse: { include: { store: { select: { id: true, name: true } } } },
            items: {
              include: {
                product: { select: { id: true, name: true, sku: true, articleCode: true, costPrice: true } },
              },
            },
          },
        }),
        prisma.store.findMany({
          where: { companyId, isActive: true, ...(!hasMultiBranchReadAccess(role, req.user?.storeId, req.user?.branchScope) && storeId ? { id: storeId } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        prisma.user.findMany({ where: { companyId }, select: { id: true, name: true, email: true } }),
        resolveReportBranding(companyId, storeId),
      ]);

      const userMap = new Map<string, string>();
      for (const u of users) userMap.set(u.id, u.name || u.email);

      let totalProductsAudited = 0;
      let totalSystemStock = 0;
      let totalPhysicalStock = 0;
      let matchedProducts = 0;
      let totalShortage = 0;
      let totalExcess = 0;
      let shortageValue = 0;
      let excessValue = 0;

      const rows: any[] = [];
      for (const c of counts) {
        const storeName = c.warehouse?.store?.name || c.warehouse?.name || "—";
        const countedBy = c.countedById ? userMap.get(c.countedById) || "—" : "—";
        const approvedBy = c.approvedById ? userMap.get(c.approvedById) || "—" : "—";

        for (const it of c.items) {
          const artCode = it.product?.articleCode || it.product?.sku || "—";
          if (articleCodeFilter && !artCode.toLowerCase().includes(articleCodeFilter)) continue;

          const sysQty = Number(it.systemQty || 0);
          const physQty = Number(it.physicalQty || 0);
          const diff = round2(physQty - sysQty);
          const shortQty = Math.max(0, round2(Number(it.shortageQty || (diff < 0 ? -diff : 0))));
          const excQty = Math.max(0, round2(Number(it.excessQty || (diff > 0 ? diff : 0))));
          const unitCost = Number(it.product?.costPrice || 0);
          const diffValueAtCost = round2(diff * unitCost);

          totalProductsAudited += 1;
          totalSystemStock += sysQty;
          totalPhysicalStock += physQty;
          if (diff === 0) matchedProducts += 1;
          totalShortage += shortQty;
          totalExcess += excQty;
          shortageValue = round2(shortageValue + shortQty * unitCost);
          excessValue = round2(excessValue + excQty * unitCost);

          rows.push({
            id: it.id,
            auditReference: c.auditNumber,
            auditDate: c.createdAt.toISOString(),
            storeName,
            articleCode: artCode,
            sku: it.product?.sku || "—",
            productName: it.product?.name || "—",
            systemStockAtCount: sysQty,
            physicalCount: physQty,
            difference: diff,
            shortageQty: shortQty,
            excessQty: excQty,
            differenceValueAtCost: showCost ? diffValueAtCost : null,
            auditStatus: c.status,
            countedBy,
            approvedBy,
            adjustmentReference: c.linkedAdjustmentId || "—",
          });
        }
      }

      res.json({
        success: true,
        data: {
          period,
          startDate: startDateStr,
          endDate: endDateStr,
          reportBranding,
          showCost,
          summary: {
            totalProductsAudited,
            totalSystemStock,
            totalPhysicalStock,
            matchedProducts,
            totalShortage,
            totalExcess,
            shortageValue: showCost ? shortageValue : null,
            excessValue: showCost ? excessValue : null,
          },
          rows,
          filterOptions: { stores },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
