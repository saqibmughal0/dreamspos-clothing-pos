import { prisma } from "@dreamspos/database";
import { PosCheckoutInput, UserRole, hasPermission } from "@dreamspos/shared";
import Decimal from "decimal.js";
import { addMoney, subMoney, mulMoney, roundMoney } from "../../utils/decimal";
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/errors";
import { evaluateCouponForSubtotal } from "../promotions/promotions.routes";
import { postLedgerEntryTx, isInvoiceOverdue } from "../customer-credit/customerCredit.service";
import {
  deductAvailableSellableStockTx,
  formatRegisterDisplay,
  getCommittedOrderAdvanceTx,
  getUserAssignedRegisterId,
  isMultiBranchRole,
  resolveAuthorizedRegisterForOpen,
  resolveAuthorizedStoreScope,
  resolveReadOnlyStoreScope,
  resolveWarehouseForStore,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../../utils/branchScope";
import {
  ValidatedPosLine,
  validateCashierOverallDiscountFloor,
  validateManualOverallDiscount,
  validatePosItemDiscountAndPrice,
  validatePosQuantity,
} from "./posDiscountProtection";
import { storeInvoiceSettingsService } from "../settings/storeInvoiceSettings.service";
import {
  assertLinesRespectPricingFloor,
  normalizePricingCategory,
  PricingCategoryCode,
  resolveProductPricingForCustomer,
  tryNormalizePricingCategory,
} from "../../utils/customerPricing";
import { settingsService } from "../settings/settings.service";
import { branchPricingAccessService } from "../settings/branchPricingAccess.service";

export interface PosSummaryScope {
  companyId: string;
  userId: string;
  role: UserRole;
  userStoreId?: string | null;
  branchScope?: string | null;
  requestedStoreId?: string | null;
}

export interface RegisterHistoryFilters {
  startDate?: string;
  endDate?: string;
  storeId?: string;
  cashierId?: string;
  registerId?: string;
}

/**
 * Computes exact drawer reconciliation totals for a cash register session.
 * - Total Cash Out = Manual Cash Out + Cash Expenses (Automatic)
 * - Expected Cash = Opening Cash + Cash Receipts + Cash Customer Payments + Cash In - Cash Refunds - Total Cash Out
 * - Cash Difference = Actual Closing Cash - Expected Cash
 * - Card and Bank Transfer payments are tracked separately and NEVER added to drawer cash.
 * - Change given back to customer is subtracted from cash tender so drawer cash is not inflated.
 */
function computeSessionReconciliation(
  session: any,
  cashRefundsTotal = 0,
  cashCustomerPaymentsTotal = 0,
  cashExpensesTotal = 0
) {
  let cashSalesTotal = 0;
  let cardSalesTotal = 0;
  let bankSalesTotal = 0;
  let splitCashTotal = 0;
  let totalSales = 0;

  const sales = Array.isArray(session.sales) ? session.sales : [];
  for (const sale of sales) {
    if (sale.status && sale.status !== "COMPLETED") continue;
    const saleTotal = roundMoney(Number(sale.totalAmount || 0));
    totalSales = addMoney(totalSales, saleTotal);

    const payments = Array.isArray(sale.payments) ? sale.payments : [];
    const isSplit = payments.length > 1;
    let saleCashTendered = 0;
    let saleTotalTendered = 0;

    for (const p of payments) {
      const amt = roundMoney(Number(p.amount || 0));
      saleTotalTendered = addMoney(saleTotalTendered, amt);
      if (p.method === "CASH") {
        saleCashTendered = addMoney(saleCashTendered, amt);
      } else if (p.method === "CARD") {
        cardSalesTotal = addMoney(cardSalesTotal, amt);
      } else if (p.method === "BANK_TRANSFER") {
        bankSalesTotal = addMoney(bankSalesTotal, amt);
      }
    }

    // Deduct cash change given back to customer so expected drawer cash reflects net cash retained
    const changeGiven = Math.max(0, roundMoney(subMoney(saleTotalTendered, saleTotal)));
    const netCashForSale = Math.max(0, roundMoney(subMoney(saleCashTendered, changeGiven)));

    cashSalesTotal = addMoney(cashSalesTotal, netCashForSale);
    if (isSplit && netCashForSale > 0) {
      splitCashTotal = addMoney(splitCashTotal, netCashForSale);
    }
  }

  const openingFloat = roundMoney(Number(session.openingFloat || 0));
  const cashIn = roundMoney(Number(session.cashIn || 0));
  const manualCashOut = roundMoney(Number(session.cashOut || 0));
  const cashExpenses = roundMoney(Number(cashExpensesTotal || 0));
  const totalCashOut = roundMoney(addMoney(manualCashOut, cashExpenses));
  const cashRefunds = roundMoney(Number(cashRefundsTotal || 0));
  const cashCustomerPayments = roundMoney(Number(cashCustomerPaymentsTotal || 0));

  const inflows = addMoney(addMoney(addMoney(openingFloat, cashSalesTotal), cashCustomerPayments), cashIn);
  const outflows = addMoney(cashRefunds, totalCashOut);
  const expectedCash = roundMoney(subMoney(inflows, outflows));

  const isClosed = session.status === "CLOSED";
  const actualClosingCash =
    isClosed && session.closingCash !== null && session.closingCash !== undefined
      ? roundMoney(Number(session.closingCash))
      : null;

  const storedExpected =
    isClosed && session.expectedCash !== null && session.expectedCash !== undefined
      ? roundMoney(Number(session.expectedCash))
      : expectedCash;

  const difference =
    isClosed && actualClosingCash !== null
      ? roundMoney(subMoney(actualClosingCash, storedExpected))
      : null;

  const terminalId = session.register?.terminalId || null;
  const registerName = session.register?.name || "Checkout Register";
  const extractRegisterNumber = (...sources: Array<string | null | undefined>): string | null => {
    for (const src of sources) {
      if (!src) continue;
      const matches = String(src).match(/\d+/g);
      if (matches && matches.length > 0) {
        const numStr = matches[matches.length - 1];
        return numStr.length === 1 ? numStr.padStart(2, "0") : numStr;
      }
    }
    return null;
  };
  const registerNumber = extractRegisterNumber(terminalId, registerName, session.registerId);
  const registerReference = registerNumber
    ? `REG: ${registerNumber}`
    : terminalId
      ? `REG: ${terminalId}`
      : `REG: ${registerName}`;

  return {
    id: session.id,
    registerId: session.registerId,
    terminalId,
    registerNumber,
    registerReference,
    registerName,
    storeId: session.register?.storeId || null,
    storeName: session.register?.store?.name || "",
    cashierId: session.userId,
    cashierName: session.user?.name || session.user?.email || "Cashier",
    openedAt: session.openedAt instanceof Date ? session.openedAt.toISOString() : session.openedAt,
    closedAt: session.closedAt instanceof Date ? session.closedAt.toISOString() : session.closedAt || null,
    openingFloat,
    cashSalesTotal: roundMoney(cashSalesTotal),
    cashCustomerPaymentsTotal: cashCustomerPayments,
    cashRefundsTotal: cashRefunds,
    cashIn,
    manualCashOut,
    cashExpensesTotal: cashExpenses,
    totalCashOut,
    cashOut: totalCashOut,
    cardSalesTotal: roundMoney(cardSalesTotal),
    bankSalesTotal: roundMoney(bankSalesTotal),
    splitCashTotal: roundMoney(splitCashTotal),
    totalSales: roundMoney(totalSales),
    salesCount: sales.length,
    expectedCash: storedExpected,
    closingCash: actualClosingCash,
    difference,
    closingNotes: session.closingNotes || "",
    status: session.status,
  };
}

/**
 * Returns start/end UTC timestamps and YYYY-MM-DD business date for "today"
 * in the configured business timezone (default Asia/Karachi), independent of host OS timezone.
 */
function getTodayBoundsForTimezone(timezone = "Asia/Karachi"): { start: Date; end: Date; businessDate: string } {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);

    const year = Number(parts.find((p) => p.type === "year")?.value);
    const month = Number(parts.find((p) => p.type === "month")?.value);
    const day = Number(parts.find((p) => p.type === "day")?.value);
    const businessDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    // Compute timezone offset at noon UTC on businessDate independent of host OS timezone
    const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    const tzParts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(utcNoon);
    const tzYear = Number(tzParts.find((p) => p.type === "year")?.value);
    const tzMonth = Number(tzParts.find((p) => p.type === "month")?.value);
    const tzDay = Number(tzParts.find((p) => p.type === "day")?.value);
    const tzHour = Number(tzParts.find((p) => p.type === "hour")?.value) % 24;
    const tzMin = Number(tzParts.find((p) => p.type === "minute")?.value);
    const tzSec = Number(tzParts.find((p) => p.type === "second")?.value);

    const tzAsUtcMs = Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMin, tzSec);
    const offsetMs = tzAsUtcMs - utcNoon.getTime();

    const start = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMs);
    const end = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - offsetMs);
    return { start, end, businessDate };
  } catch {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { start, end, businessDate: now.toISOString().slice(0, 10) };
  }
}

export class PosService {
  private async getCashExpensesForSession(companyId: string, sessionId: string): Promise<number> {
    if (!prisma.expense?.aggregate) return 0;
    try {
      const agg = await prisma.expense.aggregate({
        where: {
          companyId,
          registerSessionId: sessionId,
          paymentSource: "POS_CASH_REGISTER",
          status: { not: "CANCELLED" },
          cashRegisterAmount: { gt: 0 },
        },
        _sum: { cashRegisterAmount: true },
      });
      return roundMoney(Number(agg?._sum?.cashRegisterAmount || 0));
    } catch {
      return 0;
    }
  }

  private async getCashCustomerPaymentsForSession(companyId: string, sessionId: string): Promise<number> {
    if (!prisma.customerPayment?.aggregate) return 0;
    try {
      const agg = await prisma.customerPayment.aggregate({
        where: {
          companyId,
          registerSessionId: sessionId,
          paymentMethod: "CASH",
          status: { in: ["POSTED", "COMPLETED"] },
        },
        _sum: { amount: true },
      });
      return roundMoney(Number(agg?._sum?.amount || 0));
    } catch {
      return 0;
    }
  }

  private async getCashRefundsForSession(companyId: string, session: any): Promise<number> {
    const saleIds = (session.sales || []).map((s: any) => s.id);
    if (saleIds.length === 0) return 0;

    const agg = await prisma.salesReturn.aggregate({
      where: {
        companyId,
        saleId: { in: saleIds },
        refundMethod: "CASH",
        status: "COMPLETED",
      },
      _sum: { refundAmount: true },
    });
    return roundMoney(Number(agg._sum.refundAmount || 0));
  }

