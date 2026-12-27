import { prisma } from "@dreamspos/database";
import { PosCheckoutInput, UserRole, hasPermission } from "@dreamspos/shared";
import { addMoney, subMoney, mulMoney, roundMoney } from "../../utils/decimal";
import { AppError, ForbiddenError } from "../../utils/errors";
import { postLedgerEntryTx, deriveInvoicePaymentStatus, isInvoiceOverdue } from "../customer-credit/customerCredit.service";
import { storeInvoiceSettingsService } from "../settings/storeInvoiceSettings.service";
import { assertLinesNotBelowCostPrice } from "../../utils/minSellingPrice";
import {
  assertLinesRespectPricingFloor,
  normalizePricingCategory,
  PricingCategoryCode,
  resolveProductPricingForCustomer,
} from "../../utils/customerPricing";
import { settingsService } from "../settings/settings.service";
import { branchPricingAccessService } from "../settings/branchPricingAccess.service";
import { formatIsoDateAsDDMMYYYY, getKarachiTodayIsoDate, ResolvedSaleDate } from "../../utils/saleDate";
import {
  deductAvailableSellableStockTx,
  formatRegisterDisplay,
  getCommittedOrderAdvanceTx,
  isMultiBranchRole,
  resolveWarehouseForStore,
} from "../../utils/branchScope";

export interface SalesReturnItemInput {
  saleItemId: string;
  quantity: number;
  isRestocked?: boolean;
  condition?: string;
  reason?: string;
}

export interface SalesReturnInput {
  saleId: string;
  items: SalesReturnItemInput[];
  refundMethod: string; // CASH, CARD, BANK_TRANSFER, STORE_CREDIT
  refundAmount?: number;
  warehouseId?: string;
  reason?: string;
  notes?: string;
}

const ALLOWED_REFUND_METHODS = new Set(["CASH", "CARD", "BANK_TRANSFER", "STORE_CREDIT"]);

export interface ClothingExchangeInput {
  saleId: string;
  originalSaleItemId: string;
  exchangeQuantity: number;
  newVariantId: string;
  reason?: string;
}

export interface ProductExchangeReturnItemInput {
  saleItemId: string;
  quantity: number;
  isRestocked?: boolean;
  condition?: string;
  remarks?: string | null;
}

export interface ProductExchangeReplacementItemInput {
  productId: string;
  variantId?: string | null;
  quantity: number;
  unitDiscount?: number;
  discountAmount?: number;
  taxAmount?: number;
}

export interface ProductExchangeInput {
  originalSaleId: string;
  returnItems: ProductExchangeReturnItemInput[];
  replacementItems: ProductExchangeReplacementItemInput[];
  orderDiscount?: number;
  orderTax?: number;
  payments?: Array<{ method: string; amount: number; referenceNumber?: string }>;
  refundMethod?: string | null;
  refundReferenceNumber?: string | null;
  useAdvanceAmount?: number;
  dueDate?: string | null;
  allowCreditOverride?: boolean;
  overrideReason?: string;
  reason?: string;
  notes?: string;
  idempotencyKey?: string;
}

