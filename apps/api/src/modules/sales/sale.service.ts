import { prisma } from "@dreamspos/database";
import { PosCheckoutInput } from "@dreamspos/shared";
import { addMoney, subMoney, mulMoney, roundMoney } from "../../utils/decimal";
import { AppError, ForbiddenError } from "../../utils/errors";
import { postLedgerEntryTx, deriveInvoicePaymentStatus } from "../customer-credit/customerCredit.service";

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
    warehouseId?: string
  ) {
    return await prisma.$transaction(async (tx) => {
      if (input.customerId) {
        const customer = await tx.customer.findFirst({
          where: { id: input.customerId, companyId },
          select: { id: true }
        });
        if (!customer) {
          throw new AppError(404, "Selected customer was not found for your company.");
        }
      }

      const warehouse = warehouseId
        ? await tx.warehouse.findFirst({ where: { id: warehouseId, companyId } })
        : await tx.warehouse.findFirst({ where: { companyId }, orderBy: { createdAt: "asc" } });

      if (warehouseId && !warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
      }

      let subtotal = 0;
      let totalTax = 0;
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
          const decBal = await tx.stockBalance.updateMany({
            where: {
              productId: product.id,
              warehouseId: warehouse.id,
              quantity: { gte: reqItem.quantity }
            },
            data: { quantity: { decrement: reqItem.quantity } }
          });
          if (decBal.count === 0) {
            const bal = await tx.stockBalance.findUnique({
              where: { productId_warehouseId: { productId: product.id, warehouseId: warehouse.id } }
            });
            const availWh = bal ? Number(bal.quantity) : 0;
            throw new AppError(
              400,
              `Only ${availWh} pcs of "${product.name}" are available in ${warehouse.name || "the selected warehouse"}. Please reduce the quantity.`
            );
          }
        }

        const unitPrice = roundMoney(
          reqItem.unitPrice !== undefined
            ? Number(reqItem.unitPrice)
            : Number(product.sellingPrice) + Number(variant?.priceDiff || 0)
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

        lineItems.push({
          productId: product.id,
          variantId: variant?.id || null,
          size: variant?.size || null,
          color: variant?.color || null,
          quantity: reqItem.quantity,
          unitPrice,
          discountAmount: lineDiscount,
          taxAmount: lineTax,
          totalPrice: lineTotalPrice
        });
      }

      const orderDiscount = roundMoney(Number((input as any).orderDiscount ?? 0));
      const shippingFee = roundMoney(Number(input.shippingFee || 0));
      const totalAmount = Math.max(
        0,
        roundMoney(addMoney(addMoney(subMoney(subtotal, orderDiscount), totalTax), shippingFee))
      );

      const totalPaid = input.payments.reduce((acc, p) => addMoney(acc, roundMoney(Number(p.amount || 0))), 0);
      const dueAmount = Math.max(0, roundMoney(subMoney(totalAmount, totalPaid)));
      const changeAmount = Math.max(0, roundMoney(subMoney(totalPaid, totalAmount)));
      const paymentStatus = totalPaid <= 0 ? "UNPAID" : dueAmount > 0 ? "PARTIAL" : "PAID";

      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const invoiceNumber = `ONL-${dateStr}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`;

      const sale = await tx.sale.create({
        data: {
          companyId,
          storeId,
          customerId: input.customerId || null,
          cashierId,
          invoiceNumber,
          channel: "ONLINE",
          subtotal,
          discountAmount: orderDiscount,
          taxAmount: totalTax,
          shippingFee,
          totalAmount,
          paidAmount: Math.min(totalPaid, totalAmount),
          dueAmount,
          status: "COMPLETED",
          paymentStatus,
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
          customer: true,
          cashier: { select: { id: true, name: true, email: true, avatar: true } },
          items: { include: { product: true, variant: true } },
          payments: true
        }
      });

      if (warehouse) {
        for (const item of lineItems) {
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: warehouse.id,
              type: "SALE",
              quantity: -item.quantity,
              referenceType: "SALE",
              referenceId: sale.id,
              notes: `Online Sale ${invoiceNumber}`
            }
          });
        }
      }

      if (tx.auditLog?.create) {
        await tx.auditLog.create({
          data: {
            userId: cashierId,
            action: "ONLINE_SALE_CREATED",
            entityType: "SALE",
            entityId: sale.id,
            newValues: JSON.stringify({ invoiceNumber, totalAmount, paymentStatus })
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
  async voidSale(companyId: string, saleId: string, reason: string, userId: string) {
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

      const warehouse = await tx.warehouse.findFirst({ where: { companyId } });
      for (const item of sale.items) {
        const qty = Number(item.quantity);
        if (item.variantId) {
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: { stockQty: { increment: qty } }
          });
        }
        if (warehouse) {
          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: item.productId,
                warehouseId: warehouse.id
              }
            },
            create: {
              productId: item.productId,
              warehouseId: warehouse.id,
              quantity: qty
            },
            update: {
              quantity: { increment: qty }
            }
          });
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              warehouseId: warehouse.id,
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

  async processReturn(companyId: string, storeId: string, input: SalesReturnInput, cashierId?: string) {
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
      // Cash refunds require an active open cash register shift for this company
      if (refundMethod === "CASH" && cashierId) {
        const activeSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId: cashierId,
            status: "OPEN",
            register: { store: { companyId } },
          },
        });
        if (!activeSession) {
          throw new ForbiddenError(
            "An active cash register shift is required to process cash refunds. Please open the cash register first."
          );
        }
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

      const warehouse = input.warehouseId
        ? await tx.warehouse.findFirst({ where: { id: input.warehouseId, companyId } })
        : await tx.warehouse.findFirst({ where: { companyId }, orderBy: { createdAt: "asc" } });

      if (input.warehouseId && !warehouse) {
        throw new AppError(404, "Selected warehouse was not found for your company.");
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

        const isRestocked = reqItem.isRestocked !== undefined ? Boolean(reqItem.isRestocked) : true;

        preparedItems.push({
          saleItemId: saleItem.id,
          productId: saleItem.productId,
          variantId: saleItem.variantId || null,
          quantity: reqQty,
          refundAmount: itemRefund,
          isRestocked,
          productName: saleItem.product?.name || "Product"
        });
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

      // Guard monetary payouts against unpaid/partial invoices
      if (sale.paidAmount !== undefined && sale.paidAmount !== null && Number(sale.dueAmount || 0) > 0 && refundMethod !== "STORE_CREDIT") {
        const remainingPaid = Math.max(0, roundMoney(subMoney(Number(sale.paidAmount), alreadyRefundedTotal)));
        if (finalRefundAmount > addMoney(remainingPaid, 0.01)) {
          throw new AppError(
            400,
            `Monetary refund (Rs ${finalRefundAmount.toFixed(2)}) exceeds remaining paid amount on this invoice (Rs ${remainingPaid.toFixed(2)}). Reduce refund amount or use Store Credit.`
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

      // Apply inventory restocking ONLY for items marked isRestocked === true
      for (const it of preparedItems) {
        if (!it.isRestocked) continue;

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
      if (sale.customerId && finalRefundAmount > 0) {
        const currentSaleDue = roundMoney(Number(sale.dueAmount || 0));
        const dueReduction = roundMoney(Math.min(currentSaleDue, finalRefundAmount));
        const excessCredit = roundMoney(Math.max(0, subMoney(finalRefundAmount, dueReduction)));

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

        const advanceCredit = refundMethod === "STORE_CREDIT" ? excessCredit : 0;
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
              refundAmount: finalRefundAmount,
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
        refundAmount: Number(salesReturn.refundAmount),
        refundMethod: salesReturn.refundMethod,
        itemsCount: salesReturn.items.length,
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
}

export const saleService = new SaleService();