  async checkout(companyId: string, cashierId: string, input: PosCheckoutInput, userRole: UserRole = UserRole.CASHIER) {
    return await prisma.$transaction(async (tx) => {
      // MANDATORY ACTIVE CASH REGISTER SESSION CHECK (Company & Cashier Scoped)
      const activeSession = await tx.cashRegisterSession.findFirst({
        where: {
          userId: cashierId,
          status: "OPEN",
          register: { store: { companyId } },
        },
        include: { register: { include: { store: true } } },
        orderBy: { openedAt: "desc" },
      });

      if (!activeSession) {
        throw new ForbiddenError(
          "An active cash register shift is required before completing POS sales. Please open the cash register first."
        );
      }

      if ((activeSession.register?.store as any)?.isActive === false) {
        throw new ForbiddenError(
          "This store/branch is currently inactive and cannot initiate new POS sales."
        );
      }

      // Enforce authoritative branch from the active cash register session (never trust manipulated frontend storeId)
      const sessionStoreId = activeSession.register.storeId;
      if (
        input.storeId &&
        input.storeId !== "00000000-0000-0000-0000-000000000001" &&
        input.storeId !== sessionStoreId
      ) {
        throw new ForbiddenError(
          "Cross-branch checkout rejected: sale store does not match your active cash register branch."
        );
      }
      const resolvedStoreId = sessionStoreId;

      // Normalize Walk-in Customer (null) vs registered customer (must exist in authenticated company)
      const customerPricingEnabled = await settingsService.isCustomerPricingEnabled(companyId);
      const normalizedCustomerId = input.customerId || null;
      let savedCustomerDiscountType: "PERCENTAGE" | "FIXED" = "PERCENTAGE";
      let savedCustomerDiscountValue = 0;
      let customerCreditRecord: any = null;
      let customerPricingCategory: PricingCategoryCode = "WALK_IN";
      if (normalizedCustomerId) {
        const existingCustomer = await tx.customer.findFirst({
          where: { id: normalizedCustomerId, companyId },
          select: {
            id: true,
            name: true,
            customerType: true,
            discountType: true,
            discountPercent: true,
            currentBalance: true,
            advanceBalance: true,
            creditLimit: true,
            allowCredit: true,
            defaultDueDays: true,
            blockCreditIfOverdue: true,
            allowCreditOverride: true,
            creditAccountStatus: true,
          } as any,
        });
        if (!existingCustomer) {
          throw new BadRequestError("Selected customer was not found for your company.");
        }
        customerCreditRecord = existingCustomer;
        customerPricingCategory = normalizePricingCategory((existingCustomer as any).customerType);
        const submittedCategoryRaw = (input as any).pricingCategory;
        if (customerPricingEnabled && submittedCategoryRaw) {
          const submittedCategory = tryNormalizePricingCategory(submittedCategoryRaw);
          if (!submittedCategory) {
            throw new BadRequestError("Invalid customer pricing category.");
          }
          if (submittedCategory !== customerPricingCategory) {
            throw new ForbiddenError(
              "Cannot override a registered customer's assigned pricing category."
            );
          }
        }
        savedCustomerDiscountType =
          (existingCustomer as any).discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
        const rawVal = Number((existingCustomer as any).discountPercent || 0);
        if (Number.isFinite(rawVal) && rawVal > 0) {
          savedCustomerDiscountValue =
            savedCustomerDiscountType === "PERCENTAGE"
              ? Math.min(100, Math.round(rawVal * 100) / 100)
              : Math.round(rawVal * 100) / 100;
        }
      } else if ((input as any).pricingCategory) {
        const submittedCategory = tryNormalizePricingCategory((input as any).pricingCategory);
        if (!submittedCategory) {
          throw new BadRequestError("Invalid customer pricing category.");
        }
        customerPricingCategory = submittedCategory;
      } else {
        const effectiveBranchAccess = await branchPricingAccessService.getEffectiveAccessForUser(
          companyId,
          { id: cashierId, role: userRole || UserRole.CASHIER, storeId: resolvedStoreId },
          resolvedStoreId
        );
        customerPricingCategory = effectiveBranchAccess.defaultCategory || "WALK_IN";
      }

      // Enforce Dynamic Branch-Based Pricing Category Access Control (server-side HTTP 403)
      await branchPricingAccessService.assertPricingCategoryAllowed(
        companyId,
        { id: cashierId, role: userRole || UserRole.CASHIER, storeId: resolvedStoreId },
        resolvedStoreId,
        customerPricingCategory
      );

      // 1. Validate all items, authoritative DB prices, whole-number qty/discounts & cashier cost-price floor BEFORE deducting stock
      let subtotal = 0;
      let totalTax = 0;

      // Resolve branch-specific warehouse for the active register's store (never deduct another branch's stock)
      const warehouse = await resolveWarehouseForStore(tx, companyId, resolvedStoreId);
      const createdMovementIds: string[] = [];
      const validatedLines: Array<
        ValidatedPosLine & {
          appliedPricingCategory: PricingCategoryCode | null;
          defaultUnitPrice: number;
          minPermittedUnitPrice: number;
          allocatedOverallDiscount: number;
          finalNetUnitPrice: number;
        }
      > = [];

      for (const item of input.items as any[]) {
        // Verify product belongs to the authenticated company and fetch authoritative pricing tiers
        const product = await tx.product.findFirst({
          where: { id: item.productId, companyId, isActive: true },
          select: {
            id: true,
            name: true,
            sellingPrice: true,
            costPrice: true,
            superWholesalePrice: true,
            wholesalePrice: true,
          },
        });
        if (!product) {
          throw new BadRequestError("One or more products in the cart are unavailable for your company.");
        }

        const quantity = validatePosQuantity(item.quantity, product.name);

        let variantRecord: { priceDiff?: any; costPrice?: any } | null = null;
        if (item.variantId && tx.productVariant?.findFirst) {
          variantRecord = await tx.productVariant.findFirst({
            where: {
              id: item.variantId,
              productId: item.productId,
              product: { companyId },
              isActive: true,
            },
            select: { priceDiff: true, costPrice: true },
          });
        }

        const variantPriceDiff = Number(variantRecord?.priceDiff || 0);
        const dbCostPrice =
          variantRecord?.costPrice !== undefined && variantRecord?.costPrice !== null
            ? variantRecord.costPrice
            : product.costPrice;

        let dbSellingPrice: number;
        let authoritativeFloorPrice: number;
        let appliedCategory: PricingCategoryCode | null = null;

        if (customerPricingEnabled) {
          const resolvedPricing = resolveProductPricingForCustomer(
            {
              name: product.name,
              costPrice: dbCostPrice,
              superWholesalePrice: (product as any).superWholesalePrice,
              wholesalePrice: (product as any).wholesalePrice,
              sellingPrice: product.sellingPrice,
            },
            customerPricingCategory,
            true
          );
          if (!resolvedPricing.hasValidPricing) {
            throw new BadRequestError(
              `Pricing tiers are missing or invalid for "${product.name}". Checkout is blocked until an administrator configures all required pricing tiers.`
            );
          }
          dbSellingPrice = addMoney(resolvedPricing.defaultUnitPrice, variantPriceDiff);
          authoritativeFloorPrice = addMoney(resolvedPricing.minPermittedUnitPrice, variantPriceDiff);
          appliedCategory = resolvedPricing.appliedPricingCategory;
        } else {
          dbSellingPrice =
            product.sellingPrice !== undefined && product.sellingPrice !== null
              ? addMoney(Number(product.sellingPrice), variantPriceDiff)
              : item.unitPrice;
          authoritativeFloorPrice = Number(dbCostPrice);
        }

        const validated = validatePosItemDiscountAndPrice({
          userRole: customerPricingEnabled ? UserRole.CASHIER : userRole,
          productName: product.name,
          quantity,
          clientUnitPrice: item.unitPrice,
          dbSellingPrice,
          dbCostPrice: authoritativeFloorPrice,
          rawLineDiscount: item.discountAmount,
          rawUnitDiscount: item.unitDiscount,
        });

        subtotal = addMoney(subtotal, validated.lineNetAfterItemDiscount);

        const rawTax = Number(item.taxAmount || 0);
        const cleanTax = rawTax > 0 ? roundMoney(rawTax) : 0;
        totalTax = addMoney(totalTax, cleanTax);

        validatedLines.push({
          productId: item.productId,
          variantId: item.variantId || null,
          size: item.size || null,
          color: item.color || null,
          productName: product.name,
          quantity,
          unitPrice: validated.unitPrice,
          unitCostPrice: authoritativeFloorPrice,
          unitDiscount: validated.unitDiscount,
          discountAmount: validated.discountAmount,
          lineNetAfterItemDiscount: validated.lineNetAfterItemDiscount,
          taxAmount: cleanTax,
          appliedPricingCategory: appliedCategory,
          defaultUnitPrice: dbSellingPrice,
          minPermittedUnitPrice: authoritativeFloorPrice,
          allocatedOverallDiscount: 0,
          finalNetUnitPrice: roundMoney(validated.lineNetAfterItemDiscount / quantity),
        });
      }

      // Backend-authoritative non-stacking order discount priority:
      // 1. Valid Coupon Discount > 2. Saved Customer Discount (Percentage % or Fixed Rs) > 3. Manual Order Discount
      let effectiveOrderDiscount = 0;
      let appliedCustomerDiscountType: "PERCENTAGE" | "FIXED" | null = null;
      let appliedCustomerDiscountPercent: number | null = null;
      let appliedCouponCode: string | null = null;
      const rawCouponCode = typeof (input as any).couponCode === "string"
        ? (input as any).couponCode.trim().toUpperCase()
        : "";

      if (rawCouponCode) {
        const coupon = await tx.coupon.findFirst({
          where: { companyId, code: rawCouponCode },
        });
        if (!coupon) {
          throw new BadRequestError(`Coupon code "${rawCouponCode}" was not found.`);
        }

        const evalResult = evaluateCouponForSubtotal(coupon, subtotal, "Asia/Karachi");
        if (!evalResult.valid) {
          throw new BadRequestError(evalResult.message);
        }

        const proposedCouponDiscount = Math.min(subtotal, Math.max(0, roundMoney(evalResult.discountAmount)));
        validateCashierOverallDiscountFloor({
          userRole,
          lines: validatedLines,
          subtotal,
          effectiveOrderDiscount: proposedCouponDiscount,
        });

        if (coupon.maxUses !== null && coupon.maxUses !== undefined) {
          const incremented = await tx.coupon.updateMany({
            where: {
              id: coupon.id,
              companyId,
              isActive: true,
              usedCount: { lt: coupon.maxUses },
            },
            data: { usedCount: { increment: 1 } },
          });
          if (incremented.count === 0) {
            throw new BadRequestError("Coupon usage limit has been reached.");
          }
        } else {
          await tx.coupon.update({
            where: { id: coupon.id },
            data: { usedCount: { increment: 1 } },
          });
        }

        // Priority 1: Authoritative coupon discount replaces customer & manual order discount
        effectiveOrderDiscount = proposedCouponDiscount;
        appliedCustomerDiscountType = null;
        appliedCustomerDiscountPercent = null;
        appliedCouponCode = coupon.code;
      } else if (savedCustomerDiscountValue > 0) {
        // Priority 2: Backend-authoritative customer saved discount (Percentage % or Fixed Rs)
        const computedCustomerDiscount =
          savedCustomerDiscountType === "FIXED"
            ? roundMoney(savedCustomerDiscountValue)
            : roundMoney((subtotal * savedCustomerDiscountValue) / 100);
        effectiveOrderDiscount = Math.min(subtotal, Math.max(0, computedCustomerDiscount));
        appliedCustomerDiscountType = savedCustomerDiscountType;
        appliedCustomerDiscountPercent = savedCustomerDiscountValue;

        validateCashierOverallDiscountFloor({
          userRole,
          lines: validatedLines,
          subtotal,
          effectiveOrderDiscount,
        });
      } else {
        // Priority 3: Manual order discount (only when no coupon and customer has 0 saved discount)
        const cleanManualOrderDiscount = validateManualOverallDiscount(input.orderDiscount);
        if (cleanManualOrderDiscount > subtotal) {
          throw new BadRequestError("Overall discount cannot exceed the eligible subtotal.");
        }
        effectiveOrderDiscount = cleanManualOrderDiscount;
        appliedCustomerDiscountType = null;
        appliedCustomerDiscountPercent = null;

        validateCashierOverallDiscountFloor({
          userRole,
          lines: validatedLines,
          subtotal,
          effectiveOrderDiscount,
        });
      }

      // Compute exact per-line allocated overall discount & final net unit price snapshots
      const floorAllocation = assertLinesRespectPricingFloor(
        validatedLines.map((l) => ({
          productName: l.productName,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          minPermittedUnitPrice: l.minPermittedUnitPrice,
          lineDiscount: l.discountAmount,
          appliedPricingCategory: l.appliedPricingCategory,
        })),
        effectiveOrderDiscount,
        customerPricingEnabled
      );
      for (let idx = 0; idx < validatedLines.length; idx++) {
        if (floorAllocation[idx]) {
          validatedLines[idx].allocatedOverallDiscount = floorAllocation[idx].allocatedOverallDiscount;
          validatedLines[idx].finalNetUnitPrice = floorAllocation[idx].finalNetUnitPrice;
        }
      }

      // 2. Deduct stock only after all quantity, discount, and cost-price validations pass
      for (const item of validatedLines) {
        if (item.variantId) {
          // Variant products: ProductVariant.stockQty is the authoritative per-variant sellable stock.
          // Atomic conditional decrement prevents concurrent overselling and negative inventory.
          const decremented = await tx.productVariant.updateMany({
            where: {
              id: item.variantId,
              productId: item.productId,
              product: { companyId },
              isActive: true,
              stockQty: { gte: item.quantity },
            },
            data: { stockQty: { decrement: item.quantity } },
          });

          if (decremented.count === 0) {
            const variant = await tx.productVariant.findFirst({
              where: { id: item.variantId, productId: item.productId, product: { companyId } },
              select: { stockQty: true, color: true, size: true },
            });
            throw new BadRequestError(
              `Insufficient stock for variant "${item.color || variant?.color || ""} - ${item.size || variant?.size || ""}". Available: ${variant ? Number(variant.stockQty) : 0}, Requested: ${item.quantity}`
            );
          }

          // Keep warehouse StockBalance synchronized when a matching balance row exists while protecting reserved stock
          if (warehouse) {
            const existingBal = tx.stockBalance?.findUnique
              ? await tx.stockBalance.findUnique({
                  where: { productId_warehouseId: { productId: item.productId, warehouseId: warehouse.id } },
                  select: { quantity: true },
                })
              : null;
            if (existingBal) {
              const balRes = await deductAvailableSellableStockTx(tx, item.productId, warehouse.id, item.quantity);
              if (!balRes.deducted) {
                throw new BadRequestError(
                  `Insufficient available sellable stock for product "${item.productName}". Available: ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), Requested: ${item.quantity}`
                );
              }
            }

            const mv = await tx.stockMovement.create({
              data: {
                productId: item.productId,
                warehouseId: warehouse.id,
                type: "SALE",
                quantity: item.quantity,
                referenceType: "POS_SALE",
              },
            });
            if (mv?.id) createdMovementIds.push(mv.id);
          }
        } else {
          // Non-variant products: warehouse StockBalance is the authoritative sellable stock.
          if (!warehouse) {
            throw new BadRequestError(
              `Insufficient stock for product "${item.productName}". Available: 0, Requested: ${item.quantity}`
            );
          }

          const balRes = await deductAvailableSellableStockTx(tx, item.productId, warehouse.id, item.quantity);
          if (!balRes.deducted) {
            throw new BadRequestError(
              `Insufficient available sellable stock for product "${item.productName}". Available: ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), Requested: ${item.quantity}`
            );
          }

          const mv = await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: warehouse.id,
              type: "SALE",
              quantity: item.quantity,
              referenceType: "POS_SALE",
            },
          });
          if (mv?.id) createdMovementIds.push(mv.id);
        }
      }