export class SaleService {
  /**
   * Creates an Online-channel sale atomically (deducts stock, records payments, generates invoice).
   * Preserves Walk-in Customer (null customerId) and registered customer support,
   * and keeps physical POS cash register requirements separate for POS channel checkouts.
   */
  async createOnlineSale(
    companyId: string,
    storeId: string,
    cashierId: string,
    input: PosCheckoutInput,
    warehouseId?: string,
    actorRole?: string,
    resolvedSaleDate?: ResolvedSaleDate,
    isSystemSuperAdmin?: boolean
  ) {
    return await prisma.$transaction(async (tx) => {
      if (tx.store && typeof tx.store.findFirst === "function") {
        const targetStore = await tx.store.findFirst({
          where: { id: storeId, companyId },
          select: { id: true, name: true, isActive: true },
        });
        if (targetStore && (targetStore as any).isActive === false) {
          throw new ForbiddenError(
            `Store "${targetStore.name}" is currently inactive and cannot initiate new sales.`
          );
        }
      }

      const customerPricingEnabled = await settingsService.isCustomerPricingEnabled(companyId);
      const effectiveActorRole = actorRole || UserRole.CASHIER;
      const effectiveBranchAccess = await branchPricingAccessService.getEffectiveAccessForUser(
        companyId,
        { id: cashierId, role: effectiveActorRole, storeId },
        storeId
      );

      let customerRecord: any = null;
      let customerPricingCategory: PricingCategoryCode = effectiveBranchAccess.defaultCategory || "WALK_IN";
      let savedCustomerDiscountType: "PERCENTAGE" | "FIXED" = "PERCENTAGE";
      let savedCustomerDiscountValue = 0;
      if (input.customerId) {
        const customer = await tx.customer.findFirst({
          where: { id: input.customerId, companyId },
          select: {
            id: true,
            customerType: true,
            discountType: true,
            discountPercent: true,
            creditLimit: true,
            currentBalance: true,
            advanceBalance: true,
            allowCredit: true,
            defaultDueDays: true,
            blockCreditIfOverdue: true,
            allowCreditOverride: true,
            creditAccountStatus: true,
          },
        });
        if (!customer) {
          throw new AppError(404, "Selected customer was not found for your company.");
        }
        customerRecord = customer;
        customerPricingCategory = normalizePricingCategory((customer as any).customerType);
        if ((input as any).pricingCategory) {
          const submittedCategory = normalizePricingCategory((input as any).pricingCategory);
          if (submittedCategory !== customerPricingCategory) {
            throw new ForbiddenError(
              "Cannot override a registered customer's assigned pricing category."
            );
          }
        }
        savedCustomerDiscountType = customer.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
        savedCustomerDiscountValue = roundMoney(Number(customer.discountPercent || 0));
      } else if ((input as any).pricingCategory) {
        customerPricingCategory = normalizePricingCategory((input as any).pricingCategory);
      }

      // Enforce Dynamic Branch-Based Pricing Category Access Control (server-side HTTP 403)
      await branchPricingAccessService.assertPricingCategoryAllowed(
        companyId,
        { id: cashierId, role: effectiveActorRole, storeId },
        storeId,
        customerPricingCategory
      );

      const genuineSuperAdmin =
        isSystemSuperAdmin === true ||
        (isSystemSuperAdmin === undefined &&
          String(effectiveActorRole || "").toUpperCase() === UserRole.SUPER_ADMIN);

      const warehouse = warehouseId
        ? await tx.warehouse.findFirst({ where: { id: warehouseId, companyId } })
        : await resolveWarehouseForStore(tx, companyId, storeId);

      if (warehouseId && !warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
      }

      if (warehouse && (warehouse as any).isActive === false) {
        throw new ForbiddenError("Selected warehouse is currently inactive.");
      }

      if (warehouse) {
        const whStoreId = (warehouse as any).storeId ?? null;
        if (!genuineSuperAdmin) {
          if (whStoreId !== storeId) {
            throw new ForbiddenError(
              "Forbidden: Selected warehouse is not authorized for your assigned branch."
            );
          }
        } else if (whStoreId !== null && whStoreId !== storeId) {
          // Even for Super Admin, enforce valid branch-warehouse relationship (linked store warehouse OR company central warehouse)
          throw new ForbiddenError(
            "Forbidden: Selected store inventory warehouse does not belong to the chosen branch."
          );
        }
      } else if (!genuineSuperAdmin) {
        throw new ForbiddenError(
          "No authorized inventory warehouse is configured for your assigned branch."
        );
      }

      let subtotal = 0;
      let totalTax = 0;
      const minPriceLines: Array<{
        productName: string;
        quantity: number;
        unitPrice: number;
        unitCostPrice: number | null;
        minPermittedUnitPrice: number;
        appliedPricingCategory: PricingCategoryCode | null;
        lineDiscount: number;
      }> = [];
      const lineItems: Array<{
        productId: string;
        variantId: string | null;
        size: string | null;
        color: string | null;
        quantity: number;
        unitPrice: number;
        discountAmount: number;
        taxAmount: number;
        totalPrice: number;
        appliedPricingCategory?: string | null;
        defaultUnitPrice?: number | null;
        minPermittedUnitPrice?: number | null;
        allocatedOverallDiscount?: number | null;
        finalNetUnitPrice?: number | null;
      }> = [];

      for (const reqItem of input.items) {
        const product = await tx.product.findFirst({
          where: { id: reqItem.productId, companyId, isActive: true },
          include: { variants: { where: { isActive: true } } }
        });
        if (!product) {
          throw new AppError(404, `Product not found: ${reqItem.productId}`);
        }

        let variant: any = null;
        if (reqItem.variantId) {
          variant = product.variants.find((v) => v.id === reqItem.variantId);
          if (!variant) {
            throw new AppError(404, `Variant not found for product "${product.name}".`);
          }
          const decVar = await tx.productVariant.updateMany({
            where: { id: variant.id, stockQty: { gte: reqItem.quantity } },
            data: { stockQty: { decrement: reqItem.quantity } }
          });
          if (decVar.count === 0) {
            const availVar = Number(variant.stockQty || 0);
            throw new AppError(
              400,
              `Only ${availVar} pcs of "${product.name}" (${variant.color} / ${variant.size}) are available. Please reduce the quantity.`
            );
          }
        }

        if (warehouse) {
          const balRes = await deductAvailableSellableStockTx(tx, product.id, warehouse.id, reqItem.quantity);
          if (!balRes.deducted) {
            throw new AppError(
              400,
              `Only ${balRes.availableQty} pcs of "${product.name}" are available in ${warehouse.name || "the selected warehouse"} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}). Please reduce the quantity.`
            );
          }
        }

        const variantPriceDiff = Number(variant?.priceDiff || 0);
        const resolvedUnitCost =
          variant?.costPrice !== null && variant?.costPrice !== undefined
            ? Number(variant.costPrice)
            : Number(product.costPrice);

        let defaultTierUnitPrice = addMoney(Number(product.sellingPrice), variantPriceDiff);
        let floorUnitPrice = resolvedUnitCost;
        let appliedLineCat: PricingCategoryCode | null = null;

        if (customerPricingEnabled) {
          const resolvedPricing = resolveProductPricingForCustomer(
            {
              name: product.name,
              costPrice: resolvedUnitCost,
              superWholesalePrice: (product as any).superWholesalePrice,
              wholesalePrice: (product as any).wholesalePrice,
              sellingPrice: product.sellingPrice,
            },
            customerPricingCategory,
            true
          );
          if (!resolvedPricing.hasValidPricing) {
            throw new AppError(
              400,
              `Pricing tiers are missing or invalid for "${product.name}". Configure all required pricing tiers before creating a sale.`
            );
          }
          defaultTierUnitPrice = addMoney(resolvedPricing.defaultUnitPrice, variantPriceDiff);
          floorUnitPrice = addMoney(resolvedPricing.minPermittedUnitPrice, variantPriceDiff);
          appliedLineCat = resolvedPricing.appliedPricingCategory;
        }

        const unitPrice = roundMoney(
          customerPricingEnabled
            ? defaultTierUnitPrice
            : reqItem.unitPrice !== undefined
              ? Number(reqItem.unitPrice)
              : defaultTierUnitPrice
        );
        const lineGross = mulMoney(unitPrice, reqItem.quantity);
        const lineDiscount = roundMoney(Number(reqItem.discountAmount || 0));
        const lineNet = Math.max(0, subMoney(lineGross, lineDiscount));
        const taxRate = Number(product.taxRate || 0);
        const isInclusive = String(product.taxType || "EXCLUSIVE").toUpperCase() === "INCLUSIVE";
        const lineTax = isInclusive ? 0 : roundMoney((lineNet * taxRate) / 100);
        const lineTotalPrice = addMoney(lineNet, lineTax);

        subtotal = addMoney(subtotal, lineNet);
        totalTax = addMoney(totalTax, lineTax);

        minPriceLines.push({
          productName: product.name,
          quantity: reqItem.quantity,
          unitPrice,
          unitCostPrice: resolvedUnitCost,
          minPermittedUnitPrice: floorUnitPrice,
          appliedPricingCategory: appliedLineCat,
          lineDiscount,
        });

        lineItems.push({
          productId: product.id,
          variantId: variant?.id || null,
          size: variant?.size || null,
          color: variant?.color || null,
          quantity: reqItem.quantity,
          unitPrice,
          discountAmount: lineDiscount,
          taxAmount: lineTax,
          totalPrice: lineTotalPrice,
          ...(customerPricingEnabled
            ? {
                appliedPricingCategory: appliedLineCat,
                defaultUnitPrice: defaultTierUnitPrice,
                minPermittedUnitPrice: floorUnitPrice,
              }
            : {}),
        });
      }

      // Authoritative non-stacking discount: Customer Automatic Discount vs Manual Overall Discount
      let effectiveOrderDiscount = 0;
      let appliedCustomerDiscountType: "PERCENTAGE" | "FIXED" | null = null;
      let appliedCustomerDiscountPercent: number | null = null;
      if (savedCustomerDiscountValue > 0) {
        const computedCustDisc =
          savedCustomerDiscountType === "FIXED"
            ? roundMoney(savedCustomerDiscountValue)
            : roundMoney((subtotal * savedCustomerDiscountValue) / 100);
        effectiveOrderDiscount = Math.min(subtotal, Math.max(0, computedCustDisc));
        appliedCustomerDiscountType = savedCustomerDiscountType;
        appliedCustomerDiscountPercent = savedCustomerDiscountValue;
      } else {
        const rawOrderDisc = roundMoney(Number((input as any).orderDiscount ?? 0));
        if (rawOrderDisc < 0 || rawOrderDisc > subtotal) {
          throw new AppError(400, "Overall discount cannot be negative or exceed subtotal.");
        }
        effectiveOrderDiscount = rawOrderDisc;
      }

      // Global minimum selling price / customer-tier floor protection (ALL roles, tax excluded)
      if (customerPricingEnabled) {
        const floorSnapshots = assertLinesRespectPricingFloor(
          minPriceLines.map((ml) => ({
            productName: ml.productName,
            quantity: ml.quantity,
            unitPrice: ml.unitPrice,
            minPermittedUnitPrice: ml.minPermittedUnitPrice,
            lineDiscount: ml.lineDiscount,
            appliedPricingCategory: ml.appliedPricingCategory,
          })),
          effectiveOrderDiscount,
          true
        );
        for (let idx = 0; idx < lineItems.length; idx++) {
          if (floorSnapshots[idx]) {
            lineItems[idx].allocatedOverallDiscount = floorSnapshots[idx].allocatedOverallDiscount;
            lineItems[idx].finalNetUnitPrice = floorSnapshots[idx].finalNetUnitPrice;
          }
        }
      } else {
        assertLinesNotBelowCostPrice(minPriceLines, effectiveOrderDiscount);
      }

      const manualOrderTax = Math.max(0, roundMoney(Number((input as any).orderTax ?? 0)));
      const combinedTotalTax = roundMoney(addMoney(totalTax, manualOrderTax));
      const shippingFee = roundMoney(Number(input.shippingFee || 0));
      const totalAmount = Math.max(
        0,
        roundMoney(addMoney(addMoney(subMoney(subtotal, effectiveOrderDiscount), combinedTotalTax), shippingFee))
      );

      const requestedAdvance = Math.max(0, roundMoney(Number((input as any).useAdvanceAmount || 0)));
      let advanceUsed = 0;
      if (requestedAdvance > 0) {
        if (!customerRecord) {
          throw new AppError(400, "Customer advance can only be applied to a registered customer.");
        }
        const totalAdvance = roundMoney(Number(customerRecord.advanceBalance || 0));
        const committedOrderAdvance = await getCommittedOrderAdvanceTx(tx, companyId, customerRecord.id);
        const availAdv = roundMoney(Math.max(0, subMoney(totalAdvance, committedOrderAdvance)));
        if (requestedAdvance > availAdv) {
          throw new AppError(
            400,
            committedOrderAdvance > 0
              ? `Requested advance (Rs ${requestedAdvance}) exceeds freely available advance (Rs ${availAdv}). Rs ${committedOrderAdvance} is committed to active Sales Orders.`
              : `Requested advance (Rs ${requestedAdvance}) exceeds available advance (Rs ${availAdv}).`
          );
        }
        advanceUsed = roundMoney(Math.min(requestedAdvance, totalAmount));
      }

      const totalPaid = input.payments.reduce((acc, p) => addMoney(acc, roundMoney(Number(p.amount || 0))), 0);
      const appliedCashPaid = roundMoney(Math.min(totalPaid, Math.max(0, subMoney(totalAmount, advanceUsed))));
      const totalSettled = roundMoney(addMoney(appliedCashPaid, advanceUsed));
      const dueAmount = Math.max(0, roundMoney(subMoney(totalAmount, totalSettled)));
      const changeAmount = Math.max(0, roundMoney(subMoney(totalPaid, Math.max(0, subMoney(totalAmount, advanceUsed)))));
      const paymentStatus = dueAmount === 0 ? "PAID" : totalSettled > 0 ? "PARTIAL" : "DUE";

      // Walk-in customer credit block (MANUAL/POS/SALES_ORDER) & registered customer credit status/limit enforcement
      const saleChannel = String((input as any).channel || "ONLINE").toUpperCase();
      if (!input.customerId && dueAmount > 0 && saleChannel !== "ONLINE") {
        throw new AppError(
          400,
          "Walk-in customers cannot purchase on credit. Collect full payment or select a registered customer."
        );
      }
      if (customerRecord && dueAmount > 0) {
        if (customerRecord.creditAccountStatus === "BLOCKED") {
          throw new ForbiddenError("This customer's credit account is BLOCKED.");
        }
        if (customerRecord.allowCredit === false) {
          throw new ForbiddenError("Credit sales are disabled for this customer.");
        }
        const creditLimit = roundMoney(Number(customerRecord.creditLimit || 0));
        const prevBal = roundMoney(Number(customerRecord.currentBalance || 0));
        if (creditLimit > 0 && roundMoney(addMoney(prevBal, dueAmount)) > creditLimit) {
          throw new ForbiddenError(
            `Credit limit exceeded. Limit: Rs ${creditLimit}, Current Balance: Rs ${prevBal}, New Due: Rs ${dueAmount}.`
          );
        }
      }

      const effectiveSaleDate = resolvedSaleDate?.saleDate || new Date();
      const effectiveSaleDateStr = resolvedSaleDate?.saleDateStr || getKarachiTodayIsoDate(effectiveSaleDate);
      const isBackdated = Boolean(resolvedSaleDate?.isBackdated);

      const dateStr = effectiveSaleDateStr.replace(/-/g, "");
      const channelPrefix = String((input as any).channel || "ONLINE").toUpperCase() === "MANUAL" ? "INV" : "ONL";
      const invoiceNumber = `${channelPrefix}-${dateStr}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`;

      let computedDueDate: Date | null = null;
      if (input.dueDate) {
        const parsedDue = new Date(input.dueDate);
        if (!Number.isNaN(parsedDue.getTime())) computedDueDate = parsedDue;
      } else if (dueAmount > 0 && customerRecord && Number(customerRecord.defaultDueDays || 0) > 0) {
        computedDueDate = new Date(
          effectiveSaleDate.getTime() + Number(customerRecord.defaultDueDays) * 24 * 60 * 60 * 1000
        );
      }

      const onlineInvoiceSnapshot = await storeInvoiceSettingsService.resolveSaleInvoiceSnapshot(
        tx,
        companyId,
        storeId
      );

      const sale = await tx.sale.create({
        data: {
          companyId,
          storeId,
          storeAddressSnapshot: onlineInvoiceSnapshot.storeAddressSnapshot,
          storePhoneSnapshot: onlineInvoiceSnapshot.storePhoneSnapshot,
          storeWhatsappSnapshot: onlineInvoiceSnapshot.storeWhatsappSnapshot,
          invoiceSettingsSnapshot: onlineInvoiceSnapshot.invoiceSettingsSnapshot,
          customerId: input.customerId || null,
          cashierId,
          invoiceNumber,
          channel: String((input as any).channel || "ONLINE").toUpperCase(),
          subtotal,
          discountAmount: effectiveOrderDiscount,
          customerDiscountType: appliedCustomerDiscountType,
          customerDiscountPercent: appliedCustomerDiscountPercent,
          ...(customerPricingEnabled ? { customerPricingCategory } : {}),
          taxAmount: combinedTotalTax,
          shippingFee,
          totalAmount,
          paidAmount: totalSettled,
          dueAmount,
          status: "COMPLETED",
          paymentStatus,
          saleDate: effectiveSaleDate,
          dueDate: computedDueDate,
          notes: input.notes || null,
          items: { create: lineItems },
          payments: {
            create: input.payments.map((p) => ({
              method: p.method,
              amount: roundMoney(Number(p.amount)),
              referenceNumber: p.referenceNumber || null
            }))
          }
        },
        include: {
          store: true,
          customer: true,
          cashier: { select: { id: true, name: true, email: true, avatar: true } },
          items: { include: { product: true, variant: true } },
          payments: true
        }
      });

      // Post to Customer Lifetime Ledger & update cached Customer balance/advance
      if (customerRecord && tx.customer?.update && tx.customerLedgerEntry) {
        const ledgerTime = effectiveSaleDate;
        if (advanceUsed > 0) {
          await tx.customer.update({
            where: { id: customerRecord.id },
            data: { advanceBalance: { decrement: advanceUsed } },
          });
        }
        if (dueAmount > 0) {
          await tx.customer.update({
            where: { id: customerRecord.id },
            data: { currentBalance: { increment: dueAmount } },
          });
        }
        await postLedgerEntryTx(tx, {
          companyId,
          customerId: customerRecord.id,
          storeId,
          createdById: cashierId,
          entryType: "SALE_INVOICE",
          sourceType: "SALE",
          sourceId: sale.id,
          referenceNumber: invoiceNumber,
          description: `Manual/Online Sale Invoice ${invoiceNumber}`,
          debit: totalAmount,
          credit: 0,
          effectiveDate: ledgerTime,
        });
        if (appliedCashPaid > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            customerId: customerRecord.id,
            storeId,
            createdById: cashierId,
            entryType: "CHECKOUT_PAYMENT",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: invoiceNumber,
            description: `Payment received on ${invoiceNumber}`,
            debit: 0,
            credit: appliedCashPaid,
            effectiveDate: new Date(ledgerTime.getTime() + 1000),
          });
        }
        if (advanceUsed > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            customerId: customerRecord.id,
            storeId,
            createdById: cashierId,
            entryType: "ADVANCE_UTILIZATION",
            sourceType: "SALE",
            sourceId: sale.id,
            referenceNumber: invoiceNumber,
            description: `Customer advance applied to ${invoiceNumber}`,
            debit: 0,
            credit: advanceUsed,
            effectiveDate: new Date(ledgerTime.getTime() + 2000),
          });
        }
      }

      if (warehouse) {
        const movementNoteSuffix = isBackdated
          ? ` (Sale Date: ${formatIsoDateAsDDMMYYYY(effectiveSaleDateStr)})`
          : "";
        for (const item of lineItems) {
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: warehouse.id,
              type: "SALE",
              quantity: -item.quantity,
              referenceType: "SALE",
              referenceId: sale.id,
              movementDate: effectiveSaleDate,
              notes: `${saleChannel === "MANUAL" ? "Manual" : "Online"} Sale ${invoiceNumber}${movementNoteSuffix}`
            }
          });
        }
      }

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: cashierId,
            action: isBackdated ? "BACKDATED_SALE_CREATED" : "ONLINE_SALE_CREATED",
            entityType: "SALE",
            entityId: sale.id,
            newValues: JSON.stringify({
              invoiceNumber,
              totalAmount,
              paymentStatus,
              saleDate: effectiveSaleDate.toISOString(),
              saleDateStr: effectiveSaleDateStr,
              isBackdated,
            })
          }
        });
      }

      return { ...sale, changeAmount };
    });
  }

  /**
   * Audit-Preserving Void / Cancel Sale.
   * Never hard-deletes completed sales; blocks voiding if linked returns exist
   * or if the sale's cash register shift is already closed.
   */
  async voidSale(
    companyId: string,
    saleId: string,
    reason: string,
    userId: string,
    userRole?: UserRole | string,
    userStoreId?: string | null,
    warehouseId?: string | null
  ) {
    return await prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findFirst({
        where: { id: saleId, companyId },
        include: {
          items: true,
          payments: true,
          returns: true,
          registerSession: true
        }
      });

      if (!sale) {
        throw new AppError(404, "Sale record not found for your company.");
      }

      if (userRole && !isMultiBranchRole(userRole)) {
        if (!userStoreId) {
          throw new ForbiddenError(
            "Your account has not been assigned a store or cash register. Please contact your administrator to complete your POS configuration."
          );
        }
        if (sale.storeId !== userStoreId) {
          throw new ForbiddenError("Forbidden: You cannot void sales belonging to another store/branch.");
        }
      }

      if (sale.status === "VOIDED" || sale.status === "CANCELLED") {
        throw new AppError(409, `This sale is already ${sale.status.toLowerCase()}.`);
      }

      if (sale.returns && sale.returns.length > 0) {
        throw new AppError(
          409,
          "Cannot void this sale because linked sales return/refund records already exist. Use Sales Return for adjustments."
        );
      }

      if (sale.registerSession && sale.registerSession.status === "CLOSED") {
        throw new AppError(
          409,
          "Cannot void this sale because its cash register shift is already closed. Use Sales Return instead to preserve historical cash reconciliation."
        );
      }

      // Resolve exact target warehouse for EVERY line BEFORE mutating sale status or stock
      let explicitWarehouse: { id: string; name: string } | null = null;
      if (warehouseId) {
        if (!isMultiBranchRole(userRole) && userStoreId && sale.storeId !== userStoreId) {
          throw new ForbiddenError("Forbidden: You cannot override the warehouse for another branch.");
        }
        explicitWarehouse = await tx.warehouse.findFirst({
          where: { id: warehouseId, companyId },
          select: { id: true, name: true },
        });
        if (!explicitWarehouse) {
          throw new AppError(404, "Selected restoration warehouse was not found for your company.");
        }
      }

      const origMovements =
        tx.stockMovement && typeof tx.stockMovement.findMany === "function"
          ? await tx.stockMovement.findMany({
              where: { referenceId: sale.id },
              select: { productId: true, warehouseId: true },
              orderBy: { createdAt: "desc" },
            })
          : [];
      const warehouseByProduct = new Map<string, string>();
      for (const mv of origMovements || []) {
        if (mv?.productId && mv?.warehouseId && !warehouseByProduct.has(mv.productId)) {
          warehouseByProduct.set(mv.productId, mv.warehouseId);
        }
      }

      const itemsMissingMovement = (sale.items || []).filter(
        (it: any) => !warehouseByProduct.has(it.productId)
      );
      let fallbackWarehouse: { id: string; name?: string } | null = explicitWarehouse;
      if (!fallbackWarehouse && itemsMissingMovement.length > 0) {
        const companyWarehouses =
          tx.warehouse && typeof tx.warehouse.findMany === "function"
            ? await tx.warehouse.findMany({
                where: { companyId },
                select: { id: true, name: true, code: true },
              })
            : null;
        if (Array.isArray(companyWarehouses) && companyWarehouses.length > 1) {
          const resolved = await resolveWarehouseForStore(tx, companyId, sale.storeId);
          // Check if store name/code ambiguously matches multiple warehouses (e.g., Primary + Annex in same branch)
          const store =
            tx.store && typeof tx.store.findFirst === "function"
              ? await tx.store.findFirst({
                  where: { id: sale.storeId, companyId },
                  select: { id: true, name: true, code: true },
                })
              : null;
          const storeKey = String(store?.name || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
          const normMatches = storeKey
            ? companyWarehouses.filter((w: any) => {
                const wk = String(w.name || "")
                  .toLowerCase()
                  .replace(/[^a-z0-9]/g, "");
                return wk.includes(storeKey) || storeKey.includes(wk);
              })
            : [];
          if (!resolved || normMatches.length > 1) {
            throw new AppError(
              409,
              `Cannot safely void historical sale "${sale.invoiceNumber}" because the original warehouse cannot be uniquely determined across multiple warehouses. Please have an authorized administrator specify the exact target warehouseId.`
            );
          }
          fallbackWarehouse = resolved;
        } else {
          fallbackWarehouse = await resolveWarehouseForStore(tx, companyId, sale.storeId);
        }
      }

      const claimed = await tx.sale.updateMany({
        where: { id: sale.id, companyId, status: { notIn: ["VOIDED", "CANCELLED"] } },
        data: {
          status: "VOIDED",
          notes: `${sale.notes ? sale.notes + " | " : ""}Voided: ${reason}`
        }
      });
      if (claimed.count === 0) {
        throw new AppError(409, "This sale has already been voided.");
      }

      for (const item of sale.items) {
        const qty = Number(item.quantity);
        if (item.variantId) {
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: { stockQty: { increment: qty } }
          });
        }
        const targetWarehouseId = explicitWarehouse?.id || warehouseByProduct.get(item.productId) || fallbackWarehouse?.id;
        if (targetWarehouseId) {
          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: targetWarehouseId
              }
            },
            create: {
              productId: item.productId,
              warehouseId: targetWarehouseId,
              quantity: qty
            },
            update: {
              quantity: { increment: qty }
            }
          });
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: targetWarehouseId,
              type: "SALE_VOID",
              quantity: qty,
              referenceType: "SALE",
              referenceId: sale.id,
              notes: `Voided sale ${sale.invoiceNumber}: ${reason}`
            }
          });
        }
      }

      // Reverse customer receivable if this voided sale belonged to a registered customer with due balance
      const voidedDue = roundMoney(Number(sale.dueAmount || 0));
      if (sale.customerId && voidedDue > 0) {
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: sale.storeId,
          customerId: sale.customerId,
          createdById: userId,
          entryType: "INVOICE_REVERSAL",
          sourceType: "SALE",
          sourceId: sale.id,
          referenceNumber: sale.invoiceNumber,
          idempotencyKey: `SALE-VOID-${sale.id}`,
          description: `Invoice Reversal (Voided ${sale.invoiceNumber}): ${reason}`,
          debit: 0,
          credit: voidedDue,
          effectiveDate: new Date(),
        });
      }

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: "SALE_VOIDED",
            entityType: "SALE",
            entityId: sale.id,
            newValues: JSON.stringify({
              invoiceNumber: sale.invoiceNumber,
              totalAmount: Number(sale.totalAmount),
              reason
            })
          }
        });
      }

      return {
        message: `Sale "${sale.invoiceNumber}" voided safely and inventory restored.`,
        sale: { id: sale.id, invoiceNumber: sale.invoiceNumber, status: "VOIDED" }
      };
    });
  }

  async processReturn(
    companyId: string,
    storeId: string,
    input: SalesReturnInput,
    cashierId?: string,
    userRole?: UserRole,
    isSystemSuperAdmin?: boolean
  ) {
    const refundMethod = String(input?.refundMethod || "").trim().toUpperCase();
    if (!ALLOWED_REFUND_METHODS.has(refundMethod)) {
      throw new AppError(
        400,
        "Invalid refund method. Allowed methods: CASH, CARD, BANK_TRANSFER, STORE_CREDIT."
      );
    }

    if (!input?.saleId || !Array.isArray(input.items) || input.items.length === 0) {
      throw new AppError(400, "At least one return item and original sale are required.");
    }

    const seenLineIds = new Set<string>();
    for (const item of input.items) {
      if (!item?.saleItemId) {
        throw new AppError(400, "Each return item must reference an original sale item.");
      }
      if (seenLineIds.has(item.saleItemId)) {
        throw new AppError(400, "Duplicate line items in the same return request are not allowed.");
      }
      seenLineIds.add(item.saleItemId);

      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError(400, "Return quantity must be greater than zero.");
      }
    }

    return await prisma.$transaction(async (tx) => {
      // Load active open register session if cashier is logged in (mandatory for CASH refunds)
      let activeSession: any = null;
      if (cashierId && tx.cashRegisterSession?.findFirst) {
        activeSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId: cashierId,
            status: "OPEN",
            register: { store: { companyId } },
          },
          include: { register: true },
        });
      }
      if (refundMethod === "CASH" && cashierId && !activeSession) {
        throw new ForbiddenError(
          "An active cash register shift is required to process cash refunds. Please open the cash register first."
        );
      }

      const sale = await tx.sale.findFirst({
        where: { id: input.saleId, companyId },
        include: {
          items: {
            include: {
              product: true,
              variant: true,
              returnItems: {
                include: {
                  salesReturn: { select: { id: true, status: true } }
                }
              }
            }
          },
          returns: {
            select: { id: true, status: true, refundAmount: true, refundMethod: true }
          },
          company: true,
          customer: true,
          store: true
        }
      });

      if (!sale) {
        throw new AppError(404, "Original sale record not found for your company.");
      }

      if (sale.status === "VOIDED" || sale.status === "CANCELLED") {
        throw new AppError(
          409,
          `Cannot process a return against a ${sale.status.toLowerCase()} invoice.`
        );
      }

      const genuineSuperAdmin =
        isSystemSuperAdmin === true ||
        (isSystemSuperAdmin === undefined &&
          String(userRole || "").toUpperCase() === UserRole.SUPER_ADMIN);

      // Enforce strict branch/store isolation for ALL non-Super-Admin roles (Cashier, Normal Admin, Store Manager, custom roles)
      if (userRole && !genuineSuperAdmin) {
        if (!storeId) {
          throw new ForbiddenError(
            "Forbidden: Your account is not assigned to an authorized store."
          );
        }
        if (sale.storeId && sale.storeId !== storeId) {
          throw new ForbiddenError(
            "Forbidden: You cannot process returns for an invoice belonging to another store/branch."
          );
        }
      }

      if (refundMethod === "STORE_CREDIT" && !sale.customerId) {
        throw new AppError(
          400,
          "Customer Credit refund is only available for registered customers. Select Cash or Bank Transfer for walk-in invoices."
        );
      }

      let resolvedStoreId = sale.storeId || storeId;
      if (!resolvedStoreId) {
        const defaultStore = await tx.store.findFirst({
          where: { companyId },
          select: { id: true }
        });
        resolvedStoreId = defaultStore?.id || "";
      }
      if (!resolvedStoreId) {
        throw new AppError(400, "No active store found for your company.");
      }

      const requiresRestock = (input.items || []).some((it) => it.isRestocked !== false);
      const warehouse = input.warehouseId
        ? await tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId } })
        : genuineSuperAdmin
          ? (await resolveWarehouseForStore(tx, companyId, resolvedStoreId)) ||
            (await tx.warehouse.findFirst({ where: { companyId, isActive: true }, orderBy: { createdAt: "asc" } }))
          : await tx.warehouse.findFirst({ where: { companyId, isActive: true, storeId: resolvedStoreId } });

      if (input.warehouseId && !warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
      }

      if (warehouse && (warehouse as any).isActive === false) {
        throw new ForbiddenError("Selected restock warehouse is currently inactive.");
      }

      if (warehouse && !genuineSuperAdmin) {
        const whStoreId = (warehouse as any).storeId ?? null;
        if (whStoreId !== resolvedStoreId) {
          throw new ForbiddenError(
            "Forbidden: Selected restock warehouse is not authorized for your assigned branch."
          );
        }
      } else if (!warehouse && requiresRestock && !genuineSuperAdmin) {
        throw new ForbiddenError(
          "No authorized restock warehouse is configured for your assigned branch. Uncheck Restock for non-restock returns or contact your administrator."
        );
      }

      const saleSubtotal = Number(sale.subtotal || 0);
      const saleTax = Number(sale.taxAmount || 0);
      const saleOrderDiscount = Number(sale.discountAmount || 0);
      const merchGross = addMoney(saleSubtotal, saleTax);
      const orderDiscountFactor =
        merchGross > 0 && saleOrderDiscount > 0
          ? Math.max(0, subMoney(merchGross, saleOrderDiscount)) / merchGross
          : 1;

      let calculatedRefund = 0;
      const preparedItems: Array<{
        saleItemId: string;
        productId: string;
        variantId: string | null;
        quantity: number;
        refundAmount: number;
        isRestocked: boolean;
        productName: string;
      }> = [];

      for (const reqItem of input.items) {
        const reqQty = Number(reqItem.quantity);
        const saleItem: any = sale.items.find((i: any) => i.id === reqItem.saleItemId);
        if (!saleItem) {
          throw new AppError(404, `Sale line item ${reqItem.saleItemId} was not found on this invoice.`);
        }

        const origQty = Number(saleItem.quantity || 0);
        const alreadyReturnedQty = (saleItem.returnItems || []).reduce((sum: number, ri: any) => {
          const st = String(ri?.salesReturn?.status || "COMPLETED").toUpperCase();
          if (st === "CANCELLED" || st === "REVERSED") return sum;
          return addMoney(sum, Number(ri.quantity || 0));
        }, 0);

        const remainingQty = Math.max(0, subMoney(origQty, alreadyReturnedQty));
        if (reqQty > remainingQty) {
          const prodLabel = saleItem.product?.name || "item";
          throw new AppError(
            400,
            `Cannot return ${reqQty} of "${prodLabel}". Remaining returnable quantity: ${remainingQty} (Purchased: ${origQty}, Already Returned: ${alreadyReturnedQty}).`
          );
        }

        const lineUnitPrice = Number(saleItem.unitPrice || 0);
        const storedLineTotal = Number(saleItem.totalPrice || 0);
        const fallbackLineTotal = addMoney(
          Math.max(0, subMoney(mulMoney(lineUnitPrice, origQty), Number(saleItem.discountAmount || 0))),
          Number(saleItem.taxAmount || 0)
        );
        const effectiveLineTotal = storedLineTotal > 0 ? storedLineTotal : fallbackLineTotal;

        const baseProportional =
          origQty > 0 && reqQty === origQty && alreadyReturnedQty === 0
            ? effectiveLineTotal
            : origQty > 0
              ? roundMoney((effectiveLineTotal / origQty) * reqQty)
              : roundMoney(mulMoney(lineUnitPrice, reqQty));

        const itemRefund =
          orderDiscountFactor < 1
            ? roundMoney(baseProportional * orderDiscountFactor)
            : baseProportional;

        calculatedRefund = addMoney(calculatedRefund, itemRefund);

        const rawCondition = String(reqItem.condition || "SELLABLE").trim().toUpperCase();
        const isDamagedCondition = rawCondition === "DAMAGED" || rawCondition === "DEFECTIVE";
        const isRestocked = isDamagedCondition
          ? false
          : reqItem.isRestocked !== undefined
            ? Boolean(reqItem.isRestocked)
            : true;

        preparedItems.push({
          saleItemId: saleItem.id,
          productId: saleItem.productId,
          variantId: saleItem.variantId || null,
          quantity: reqQty,
          refundAmount: itemRefund,
          isRestocked,
          productName: saleItem.product?.name || "Product",
          condition: rawCondition,
          articleCode: saleItem.product?.articleCode || null,
          sku: saleItem.variant?.sku || saleItem.product?.sku || null,
        } as any);
      }

      const alreadyRefundedTotal = (sale.returns || []).reduce((sum: number, r: any) => {
        const st = String(r?.status || "COMPLETED").toUpperCase();
        if (st === "CANCELLED" || st === "REVERSED") return sum;
        return addMoney(sum, Number(r.refundAmount || 0));
      }, 0);

      const hasSaleTotal = sale.totalAmount !== undefined && sale.totalAmount !== null;
      const saleTotal = hasSaleTotal ? Number(sale.totalAmount) : calculatedRefund;
      const remainingRefundable = Math.max(0, roundMoney(subMoney(saleTotal, alreadyRefundedTotal)));

      if (calculatedRefund > addMoney(remainingRefundable, 0.05)) {
        throw new AppError(
          400,
          `Calculated refund (Rs ${calculatedRefund.toFixed(2)}) exceeds the invoice's remaining refundable amount (Rs ${remainingRefundable.toFixed(2)}).`
        );
      }

      let finalRefundAmount = Math.min(calculatedRefund, remainingRefundable);
      if (input.refundAmount !== undefined && input.refundAmount !== null) {
        const requestedRefund = roundMoney(Number(input.refundAmount));
        if (!Number.isFinite(requestedRefund) || requestedRefund <= 0) {
          throw new AppError(400, "Refund amount must be greater than zero.");
        }
        if (requestedRefund > addMoney(calculatedRefund, 0.05) || requestedRefund > addMoney(remainingRefundable, 0.05)) {
          throw new AppError(
            400,
            `Requested refund (Rs ${requestedRefund.toFixed(2)}) exceeds remaining returnable value (Rs ${Math.min(calculatedRefund, remainingRefundable).toFixed(2)}).`
          );
        }
        finalRefundAmount = requestedRefund;
      }

      // Handle unpaid / partially paid invoices: adjust outstanding due balance FIRST before issuing monetary payout
      const currentSaleDue = roundMoney(Number(sale.dueAmount || 0));
      const dueReduction = sale.customerId
        ? roundMoney(Math.min(currentSaleDue, finalRefundAmount))
        : 0;
      const eligiblePostDueRefund = roundMoney(Math.max(0, subMoney(finalRefundAmount, dueReduction)));

      // Guard monetary payouts against unpaid/partial invoices
      if (sale.paidAmount !== undefined && sale.paidAmount !== null && currentSaleDue > 0 && refundMethod !== "STORE_CREDIT") {
        const remainingPaid = Math.max(0, roundMoney(subMoney(Number(sale.paidAmount), alreadyRefundedTotal)));
        if (eligiblePostDueRefund > addMoney(remainingPaid, 0.01)) {
          throw new AppError(
            400,
            `Monetary refund (Rs ${eligiblePostDueRefund.toFixed(2)}) exceeds remaining paid amount on this invoice (Rs ${remainingPaid.toFixed(2)}). Reduce refund amount or use Store Credit.`
          );
        }
      }

      // Scale line refunds if custom finalRefundAmount differs slightly from sum(preparedItems)
      if (calculatedRefund > 0 && Math.abs(finalRefundAmount - calculatedRefund) > 0.005) {
        const scale = finalRefundAmount / calculatedRefund;
        let running = 0;
        for (let i = 0; i < preparedItems.length; i++) {
          if (i === preparedItems.length - 1) {
            preparedItems[i].refundAmount = Math.max(0, roundMoney(subMoney(finalRefundAmount, running)));
          } else {
            const scaled = roundMoney(preparedItems[i].refundAmount * scale);
            preparedItems[i].refundAmount = scaled;
            running = addMoney(running, scaled);
          }
        }
      }

      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const randSuffix = `${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`;
      const returnNumber = `RET-${dateStr}-${randSuffix}`;

      const reasonParts = [
        typeof input.reason === "string" ? input.reason.trim() : "",
        typeof input.notes === "string" && input.notes.trim() ? `Notes: ${input.notes.trim()}` : ""
      ].filter(Boolean);
      const combinedReason = reasonParts.join(" | ") || "Customer return";

      const salesReturn = await tx.salesReturn.create({
        data: {
          companyId,
          storeId: resolvedStoreId,
          saleId: sale.id,
          returnNumber,
          refundAmount: finalRefundAmount,
          refundMethod,
          reason: combinedReason,
          status: "COMPLETED",
          items: {
            create: preparedItems.map((it) => ({
              saleItemId: it.saleItemId,
              productId: it.productId,
              variantId: it.variantId,
              quantity: it.quantity,
              refundAmount: it.refundAmount,
              isRestocked: it.isRestocked
            }))
          }
        },
        include: {
          store: { select: { id: true, name: true } },
          sale: { include: { customer: true, cashier: { select: { id: true, name: true, email: true } } } },
          items: { include: { product: true, saleItem: { include: { variant: true } } } }
        }
      });

      // Apply inventory restocking ONLY for sellable items (isRestocked === true),
      // and still record a stock movement audit entry for damaged/defective returns without adding to sellable stock
      for (const it of preparedItems) {
        if (!it.isRestocked) {
          if (warehouse && tx.stockMovement?.create) {
            await tx.stockMovement.create({
              data: {
                productId: it.productId,
                warehouseId: warehouse.id,
                type: "DAMAGE",
                quantity: it.quantity,
                referenceType: "SALES_RETURN_DAMAGED",
                referenceId: salesReturn.id,
                notes: `Damaged/Defective Sales Return ${returnNumber} for ${sale.invoiceNumber} (not restocked to sellable inventory)`
              }
            });
          }
          continue;
        }

        if (it.variantId) {
          await tx.productVariant.update({
            where: { id: it.variantId },
            data: { stockQty: { increment: it.quantity } }
          });
        }

        if (warehouse) {
          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: it.productId,
                warehouseId: warehouse.id
              }
            },
            create: {
              productId: it.productId,
              warehouseId: warehouse.id,
              quantity: it.quantity
            },
            update: {
              quantity: { increment: it.quantity }
            }
          });

          await tx.stockMovement.create({
            data: {
              productId: it.productId,
              warehouseId: warehouse.id,
              type: "SALE_RETURN",
              quantity: it.quantity,
              referenceType: "SALES_RETURN",
              referenceId: salesReturn.id,
              notes: `Sales Return ${returnNumber} for ${sale.invoiceNumber}`
            }
          });
        }
      }

      // Integrate sales return with customer credit balance, invoice due, advance & lifetime ledger
      const advanceCredit = sale.customerId && refundMethod === "STORE_CREDIT" ? eligiblePostDueRefund : 0;
      const monetaryRefundOutflow = refundMethod === "STORE_CREDIT" ? 0 : eligiblePostDueRefund;

      if (sale.customerId && finalRefundAmount > 0) {
        if (dueReduction > 0 && tx.sale?.update) {
          const newDue = roundMoney(Math.max(0, subMoney(currentSaleDue, dueReduction)));
          const newEffectivePaid = roundMoney(subMoney(Number(sale.totalAmount || 0), newDue));
          await tx.sale.update({
            where: { id: sale.id },
            data: {
              dueAmount: newDue,
              paymentStatus: deriveInvoicePaymentStatus(Number(sale.totalAmount || 0), newEffectivePaid, sale.status),
            },
          });
        }

        if (advanceCredit > 0 && tx.customer?.update) {
          await tx.customer.update({
            where: { id: sale.customerId },
            data: { advanceBalance: { increment: advanceCredit } },
          });
        }

        await postLedgerEntryTx(tx, {
          companyId,
          storeId: resolvedStoreId,
          customerId: sale.customerId,
          createdById: cashierId || null,
          entryType: "SALES_RETURN_CREDIT",
          sourceType: "SALES_RETURN",
          sourceId: salesReturn.id,
          referenceNumber: returnNumber,
          idempotencyKey: `SALE-RET-${salesReturn.id}`,
          paymentMethod: refundMethod,
          description: `Sales Return ${returnNumber} against Invoice ${sale.invoiceNumber} (${refundMethod})`,
          debit: 0,
          credit: dueReduction,
          advanceDelta: advanceCredit,
          effectiveDate: new Date(),
        });
      }

      // Update active cash register drawer cashOut ONLY when returning an invoice from a DIFFERENT shift
      // (same-shift returns are already reconciled via getCashRefundsForSession, avoiding double-counting)
      if (
        refundMethod === "CASH" &&
        monetaryRefundOutflow > 0 &&
        activeSession &&
        sale.registerSessionId !== activeSession.id &&
        tx.cashRegisterSession?.update
      ) {
        await tx.cashRegisterSession.update({
          where: { id: activeSession.id },
          data: { cashOut: { increment: monetaryRefundOutflow } },
        });
      }

      // Update Chart of Accounts Cash (1010) or Bank (1020) balance for monetary refund outflow
      if (monetaryRefundOutflow > 0 && tx.account?.updateMany) {
        const targetAcct = refundMethod === "CASH" ? "1010" : "1020";
        await tx.account.updateMany({
          where: { companyId, accountNumber: targetAcct },
          data: { balance: { decrement: monetaryRefundOutflow } },
        });
      }

      // Resolve store-specific Invoice Settings & cashier/register metadata for printable Return Receipt
      const storeInvoiceSnap = await storeInvoiceSettingsService.resolveSaleInvoiceSnapshot(
        tx,
        companyId,
        resolvedStoreId,
        sale.store
      );
      let processedByName = (salesReturn as any).sale?.cashier?.name || "";
      if (cashierId && tx.user?.findUnique) {
        try {
          const u = await tx.user.findUnique({ where: { id: cashierId }, select: { name: true, email: true } });
          if (u?.name || u?.email) processedByName = u.name || u.email;
        } catch {
          // fallback to original sale cashier
        }
      }
      const regDisplay = activeSession?.register ? formatRegisterDisplay(activeSession.register) : null;

      if (tx.auditLog?.create && cashierId) {
        await tx.auditLog.create({
          data: {
            userId: cashierId,
            action: "SALES_RETURN_CREATED",
            entityType: "SALES_RETURN",
            entityId: salesReturn.id,
            newValues: JSON.stringify({
              returnNumber,
              saleId: sale.id,
              invoiceNumber: sale.invoiceNumber,
              storeId: resolvedStoreId,
              registerReference: regDisplay?.registerReference || null,
              refundAmount: finalRefundAmount,
              dueReduction,
              monetaryRefundOutflow,
              advanceCredit,
              refundMethod,
              restockedCount: preparedItems.filter((i) => i.isRestocked).length,
              nonRestockedCount: preparedItems.filter((i) => !i.isRestocked).length
            })
          }
        });
      }

      return {
        ...salesReturn,
        returnId: salesReturn.id,
        returnNumber: salesReturn.returnNumber,
        originalInvoiceNumber: sale.invoiceNumber,
        storeId: resolvedStoreId,
        storeName: storeInvoiceSnap.invoiceSettings.storeName || sale.store?.name || "",
        storeAddress: storeInvoiceSnap.invoiceSettings.storeAddress || "",
        storePhone: storeInvoiceSnap.invoiceSettings.phone || "",
        storeWhatsapp: storeInvoiceSnap.invoiceSettings.whatsapp || "",
        invoiceSettings: storeInvoiceSnap.invoiceSettings,
        cashierName: processedByName,
        registerReference: regDisplay?.registerReference || "",
        customerName: sale.customer?.name || "Walk-in Customer",
        customerPhone: sale.customer?.phone || "",
        customerAddress: sale.customer?.address || "",
        refundAmount: Number(salesReturn.refundAmount),
        dueReduction,
        monetaryRefund: monetaryRefundOutflow,
        advanceCredit,
        refundMethod: salesReturn.refundMethod,
        reason: salesReturn.reason,
        itemsCount: salesReturn.items.length,
        receiptItems: preparedItems.map((it: any) => ({
          saleItemId: it.saleItemId,
          productId: it.productId,
          productName: it.productName,
          articleCode: it.articleCode || null,
          sku: it.sku || null,
          quantity: it.quantity,
          refundAmount: it.refundAmount,
          condition: it.condition || (it.isRestocked ? "SELLABLE" : "DAMAGED"),
          isRestocked: it.isRestocked,
        })),
        createdAt: salesReturn.createdAt.toISOString()
      };
    });
  }

  /**
   * Audit-Preserving Cancel / Reverse Sales Return.
   * Never hard-deletes completed returns; blocks double reversal, blocks cash return
   * reversal after cash register shift closure, and prevents negative stock balances.
   */
  async reverseReturn(companyId: string, returnId: string, reason: string, userId: string) {
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (!cleanReason || cleanReason.length < 3) {
      throw new AppError(400, "A clear cancellation/reversal reason (at least 3 characters) is required.");
    }

    return await prisma.$transaction(async (tx) => {
      const existing = await tx.salesReturn.findFirst({
        where: { id: returnId, companyId },
        include: {
          items: { include: { product: true } },
          sale: {
            include: {
              registerSession: { select: { id: true, status: true } }
            }
          }
        }
      });

      if (!existing) {
        throw new AppError(404, "Sales return record not found for your company.");
      }

      const currentStatus = String(existing.status || "COMPLETED").toUpperCase();
      if (currentStatus === "CANCELLED" || currentStatus === "REVERSED") {
        throw new AppError(409, `This sales return has already been ${currentStatus.toLowerCase()}.`);
      }

      if (
        currentStatus === "COMPLETED" &&
        String(existing.refundMethod || "").toUpperCase() === "CASH" &&
        existing.sale?.registerSession?.status === "CLOSED"
      ) {
        throw new AppError(
          409,
          "Cannot reverse a completed cash refund return because its cash register shift is already closed. Shift reconciliation cannot be altered silently."
        );
      }

      const targetStatus = currentStatus === "PENDING" ? "CANCELLED" : "REVERSED";

      const claimed = await tx.salesReturn.updateMany({
        where: {
          id: existing.id,
          companyId,
          status: { in: ["PENDING", "COMPLETED"] }
        },
        data: {
          status: targetStatus,
          reason: `${existing.reason ? existing.reason + " | " : ""}${targetStatus}: ${cleanReason}`
        }
      });
      if (claimed.count === 0) {
        throw new AppError(409, "This sales return has already been cancelled or reversed.");
      }

      // Reverse restocked inventory ONLY if the original return had actually completed restocking
      if (currentStatus === "COMPLETED") {
        const warehouse = await tx.warehouse.findFirst({
          where: { companyId },
          orderBy: { createdAt: "asc" }
        });

        for (const item of existing.items || []) {
          if (!item.isRestocked) continue;
          const qty = Number(item.quantity || 0);
          if (qty <= 0) continue;

          if (item.variantId) {
            const decVar = await tx.productVariant.updateMany({
              where: { id: item.variantId, stockQty: { gte: qty } },
              data: { stockQty: { decrement: qty } }
            });
            if (decVar.count === 0) {
              throw new AppError(
                409,
                `Cannot reverse return "${existing.returnNumber}": variant stock for "${item.product?.name || "item"}" has already been sold or reduced below ${qty}.`
              );
            }
          }

          if (warehouse) {
            const existingBalance = await tx.stockBalance.findUnique({
              where: {
                productId_warehouseId: {
                  productId: item.productId,
                  warehouseId: warehouse.id
                }
              },
              select: { quantity: true }
            });

            if (existingBalance) {
              const decBal = await tx.stockBalance.updateMany({
                where: {
                  productId: item.productId,
                  warehouseId: warehouse.id,
                  quantity: { gte: qty }
                },
                data: { quantity: { decrement: qty } }
              });
              if (decBal.count === 0) {
                throw new AppError(
                  409,
                  `Cannot reverse return "${existing.returnNumber}": warehouse stock for "${item.product?.name || "item"}" is lower than ${qty} (negative stock prevented).`
                );
              }
            }

            await tx.stockMovement.create({
              data: {
                productId: item.productId,
                warehouseId: warehouse.id,
                type: "SALE_RETURN_REVERSAL",
                quantity: -qty,
                referenceType: "SALES_RETURN",
                referenceId: existing.id,
                notes: `Reversed return ${existing.returnNumber}: ${cleanReason}`
              }
            });
          }
        }
      }

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId,
            action: targetStatus === "CANCELLED" ? "SALES_RETURN_CANCELLED" : "SALES_RETURN_REVERSED",
            entityType: "SALES_RETURN",
            entityId: existing.id,
            newValues: JSON.stringify({
              returnNumber: existing.returnNumber,
              previousStatus: currentStatus,
              newStatus: targetStatus,
              refundAmount: Number(existing.refundAmount || 0),
              reason: cleanReason
            })
          }
        });
      }

      return {
        message:
          targetStatus === "CANCELLED"
            ? `Draft/pending return "${existing.returnNumber}" cancelled safely.`
            : `Sales return "${existing.returnNumber}" reversed safely with audit trail and stock reconciliation.`,
        salesReturn: {
          id: existing.id,
          returnNumber: existing.returnNumber,
          status: targetStatus
        }
      };
    });
  }

  // Clothing Size / Color Exchange
  async processExchange(companyId: string, storeId: string, input: ClothingExchangeInput) {
    return await prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({
        where: { id: input.saleId },
        include: { items: true }
      });

      if (!sale) throw new Error("Sale not found");

      const origItem = sale.items.find(i => i.id === input.originalSaleItemId);
      if (!origItem) throw new Error("Original item not found in sale");

      if (input.exchangeQuantity > Number(origItem.quantity)) {
        throw new Error("Exchange quantity cannot exceed originally purchased quantity");
      }

      // Find replacement variant
      const newVariant = await tx.productVariant.findUnique({
        where: { id: input.newVariantId },
        include: { product: true }
      });

      if (!newVariant || !newVariant.isActive) {
        throw new Error("Replacement clothing variant not found or inactive");
      }

      if (Number(newVariant.stockQty) < input.exchangeQuantity) {
        throw new Error(`Insufficient stock for replacement variant (${newVariant.color} - ${newVariant.size}). Available: ${newVariant.stockQty}`);
      }

      // 1. Restock original variant
      if (origItem.variantId) {
        await tx.productVariant.update({
          where: { id: origItem.variantId },
          data: { stockQty: { increment: input.exchangeQuantity } }
        });
      }

      // 2. Deduct replacement variant stock
      await tx.productVariant.update({
        where: { id: newVariant.id },
        data: { stockQty: { decrement: input.exchangeQuantity } }
      });

      // 3. Price difference
      const origPrice = Number(origItem.unitPrice);
      const newPrice = Number(newVariant.product.sellingPrice) + Number(newVariant.priceDiff);
      const priceDifference = roundMoney((newPrice - origPrice) * input.exchangeQuantity);

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          action: "CLOTHING_EXCHANGE",
          entityType: "SALE",
          entityId: sale.id,
          newValues: JSON.stringify({
            from: { variantId: origItem.variantId, size: origItem.size, color: origItem.color },
            to: { variantId: newVariant.id, size: newVariant.size, color: newVariant.color },
            quantity: input.exchangeQuantity,
            priceDifference,
            reason: input.reason || "Size/color exchange"
          })
        }
      });

      return {
        success: true,
        exchangeSummary: {
          originalItem: `${origItem.color || ''} - ${origItem.size || ''}`,
          replacementItem: `${newVariant.color} - ${newVariant.size}`,
          quantity: input.exchangeQuantity,
          priceDifference, // positive means customer pays extra, negative means store refunds
          status: "EXCHANGED"
        }
      };
    });
  }

  /**
   * Variant-Free Product-to-Product Clothing Exchange with Previous Invoice Adjustment.
   * Atomically validates eligible return quantities, reconciles paid vs unpaid original
   * invoice balances, blocks lower-value exchanges pending business policy, updates
   * warehouse inventory, creates linked SalesReturn + replacement Sale, posts Customer
   * Lifetime Ledger entries, and returns a full branded Exchange Receipt payload.
   */
  async processProductExchange(
    companyId: string,
    storeId: string | null,
    cashierId: string,
    userRole: UserRole,
    input: ProductExchangeInput
  ) {
    if (!input.originalSaleId) {
      throw new AppError(400, "Original invoice is required for clothing exchange.");
    }
    if (!Array.isArray(input.returnItems) || input.returnItems.length === 0) {
      throw new AppError(400, "Select at least one item from the original invoice to return.");
    }
    if (!Array.isArray(input.replacementItems) || input.replacementItems.length === 0) {
      throw new AppError(400, "Select at least one replacement product/article.");
    }

    return await prisma.$transaction(async (tx) => {
      // 1. Require active open cash register shift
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
          "An active cash register shift is required before completing a clothing exchange."
        );
      }

      // Always bind exchange to the active cash register's authorized branch
      const resolvedStoreId = activeSession.register.storeId;

      // 2. Duplicate submission protection via idempotencyKey
      const cleanIdempotencyKey =
        typeof input.idempotencyKey === "string" && input.idempotencyKey.trim()
          ? input.idempotencyKey.trim()
          : null;
      if (cleanIdempotencyKey && tx.auditLog?.findFirst) {
        const dup = await tx.auditLog.findFirst({
          where: {
            action: "CLOTHING_EXCHANGE",
            entityType: "SALE",
            newValues: { contains: cleanIdempotencyKey },
          },
          select: { id: true },
        });
        if (dup) {
          throw new AppError(409, "This exchange has already been processed (duplicate request blocked).");
        }
      }

      // 3. Row-lock original sale to serialize concurrent exchanges/returns
      if (typeof (tx as any).$queryRaw === "function") {
        await (tx as any).$queryRaw`SELECT id FROM sales WHERE id = ${input.originalSaleId} AND company_id = ${companyId} FOR UPDATE`;
      }

      const origSale = await tx.sale.findFirst({
        where: { id: input.originalSaleId, companyId },
        include: {
          items: { include: { product: true, variant: true } },
          returns: {
            where: { status: { notIn: ["CANCELLED", "REVERSED"] } },
            include: { items: true },
          },
          customer: true,
          payments: true,
        },
      });

      if (!origSale) {
        throw new AppError(404, "Original invoice was not found for your company.");
      }
      if (origSale.storeId && origSale.storeId !== resolvedStoreId) {
        throw new ForbiddenError(
          "Cross-branch exchanges are currently restricted to the original selling branch. Please process this exchange at the branch where the original invoice was issued."
        );
      }
      if (["CANCELLED", "VOIDED"].includes(String(origSale.status || "").toUpperCase())) {
        throw new AppError(400, "Cannot exchange items from a cancelled or voided invoice.");
      }

      // 4. Compute previously returned/exchanged quantities per saleItemId
      const returnedQtyByItem = new Map<string, number>();
      let priorReturnTotal = 0;
      for (const ret of origSale.returns || []) {
        priorReturnTotal = addMoney(priorReturnTotal, Number(ret.refundAmount || 0));
        for (const ri of ret.items || []) {
          const prev = returnedQtyByItem.get(ri.saleItemId) || 0;
          returnedQtyByItem.set(ri.saleItemId, prev + Number(ri.quantity || 0));
        }
      }

      const origSubtotal = roundMoney(Number(origSale.subtotal || 0));
      const origOrderDiscount = roundMoney(Number(origSale.discountAmount || 0));
      const origTotalTax = roundMoney(Number(origSale.taxAmount || 0));
      const origItemsTaxSum = (origSale.items || []).reduce(
        (sum, it) => addMoney(sum, Number(it.taxAmount || 0)),
        0
      );
      const origOrderLevelTax = Math.max(0, roundMoney(subMoney(origTotalTax, origItemsTaxSum)));

      const preparedReturns: Array<{
        origItem: any;
        quantity: number;
        netUnitRate: number;
        adjustmentAmount: number;
        isRestocked: boolean;
        condition: string;
        remarks: string | null;
      }> = [];

      const seenReturnItemIds = new Set<string>();
      let totalReturnValue = 0;

      for (const reqRet of input.returnItems) {
        if (!reqRet.saleItemId || seenReturnItemIds.has(reqRet.saleItemId)) {
          throw new AppError(400, "Duplicate or invalid returned item selection.");
        }
        seenReturnItemIds.add(reqRet.saleItemId);

        const origItem = origSale.items.find((i) => i.id === reqRet.saleItemId);
        if (!origItem) {
          throw new AppError(404, "Selected return item does not belong to the original invoice.");
        }

        const reqQty = Number(reqRet.quantity || 0);
        if (!Number.isFinite(reqQty) || reqQty <= 0) {
          throw new AppError(400, `Return quantity for "${origItem.product?.name || "item"}" must be greater than zero.`);
        }

        const origQty = Number(origItem.quantity || 0);
        const alreadyReturned = returnedQtyByItem.get(origItem.id) || 0;
        const remainingEligible = roundMoney(origQty - alreadyReturned);
        if (reqQty > remainingEligible) {
          throw new AppError(
            400,
            `Return quantity (${reqQty}) for "${origItem.product?.name || "item"}" exceeds remaining eligible quantity (${remainingEligible}).`
          );
        }

        // Authoritative eligible net return value from persisted original sale data
        const lineNet = roundMoney(Number(origItem.totalPrice || 0));
        const shareRatio = origSubtotal > 0 ? lineNet / origSubtotal : 0;
        const lineOrderDiscShare = origOrderDiscount > 0 ? roundMoney(shareRatio * origOrderDiscount) : 0;
        const lineItemTax = roundMoney(Number(origItem.taxAmount || 0));
        const lineOrderTaxShare = origOrderLevelTax > 0 ? roundMoney(shareRatio * origOrderLevelTax) : 0;
        const fullLineEligible = roundMoney(
          addMoney(Math.max(0, subMoney(lineNet, lineOrderDiscShare)), addMoney(lineItemTax, lineOrderTaxShare))
        );
        const netUnitRate = origQty > 0 ? roundMoney(fullLineEligible / origQty) : 0;
        const adjustmentAmount =
          reqQty === origQty ? fullLineEligible : roundMoney((fullLineEligible / origQty) * reqQty);

        totalReturnValue = addMoney(totalReturnValue, adjustmentAmount);
        const normalizedRemarks =
          typeof reqRet.remarks === "string" && reqRet.remarks.trim().length > 0
            ? reqRet.remarks.trim().slice(0, 500)
            : null;
        preparedReturns.push({
          origItem,
          quantity: reqQty,
          netUnitRate,
          adjustmentAmount,
          isRestocked: reqRet.isRestocked !== false,
          condition: reqRet.condition || (reqRet.isRestocked === false ? "DAMAGED" : "RESELLABLE"),
          remarks: normalizedRemarks,
        });
      }

      totalReturnValue = roundMoney(totalReturnValue);

      // Reconcile original paid vs unpaid balance (never treat unpaid credit as cash already paid!)
      const origPaid = roundMoney(Number(origSale.paidAmount || 0));
      const origDue = roundMoney(Math.max(0, Number(origSale.dueAmount || 0)));
      const remainingOrigPaid = Math.max(0, roundMoney(subMoney(origPaid, priorReturnTotal)));
      const creditReductionOnOrigSale = roundMoney(Math.min(totalReturnValue, origDue));
      const eligibleExchangeAdjustment = roundMoney(
        Math.min(Math.max(0, subMoney(totalReturnValue, creditReductionOnOrigSale)), remainingOrigPaid)
      );

      // 5. Resolve branch-specific warehouse & validate replacement products
      const warehouse = await resolveWarehouseForStore(tx, companyId, resolvedStoreId);

      let newGrossAmount = 0;
      let newItemDiscountTotal = 0;
      let newSubtotal = 0;
      let newAutoItemTax = 0;

      const preparedReplacements: Array<{
        product: any;
        variantId: string | null;
        quantity: number;
        unitPrice: number;
        discountAmount: number;
        taxAmount: number;
        totalPrice: number;
      }> = [];

      for (const reqRep of input.replacementItems) {
        const qty = Number(reqRep.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new AppError(400, "Replacement product quantity must be greater than zero.");
        }

        const product = await tx.product.findFirst({
          where: { id: reqRep.productId, companyId, isActive: true },
        });
        if (!product) {
          throw new AppError(404, "One or more replacement products were not found or are inactive.");
        }

        const unitPrice = roundMoney(Number(product.sellingPrice || 0));
        const grossLine = mulMoney(qty, unitPrice);
        const lineDisc =
          reqRep.discountAmount !== undefined
            ? roundMoney(Number(reqRep.discountAmount || 0))
            : roundMoney(mulMoney(qty, Number(reqRep.unitDiscount || 0)));

        if (!Number.isFinite(lineDisc) || lineDisc < 0 || lineDisc > grossLine) {
          throw new AppError(400, `Invalid item discount for replacement product "${product.name}".`);
        }

        const lineNet = roundMoney(subMoney(grossLine, lineDisc));
        const rawLineTax = Number(reqRep.taxAmount || 0);
        const lineTax = rawLineTax > 0 ? roundMoney(rawLineTax) : 0;

        newGrossAmount = addMoney(newGrossAmount, grossLine);
        newItemDiscountTotal = addMoney(newItemDiscountTotal, lineDisc);
        newSubtotal = addMoney(newSubtotal, lineNet);
        newAutoItemTax = addMoney(newAutoItemTax, lineTax);

        preparedReplacements.push({
          product,
          variantId: reqRep.variantId || null,
          quantity: qty,
          unitPrice,
          discountAmount: lineDisc,
          taxAmount: lineTax,
          totalPrice: lineNet,
        });
      }

      // Customer saved discount vs manual overall discount (same non-stacking rule as POS)
      const customerRecord: any = origSale.customer || null;
      let savedCustomerDiscountType: "PERCENTAGE" | "FIXED" | null = null;
      let savedCustomerDiscountValue = 0;
      if (customerRecord) {
        const rawVal = Number(customerRecord.discountPercent || 0);
        if (Number.isFinite(rawVal) && rawVal > 0) {
          savedCustomerDiscountType = customerRecord.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
          savedCustomerDiscountValue =
            savedCustomerDiscountType === "PERCENTAGE"
              ? Math.min(100, Math.round(rawVal * 100) / 100)
              : Math.round(rawVal * 100) / 100;
        }
      }

      let effectiveNewOrderDiscount = 0;
      let appliedCustomerDiscountType: "PERCENTAGE" | "FIXED" | null = null;
      let appliedCustomerDiscountPercent: number | null = null;

      if (savedCustomerDiscountValue > 0) {
        const computedCustDisc =
          savedCustomerDiscountType === "FIXED"
            ? roundMoney(savedCustomerDiscountValue)
            : roundMoney((newSubtotal * savedCustomerDiscountValue) / 100);
        effectiveNewOrderDiscount = Math.min(newSubtotal, Math.max(0, computedCustDisc));
        appliedCustomerDiscountType = savedCustomerDiscountType;
        appliedCustomerDiscountPercent = savedCustomerDiscountValue;
      } else {
        const rawOrderDisc = Number(input.orderDiscount || 0);
        if (!Number.isFinite(rawOrderDisc) || rawOrderDisc < 0) {
          throw new AppError(400, "Overall discount cannot be negative.");
        }
        const roundedOrderDisc = roundMoney(rawOrderDisc);
        if (roundedOrderDisc > newSubtotal) {
          throw new AppError(400, "Overall discount cannot exceed the new bill subtotal.");
        }
        effectiveNewOrderDiscount = roundedOrderDisc;
      }

      // Global minimum selling price protection for replacement items (ALL roles, tax excluded)
      assertLinesNotBelowCostPrice(
        preparedReplacements.map((r) => ({
          productName: r.product.name,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          unitCostPrice: Number(r.product.costPrice),
          lineDiscount: r.discountAmount,
        })),
        effectiveNewOrderDiscount
      );

      const rawOrderTax = Number(input.orderTax || 0);
      if (!Number.isFinite(rawOrderTax) || rawOrderTax < 0) {
        throw new AppError(400, "Sales tax cannot be negative.");
      }
      const manualOrderTax = rawOrderTax > 0 ? roundMoney(rawOrderTax) : 0;
      const newTotalTax = roundMoney(addMoney(newAutoItemTax, manualOrderTax));
      const newBillTotal = roundMoney(addMoney(Math.max(0, subMoney(newSubtotal, effectiveNewOrderDiscount)), newTotalTax));

      // 6. Flexible Exchange Adjustment (Scenarios A: Lower-Value Refund, B: Equal-Value, C: Higher-Value Payable)
      const balanceDifference = roundMoney(subMoney(newBillTotal, eligibleExchangeAdjustment));
      const remainingPayable = Math.max(0, balanceDifference);
      const refundToCustomer = Math.max(0, roundMoney(subMoney(eligibleExchangeAdjustment, newBillTotal)));
      const appliedAdjustmentToNewSale = roundMoney(Math.min(eligibleExchangeAdjustment, newBillTotal));

      const SUPPORTED_REFUND_METHODS = ["CASH", "BANK_TRANSFER"] as const;
      let resolvedRefundMethod: string | null = null;
      const cleanRefundRef = typeof input.refundReferenceNumber === "string" && input.refundReferenceNumber.trim()
        ? input.refundReferenceNumber.trim().slice(0, 120)
        : null;

      if (refundToCustomer > 0) {
        const rawMethod = String(input.refundMethod || "").trim().toUpperCase();
        if (!rawMethod) {
          throw new AppError(400, "Refund payment method is required when refunding the customer.");
        }
        if (!(SUPPORTED_REFUND_METHODS as readonly string[]).includes(rawMethod)) {
          throw new AppError(
            400,
            `Unsupported refund payment method "${rawMethod}". Supported refund methods are Cash and Bank Transfer.`
          );
        }
        resolvedRefundMethod = rawMethod;

        // Validate active cash register drawer balance for CASH refunds
        if (resolvedRefundMethod === "CASH") {
          const openingFloat = roundMoney(Number((activeSession as any).openingFloat || 0));
          const cashIn = roundMoney(Number((activeSession as any).cashIn || 0));
          const cashOut = roundMoney(Number((activeSession as any).cashOut || 0));
          let sessionCashSales = 0;
          if (tx.sale?.findMany) {
            const sessionSales = await tx.sale.findMany({
              where: {
                companyId,
                registerSessionId: activeSession.id,
                status: { notIn: ["VOIDED", "CANCELLED"] },
              },
              select: {
                totalAmount: true,
                payments: { select: { method: true, amount: true } },
              },
            });
            for (const s of sessionSales || []) {
              let sCash = 0;
              let sTotalTender = 0;
              for (const p of s.payments || []) {
                const amt = roundMoney(Number(p.amount || 0));
                sTotalTender = addMoney(sTotalTender, amt);
                if (String(p.method || "").toUpperCase() === "CASH") {
                  sCash = addMoney(sCash, amt);
                }
              }
              const sChange = Math.max(0, roundMoney(subMoney(sTotalTender, roundMoney(Number(s.totalAmount || 0)))));
              sessionCashSales = addMoney(sessionCashSales, Math.max(0, roundMoney(subMoney(sCash, sChange))));
            }
          }
          const hasDrawerNumbers =
            (activeSession as any).openingFloat !== undefined ||
            (activeSession as any).cashIn !== undefined ||
            (activeSession as any).cashOut !== undefined;
          if (hasDrawerNumbers) {
            const availableDrawerCash = roundMoney(
              subMoney(addMoney(addMoney(openingFloat, sessionCashSales), cashIn), cashOut)
            );
            if (availableDrawerCash < refundToCustomer) {
              throw new AppError(
                400,
                `Insufficient cash in active register drawer for cash refund. Available: Rs ${availableDrawerCash.toFixed(2)}, Required refund: Rs ${refundToCustomer.toFixed(2)}.`
              );
            }
          }
        }
      }

      // 7. Validate settlement for remainingPayable (Scenarios B & C)
      const paymentsList =
        remainingPayable > 0 && Array.isArray(input.payments)
          ? input.payments.filter((p) => Number(p.amount) > 0)
          : [];
      const totalNewTendered = paymentsList.reduce((sum, p) => addMoney(sum, roundMoney(Number(p.amount))), 0);

      const requestedAdvance = roundMoney(Math.max(0, Number(input.useAdvanceAmount || 0)));
      let advanceUsed = 0;
      if (requestedAdvance > 0) {
        if (!customerRecord) {
          throw new AppError(400, "Customer advance can only be applied to a registered customer.");
        }
        const totalAdvance = roundMoney(Number(customerRecord.advanceBalance || 0));
        const committedOrderAdvance = await getCommittedOrderAdvanceTx(tx, companyId, customerRecord.id);
        const availAdv = roundMoney(Math.max(0, subMoney(totalAdvance, committedOrderAdvance)));
        if (requestedAdvance > availAdv) {
          throw new AppError(
            400,
            committedOrderAdvance > 0
              ? `Requested advance (Rs ${requestedAdvance}) exceeds freely available advance (Rs ${availAdv}). Rs ${committedOrderAdvance} is committed to active Sales Orders.`
              : `Requested advance (Rs ${requestedAdvance}) exceeds available advance (Rs ${availAdv}).`
          );
        }
        advanceUsed = roundMoney(Math.min(requestedAdvance, remainingPayable));
      }

      const appliedNewCashPaid = roundMoney(
        Math.min(totalNewTendered, Math.max(0, subMoney(remainingPayable, advanceUsed)))
      );
      const newDueAmount = roundMoney(
        Math.max(0, subMoney(remainingPayable, addMoney(appliedNewCashPaid, advanceUsed)))
      );
      const changeDue =
        newDueAmount > 0
          ? 0
          : Math.max(0, roundMoney(subMoney(totalNewTendered, Math.max(0, subMoney(remainingPayable, advanceUsed)))));

      if (!customerRecord && newDueAmount > 0) {
        throw new AppError(
          400,
          `Insufficient payment for Walk-in Customer. Remaining payable Rs ${remainingPayable} must be settled in full.`
        );
      }

      // Enforce credit rules for registered customer credit on remainingPayable
      if (customerRecord && newDueAmount > 0) {
        const wantsOverride = Boolean(input.allowCreditOverride);
        const canOverride =
          wantsOverride &&
          customerRecord.allowCreditOverride !== false &&
          hasPermission(userRole, "customers.credit.override_limit");

        if (customerRecord.creditAccountStatus === "BLOCKED") {
          throw new ForbiddenError("This customer's credit account is BLOCKED. Credit exchange is not permitted.");
        }
        if (customerRecord.allowCredit === false && !canOverride) {
          throw new ForbiddenError("Credit sales are disabled for this customer. Collect full remaining payable.");
        }
        const prevOutAfterOrigReduction = roundMoney(
          Math.max(0, subMoney(Number(customerRecord.currentBalance || 0), creditReductionOnOrigSale))
        );
        const creditLimit = roundMoney(Number(customerRecord.creditLimit || 0));
        const projectedOut = roundMoney(addMoney(prevOutAfterOrigReduction, newDueAmount));
        if (creditLimit > 0 && projectedOut > creditLimit && !canOverride) {
          throw new ForbiddenError(
            `Credit limit exceeded. Credit limit: Rs ${creditLimit}, Projected outstanding: Rs ${projectedOut}.`
          );
        }
      }

      // 8. Atomic Inventory Updates (Restock returned resellable items, deduct replacement items)
      const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const randSuffix = Math.floor(1000 + Math.random() * 9000);
      const returnNumber = `EXR-${dateTag}-${randSuffix}`;
      const exchangeInvoiceNumber = `EX-${dateTag}-${randSuffix}`;

      for (const ret of preparedReturns) {
        if (!ret.isRestocked) continue;
        if (ret.origItem.variantId) {
          await tx.productVariant.update({
            where: { id: ret.origItem.variantId },
            data: { stockQty: { increment: ret.quantity } },
          });
        }
        if (warehouse) {
          await tx.stockBalance.upsert({
            where: { productId_warehouseId: { productId: ret.origItem.productId, warehouseId: warehouse.id } },
            create: { productId: ret.origItem.productId, warehouseId: warehouse.id, quantity: ret.quantity },
            update: { quantity: { increment: ret.quantity } },
          });
          await tx.stockMovement.create({
            data: {
              productId: ret.origItem.productId,
              warehouseId: warehouse.id,
              type: "SALE_RETURN",
              quantity: ret.quantity,
              referenceType: "CLOTHING_EXCHANGE",
              referenceId: origSale.id,
              notes: `Exchange ${exchangeInvoiceNumber} return from ${origSale.invoiceNumber}`,
            },
          });
        }
      }

      for (const rep of preparedReplacements) {
        if (!warehouse) {
          throw new AppError(400, `Insufficient stock for replacement product "${rep.product.name}".`);
        }
        if (rep.variantId && tx.productVariant?.updateMany) {
          const decVar = await tx.productVariant.updateMany({
            where: { id: rep.variantId, productId: rep.product.id, stockQty: { gte: rep.quantity } },
            data: { stockQty: { decrement: rep.quantity } },
          });
          if (decVar.count === 0) {
            throw new AppError(
              400,
              `Insufficient variant stock for replacement product "${rep.product.name}".`
            );
          }
        }
        const balRes = await deductAvailableSellableStockTx(tx, rep.product.id, warehouse.id, rep.quantity);
        if (!balRes.deducted) {
          throw new AppError(
            400,
            `Insufficient stock available for replacement product "${rep.product.name}". Available: ${balRes.availableQty} (Physical: ${balRes.physicalQty}, Reserved for Orders: ${balRes.reservedQty}), Requested: ${rep.quantity}`
          );
        }
        await tx.stockMovement.create({
          data: {
            productId: rep.product.id,
            warehouseId: warehouse.id,
            type: "SALE",
            quantity: -rep.quantity,
            referenceType: "CLOTHING_EXCHANGE",
            referenceId: origSale.id,
            notes: `Exchange ${exchangeInvoiceNumber} replacement for ${origSale.invoiceNumber}`,
          },
        });
      }

      // 9. Persist linked SalesReturn (locks returned quantities against duplicate returns/exchanges)
      const salesReturn = await tx.salesReturn.create({
        data: {
          companyId,
          storeId: resolvedStoreId,
          saleId: origSale.id,
          returnNumber,
          refundAmount: totalReturnValue,
          refundMethod: "EXCHANGE_ADJUSTMENT",
          reason: input.reason?.trim() || `Clothing Exchange -> ${exchangeInvoiceNumber}`,
          status: "COMPLETED",
          items: {
            create: preparedReturns.map((r) => ({
              saleItemId: r.origItem.id,
              productId: r.origItem.productId,
              variantId: r.origItem.variantId || null,
              quantity: r.quantity,
              refundAmount: r.adjustmentAmount,
              isRestocked: r.isRestocked,
              ...(r.remarks ? { remarks: r.remarks } : {}),
            })),
          },
        },
      });

      // Reconcile unpaid due on original invoice if applicable
      if (creditReductionOnOrigSale > 0) {
        const updatedOrigDue = roundMoney(Math.max(0, subMoney(origDue, creditReductionOnOrigSale)));
        await tx.sale.update({
          where: { id: origSale.id },
          data: {
            dueAmount: updatedOrigDue,
            paymentStatus: updatedOrigDue <= 0 ? "PAID" : origPaid > 0 ? "PARTIAL" : "DUE",
          },
        });
      }

      // 10. Persist Replacement Sale (NO artificial CASH payment for previous bill adjustment!)
      const totalSettledOnNewSale = roundMoney(
        addMoney(appliedAdjustmentToNewSale, addMoney(appliedNewCashPaid, advanceUsed))
      );
      const newPaymentStatus =
        newDueAmount === 0 ? "PAID" : totalSettledOnNewSale > 0 ? "PARTIAL" : "DUE";

      let resolvedDueDate: Date | null = null;
      if (input.dueDate) {
        const parsedDue = new Date(input.dueDate);
        if (!Number.isNaN(parsedDue.getTime())) resolvedDueDate = parsedDue;
      } else if (newDueAmount > 0 && customerRecord) {
        const defaultDays = Number(customerRecord.defaultDueDays ?? 30);
        resolvedDueDate = new Date(Date.now() + defaultDays * 24 * 60 * 60 * 1000);
      }

      const exchangeNotes = [
        `Exchange for Original Invoice: ${origSale.invoiceNumber}`,
        `Previous Bill Adjustment: Rs ${eligibleExchangeAdjustment}`,
        refundToCustomer > 0
          ? `Refund to Customer: Rs ${refundToCustomer.toFixed(2)} (${resolvedRefundMethod}${cleanRefundRef ? ` Ref: ${cleanRefundRef}` : ""})`
          : null,
        input.notes?.trim(),
      ]
        .filter(Boolean)
        .join(" | ");

      const exchangeActiveStore: any = (activeSession.register as any)?.store || null;
      const exchangeInvoiceSnapshot = await storeInvoiceSettingsService.resolveSaleInvoiceSnapshot(
        tx,
        companyId,
        resolvedStoreId,
        exchangeActiveStore
      );
      const exchangeStoreAddressSnapshot = exchangeInvoiceSnapshot.storeAddressSnapshot;
      const exchangeStorePhoneSnapshot = exchangeInvoiceSnapshot.storePhoneSnapshot;
      const exchangeStoreWhatsappSnapshot = exchangeInvoiceSnapshot.storeWhatsappSnapshot;

      const newSale = await tx.sale.create({
        data: {
          companyId,
          storeId: resolvedStoreId,
          storeAddressSnapshot: exchangeStoreAddressSnapshot,
          storePhoneSnapshot: exchangeStorePhoneSnapshot,
          storeWhatsappSnapshot: exchangeStoreWhatsappSnapshot,
          invoiceSettingsSnapshot: exchangeInvoiceSnapshot.invoiceSettingsSnapshot,
          registerSessionId: activeSession.id,
          customerId: origSale.customerId || null,
          cashierId,
          invoiceNumber: exchangeInvoiceNumber,
          channel: "POS",
          subtotal: roundMoney(newSubtotal),
          discountAmount: roundMoney(effectiveNewOrderDiscount),
          customerDiscountType: appliedCustomerDiscountType,
          customerDiscountPercent: appliedCustomerDiscountPercent,
          taxAmount: newTotalTax,
          shippingFee: 0,
          totalAmount: newBillTotal,
          paidAmount: totalSettledOnNewSale,
          dueAmount: newDueAmount,
          status: "COMPLETED",
          paymentStatus: newPaymentStatus,
          ...(resolvedDueDate ? { dueDate: resolvedDueDate } : {}),
          notes: exchangeNotes,
          items: {
            create: preparedReplacements.map((r) => ({
              productId: r.product.id,
              variantId: r.variantId,
              quantity: r.quantity,
              unitPrice: r.unitPrice,
              discountAmount: r.discountAmount,
              taxAmount: r.taxAmount,
              totalPrice: r.totalPrice,
            })),
          },
          payments: {
            create: paymentsList.map((p) => ({
              method: p.method,
              amount: roundMoney(Number(p.amount)),
              referenceNumber: p.referenceNumber || undefined,
            })),
          },
        },
        include: {
          items: { include: { product: true } },
          payments: true,
          customer: true,
          cashier: { select: { id: true, name: true, email: true } },
        },
      });

      // 10b. Outgoing Customer Refund settlement (Lower-Value Exchange)
      if (refundToCustomer > 0 && resolvedRefundMethod) {
        if (resolvedRefundMethod === "CASH" && tx.cashRegisterSession?.update) {
          await tx.cashRegisterSession.update({
            where: { id: activeSession.id },
            data: { cashOut: { increment: refundToCustomer } },
          });
        }
        if (tx.account?.updateMany) {
          const targetAccountNumber = resolvedRefundMethod === "CASH" ? "1010" : "1020";
          await tx.account.updateMany({
            where: { companyId, accountNumber: targetAccountNumber },
            data: { balance: { decrement: refundToCustomer } },
          });
        }
      }

      // 11. Customer Lifetime Ledger posting for registered customers
      if (origSale.customerId) {
        if (advanceUsed > 0 && tx.customer?.update) {
          await tx.customer.update({
            where: { id: origSale.customerId },
            data: { advanceBalance: { decrement: advanceUsed } },
          });
        }

        const nowTime = newSale.createdAt instanceof Date ? newSale.createdAt : new Date();
        await postLedgerEntryTx(tx, {
          companyId,
          storeId: resolvedStoreId,
          customerId: origSale.customerId,
          createdById: cashierId,
          entryType: "EXCHANGE_RETURN_CREDIT",
          sourceType: "SALES_RETURN",
          sourceId: salesReturn.id,
          referenceNumber: returnNumber,
          idempotencyKey: `EX-RET-${salesReturn.id}`,
          description: `Clothing Exchange Return against ${origSale.invoiceNumber} -> ${exchangeInvoiceNumber}`,
          debit: 0,
          credit: totalReturnValue,
          effectiveDate: nowTime,
        });

        await postLedgerEntryTx(tx, {
          companyId,
          storeId: resolvedStoreId,
          customerId: origSale.customerId,
          createdById: cashierId,
          entryType: "SALE_INVOICE",
          sourceType: "SALE",
          sourceId: newSale.id,
          referenceNumber: exchangeInvoiceNumber,
          idempotencyKey: `EX-INV-${newSale.id}`,
          description: `Clothing Exchange Invoice ${exchangeInvoiceNumber} (Ref: ${origSale.invoiceNumber})`,
          debit: newBillTotal,
          credit: 0,
          effectiveDate: new Date(nowTime.getTime() + 1000),
        });

        if (appliedNewCashPaid > 0) {
          const primaryMethod = paymentsList.length > 1 ? "SPLIT" : paymentsList[0]?.method || "CASH";
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: resolvedStoreId,
            customerId: origSale.customerId,
            createdById: cashierId,
            entryType: "CHECKOUT_PAYMENT",
            sourceType: "SALE",
            sourceId: newSale.id,
            referenceNumber: exchangeInvoiceNumber,
            idempotencyKey: `EX-PAY-${newSale.id}`,
            paymentMethod: primaryMethod,
            description: `Payment against Exchange Invoice ${exchangeInvoiceNumber} (${primaryMethod})`,
            debit: 0,
            credit: appliedNewCashPaid,
            effectiveDate: new Date(nowTime.getTime() + 2000),
          });
        }

        if (advanceUsed > 0) {
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: resolvedStoreId,
            customerId: origSale.customerId,
            createdById: cashierId,
            entryType: "ADVANCE_UTILIZATION",
            sourceType: "SALE",
            sourceId: newSale.id,
            referenceNumber: exchangeInvoiceNumber,
            idempotencyKey: `EX-ADV-${newSale.id}`,
            paymentMethod: "CUSTOMER_ADVANCE",
            description: `Customer Advance applied to Exchange Invoice ${exchangeInvoiceNumber}`,
            debit: 0,
            credit: advanceUsed,
            advanceDelta: -advanceUsed,
            effectiveDate: new Date(nowTime.getTime() + 3000),
          });
        }
        if (refundToCustomer > 0 && resolvedRefundMethod) {
          await postLedgerEntryTx(tx, {
            companyId,
            storeId: resolvedStoreId,
            customerId: origSale.customerId,
            createdById: cashierId,
            entryType: "EXCHANGE_REFUND",
            sourceType: "SALES_RETURN",
            sourceId: salesReturn.id,
            referenceNumber: exchangeInvoiceNumber,
            idempotencyKey: `EX-REF-${newSale.id}`,
            paymentMethod: resolvedRefundMethod,
            description: `Cash/Bank Refund to Customer for Lower-Value Exchange ${exchangeInvoiceNumber} (${resolvedRefundMethod})`,
            debit: refundToCustomer,
            credit: 0,
            effectiveDate: new Date(nowTime.getTime() + 4000),
          });
        }
      }

      // 12. Audit Log
      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: cashierId,
            action: "CLOTHING_EXCHANGE",
            entityType: "SALE",
            entityId: newSale.id,
            newValues: JSON.stringify({
              idempotencyKey: cleanIdempotencyKey,
              originalSaleId: origSale.id,
              originalInvoiceNumber: origSale.invoiceNumber,
              returnId: salesReturn.id,
              returnNumber,
              exchangeInvoiceNumber,
              totalReturnValue,
              creditReductionOnOrigSale,
              eligibleExchangeAdjustment,
              newBillTotal,
              remainingPayable,
              refundToCustomer,
              refundMethod: resolvedRefundMethod,
              refundReferenceNumber: cleanRefundRef,
              appliedNewCashPaid,
              advanceUsed,
              newDueAmount,
            }),
          },
        });
      }

      // 13. Full Branded Exchange Receipt Payload
      const exRegDisplay = formatRegisterDisplay(activeSession.register);
      return {
        isExchange: true,
        saleId: newSale.id,
        storeId: resolvedStoreId,
        storeName: exchangeActiveStore?.name || "",
        storeAddress: exchangeStoreAddressSnapshot || "",
        storePhone: exchangeStorePhoneSnapshot || "",
        storeWhatsapp: exchangeStoreWhatsappSnapshot || "",
        storeAddressSnapshot: exchangeStoreAddressSnapshot,
        storePhoneSnapshot: exchangeStorePhoneSnapshot,
        storeWhatsappSnapshot: exchangeStoreWhatsappSnapshot,
        invoiceSettingsSnapshot: exchangeInvoiceSnapshot.invoiceSettingsSnapshot,
        invoiceSettings: exchangeInvoiceSnapshot.invoiceSettings,
        registerId: activeSession.registerId,
        registerName: exRegDisplay.registerName,
        registerNumber: exRegDisplay.registerNumber,
        registerReference: exRegDisplay.registerReference,
        invoiceNumber: exchangeInvoiceNumber,
        exchangeInvoiceNumber,
        originalSaleId: origSale.id,
        originalInvoiceNumber: origSale.invoiceNumber,
        returnId: salesReturn.id,
        returnNumber,
        createdAt: newSale.createdAt.toISOString(),
        cashierName: newSale.cashier?.name || newSale.cashier?.email || "",
        customerName: newSale.customer?.name || "Walk-in Customer",
        customerPhone: newSale.customer?.phone || "",
        customerAddress: newSale.customer?.address || "",
        notes: newSale.notes || "",
        returnedItems: preparedReturns.map((r) => ({
          articleCode: r.origItem.product?.articleCode || null,
          name: r.origItem.product?.name || "Item",
          quantity: r.quantity,
          netUnitRate: r.netUnitRate,
          adjustmentAmount: r.adjustmentAmount,
          isRestocked: r.isRestocked,
          remarks: r.remarks,
        })),
        items: newSale.items.map((it) => ({
          name: it.product.name,
          articleCode: it.product.articleCode || null,
          sku: it.product.sku || null,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          discountAmount: Number(it.discountAmount || 0),
          taxAmount: Number(it.taxAmount || 0),
          totalPrice: Number(it.totalPrice),
        })),
        newGrossAmount: roundMoney(newGrossAmount),
        newItemDiscountTotal: roundMoney(newItemDiscountTotal),
        subtotal: roundMoney(newSubtotal),
        discountAmount: roundMoney(effectiveNewOrderDiscount),
        customerDiscountType: appliedCustomerDiscountType,
        customerDiscountPercent: appliedCustomerDiscountPercent,
        taxAmount: newTotalTax,
        shippingFee: 0,
        totalAmount: newBillTotal,
        newBillTotal,
        previousBillAdjustment: eligibleExchangeAdjustment,
        creditReductionOnOrigSale,
        totalReturnValue,
        remainingPayable,
        refundToCustomer,
        refundMethod: resolvedRefundMethod,
        refundReferenceNumber: cleanRefundRef,
        paidAmount: appliedNewCashPaid,
        advanceUsed,
        dueAmount: newDueAmount,
        changeDue,
        paymentStatus: newPaymentStatus,
        payments: newSale.payments.map((pm) => ({
          method: pm.method,
          amount: Number(pm.amount),
        })),
      };
    });
  }
}

export const saleService = new SaleService();