      // Validate optional manual invoice-level sales tax (PKR) without overwriting automatic product taxes
      const rawManualOrderTax = Number((input as any).orderTax || 0);
      if (!Number.isFinite(rawManualOrderTax) || rawManualOrderTax < 0) {
        throw new BadRequestError("Sales tax cannot be negative.");
      }
      const manualOrderTax = rawManualOrderTax > 0 ? roundMoney(rawManualOrderTax) : 0;
      const combinedTotalTax = roundMoney(addMoney(roundMoney(totalTax), manualOrderTax));

      // Calculate final total preserving existing tax order: subtotal - orderDiscount + combinedTotalTax + shippingFee
      const afterDiscount = Math.max(0, subMoney(subtotal, effectiveOrderDiscount));
      const afterTax = addMoney(afterDiscount, combinedTotalTax);
      const finalTotal = roundMoney(addMoney(afterTax, input.shippingFee || 0));

      // Calculate total paid across split or single tenders + optional Customer Advance utilization
      const paymentsList = Array.isArray(input.payments) ? input.payments : [];
      const totalPaid = paymentsList.reduce((sum, p) => addMoney(sum, p.amount), 0);

      // Customer Advance Utilization (not recorded as new cash tendered)
      const requestedAdvance = roundMoney(Math.max(0, Number((input as any).useAdvanceAmount || 0)));
      let advanceUsed = 0;
      if (requestedAdvance > 0) {
        if (!normalizedCustomerId || !customerCreditRecord) {
          throw new BadRequestError("Customer advance can only be applied to a registered customer.");
        }
        const totalAdvance = roundMoney(Number(customerCreditRecord.advanceBalance || 0));
        const committedOrderAdvance = await getCommittedOrderAdvanceTx(tx, companyId, normalizedCustomerId);
        const availableAdvance = roundMoney(Math.max(0, subMoney(totalAdvance, committedOrderAdvance)));
        if (requestedAdvance > availableAdvance) {
          throw new BadRequestError(
            committedOrderAdvance > 0
              ? `Requested advance (Rs ${requestedAdvance}) exceeds freely available customer advance (Rs ${availableAdvance}). Rs ${committedOrderAdvance} is committed to active Sales Orders.`
              : `Requested advance (Rs ${requestedAdvance}) exceeds available customer advance (Rs ${availableAdvance}).`
          );
        }
        advanceUsed = roundMoney(Math.min(requestedAdvance, finalTotal));
      }

      const appliedCashPaid = roundMoney(Math.min(totalPaid, Math.max(0, subMoney(finalTotal, advanceUsed))));
      const totalSettledAtCheckout = roundMoney(addMoney(appliedCashPaid, advanceUsed));
      const dueAmount = roundMoney(Math.max(0, subMoney(finalTotal, totalSettledAtCheckout)));

      // Walk-in customers without a registered account cannot create unpaid credit sales
      if (!normalizedCustomerId && dueAmount > 0) {
        throw new BadRequestError(
          "Insufficient cash tendered. Walk-in customer payment must cover the total payable amount; credit sales require a registered customer."
        );
      }

      const previousOutstanding = customerCreditRecord
        ? roundMoney(Number(customerCreditRecord.currentBalance || 0))
        : 0;

      // Credit limit, account status, and overdue enforcement for registered credit / partial sales
      let creditOverrideApplied = false;
      if (normalizedCustomerId && customerCreditRecord && dueAmount > 0) {
        const wantsOverride = Boolean((input as any).allowCreditOverride);
        const canOverride =
          wantsOverride &&
          customerCreditRecord.allowCreditOverride !== false &&
          hasPermission(userRole, "customers.credit.override_limit");

        if (customerCreditRecord.creditAccountStatus === "BLOCKED") {
          throw new ForbiddenError("This customer's credit account is BLOCKED. Credit sales are not permitted.");
        }
        if (customerCreditRecord.allowCredit === false && !canOverride) {
          throw new ForbiddenError(
            "Credit sales are disabled for this customer. Collect full payment or use an authorized override."
          );
        }
        if (customerCreditRecord.blockCreditIfOverdue && tx.sale?.findMany) {
          const openSales = await tx.sale.findMany({
            where: {
              companyId,
              customerId: normalizedCustomerId,
              status: { notIn: ["CANCELLED", "VOIDED"] },
              dueAmount: { gt: 0 },
              dueDate: { not: null },
            },
            select: { dueDate: true, dueAmount: true },
          });
          const hasOverdue = openSales.some((os: any) => isInvoiceOverdue(os.dueDate, Number(os.dueAmount || 0)));
          if (hasOverdue && !canOverride) {
            throw new ForbiddenError(
              "Customer has overdue invoices and credit is blocked until overdue balances are cleared."
            );
          }
          if (hasOverdue && canOverride) creditOverrideApplied = true;
        }
        const creditLimit = roundMoney(Number(customerCreditRecord.creditLimit || 0));
        const projectedOutstanding = roundMoney(addMoney(previousOutstanding, dueAmount));
        if (creditLimit > 0 && projectedOutstanding > creditLimit) {
          if (!canOverride) {
            throw new ForbiddenError(
              `Credit limit exceeded. Credit limit: Rs ${creditLimit}, Projected outstanding: Rs ${projectedOutstanding}.`
            );
          }
          creditOverrideApplied = true;
        }
      }

      // Compute invoice due date when dueAmount > 0
      let resolvedDueDate: Date | null = null;
      if ((input as any).dueDate) {
        const parsedDue = new Date((input as any).dueDate);
        if (!Number.isNaN(parsedDue.getTime())) resolvedDueDate = parsedDue;
      } else if (dueAmount > 0 && customerCreditRecord) {
        const defaultDays = Number(customerCreditRecord.defaultDueDays ?? 30);
        if (Number.isFinite(defaultDays) && defaultDays >= 0) {
          resolvedDueDate = new Date(Date.now() + defaultDays * 24 * 60 * 60 * 1000);
        }
      }

      // Generate invoice number using company configured prefix (defaults to "INV-")
      let invoicePrefix = "INV-";
      const prefixRecords = await tx.setting.findMany({
        where: { companyId, group: "BUSINESS", key: { in: ["invoice", "prefixes"] } },
      });
      for (const rec of prefixRecords) {
        try {
          const parsed = JSON.parse(rec.value);
          if (rec.key === "invoice" && typeof parsed?.prefix === "string" && parsed.prefix.trim()) {
            invoicePrefix = parsed.prefix.trim();
            break;
          }
          if (rec.key === "prefixes" && typeof parsed?.posInvoice === "string" && parsed.posInvoice.trim()) {
            invoicePrefix = parsed.posInvoice.trim();
          }
        } catch {
          // ignore malformed JSON and fall back to default
        }
      }
      const cleanPrefix = invoicePrefix.endsWith("-") ? invoicePrefix : `${invoicePrefix}-`;
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const countToday = await tx.sale.count({ where: { companyId } });
      const invoiceNumber = `${cleanPrefix}${dateStr}-${String(countToday + 1).padStart(4, "0")}`;

      const activeStore: any = activeSession.register?.store || null;
      const invoiceSnapshot = await storeInvoiceSettingsService.resolveSaleInvoiceSnapshot(
        tx,
        companyId,
        resolvedStoreId,
        activeStore
      );
      const storeAddressSnapshot = invoiceSnapshot.storeAddressSnapshot;
      const storePhoneSnapshot = invoiceSnapshot.storePhoneSnapshot;
      const storeWhatsappSnapshot = invoiceSnapshot.storeWhatsappSnapshot;

      // Create Sale record linked to the active cash register session
      const sale = await tx.sale.create({
        data: {
          companyId,
          storeId: resolvedStoreId,
          storeAddressSnapshot,
          storePhoneSnapshot,
          storeWhatsappSnapshot,
          invoiceSettingsSnapshot: invoiceSnapshot.invoiceSettingsSnapshot,
          registerSessionId: activeSession.id,
          customerId: normalizedCustomerId,
          cashierId,
          invoiceNumber,
          channel: input.channel,
          subtotal: roundMoney(subtotal),
          discountAmount: roundMoney(effectiveOrderDiscount),
          customerDiscountType: appliedCustomerDiscountType,
          customerDiscountPercent: appliedCustomerDiscountPercent,
          ...(customerPricingEnabled ? { customerPricingCategory } : {}),
          taxAmount: combinedTotalTax,
          shippingFee: roundMoney(input.shippingFee || 0),
          totalAmount: finalTotal,
          paidAmount: roundMoney(totalSettledAtCheckout),
          dueAmount,
          status: "COMPLETED",
          paymentStatus: dueAmount === 0 ? "PAID" : totalSettledAtCheckout > 0 ? "PARTIAL" : "DUE",
          ...(resolvedDueDate ? { dueDate: resolvedDueDate } : {}),
          notes: appliedCouponCode
            ? [input.notes?.trim(), `Coupon: ${appliedCouponCode}`].filter(Boolean).join(" | ")
            : input.notes,
          items: {
            create: validatedLines.map((i) => ({
              productId: i.productId,
              variantId: i.variantId || null,
              size: i.size || null,
              color: i.color || null,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              ...(customerPricingEnabled
                ? {
                    appliedPricingCategory: i.appliedPricingCategory,
                    defaultUnitPrice: i.defaultUnitPrice,
                    minPermittedUnitPrice: i.minPermittedUnitPrice,
                    allocatedOverallDiscount: i.allocatedOverallDiscount,
                    finalNetUnitPrice: i.finalNetUnitPrice,
                  }
                : {}),
              discountAmount: i.discountAmount || 0,
              taxAmount: i.taxAmount,
              totalPrice: roundMoney(i.lineNetAfterItemDiscount),
            })),
          },
          payments: {
            create: paymentsList.map((p) => ({
              method: p.method,
              amount: roundMoney(p.amount),
              referenceNumber: p.referenceNumber,
            })),
          },
        },
        include: {
          items: { include: { product: true, variant: true } },
          payments: true,
          customer: true,
          cashier: { select: { id: true, name: true, email: true } },
        },
      });

      if (createdMovementIds.length > 0 && tx.stockMovement?.updateMany) {
        await tx.stockMovement.updateMany({
          where: { id: { in: createdMovementIds } },
          data: { referenceId: sale.id },
        });
      }

      // Atomic customer advance deduction + continuous lifetime ledger posting for registered customers
      const totalOutstandingAfter = roundMoney(addMoney(previousOutstanding, dueAmount));
      if (normalizedCustomerId) {
        if (advanceUsed > 0 && tx.customer?.update) {
          await tx.customer.update({
            where: { id: normalizedCustomerId },
            data: { advanceBalance: { decrement: advanceUsed } },
          });
        }

        const saleTime = sale.createdAt instanceof Date ? sale.createdAt : new Date();
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: resolvedStoreId,
          customerId: normalizedCustomerId,
          createdById: cashierId,
          entryType: "SALE_INVOICE",
          sourceType: "SALE",
          sourceId: sale.id,
          referenceNumber: sale.invoiceNumber,
          idempotencyKey: `SALE-INV-${sale.id}`,
          description: `Sales Invoice ${sale.invoiceNumber}`,
          debit: finalTotal,
          credit: 0,
          effectiveDate: saleTime,
        });

        if (appliedCashPaid > 0) {
          const primaryMethod = paymentsList.length > 1 ? "SPLIT" : paymentsList[0]?.method || "CASH";
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: resolvedStoreId,
            customerId: normalizedCustomerId,
            createdById: cashierId,
            entryType: "CHECKOUT_PAYMENT",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: sale.invoiceNumber,
            idempotencyKey: `SALE-PAY-${sale.id}`,
            paymentMethod: primaryMethod,
            description: `Payment against Invoice ${sale.invoiceNumber} (${primaryMethod})`,
            debit: 0,
            credit: appliedCashPaid,
            effectiveDate: new Date(saleTime.getTime() + 1000),
          });
        }

        if (advanceUsed > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: resolvedStoreId,
            customerId: normalizedCustomerId,
            createdById: cashierId,
            entryType: "ADVANCE_UTILIZATION",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: sale.invoiceNumber,
            idempotencyKey: `SALE-ADV-${sale.id}`,
            paymentMethod: "CUSTOMER_ADVANCE",
            description: `Customer Advance applied to Invoice ${sale.invoiceNumber}`,
            debit: 0,
            credit: advanceUsed,
            advanceDelta: -advanceUsed,
            effectiveDate: new Date(saleTime.getTime() + 2000),
          });
        }

        if (creditOverrideApplied && tx.auditLog?.create) {
          await tx.auditLog.create({
            data: {
              userId: cashierId,
              action: "CUSTOMER_CREDIT_LIMIT_OVERRIDE",
              entityType: "SALE",
              entityId: sale.id,
              newValues: JSON.stringify({
                invoiceNumber: sale.invoiceNumber,
                customerId: normalizedCustomerId,
                previousOutstanding,
                dueAmount,
                totalOutstandingAfter,
                reason: (input as any).overrideReason || "Authorized credit override",
              }),
            },
          });
        }
      }

      const regDisplay = formatRegisterDisplay(activeSession.register);
      return {
        saleId: sale.id,
        invoiceNumber: sale.invoiceNumber,
        storeId: resolvedStoreId,
        storeName: activeStore?.name || "",
        storeAddress: storeAddressSnapshot || "",
        storePhone: storePhoneSnapshot || "",
        storeWhatsapp: storeWhatsappSnapshot || "",
        storeAddressSnapshot,
        storePhoneSnapshot,
        storeWhatsappSnapshot,
        invoiceSettingsSnapshot: invoiceSnapshot.invoiceSettingsSnapshot,
        invoiceSettings: invoiceSnapshot.invoiceSettings,
        registerId: activeSession.registerId,
        registerName: regDisplay.registerName,
        registerNumber: regDisplay.registerNumber,
        registerReference: regDisplay.registerReference,
        registerSessionId: activeSession.id,
        couponCode: appliedCouponCode,
        cashierName: sale.cashier?.name || sale.cashier?.email || "",
        customerName: sale.customer?.name || "Walk-in Customer",
        customerPhone: sale.customer?.phone || "",
        customerAddress: sale.customer?.address || "",
        notes: sale.notes || "",
        subtotal: Number(sale.subtotal),
        discountAmount: Number(sale.discountAmount),
        customerDiscountType: appliedCustomerDiscountType,
        customerDiscountPercent: appliedCustomerDiscountPercent,
        taxAmount: Number(sale.taxAmount),
        shippingFee: Number(sale.shippingFee),
        totalAmount: Number(sale.totalAmount),
        paidAmount: Number(sale.paidAmount),
        dueAmount: Number(sale.dueAmount),
        advanceUsed,
        dueDate: resolvedDueDate ? resolvedDueDate.toISOString() : null,
        customerCreditSummary: normalizedCustomerId
          ? {
              previousOutstanding,
              newInvoiceAmount: finalTotal,
              paymentReceived: appliedCashPaid,
              advanceUsed,
              newInvoiceDue: dueAmount,
              totalOutstandingAfter,
            }
          : null,
        changeDue: Math.max(0, roundMoney(subMoney(totalPaid, Math.max(0, subMoney(finalTotal, advanceUsed))))),
        status: sale.status,
        paymentStatus: sale.paymentStatus,
        createdAt: sale.createdAt.toISOString(),
        items: sale.items.map((it) => ({
          name: it.product.name,
          articleCode: it.product.articleCode || null,
          sku: it.product.sku || null,
          size: it.size,
          color: it.color,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          discountAmount: Number(it.discountAmount || 0),
          taxAmount: Number(it.taxAmount || 0),
          totalPrice: Number(it.totalPrice),
        })),
        payments: sale.payments.map((pm) => ({
          method: pm.method,
          amount: Number(pm.amount),
        })),
      };
    });
  }

  // Cash Register Context (Authorized Branch & Register Resolution for Login/POS)
  async getRegisterContext(scope: {
    companyId: string;
    userId: string;
    role: UserRole;
    userStoreId?: string | null;
  }) {
    const multiBranch = isMultiBranchRole(scope.role);
    const activeSession = await this.getActiveRegister(scope.companyId, scope.userId);
    const savedRegisterId = await getUserAssignedRegisterId(prisma, scope.companyId, scope.userId);

    const stores =
      !multiBranch && !scope.userStoreId
        ? []
        : await prisma.store.findMany({
            where: {
              companyId: scope.companyId,
              isActive: true,
              ...(!multiBranch && scope.userStoreId ? { id: scope.userStoreId } : {}),
            },
            include: {
              registers: {
                where: { isActive: true },
                orderBy: { createdAt: "asc" },
              },
            },
            orderBy: { name: "asc" },
          });

    const eligibleStores = stores.map((st) => ({
      id: st.id,
      name: st.name,
      code: st.code,
      registers: (st.registers || []).map((reg) => ({
        id: reg.id,
        storeId: reg.storeId,
        name: reg.name,
        ...formatRegisterDisplay(reg),
      })),
    }));

    let configurationError: string | null = null;
    let assignedStore: (typeof eligibleStores)[number] | null = null;
    let assignedRegister: (typeof eligibleStores)[number]["registers"][number] | null = null;

    if (!multiBranch) {
      if (!scope.userStoreId) {
        configurationError = UNASSIGNED_STORE_SETUP_MESSAGE;
      } else {
        assignedStore = eligibleStores.find((s) => s.id === scope.userStoreId) || null;
        if (!assignedStore) {
          configurationError =
            "Your assigned store/branch is inactive or unavailable. Please contact an administrator.";
        } else if (assignedStore.registers.length === 0) {
          configurationError = `No active cash register is configured for branch "${assignedStore.name}". Please contact an administrator.`;
        } else {
          if (savedRegisterId) {
            assignedRegister =
              assignedStore.registers.find((r) => r.id === savedRegisterId) || null;
          }
          if (!assignedRegister && assignedStore.registers.length === 1) {
            assignedRegister = assignedStore.registers[0];
          }
          if (!assignedRegister && assignedStore.registers.length > 1) {
            configurationError = `Multiple cash registers exist in "${assignedStore.name}". Please ask an administrator to assign your specific register.`;
          }
        }
      }
    } else {
      assignedStore =
        eligibleStores.find((s) => s.id === scope.userStoreId) || eligibleStores[0] || null;
      if (assignedStore) {
        assignedRegister =
          (savedRegisterId
            ? assignedStore.registers.find((r) => r.id === savedRegisterId)
            : null) ||
          assignedStore.registers[0] ||
          null;
      }
    }

    return {
      isMultiBranch: multiBranch,
      assignedStoreId: assignedStore?.id || null,
      assignedStoreName: assignedStore?.name || "",
      assignedRegisterId: assignedRegister?.id || null,
      assignedRegisterName: assignedRegister?.registerName || "",
      assignedRegisterNumber: assignedRegister?.registerNumber || null,
      assignedRegisterReference: assignedRegister?.registerReference || "",
      eligibleStores,
      configurationError,
      activeSession,
    };
  }

  // Cash Register Sessions
  async openRegister(
    companyId: string,
    storeId: string | null,
    userId: string,
    openingFloat: number,
    options?: {
      role?: UserRole;
      requestedStoreId?: string | null;
      requestedRegisterId?: string | null;
    }
  ) {
    if (!Number.isFinite(openingFloat) || openingFloat < 0) {
      throw new BadRequestError("Opening cash amount must be a valid non-negative number.");
    }

    const cleanOpening = roundMoney(openingFloat);
    const effectiveRole = options?.role ?? (storeId ? UserRole.CASHIER : UserRole.ADMIN);

    return await prisma.$transaction(async (tx) => {
      // Prevent duplicate active register sessions for this cashier in this company
      const existing = await tx.cashRegisterSession.findFirst({
        where: {
          userId,
          status: "OPEN",
          register: { store: { companyId } },
        },
      });

      if (existing) {
        throw new AppError(409, "An active cash register shift is already open for your account.");
      }

      // Strictly resolve & authorize the store and cash register (never silently hijack REG: 01 across branches)
      const register = await resolveAuthorizedRegisterForOpen(tx, {
        companyId,
        userId,
        role: effectiveRole,
        userStoreId: storeId,
        requestedStoreId: options?.requestedStoreId ?? null,
        requestedRegisterId: options?.requestedRegisterId ?? null,
      });

      const session = await tx.cashRegisterSession.create({
        data: {
          registerId: register.id,
          userId,
          openingFloat: cleanOpening,
          cashIn: 0,
          cashOut: 0,
          status: "OPEN",
        },
        include: {
          register: { include: { store: true } },
          user: { select: { id: true, name: true, email: true } },
          sales: { include: { payments: true } },
        },
      });

      return computeSessionReconciliation(session, 0);
    });
  }

  async recordCashMovement(
    companyId: string,
    userId: string,
    sessionId: string,
    type: "IN" | "OUT",
    amount: number
  ) {
    if (!sessionId || typeof sessionId !== "string") {
      throw new BadRequestError("Cash register session ID is required.");
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Cash movement amount must be greater than zero.");
    }

    const cleanAmount = roundMoney(amount);

    const session = await prisma.cashRegisterSession.findFirst({
      where: {
        id: sessionId,
        status: "OPEN",
        register: { store: { companyId } },
      },
      include: {
        register: { include: { store: true } },
        user: { select: { id: true, name: true, email: true } },
        sales: { include: { payments: true } },
      },
    });

    if (!session) {
      throw new NotFoundError("Active cash register session not found.");
    }

    if (session.userId !== userId) {
      throw new ForbiddenError("You can only record cash movements on your own active register session.");
    }

    const updated = await prisma.cashRegisterSession.update({
      where: { id: session.id },
      data:
        type === "IN"
          ? { cashIn: roundMoney(addMoney(Number((session as any).cashIn || 0), cleanAmount)) }
          : { cashOut: roundMoney(addMoney(Number((session as any).cashOut || 0), cleanAmount)) },
      include: {
        register: { include: { store: true } },
        user: { select: { id: true, name: true, email: true } },
        sales: { include: { payments: true } },
      },
    });

    const [cashRefunds, cashCustomerPayments, cashExpenses] = await Promise.all([
      this.getCashRefundsForSession(companyId, updated),
      this.getCashCustomerPaymentsForSession(companyId, updated.id),
      this.getCashExpensesForSession(companyId, updated.id),
    ]);
    return computeSessionReconciliation(updated, cashRefunds, cashCustomerPayments, cashExpenses);
  }

  async closeRegister(
    companyId: string,
    userId: string,
    sessionId: string,
    closingCash: number,
    closingNotes?: string
  ) {
    if (!sessionId || typeof sessionId !== "string") {
      throw new BadRequestError("Cash register session ID is required.");
    }
    if (!Number.isFinite(closingCash) || closingCash < 0) {
      throw new BadRequestError("Actual closing cash must be a valid non-negative number.");
    }

    const cleanClosing = roundMoney(closingCash);

    const session = await prisma.cashRegisterSession.findFirst({
      where: {
        id: sessionId,
        register: { store: { companyId } },
      },
      include: {
        register: { include: { store: true } },
        user: { select: { id: true, name: true, email: true } },
        sales: { include: { payments: true } },
      },
    });

    if (!session) {
      throw new NotFoundError("Cash register session not found.");
    }

    if (session.status === "CLOSED") {
      throw new AppError(409, "This cash register session is already closed.");
    }

    const [cashRefunds, cashCustomerPayments, cashExpenses] = await Promise.all([
      this.getCashRefundsForSession(companyId, session),
      this.getCashCustomerPaymentsForSession(companyId, session.id),
      this.getCashExpensesForSession(companyId, session.id),
    ]);
    const preview = computeSessionReconciliation(session, cashRefunds, cashCustomerPayments, cashExpenses);
    const expectedCash = preview.expectedCash;
    const difference = roundMoney(subMoney(cleanClosing, expectedCash));
    const trimmedNotes = typeof closingNotes === "string" ? closingNotes.trim() : "";

    if (difference !== 0 && !trimmedNotes) {
      throw new BadRequestError(
        `A closing reason is required when closing a shift with a cash ${difference > 0 ? "excess" : "shortage"}.`
      );
    }

    const updated = await prisma.cashRegisterSession.update({
      where: { id: session.id },
      data: {
        closingCash: cleanClosing,
        expectedCash,
        difference,
        closingNotes: trimmedNotes || null,
        closedById: userId,
        closedAt: new Date(),
        status: "CLOSED",
      },
      include: {
        register: { include: { store: true } },
        user: { select: { id: true, name: true, email: true } },
        sales: { include: { payments: true } },
      },
    });

    const summary = computeSessionReconciliation(updated, cashRefunds, cashCustomerPayments, cashExpenses);
    return {
      session: updated,
      ...summary,
    };
  }

  async getActiveRegister(companyId: string, userId: string) {
    const session = await prisma.cashRegisterSession.findFirst({
      where: {
        userId,
        status: "OPEN",
        register: { store: { companyId } },
      },
      include: {
        register: { include: { store: true } },
        user: { select: { id: true, name: true, email: true } },
        sales: { include: { payments: true } },
      },
      orderBy: { openedAt: "desc" },
    });

    if (!session) return null;

    const [cashRefunds, cashCustomerPayments, cashExpenses] = await Promise.all([
      this.getCashRefundsForSession(companyId, session),
      this.getCashCustomerPaymentsForSession(companyId, session.id),
      this.getCashExpensesForSession(companyId, session.id),
    ]);
    return computeSessionReconciliation(session, cashRefunds, cashCustomerPayments, cashExpenses);
  }

  /**
   * Company-scoped Cash Register Overview & Shift History for Dashboard & POS.
   * Defaults to today's sessions in the configured business timezone.
   */
  async getRegisterOverview(companyId: string, filters: RegisterHistoryFilters = {}) {
    // Load configured business timezone (default Asia/Karachi)
    let timezone = "Asia/Karachi";
    const locSetting = await prisma.setting.findFirst({
      where: { companyId, group: "BUSINESS", key: "localization" },
    });
    if (locSetting?.value) {
      try {
        const parsed = JSON.parse(locSetting.value);
        if (parsed?.timezone) timezone = String(parsed.timezone);
      } catch {
        // use default
      }
    }

    let rangeStart: Date;
    let rangeEnd: Date;
    if (filters.startDate && filters.endDate) {
      rangeStart = new Date(filters.startDate);
      rangeEnd = new Date(filters.endDate);
    } else {
      const today = getTodayBoundsForTimezone(timezone);
      rangeStart = today.start;
      rangeEnd = today.end;
    }

    const sessionWhere: any = {
      register: {
        store: {
          companyId,
          ...(filters.storeId ? { id: filters.storeId } : {}),
        },
        ...(filters.registerId ? { id: filters.registerId } : {}),
      },
      ...(filters.cashierId ? { userId: filters.cashierId } : {}),
      openedAt: { gte: rangeStart, lte: rangeEnd },
    };

    const [sessions, openSessions, stores, registers, cashiers] = await Promise.all([
      prisma.cashRegisterSession.findMany({
        where: sessionWhere,
        include: {
          register: { include: { store: true } },
          user: { select: { id: true, name: true, email: true } },
          sales: { include: { payments: true } },
        },
        orderBy: { openedAt: "desc" },
      }),
      prisma.cashRegisterSession.findMany({
        where: {
          status: "OPEN",
          register: {
            store: {
              companyId,
              ...(filters.storeId ? { id: filters.storeId } : {}),
            },
            ...(filters.registerId ? { id: filters.registerId } : {}),
          },
          ...(filters.cashierId ? { userId: filters.cashierId } : {}),
        },
        include: {
          register: { include: { store: true } },
          user: { select: { id: true, name: true, email: true } },
          sales: { include: { payments: true } },
        },
        orderBy: { openedAt: "desc" },
      }),
      prisma.store.findMany({
        where: { companyId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.cashRegister.findMany({
        where: { store: { companyId } },
        select: { id: true, name: true, storeId: true },
        orderBy: { name: "asc" },
      }),
      prisma.user.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true, email: true },
        orderBy: { name: "asc" },
      }),
    ]);

    // Merge any currently open session that started before today's midnight so active shift is always visible
    const sessionMap = new Map<string, any>();
    for (const s of openSessions) sessionMap.set(s.id, s);
    for (const s of sessions) sessionMap.set(s.id, s);
    const mergedSessions = Array.from(sessionMap.values()).sort(
      (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
    );

    const reconciledSessions = await Promise.all(
      mergedSessions.map(async (s) => {
        const [cashRefunds, cashCustomerPayments, cashExpenses] = await Promise.all([
          this.getCashRefundsForSession(companyId, s),
          this.getCashCustomerPaymentsForSession(companyId, s.id),
          this.getCashExpensesForSession(companyId, s.id),
        ]);
        return computeSessionReconciliation(s, cashRefunds, cashCustomerPayments, cashExpenses);
      })
    );

    // Current active shift (most recent OPEN session) vs latest closed shift
    const activeShift = reconciledSessions.find((s) => s.status === "OPEN") || null;
    const latestClosedShift = reconciledSessions.find((s) => s.status === "CLOSED") || null;

    // Clearly distinguish active shift values from closed-shift history — never blindly combine opening cash across shifts
    let summary: {
      scope: "ACTIVE_SHIFT" | "CLOSED_SHIFT" | "NONE";
      status: "OPEN" | "CLOSED" | "NOT_STARTED";
      openingCash: number;
      totalCashSales: number;
      expectedClosingCash: number;
      actualClosingCash: number | null;
      cashDifference: number | null;
      cashRefundsTotal: number;
      cardSalesTotal: number;
      bankSalesTotal: number;
      activeRegisterName: string | null;
      activeCashierName: string | null;
      shiftCount: number;
    };

    if (activeShift) {
      summary = {
        scope: "ACTIVE_SHIFT",
        status: "OPEN",
        openingCash: activeShift.openingFloat,
        totalCashSales: activeShift.cashSalesTotal,
        expectedClosingCash: activeShift.expectedCash,
        actualClosingCash: null, // Pending while open — never fabricate 0
        cashDifference: null,
        cashRefundsTotal: activeShift.cashRefundsTotal,
        cardSalesTotal: activeShift.cardSalesTotal,
        bankSalesTotal: activeShift.bankSalesTotal,
        activeRegisterName: activeShift.registerName,
        activeCashierName: activeShift.cashierName,
        shiftCount: reconciledSessions.length,
      };
    } else if (latestClosedShift) {
      summary = {
        scope: "CLOSED_SHIFT",
        status: "CLOSED",
        openingCash: latestClosedShift.openingFloat,
        totalCashSales: latestClosedShift.cashSalesTotal,
        expectedClosingCash: latestClosedShift.expectedCash,
        actualClosingCash: latestClosedShift.closingCash,
        cashDifference: latestClosedShift.difference,
        cashRefundsTotal: latestClosedShift.cashRefundsTotal,
        cardSalesTotal: latestClosedShift.cardSalesTotal,
        bankSalesTotal: latestClosedShift.bankSalesTotal,
        activeRegisterName: latestClosedShift.registerName,
        activeCashierName: latestClosedShift.cashierName,
        shiftCount: reconciledSessions.length,
      };
    } else {
      summary = {
        scope: "NONE",
        status: "NOT_STARTED",
        openingCash: 0,
        totalCashSales: 0,
        expectedClosingCash: 0,
        actualClosingCash: null,
        cashDifference: null,
        cashRefundsTotal: 0,
        cardSalesTotal: 0,
        bankSalesTotal: 0,
        activeRegisterName: null,
        activeCashierName: null,
        shiftCount: 0,
      };
    }

    return {
      timezone,
      rangeStart: rangeStart.toISOString(),
      rangeEnd: rangeEnd.toISOString(),
      summary,
      activeShift,
      sessions: reconciledSessions,
      filterOptions: { stores, registers, cashiers },
    };
  }

  // Thermal Receipt Data Formatter (58mm and 80mm format)
  private formatReceiptPayload(sale: any) {
    const regDisplay = sale.registerSession?.register
      ? formatRegisterDisplay(sale.registerSession.register)
      : null;
    let parsedInvoiceSettings: any = null;
    if (typeof sale.invoiceSettingsSnapshot === "string" && sale.invoiceSettingsSnapshot.trim()) {
      try {
        parsedInvoiceSettings = JSON.parse(sale.invoiceSettingsSnapshot);
      } catch {
        parsedInvoiceSettings = null;
      }
    } else if (sale.store?.invoiceSetting) {
      const s = sale.store.invoiceSetting;
      parsedInvoiceSettings = {
        storeId: sale.storeId || sale.store?.id || null,
        storeName: sale.store?.name || "",
        storeAddress: (s.storeAddress ?? sale.store?.address ?? "").trim(),
        phone: (s.phone ?? sale.store?.phone ?? "").trim(),
        whatsapp: (s.whatsapp ?? sale.store?.whatsapp ?? "").trim(),
        email: (s.email ?? "").trim(),
        website: (s.website ?? "").trim(),
        logo: (s.logo ?? "").trim(),
        receiptHeaderMessage: (s.receiptHeaderMessage ?? "").trim(),
        receiptFooterMessage: (s.receiptFooterMessage ?? "").trim(),
        showInvoiceBarcode: Boolean(s.showInvoiceBarcode ?? true),
        showCashierName: Boolean(s.showCashierName ?? true),
        showCustomerName: Boolean(s.showCustomerName ?? true),
        policyTerms: (s.policyTerms ?? "").trim(),
      };
    }

    const hasContactSnapshot =
      Boolean(parsedInvoiceSettings) ||
      (typeof sale.storeAddressSnapshot === "string" && sale.storeAddressSnapshot.trim().length > 0) ||
      (typeof sale.storePhoneSnapshot === "string" && sale.storePhoneSnapshot.trim().length > 0) ||
      (typeof sale.storeWhatsappSnapshot === "string" && sale.storeWhatsappSnapshot.trim().length > 0);
    const resolvedStoreAddress = parsedInvoiceSettings
      ? (parsedInvoiceSettings.storeAddress || "").trim()
      : hasContactSnapshot
        ? (sale.storeAddressSnapshot || "").trim()
        : (sale.store?.address || "").trim();
    const resolvedStorePhone = parsedInvoiceSettings
      ? (parsedInvoiceSettings.phone || "").trim()
      : hasContactSnapshot
        ? (sale.storePhoneSnapshot || "").trim()
        : (sale.store?.phone || "").trim();
    const resolvedStoreWhatsapp = parsedInvoiceSettings
      ? (parsedInvoiceSettings.whatsapp || "").trim()
      : hasContactSnapshot
        ? (sale.storeWhatsappSnapshot || "").trim()
        : (sale.store?.whatsapp || "").trim();

    return {
      saleId: sale.id,
      companyName: sale.company.name,
      storeId: sale.storeId || sale.store?.id || null,
      storeName: sale.store?.name || "",
      storeAddress: resolvedStoreAddress,
      storePhone: resolvedStorePhone,
      storeWhatsapp: resolvedStoreWhatsapp,
      storeAddressSnapshot: sale.storeAddressSnapshot ?? null,
      storePhoneSnapshot: sale.storePhoneSnapshot ?? null,
      storeWhatsappSnapshot: sale.storeWhatsappSnapshot ?? null,
      invoiceSettingsSnapshot: sale.invoiceSettingsSnapshot ?? null,
      invoiceSettings: parsedInvoiceSettings,
      registerId: sale.registerSession?.registerId || null,
      registerName: regDisplay?.registerName || "",
      registerNumber: regDisplay?.registerNumber || null,
      registerReference: regDisplay?.registerReference || "",
      invoiceNumber: sale.invoiceNumber,
      date: sale.createdAt.toLocaleDateString(),
      time: sale.createdAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      createdAt: sale.createdAt.toISOString(),
      cashier: sale.cashier.name,
      cashierName: sale.cashier.name,
      customer: sale.customer?.name || "Walk-in Customer",
      customerName: sale.customer?.name || "Walk-in Customer",
      customerPhone: sale.customer?.phone || "",
      customerAddress: sale.customer?.address || "",
      notes: sale.notes || "",
      items: sale.items.map((i: any) => ({
        name: i.product.name,
        articleCode: i.product?.articleCode || null,
        size: i.size || i.variant?.size || null,
        color: i.color || i.variant?.color || null,
        sku: i.variant ? i.variant.sku : i.product.sku,
        quantity: Number(i.quantity),
        unitPrice: Number(i.unitPrice),
        discountAmount: Number(i.discountAmount || 0),
        taxAmount: Number(i.taxAmount || 0),
        totalPrice: Number(i.totalPrice),
      })),
      subtotal: Number(sale.subtotal),
      discountAmount: Number(sale.discountAmount),
      customerDiscountType: sale.customerDiscountType || null,
      customerDiscountPercent:
        sale.customerDiscountPercent !== null && sale.customerDiscountPercent !== undefined
          ? Number(sale.customerDiscountPercent)
          : null,
      taxAmount: Number(sale.taxAmount),
      shippingFee: Number(sale.shippingFee),
      totalAmount: Number(sale.totalAmount),
      paidAmount: Number(sale.paidAmount),
      dueAmount: Number(sale.dueAmount),
      paymentStatus: sale.paymentStatus,
      payments: sale.payments.map((p: any) => ({
        method: p.method,
        amount: Number(p.amount),
      })),
    };
  }

  async getReceiptData(
    saleId: string,
    companyId?: string,
    authScope?: { role?: UserRole; userStoreId?: string | null }
  ) {
    const sale = await prisma.sale.findFirst({
      where: {
        id: saleId,
        ...(companyId ? { companyId } : {}),
      },
      include: {
        company: true,
        store: { include: { invoiceSetting: true } },
        registerSession: { include: { register: true } },
        cashier: true,
        customer: true,
        items: { include: { product: true, variant: true } },
        payments: true,
      },
    });

    if (!sale) return null;
    if (authScope?.role) {
      const authorizedStore = resolveReadOnlyStoreScope(
        authScope.role,
        authScope.userStoreId,
        sale.storeId,
        "You are not authorized to view receipts from another store/branch."
      );
      if (authorizedStore && sale.storeId !== authorizedStore) {
        throw new ForbiddenError("You are not authorized to view receipts from another store/branch.");
      }
    }
    return this.formatReceiptPayload(sale);
  }

  async getLatestReceiptData(scope: {
    companyId: string;
    userId: string;
    role: UserRole;
    userStoreId?: string | null;
  }) {
    const receiptInclude = {
      company: true,
      store: { include: { invoiceSetting: true } },
      registerSession: { include: { register: true } },
      cashier: true,
      customer: true,
      items: { include: { product: true, variant: true } },
      payments: true,
    };

    // 1. Prefer most recent COMPLETED sale from the user's active register shift
    const activeSession = await prisma.cashRegisterSession.findFirst({
      where: {
        userId: scope.userId,
        status: "OPEN",
        register: { store: { companyId: scope.companyId } },
      },
      select: { id: true, register: { select: { storeId: true } } },
      orderBy: { openedAt: "desc" },
    });

    if (activeSession) {
      const shiftSale = await prisma.sale.findFirst({
        where: {
          companyId: scope.companyId,
          registerSessionId: activeSession.id,
          status: "COMPLETED",
        },
        include: receiptInclude,
        orderBy: { createdAt: "desc" },
      });
      if (shiftSale) {
        return this.formatReceiptPayload(shiftSale);
      }
    }

    // 2. Fallback to most recent COMPLETED sale scoped to company & authorized store
    const isAdmin = scope.role === UserRole.SUPER_ADMIN || scope.role === UserRole.ADMIN;
    if (!isAdmin && !scope.userStoreId && !activeSession?.register?.storeId) {
      throw new ForbiddenError(UNASSIGNED_STORE_SETUP_MESSAGE);
    }
    const effectiveStoreId = isAdmin
      ? activeSession?.register?.storeId || null
      : scope.userStoreId || activeSession?.register?.storeId || null;

    const latestSale = await prisma.sale.findFirst({
      where: {
        companyId: scope.companyId,
        status: "COMPLETED",
        ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
      },
      include: receiptInclude,
      orderBy: { createdAt: "desc" },
    });

    if (!latestSale) return null;
    return this.formatReceiptPayload(latestSale);
  }

  /**
   * Resolves business timezone, currency settings, and authorized store filter for POS summary endpoints.
   * Store Managers and Cashiers with an assigned store are strictly restricted to their own store.
   */
  private async resolveSummaryContext(scope: PosSummaryScope) {
    const isConsolidatedRole =
      scope.role === UserRole.SUPER_ADMIN ||
      scope.role === UserRole.ADMIN ||
      (scope.role === UserRole.ACCOUNTANT &&
        String(scope.branchScope || "").toUpperCase() === "CENTRAL");

    let effectiveStoreId: string | null = null;
    let storeInfo: { id: string; name: string; address: string | null; phone: string | null; whatsapp: string | null } | null = null;

    if (isConsolidatedRole) {
      if (scope.requestedStoreId) {
        const store = await prisma.store.findFirst({
          where: { id: scope.requestedStoreId, companyId: scope.companyId },
          select: { id: true, name: true, address: true, phone: true, whatsapp: true },
        });
        if (!store) {
          throw new ForbiddenError("Requested store does not belong to your company.");
        }
        effectiveStoreId = store.id;
        storeInfo = store;
      }
    } else {
      effectiveStoreId =
        resolveAuthorizedStoreScope(
          scope.role,
          scope.userStoreId,
          scope.requestedStoreId,
          "You are not authorized to view financial summaries for another store."
        ) || null;
      if (effectiveStoreId && prisma.store?.findFirst) {
        storeInfo = await prisma.store.findFirst({
          where: { id: effectiveStoreId, companyId: scope.companyId },
          select: { id: true, name: true, address: true, phone: true, whatsapp: true },
        });
      }
    }

    let timezone = "Asia/Karachi";
    let currency = { code: "PKR", symbol: "Rs", position: "PREFIX" };

    const settings = prisma.setting?.findMany
      ? await prisma.setting.findMany({
          where: { companyId: scope.companyId, group: "BUSINESS", key: { in: ["localization", "currency"] } },
        })
      : [];
    for (const rec of settings) {
      try {
        const parsed = JSON.parse(rec.value);
        if (rec.key === "localization" && parsed?.timezone) {
          timezone = String(parsed.timezone);
        }
        if (rec.key === "currency" && parsed?.symbol) {
          currency = {
            code: String(parsed.code || "PKR"),
            symbol: String(parsed.symbol || "Rs"),
            position: String(parsed.position || "PREFIX"),
          };
        }
      } catch {
        // fallback to defaults
      }
    }

    // Resolve report metadata (company, user, active register reference) for printed reports
    const [company, user, activeSession] = await Promise.all([
      prisma.company?.findFirst
        ? prisma.company.findFirst({
            where: { id: scope.companyId },
            select: { name: true },
          }).catch(() => null)
        : Promise.resolve(null),
      prisma.user?.findFirst
        ? prisma.user.findFirst({
            where: { id: scope.userId, companyId: scope.companyId },
            select: { name: true, email: true },
          }).catch(() => null)
        : Promise.resolve(null),
      prisma.cashRegisterSession?.findFirst
        ? prisma.cashRegisterSession.findFirst({
            where: {
              userId: scope.userId,
              status: "OPEN",
              register: { store: { companyId: scope.companyId } },
            },
            include: { register: { include: { store: true } } },
            orderBy: { openedAt: "desc" },
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const regDisplay = activeSession?.register ? formatRegisterDisplay(activeSession.register) : null;
    const { start, end, businessDate } = getTodayBoundsForTimezone(timezone);

    const reportMeta = {
      companyName: company?.name || "M. Bilal Collection",
      storeId: effectiveStoreId,
      storeName: storeInfo?.name || (effectiveStoreId ? "Assigned Store" : "All Stores (Consolidated)"),
      storeAddress: storeInfo?.address || "",
      storePhone: storeInfo?.phone || "",
      storeWhatsapp: storeInfo?.whatsapp || "",
      scopeLabel: effectiveStoreId
        ? `${storeInfo?.name || "Store"} (Store Scope)`
        : "All Stores (Company-Wide)",
      generatedBy: user?.name || user?.email || "POS User",
      registerReference: regDisplay?.registerReference || null,
      registerName: regDisplay?.registerName || null,
      generatedAt: new Date().toISOString(),
    };

    return { timezone, currency, start, end, businessDate, effectiveStoreId, reportMeta };
  }

  /**
   * Computes the exact physical cash outflow from an Expense record.
   * - CASH expenses reduce cash by full (amount + taxAmount).
   * - SPLIT expenses reduce cash ONLY by cashRegisterAmount (the cash drawer portion).
   * - BANK_TRANSFER, CARD, JAZZCASH, EASYPAISA, CHEQUE, UNPAID reduce cash by 0.
   */
  private getExpenseCashAmount(exp: {
    amount: any;
    taxAmount: any;
    paymentMethod?: string | null;
    cashRegisterAmount?: any;
  }): Decimal {
    const method = String(exp.paymentMethod || "").toUpperCase();
    if (method === "CASH") {
      return new Decimal(exp.amount.toString()).plus(new Decimal((exp.taxAmount ?? 0).toString()));
    }
    if (method === "SPLIT" && Number(exp.cashRegisterAmount || 0) > 0) {
      return new Decimal(exp.cashRegisterAmount.toString());
    }
    return new Decimal(0);
  }

  /**
   * GET /api/pos/today-sales-summary
   * Accurate, company & store-scoped real-time summary of today's POS sales, payment tenders,
   * customer credit collections, returns/refunds, expenses, and net daily cash movement
   * (strictly excluding opening register cash float).
   */
  async getTodaySalesSummary(scope: PosSummaryScope) {
    const { timezone, currency, start, end, businessDate, effectiveStoreId, reportMeta } =
      await this.resolveSummaryContext(scope);

    const saleWhere: any = {
      companyId: scope.companyId,
      status: "COMPLETED",
      createdAt: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const returnWhere: any = {
      companyId: scope.companyId,
      status: "COMPLETED",
      createdAt: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const expenseWhere: any = {
      companyId: scope.companyId,
      status: { not: "CANCELLED" },
      date: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const customerPaymentWhere: any = {
      companyId: scope.companyId,
      status: { in: ["POSTED", "COMPLETED"] },
      paymentDate: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const [sales, salesReturns, expenses, customerPayments] = await Promise.all([
      prisma.sale.findMany({
        where: saleWhere,
        select: {
          id: true,
          totalAmount: true,
          dueAmount: true,
          payments: {
            select: {
              method: true,
              amount: true,
            },
          },
        },
      }),
      prisma.salesReturn.findMany({
        where: returnWhere,
        select: {
          refundAmount: true,
          refundMethod: true,
        },
      }),
      prisma.expense.findMany({
        where: expenseWhere,
        select: {
          amount: true,
          taxAmount: true,
          paymentMethod: true,
          paymentSource: true,
          cashRegisterAmount: true,
        },
      }),
      prisma.customerPayment?.findMany
        ? prisma.customerPayment.findMany({
            where: customerPaymentWhere,
            select: {
              amount: true,
              paymentMethod: true,
            },
          }).catch(() => [])
        : Promise.resolve([]),
    ]);

    let totalSaleAmount = new Decimal(0);
    let cashPayments = new Decimal(0);
    let cardPayments = new Decimal(0);
    let bankTransferPayments = new Decimal(0);
    let jazzCashPayments = new Decimal(0);
    let easypaisaPayments = new Decimal(0);
    let chequePayments = new Decimal(0);
    let giftCardPayments = new Decimal(0);
    let pointsPayments = new Decimal(0);
    let otherPayments = new Decimal(0);
    let payLaterAmount = new Decimal(0);

    for (const sale of sales) {
      const saleTotal = new Decimal(sale.totalAmount.toString());
      const due = new Decimal(sale.dueAmount.toString());
      totalSaleAmount = totalSaleAmount.plus(saleTotal);
      payLaterAmount = payLaterAmount.plus(due);

      let saleCashTendered = new Decimal(0);
      let saleTotalTendered = new Decimal(0);

      for (const p of sale.payments) {
        const amt = new Decimal(p.amount.toString());
        const method = String(p.method || "").toUpperCase();
        // Skip synthetic wrapper rows if any exist so split payments are never double-counted
        if (method === "SPLIT" || method === "CREDIT") continue;

        saleTotalTendered = saleTotalTendered.plus(amt);
        if (method === "CASH") {
          saleCashTendered = saleCashTendered.plus(amt);
        } else if (method === "CARD") {
          cardPayments = cardPayments.plus(amt);
        } else if (method === "BANK_TRANSFER" || method === "BANK") {
          bankTransferPayments = bankTransferPayments.plus(amt);
        } else if (method === "JAZZCASH") {
          jazzCashPayments = jazzCashPayments.plus(amt);
        } else if (method === "EASYPAISA") {
          easypaisaPayments = easypaisaPayments.plus(amt);
        } else if (method === "CHEQUE") {
          chequePayments = chequePayments.plus(amt);
        } else if (method === "GIFT_CARD") {
          giftCardPayments = giftCardPayments.plus(amt);
        } else if (method === "POINTS") {
          pointsPayments = pointsPayments.plus(amt);
        } else {
          otherPayments = otherPayments.plus(amt);
        }
      }

      // Subtract change given back to customer so cash payments reflect net cash retained (no double-counting)
      const changeGiven = Decimal.max(0, saleTotalTendered.minus(saleTotal));
      const netCashForSale = Decimal.max(0, saleCashTendered.minus(changeGiven));
      cashPayments = cashPayments.plus(netCashForSale);
    }

    const totalPaymentsReceived = cashPayments
      .plus(cardPayments)
      .plus(bankTransferPayments)
      .plus(jazzCashPayments)
      .plus(easypaisaPayments)
      .plus(chequePayments)
      .plus(giftCardPayments)
      .plus(pointsPayments)
      .plus(otherPayments);

    // Customer Credit Collections (tracked separately from new sales revenue)
    let customerCreditCollections = new Decimal(0);
    let cashCustomerCreditCollections = new Decimal(0);
    let nonCashCustomerCreditCollections = new Decimal(0);
    for (const cp of customerPayments) {
      const amt = new Decimal(cp.amount.toString());
      customerCreditCollections = customerCreditCollections.plus(amt);
      if (String(cp.paymentMethod || "").toUpperCase() === "CASH") {
        cashCustomerCreditCollections = cashCustomerCreditCollections.plus(amt);
      } else {
        nonCashCustomerCreditCollections = nonCashCustomerCreditCollections.plus(amt);
      }
    }

    let totalSalesReturns = new Decimal(0);
    let cashRefunds = new Decimal(0);
    let nonCashRefunds = new Decimal(0);

    for (const ret of salesReturns) {
      const amt = new Decimal(ret.refundAmount.toString());
      totalSalesReturns = totalSalesReturns.plus(amt);
      if (String(ret.refundMethod || "").toUpperCase() === "CASH") {
        cashRefunds = cashRefunds.plus(amt);
      } else {
        nonCashRefunds = nonCashRefunds.plus(amt);
      }
    }

    let totalExpenses = new Decimal(0);
    let cashExpenses = new Decimal(0);

    for (const exp of expenses) {
      const expTotal = new Decimal(exp.amount.toString()).plus(new Decimal((exp.taxAmount ?? 0).toString()));
      totalExpenses = totalExpenses.plus(expTotal);
      cashExpenses = cashExpenses.plus(this.getExpenseCashAmount(exp));
    }

    const netSalesAmount = totalSaleAmount.minus(totalSalesReturns);
    // Net daily cash movement from operations (strictly excludes opening register float)
    const totalCash = cashPayments
      .plus(cashCustomerCreditCollections)
      .minus(cashRefunds)
      .minus(cashExpenses);

    const toNum = (d: Decimal) => d.toDecimalPlaces(2).toNumber();

    return {
      businessDate,
      timezone,
      rangeStart: start.toISOString(),
      rangeEnd: end.toISOString(),
      storeId: effectiveStoreId,
      currency,
      reportMeta,
      counts: {
        sales: sales.length,
        returns: salesReturns.length,
        expenses: expenses.length,
        customerPayments: customerPayments.length,
      },
      hasTransactions:
        sales.length > 0 ||
        salesReturns.length > 0 ||
        expenses.length > 0 ||
        customerPayments.length > 0,
      metrics: {
        totalSaleAmount: toNum(totalSaleAmount),
        netSalesAmount: toNum(netSalesAmount),
        cashPayments: toNum(cashPayments),
        cardPayments: toNum(cardPayments),
        bankTransferPayments: toNum(bankTransferPayments),
        jazzCashPayments: toNum(jazzCashPayments),
        easypaisaPayments: toNum(easypaisaPayments),
        chequePayments: toNum(chequePayments),
        depositPayments: null,
        pointsPayments: toNum(pointsPayments),
        giftCardPayments: toNum(giftCardPayments),
        scanAndPayPayments: null,
        otherPayments: toNum(otherPayments),
        payLaterAmount: toNum(payLaterAmount),
        totalPaymentsReceived: toNum(totalPaymentsReceived),
        customerCreditCollections: toNum(customerCreditCollections),
        cashCustomerCreditCollections: toNum(cashCustomerCreditCollections),
        nonCashCustomerCreditCollections: toNum(nonCashCustomerCreditCollections),
        totalSalesReturns: toNum(totalSalesReturns),
        cashRefunds: toNum(cashRefunds),
        nonCashRefunds: toNum(nonCashRefunds),
        totalExpenses: toNum(totalExpenses),
        cashExpenses: toNum(cashExpenses),
        totalCash: toNum(totalCash),
      },
      supported: {
        chequePayments: true,
        jazzCashPayments: true,
        easypaisaPayments: true,
        depositPayments: false,
        scanAndPayPayments: false,
      },
      notes: {
        totalCashDefinition:
          "Net daily cash movement (Cash Sales + Cash Credit Collections − Cash Refunds − Cash Expenses). Excludes opening cash float and differs from current physical cash register drawer balance.",
      },
    };
  }

  /**
   * GET /api/pos/today-profit-summary
   * Accurate, company & store-scoped real-time summary of today's revenue, COGS, gross profit,
   * operating expenses, operating profit/(loss), recognized inventory losses, and net profit/(loss).
   * Normal stock additions, opening stock, transfers, and closing stock valuation are NEVER added as profit.
   */
  async getTodayProfitSummary(scope: PosSummaryScope) {
    if (scope.role === UserRole.CASHIER) {
      throw new ForbiddenError("You are not authorized to view profit and cost reports.");
    }

    const { timezone, currency, start, end, businessDate, effectiveStoreId, reportMeta } =
      await this.resolveSummaryContext(scope);

    const saleWhere: any = {
      companyId: scope.companyId,
      status: "COMPLETED",
      createdAt: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const returnWhere: any = {
      companyId: scope.companyId,
      status: "COMPLETED",
      createdAt: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const expenseWhere: any = {
      companyId: scope.companyId,
      status: { not: "CANCELLED" },
      date: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const customerPaymentWhere: any = {
      companyId: scope.companyId,
      status: { in: ["POSTED", "COMPLETED"] },
      paymentDate: { gte: start, lte: end },
      ...(effectiveStoreId ? { storeId: effectiveStoreId } : {}),
    };

    const adjustmentWhere: any = {
      companyId: scope.companyId,
      status: "COMPLETED",
      createdAt: { gte: start, lte: end },
      ...(effectiveStoreId ? { warehouse: { storeId: effectiveStoreId } } : {}),
    };

    const [sales, salesReturns, expenses, stockAdjustments, activeProducts, customerPayments] = await Promise.all([
      prisma.sale.findMany({
        where: saleWhere,
        select: {
          id: true,
          subtotal: true,
          discountAmount: true,
          taxAmount: true,
          shippingFee: true,
          totalAmount: true,
          payments: {
            select: { method: true, amount: true },
          },
          items: {
            select: {
              quantity: true,
              discountAmount: true,
              product: { select: { id: true, name: true, costPrice: true } },
              variant: { select: { id: true, costPrice: true } },
            },
          },
        },
      }),
      prisma.salesReturn.findMany({
        where: returnWhere,
        select: {
          refundAmount: true,
          refundMethod: true,
          items: {
            select: {
              quantity: true,
              isRestocked: true,
              product: { select: { costPrice: true } },
              saleItem: {
                select: {
                  variant: { select: { costPrice: true } },
                },
              },
            },
          },
        },
      }),
      prisma.expense.findMany({
        where: expenseWhere,
        select: {
          amount: true,
          taxAmount: true,
          paymentMethod: true,
          paymentSource: true,
          cashRegisterAmount: true,
        },
      }),
      prisma.stockAdjustment.findMany({
        where: adjustmentWhere,
        select: {
          type: true,
          reason: true,
          items: {
            select: {
              type: true,
              subtotal: true,
            },
          },
        },
      }),
      prisma.product.findMany({
        where: { companyId: scope.companyId, isActive: true },
        select: {
          costPrice: true,
          variants: { where: { isActive: true }, select: { stockQty: true, costPrice: true } },
          stockBalances: { select: { quantity: true } },
        },
      }),
      prisma.customerPayment?.findMany
        ? prisma.customerPayment.findMany({
            where: customerPaymentWhere,
            select: { amount: true, paymentMethod: true },
          }).catch(() => [])
        : Promise.resolve([]),
    ]);

    let totalSales = new Decimal(0);
    let grossProductSales = new Decimal(0);
    let totalDiscounts = new Decimal(0);
    let grossCogs = new Decimal(0);
    let cashPayments = new Decimal(0);
    let missingCostItemsCount = 0;

    for (const sale of sales) {
      const saleTotal = new Decimal(sale.totalAmount.toString());
      const saleSubtotal = new Decimal(sale.subtotal.toString());
      const orderDiscount = new Decimal(sale.discountAmount.toString());

      totalSales = totalSales.plus(saleTotal);
      // subtotal already reflects line-level discounts; subtract order-level discount once (never double-deduct)
      grossProductSales = grossProductSales.plus(saleSubtotal.minus(orderDiscount));
      totalDiscounts = totalDiscounts.plus(orderDiscount);

      let saleCashTendered = new Decimal(0);
      let saleTotalTendered = new Decimal(0);
      for (const p of sale.payments) {
        const method = String(p.method || "").toUpperCase();
        if (method === "SPLIT" || method === "CREDIT") continue;
        const amt = new Decimal(p.amount.toString());
        saleTotalTendered = saleTotalTendered.plus(amt);
        if (method === "CASH") {
          saleCashTendered = saleCashTendered.plus(amt);
        }
      }
      const changeGiven = Decimal.max(0, saleTotalTendered.minus(saleTotal));
      cashPayments = cashPayments.plus(Decimal.max(0, saleCashTendered.minus(changeGiven)));

      for (const item of sale.items) {
        const qty = new Decimal(item.quantity.toString());
        totalDiscounts = totalDiscounts.plus(new Decimal(item.discountAmount.toString()));

        const variantCost = item.variant ? new Decimal(item.variant.costPrice.toString()) : new Decimal(0);
        const productCost = new Decimal(item.product.costPrice.toString());
        const effectiveUnitCost = variantCost.gt(0) ? variantCost : productCost;

        if (effectiveUnitCost.lte(0)) {
          missingCostItemsCount += 1;
        } else {
          grossCogs = grossCogs.plus(qty.times(effectiveUnitCost));
        }
      }
    }

    let salesReturnsTotal = new Decimal(0);
    let cashRefunds = new Decimal(0);
    let returnedCogs = new Decimal(0);

    for (const ret of salesReturns) {
      const amt = new Decimal(ret.refundAmount.toString());
      salesReturnsTotal = salesReturnsTotal.plus(amt);
      if (String(ret.refundMethod || "").toUpperCase() === "CASH") {
        cashRefunds = cashRefunds.plus(amt);
      }

      for (const item of ret.items) {
        if (!item.isRestocked) continue;
        const qty = new Decimal(item.quantity.toString());
        const variantCost = item.saleItem?.variant
          ? new Decimal(item.saleItem.variant.costPrice.toString())
          : new Decimal(0);
        const productCost = new Decimal(item.product.costPrice.toString());
        const effectiveUnitCost = variantCost.gt(0) ? variantCost : productCost;
        if (effectiveUnitCost.gt(0)) {
          returnedCogs = returnedCogs.plus(qty.times(effectiveUnitCost));
        }
      }
    }

    // Net Sales Revenue = Gross Product Sales (after discounts once) - Sales Returns (deducted once)
    const productRevenue = grossProductSales.minus(salesReturnsTotal);
    const costOfGoodsSold = Decimal.max(0, grossCogs.minus(returnedCogs));

    let operatingExpenses = new Decimal(0);
    let cashExpenses = new Decimal(0);
    for (const exp of expenses) {
      const expTotal = new Decimal(exp.amount.toString()).plus(new Decimal((exp.taxAmount ?? 0).toString()));
      operatingExpenses = operatingExpenses.plus(expTotal);
      cashExpenses = cashExpenses.plus(this.getExpenseCashAmount(exp));
    }

    let cashCustomerCreditCollections = new Decimal(0);
    for (const cp of customerPayments) {
      if (String(cp.paymentMethod || "").toUpperCase() === "CASH") {
        cashCustomerCreditCollections = cashCustomerCreditCollections.plus(new Decimal(cp.amount.toString()));
      }
    }

    // Accounting-compliant Stock Adjustment classification:
    // - Normal stock additions (ADD / opening stock / restock) are Inventory Asset movements, NEVER direct profit.
    // - Only explicitly classified inventory losses (DAMAGE, DAMAGED, LOSS, MISSING, SHRINKAGE, WRITE_OFF, SUB)
    //   reduce Net Profit as Recognized Inventory Loss.
    const LOSS_TYPES = new Set(["DAMAGE", "DAMAGED", "LOSS", "MISSING", "SHRINKAGE", "WRITE_OFF", "SUB"]);
    let stockAdditionsValue = new Decimal(0);
    let recognizedInventoryLoss = new Decimal(0);

    for (const adj of stockAdjustments) {
      const adjType = String(adj.type || "").toUpperCase();
      for (const item of adj.items) {
        const sub = new Decimal(item.subtotal.toString());
        const itemType = String(item.type || "").toUpperCase();
        if (itemType === "ADD") {
          // Inventory asset addition (opening stock / stock increase) — informational only, 0 profit impact
          stockAdditionsValue = stockAdditionsValue.plus(sub);
        } else if (LOSS_TYPES.has(itemType) || LOSS_TYPES.has(adjType)) {
          recognizedInventoryLoss = recognizedInventoryLoss.plus(sub);
        }
      }
    }

    // Closing Stock Value (informational balance sheet asset — NEVER added to profit/expense)
    let closingStockValue = new Decimal(0);
    for (const p of activeProducts) {
      const prodCost = new Decimal(p.costPrice.toString());
      if (p.variants.length > 0) {
        for (const v of p.variants) {
          const vQty = new Decimal(v.stockQty.toString());
          const vCost = new Decimal(v.costPrice.toString());
          const unitCost = vCost.gt(0) ? vCost : prodCost;
          if (vQty.gt(0) && unitCost.gt(0)) {
            closingStockValue = closingStockValue.plus(vQty.times(unitCost));
          }
        }
      } else {
        const wQty = p.stockBalances.reduce(
          (acc, b) => acc.plus(new Decimal(b.quantity.toString())),
          new Decimal(0)
        );
        if (wQty.gt(0) && prodCost.gt(0)) {
          closingStockValue = closingStockValue.plus(wQty.times(prodCost));
        }
      }
    }

    const hasMissingProductCost = sales.length > 0 && missingCostItemsCount > 0;
    const rawGrossProfit = productRevenue.minus(costOfGoodsSold);
    const rawOperatingProfit = rawGrossProfit.minus(operatingExpenses);
    // Net Profit = Operating Profit − Recognized Inventory Loss (normal stock additions are NEVER added)
    const rawNetProfit = rawOperatingProfit.minus(recognizedInventoryLoss);
    const totalCash = cashPayments
      .plus(cashCustomerCreditCollections)
      .minus(cashRefunds)
      .minus(cashExpenses);

    const toNum = (d: Decimal) => d.toDecimalPlaces(2).toNumber();

    return {
      businessDate,
      timezone,
      rangeStart: start.toISOString(),
      rangeEnd: end.toISOString(),
      storeId: effectiveStoreId,
      currency,
      reportMeta,
      counts: {
        sales: sales.length,
        returns: salesReturns.length,
        expenses: expenses.length,
        stockAdjustments: stockAdjustments.length,
      },
      hasTransactions:
        sales.length > 0 ||
        salesReturns.length > 0 ||
        expenses.length > 0 ||
        stockAdjustments.length > 0,
      isProfitComplete: !hasMissingProductCost,
      missingCostItemsCount,
      profitLimitationWarning: hasMissingProductCost
        ? `${missingCostItemsCount} sold item(s) today have no product cost price configured (costPrice = 0). Gross Profit and Net Profit cannot be accurately finalized until product costs are set.`
        : null,
      metrics: {
        totalSales: toNum(totalSales),
        productRevenue: toNum(productRevenue),
        costOfGoodsSold: hasMissingProductCost ? null : toNum(costOfGoodsSold),
        grossProfit: hasMissingProductCost ? null : toNum(rawGrossProfit),
        operatingExpenses: toNum(operatingExpenses),
        operatingProfit: hasMissingProductCost ? null : toNum(rawOperatingProfit),
        salesReturns: toNum(salesReturnsTotal),
        discounts: toNum(totalDiscounts),
        stockAdditionsValue: toNum(stockAdditionsValue),
        recognizedInventoryLoss: toNum(recognizedInventoryLoss),
        // Negative when recognized loss exists; 0 for normal stock additions (never positive asset-inflation)
        stockAdjustments: toNum(recognizedInventoryLoss.negated()),
        purchaseShippingCost: null,
        depositPayments: null,
        closingStockValue: toNum(closingStockValue),
        netProfit: hasMissingProductCost ? null : toNum(rawNetProfit),
        totalCash: toNum(totalCash),
      },
      supported: {
        purchaseShippingCost: false,
        depositPayments: false,
        closingStockValue: true,
        stockAdjustments: true,
      },
      formulas: {
        grossProfit: "Net Product Revenue − Cost of Goods Sold",
        operatingProfit: "Gross Profit − Operating Expenses",
        netProfit: "Operating Profit − Recognized Inventory Losses (Normal stock additions & closing stock excluded)",
      },
    };
  }
}

export const posService = new PosService();
