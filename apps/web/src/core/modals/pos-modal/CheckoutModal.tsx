import React, { useState, useEffect, useRef } from "react";
import { usePosStore } from "../../posStore";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";
import {
  computeSplitFromCard,
  computeSplitFromCash,
  createInitialSplitState,
  recalculateSplitForPayable,
  roundMoney,
  SplitField,
  validateSplitAllocation,
} from "./splitPaymentHelpers";

const LEGACY_WALKIN_IDS = new Set(["cust-walkin", "walk-in", "walkin"]);

function getUserFriendlyCheckoutError(err: any): string {
  const status = err?.response?.status;
  const data = err?.response?.data;
  const rawMessage = typeof data?.message === "string" ? data.message.trim() : "";

  if (status === 401) {
    return "Your session has expired. Please sign in again.";
  }
  if (status === 403 && rawMessage) {
    return rawMessage;
  }
  if (
    rawMessage &&
    rawMessage !== "Validation Error" &&
    !rawMessage.startsWith("{") &&
    !rawMessage.startsWith("[") &&
    !/invalid uuid/i.test(rawMessage)
  ) {
    return rawMessage;
  }
  return "Unable to complete sale. Please check the checkout information and try again.";
}

export const PaymentMethod = {
  CASH: "CASH",
  CARD: "CARD",
  BANK_TRANSFER: "BANK_TRANSFER",
  CHEQUE: "CHEQUE",
  JAZZCASH: "JAZZCASH",
  EASYPAISA: "EASYPAISA",
  GIFT_CARD: "GIFT_CARD",
  POINTS: "POINTS",
  CREDIT: "CREDIT",
  SPLIT: "SPLIT",
} as const;
export type PaymentMethod = typeof PaymentMethod[keyof typeof PaymentMethod];

export const SalesChannel = {
  POS: "POS",
  ONLINE: "ONLINE",
  MANUAL: "MANUAL",
} as const;
export type SalesChannel = typeof SalesChannel[keyof typeof SalesChannel];

export interface QuotationCheckoutOrder {
  id: string;
  quotationNumber: string;
  storeId?: string | null;
  customerId?: string | null;
  customer?: { id?: string | null; name?: string; phone?: string; address?: string } | null;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  items?: any[];
}

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (saleData: any) => void;
  quotationOrder?: QuotationCheckoutOrder | null;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  quotationOrder = null,
}) => {
  const isQuotationMode = Boolean(quotationOrder);
  const {
    cart,
    customer: posCustomer,
    orderDiscount,
    orderTax,
    appliedCoupon,
    shippingFee,
    getGrandTotal,
    getSubtotal,
    getTotalTax,
    getCustomerDiscountType,
    getCustomerDiscountPercent,
    getEffectiveOrderDiscount,
    getActiveDiscountSource,
    clearCart,
    setLastCompletedSale,
  } = usePosStore();

  const customer = isQuotationMode
    ? {
        id: quotationOrder?.customerId || quotationOrder?.customer?.id || null,
        name:
          quotationOrder?.customer?.name ||
          quotationOrder?.customerName ||
          "Walk-in Customer",
        phone: quotationOrder?.customer?.phone || quotationOrder?.customerPhone || "",
        address: quotationOrder?.customer?.address || quotationOrder?.customerAddress || "",
      }
    : posCustomer;

  const grandTotal = isQuotationMode
    ? roundMoney(Number(quotationOrder?.totalAmount || 0))
    : getGrandTotal();
  const totalTax = isQuotationMode
    ? roundMoney(Number(quotationOrder?.taxAmount || 0))
    : getTotalTax();
  const effectiveOrderDiscount = isQuotationMode
    ? roundMoney(Number(quotationOrder?.discountAmount || 0))
    : getEffectiveOrderDiscount();
  const activeCustomerDiscountType = isQuotationMode ? null : getCustomerDiscountType();
  const activeCustomerDiscountPct = isQuotationMode ? 0 : getCustomerDiscountPercent();
  const activeDiscountSource = isQuotationMode ? "MANUAL" : getActiveDiscountSource();

  const rawCustomerId = typeof customer?.id === "string" ? customer.id.trim() : "";
  const safeCustomerId =
    rawCustomerId && !LEGACY_WALKIN_IDS.has(rawCustomerId.toLowerCase()) ? rawCustomerId : null;
  const isRegisteredCustomer = Boolean(safeCustomerId);

  const [paymentMode, setPaymentMode] = useState<
    "CASH" | "CARD" | "BANK_TRANSFER" | "JAZZCASH" | "EASYPAISA" | "CHEQUE" | "SPLIT" | "CREDIT"
  >("CASH");
  const [tenderAmount, setTenderAmount] = useState<number>(grandTotal);
  const initialSplit = createInitialSplitState(grandTotal);
  const [splitCashInput, setSplitCashInput] = useState<string>(initialSplit.cashInput);
  const [splitCardInput, setSplitCardInput] = useState<string>(initialSplit.cardInput);
  const [lastEditedSplitField, setLastEditedSplitField] = useState<SplitField>("CASH");
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [useAdvanceAmount, setUseAdvanceAmount] = useState<number>(0);
  const [dueDate, setDueDate] = useState<string>("");
  const [allowCreditOverride, setAllowCreditOverride] = useState<boolean>(false);
  const [overrideReason, setOverrideReason] = useState<string>("");

  const [creditInfo, setCreditInfo] = useState<any>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const [error, setError] = useState<string>("");
  const [currency, setCurrency] = useState<any>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    setPaymentMode("CASH");
    setTenderAmount(grandTotal);
    const resetSplit = createInitialSplitState(grandTotal);
    setSplitCashInput(resetSplit.cashInput);
    setSplitCardInput(resetSplit.cardInput);
    setLastEditedSplitField("CASH");
    setReferenceNumber("");
    setUseAdvanceAmount(0);
    setAllowCreditOverride(false);
    setOverrideReason("");
    setCreditInfo(null);

    apiClient
      .get("/settings")
      .then((res) => {
        if (res.data?.success && res.data.data?.currency) {
          setCurrency(res.data.data.currency);
        }
      })
      .catch(() => {});

    if (safeCustomerId) {
      apiClient
        .get(`/customer-credit/customers/${safeCustomerId}/summary`)
        .then((res) => {
          if (res.data?.success) {
            setCreditInfo(res.data.data);
            const days = Number(res.data.data?.creditSettings?.defaultDueDays ?? 30);
            const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
            setDueDate(d.toISOString().slice(0, 10));
          }
        })
        .catch(() => {});
    } else {
      setDueDate("");
    }
  }, [isOpen, grandTotal, safeCustomerId]);

  const fmt = (amount: number) => formatCurrency(amount, currency);
  const currencySymbol = currency?.symbol || "Rs";

  if (!isOpen) return null;

  const availableAdvance = Number(creditInfo?.summary?.availableAdvance || 0);
  const previousOutstanding = Number(creditInfo?.summary?.totalOutstanding || 0);
  const overdueBalance = Number(creditInfo?.summary?.totalOverdue || 0);
  const creditLimit = Number(creditInfo?.summary?.creditLimit || 0);
  const availableCredit = creditInfo?.summary?.availableCredit;

  const clampedAdvance = isRegisteredCustomer
    ? Math.min(Math.max(0, Number(useAdvanceAmount) || 0), availableAdvance, grandTotal)
    : 0;
  const remainingAfterAdvance = Math.max(0, roundMoney(grandTotal - clampedAdvance));

  const splitValidation = validateSplitAllocation({
    payable: remainingAfterAdvance,
    cashInput: splitCashInput,
    cardInput: splitCardInput,
    currencySymbol,
  });
  const splitCash = splitValidation.cashValue;
  const splitCard = splitValidation.cardValue;

  const effectiveTender =
    paymentMode === "CREDIT"
      ? 0
      : paymentMode === "SPLIT"
        ? roundMoney(Math.max(0, splitCash) + Math.max(0, splitCard))
        : Math.max(0, Number(tenderAmount) || 0);

  const isSplitInvalid = paymentMode === "SPLIT" && !splitValidation.valid;

  const handleSplitCashChange = (raw: string) => {
    const next = computeSplitFromCash(remainingAfterAdvance, raw);
    setSplitCashInput(next.cashInput);
    setSplitCardInput(next.cardInput);
    setLastEditedSplitField("CASH");
  };

  const handleSplitCardChange = (raw: string) => {
    const next = computeSplitFromCard(remainingAfterAdvance, raw);
    setSplitCashInput(next.cashInput);
    setSplitCardInput(next.cardInput);
    setLastEditedSplitField("CARD");
  };

  const appliedPayment = Math.min(effectiveTender, remainingAfterAdvance);
  const newInvoiceDue = Math.max(0, Math.round((remainingAfterAdvance - appliedPayment) * 100) / 100);
  const totalOutstandingAfter = Math.round((previousOutstanding + newInvoiceDue) * 100) / 100;
  const changeDue =
    paymentMode === "CASH" || paymentMode === "SPLIT"
      ? Math.max(0, Math.round((effectiveTender - remainingAfterAdvance) * 100) / 100)
      : 0;

  const exceedsCreditLimit = isRegisteredCustomer && creditLimit > 0 && newInvoiceDue > 0 && totalOutstandingAfter > creditLimit;

  const handlePresetCash = (amount: number) => {
    setTenderAmount(amount);
  };

  const handleCompleteSale = async () => {
    if (submittingRef.current || submitting) return;
    setError("");

    if (!isRegisteredCustomer && newInvoiceDue > 0) {
      setError(
        `Walk-in customers cannot create unpaid credit sales. Please collect full payment (${fmt(grandTotal)}) or select a registered customer.`
      );
      return;
    }

    let payments: { method: PaymentMethod; amount: number; referenceNumber?: string }[] = [];

    if (paymentMode === "CREDIT") {
      payments = [];
    } else if (paymentMode === "SPLIT") {
      if (!splitValidation.valid) {
        setError(splitValidation.error);
        return;
      }
      payments = [
        ...(splitCash > 0 ? [{ method: PaymentMethod.CASH, amount: splitCash }] : []),
        ...(splitCard > 0 ? [{ method: PaymentMethod.CARD, amount: splitCard, referenceNumber: referenceNumber || undefined }] : []),
      ];
    } else {
      if (!Number.isFinite(tenderAmount) || tenderAmount < 0) {
        setError("Enter a valid non-negative payment amount.");
        return;
      }
      if (tenderAmount > 0) {
        payments = [
          {
            method: PaymentMethod[paymentMode],
            amount: tenderAmount,
            referenceNumber: referenceNumber.trim() || undefined,
          },
        ];
      }
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      if (isQuotationMode && quotationOrder) {
        const quotationPayload = {
          payments,
          useAdvanceAmount: clampedAdvance,
          dueDate: newInvoiceDue > 0 && dueDate ? dueDate : null,
          isCreditSale: newInvoiceDue > 0,
          allowCreditOverride: exceedsCreditLimit ? allowCreditOverride : false,
          overrideReason:
            exceedsCreditLimit && allowCreditOverride
              ? overrideReason.trim() || undefined
              : undefined,
        };

        const res = await apiClient.post(
          `/sales/quotations/${quotationOrder.id}/convert-to-sale`,
          quotationPayload
        );
        if (res.data?.success) {
          const payloadData = res.data.data || {};
          const invoiceData = payloadData.invoiceData || payloadData.sale || {};
          const saleResult = {
            ...invoiceData,
            saleId: invoiceData.saleId || invoiceData.id,
            invoiceNumber: invoiceData.invoiceNumber,
            quotationId: quotationOrder.id,
            quotationNumber: quotationOrder.quotationNumber,
            subtotal: invoiceData.subtotal ?? Number(quotationOrder.subtotal || 0),
            taxAmount: invoiceData.taxAmount ?? Number(quotationOrder.taxAmount || 0),
            discountAmount: invoiceData.discountAmount ?? Number(quotationOrder.discountAmount || 0),
            shippingFee: invoiceData.shippingFee ?? 0,
            totalAmount: invoiceData.totalAmount ?? grandTotal,
            paidAmount: invoiceData.paidAmount ?? roundMoney(appliedPayment + clampedAdvance),
            dueAmount: invoiceData.dueAmount ?? newInvoiceDue,
            items:
              Array.isArray(invoiceData.items) && invoiceData.items.length > 0
                ? invoiceData.items
                : quotationOrder.items || [],
            payments:
              Array.isArray(invoiceData.payments) && invoiceData.payments.length > 0
                ? invoiceData.payments
                : payments,
            changeDue: invoiceData.changeDue ?? changeDue,
            customerName: invoiceData.customerName || customer?.name || "Walk-in Customer",
            customerPhone: invoiceData.customerPhone || customer?.phone || "",
            customerAddress: invoiceData.customerAddress || customer?.address || "",
          };

          window.dispatchEvent(new CustomEvent("pos:financial-updated"));
          onSuccess(saleResult);
        }
        return;
      }

      const payload = {
        storeId: "00000000-0000-0000-0000-000000000001",
        customerId: safeCustomerId,
        pricingCategory: (customer as any)?.pricingCategory || (customer as any)?.customerType || "WALK_IN",
        channel: SalesChannel.POS,
        items: cart.map((i) => ({
          productId: i.productId,
          variantId: i.variantId || undefined,
          size: i.size || undefined,
          color: i.color || undefined,
          quantity: i.quantity,
          unitPrice: i.price,
          unitDiscount: i.unitDiscount,
          discountAmount: i.discount,
          taxAmount: i.taxAmount,
        })),
        orderDiscount: appliedCoupon || activeCustomerDiscountPct > 0 ? 0 : orderDiscount,
        orderTax: Number(orderTax || 0) > 0 ? Number(orderTax) : 0,
        couponCode: appliedCoupon?.code || null,
        shippingFee,
        payments,
        useAdvanceAmount: clampedAdvance,
        dueDate: newInvoiceDue > 0 && dueDate ? dueDate : null,
        isCreditSale: newInvoiceDue > 0,
        allowCreditOverride: exceedsCreditLimit ? allowCreditOverride : false,
        overrideReason: exceedsCreditLimit && allowCreditOverride ? overrideReason.trim() || undefined : undefined,
      };

      const res = await apiClient.post("/pos/checkout", payload);
      if (res.data?.success) {
        const saleResult = {
          ...res.data.data,
          subtotal: res.data.data?.subtotal ?? getSubtotal(),
          taxAmount: res.data.data?.taxAmount ?? getTotalTax(),
          discountAmount: res.data.data?.discountAmount ?? effectiveOrderDiscount,
          customerDiscountType:
            res.data.data?.customerDiscountType ??
            (activeCustomerDiscountPct > 0 ? activeCustomerDiscountType : null),
          customerDiscountPercent:
            res.data.data?.customerDiscountPercent ??
            (activeCustomerDiscountPct > 0 ? activeCustomerDiscountPct : null),
          shippingFee: res.data.data?.shippingFee ?? shippingFee,
          totalAmount: res.data.data?.totalAmount ?? grandTotal,
          items:
            Array.isArray(res.data.data?.items) && res.data.data.items.length > 0
              ? res.data.data.items.map((returnedItem: any, idx: number) => ({
                  ...returnedItem,
                  articleCode:
                    returnedItem?.articleCode ||
                    returnedItem?.product?.articleCode ||
                    cart[idx]?.articleCode ||
                    null,
                }))
              : cart,
          payments,
          changeDue: res.data.data?.changeDue ?? changeDue,
          customerName: res.data.data?.customerName || customer?.name || "Retail / Walk-in",
          customerPhone: res.data.data?.customerPhone || customer?.phone || "",
          customerAddress: res.data.data?.customerAddress || "",
        };

        setLastCompletedSale(saleResult);
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        clearCart();
        onSuccess(saleResult);
      }
    } catch (err: any) {
      if (import.meta.env.DEV) {
        console.error("[POS Checkout] Failed:", err?.response?.data || err?.message);
      }
      setError(getUserFriendlyCheckoutError(err));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.6)" }} tabIndex={-1}>
      <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: "660px", maxHeight: "90dvh" }}>
        <div className="modal-content d-flex flex-column" style={{ maxHeight: "90dvh" }}>
          <div className="modal-header border-bottom py-3 flex-shrink-0">
            <h5 className="modal-title fs-16 fw-bold">
              <i className="feather-credit-card me-2 text-primary"></i>{" "}
              {isQuotationMode ? "Place Order & Payment" : "POS Checkout & Credit Payment"}
            </h5>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close" disabled={submitting}></button>
          </div>

          <div className="modal-body p-4 overflow-y-auto">
            {error && <div className="alert alert-danger py-2 fs-13 mb-3">{error}</div>}

            {/* Total Display Banner */}
            <div className="d-flex justify-content-between align-items-center p-3 mb-3 bg-light rounded border">
              <div>
                <span className="text-muted fs-12">Customer:</span>
                <h6 className="fw-bold mb-0 text-dark">{customer?.name || "Retail / Walk-in"}</h6>
                {isQuotationMode && quotationOrder?.quotationNumber && (
                  <div className="small text-primary fw-semibold mt-1">
                    Quotation Ref: {quotationOrder.quotationNumber}
                  </div>
                )}
                {effectiveOrderDiscount > 0 && (
                  <div className="small text-danger mt-1">
                    {activeDiscountSource === "COUPON" && appliedCoupon
                      ? `Coupon (${appliedCoupon.code}): -${fmt(effectiveOrderDiscount)}`
                      : activeDiscountSource === "CUSTOMER" && activeCustomerDiscountPct > 0
                        ? activeCustomerDiscountType === "FIXED"
                          ? `Customer Discount (Rs ${activeCustomerDiscountPct}): -${fmt(effectiveOrderDiscount)}`
                          : `Customer Discount (${activeCustomerDiscountPct}%): -${fmt(effectiveOrderDiscount)}`
                        : `Overall Discount: -${fmt(effectiveOrderDiscount)}`}
                  </div>
                )}
                {totalTax > 0 && (
                  <div className="small text-muted mt-1">
                    Sales Tax: {fmt(totalTax)}
                  </div>
                )}
              </div>
              <div className="text-end">
                <span className="text-muted fs-12">
                  {isQuotationMode ? "Order Payable Amount:" : "New Invoice Payable:"}
                </span>
                <h3 className="fw-bold text-primary mb-0">{fmt(grandTotal)}</h3>
              </div>
            </div>

            {/* Registered Customer Credit Summary Panel */}
            {isRegisteredCustomer && creditInfo && (
              <div className="p-3 mb-3 rounded border bg-white">
                <div className="row g-2 fs-12">
                  <div className="col-4">
                    <div className="text-muted">Previous Outstanding</div>
                    <div className="fw-bold text-danger">{fmt(previousOutstanding)}</div>
                  </div>
                  <div className="col-4">
                    <div className="text-muted">Overdue Balance</div>
                    <div className={`fw-bold ${overdueBalance > 0 ? "text-danger" : "text-dark"}`}>{fmt(overdueBalance)}</div>
                  </div>
                  <div className="col-4">
                    <div className="text-muted">Available Advance</div>
                    <div className="fw-bold text-success">{fmt(availableAdvance)}</div>
                  </div>
                  <div className="col-6">
                    <div className="text-muted">Credit Limit</div>
                    <div className="fw-semibold text-dark">{creditLimit > 0 ? fmt(creditLimit) : "Unlimited"}</div>
                  </div>
                  <div className="col-6">
                    <div className="text-muted">Available Credit</div>
                    <div className="fw-semibold text-primary">
                      {availableCredit !== null && availableCredit !== undefined ? fmt(availableCredit) : "Unlimited"}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Payment Method Selector */}
            <label className="form-label fs-13 fw-semibold">Payment Tender Method</label>
            <div className="row g-2 mb-3">
              {[
                { key: "CASH", label: "Cash", icon: "feather-dollar-sign" },
                { key: "CARD", label: "Card", icon: "feather-credit-card" },
                { key: "BANK_TRANSFER", label: "Bank", icon: "feather-send" },
                { key: "JAZZCASH", label: "JazzCash", icon: "feather-smartphone" },
                { key: "EASYPAISA", label: "Easypaisa", icon: "feather-smartphone" },
                { key: "CHEQUE", label: "Cheque", icon: "feather-file-text" },
                { key: "SPLIT", label: isQuotationMode ? "Split Payment" : "Split", icon: "feather-shuffle" },
                ...(isRegisteredCustomer ? [{ key: "CREDIT", label: "Full Credit", icon: "feather-clock" }] : []),
              ].map((m) => (
                <div className="col-3" key={m.key}>
                  <button
                    type="button"
                    className={`btn w-100 py-2 fs-12 ${paymentMode === m.key ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => {
                      setPaymentMode(m.key as any);
                      if (m.key === "CREDIT") {
                        setTenderAmount(0);
                      } else if (m.key === "SPLIT") {
                        const nextSplit = createInitialSplitState(remainingAfterAdvance);
                        setSplitCashInput(nextSplit.cashInput);
                        setSplitCardInput(nextSplit.cardInput);
                        setLastEditedSplitField("CASH");
                      } else {
                        setTenderAmount(remainingAfterAdvance);
                      }
                    }}
                  >
                    <i className={`${m.icon} d-block mb-1`}></i> {m.label}
                  </button>
                </div>
              ))}
            </div>

            {/* Customer Advance Utilization */}
            {isRegisteredCustomer && availableAdvance > 0 && (
              <div className="p-2 px-3 mb-3 rounded bg-success-transparent border border-success-subtle d-flex align-items-center justify-content-between gap-2">
                <div className="fs-12 fw-semibold text-success">
                  Use Customer Advance (Available: {fmt(availableAdvance)})
                </div>
                <div className="d-flex align-items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    max={Math.min(availableAdvance, grandTotal)}
                    step="0.01"
                    className="form-control form-control-sm"
                    style={{ width: "120px" }}
                    value={useAdvanceAmount}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(parseFloat(e.target.value) || 0, availableAdvance, grandTotal));
                      setUseAdvanceAmount(val);
                      const nextRemaining = Math.max(0, roundMoney(grandTotal - val));
                      if (paymentMode === "SPLIT") {
                        const nextSplit = recalculateSplitForPayable(
                          nextRemaining,
                          lastEditedSplitField,
                          splitCashInput,
                          splitCardInput
                        );
                        setSplitCashInput(nextSplit.cashInput);
                        setSplitCardInput(nextSplit.cardInput);
                      } else if (paymentMode !== "CREDIT") {
                        setTenderAmount(nextRemaining);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-success"
                    onClick={() => {
                      const maxUse = Math.min(availableAdvance, grandTotal);
                      setUseAdvanceAmount(maxUse);
                      const nextRemaining = Math.max(0, roundMoney(grandTotal - maxUse));
                      if (paymentMode === "SPLIT") {
                        const nextSplit = recalculateSplitForPayable(
                          nextRemaining,
                          lastEditedSplitField,
                          splitCashInput,
                          splitCardInput
                        );
                        setSplitCashInput(nextSplit.cashInput);
                        setSplitCardInput(nextSplit.cardInput);
                      } else if (paymentMode !== "CREDIT") {
                        setTenderAmount(nextRemaining);
                      }
                    }}
                  >
                    Max
                  </button>
                </div>
              </div>
            )}

            {/* Mode-Specific Controls */}
            {paymentMode !== "SPLIT" && paymentMode !== "CREDIT" && (
              <div className="mb-3">
                <label className="form-label fs-13 fw-semibold">
                  Amount Received ({currencySymbol}){" "}
                  {isRegisteredCustomer && <span className="text-muted fw-normal">(Enter less than total for Partial Payment)</span>}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="form-control form-control-lg mb-2"
                  value={tenderAmount}
                  onChange={(e) => setTenderAmount(parseFloat(e.target.value) || 0)}
                />

                {paymentMode === "CASH" && (
                  <div className="d-flex gap-2 mb-2">
                    <button type="button" className="btn btn-sm btn-outline-dark flex-fill" onClick={() => handlePresetCash(remainingAfterAdvance)}>
                      Full ({fmt(remainingAfterAdvance)})
                    </button>
                    {isRegisteredCustomer && (
                      <button type="button" className="btn btn-sm btn-outline-warning flex-fill" onClick={() => handlePresetCash(0)}>
                        Rs 0 (Credit)
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-outline-dark flex-fill" onClick={() => handlePresetCash(1000)}>
                      {fmt(1000)}
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-dark flex-fill" onClick={() => handlePresetCash(5000)}>
                      {fmt(5000)}
                    </button>
                  </div>
                )}

                {paymentMode !== "CASH" && (
                  <input
                    type="text"
                    className="form-control form-control-sm mt-2"
                    placeholder="Transaction / Bank / Cheque Reference Number (optional)"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                  />
                )}

                {changeDue > 0 && (
                  <div className="p-2 mt-2 bg-success-transparent rounded text-success fw-bold d-flex justify-content-between fs-13">
                    <span>Change Given to Customer:</span>
                    <span>{fmt(changeDue)}</span>
                  </div>
                )}
              </div>
            )}

            {paymentMode === "CREDIT" && (
              <div className="p-3 bg-warning-transparent border border-warning rounded mb-3 fs-13">
                <div className="fw-bold text-dark">Full Credit Sale (Rs 0 Received Now)</div>
                <div className="text-muted">The full invoice balance ({fmt(remainingAfterAdvance)}) will be added to {customer?.name}&apos;s outstanding account.</div>
              </div>
            )}

            {paymentMode === "SPLIT" && (
              <div className="mb-3">
                <div className="row g-2 mb-2">
                  <div className="col-6">
                    <label className="form-label fs-12 fw-semibold">Cash Portion ({currencySymbol})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={remainingAfterAdvance}
                      className={`form-control ${isSplitInvalid && lastEditedSplitField === "CASH" ? "is-invalid" : ""}`}
                      aria-label="Cash Portion"
                      value={splitCashInput}
                      onChange={(e) => handleSplitCashChange(e.target.value)}
                    />
                  </div>
                  <div className="col-6">
                    <label className="form-label fs-12 fw-semibold">Card Portion ({currencySymbol})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={remainingAfterAdvance}
                      className={`form-control ${isSplitInvalid && lastEditedSplitField === "CARD" ? "is-invalid" : ""}`}
                      aria-label="Card Portion"
                      value={splitCardInput}
                      onChange={(e) => handleSplitCardChange(e.target.value)}
                    />
                  </div>
                </div>
                {isSplitInvalid && (
                  <div className="alert alert-danger py-2 px-3 fs-12 mb-0" role="alert">
                    {splitValidation.error}
                  </div>
                )}
              </div>
            )}

            {/* Due Date & Post-Sale Outstanding Preview for Credit / Partial Sales */}
            {isRegisteredCustomer && newInvoiceDue > 0 && (
              <div className="p-3 rounded border bg-light mb-2">
                <div className="row g-2 align-items-center mb-2">
                  <div className="col-6">
                    <label className="form-label fs-12 fw-semibold mb-1">Payment Due Date</label>
                    <input
                      type="date"
                      className="form-control form-control-sm"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                  <div className="col-6 text-end fs-12">
                    <div>New Invoice Due: <strong className="text-danger">{fmt(newInvoiceDue)}</strong></div>
                    <div>Total Outstanding After Sale: <strong className="text-danger fs-14">{fmt(totalOutstandingAfter)}</strong></div>
                  </div>
                </div>

                {exceedsCreditLimit && (
                  <div className="alert alert-warning py-2 px-3 mb-0 mt-2 fs-12">
                    <div className="fw-bold mb-1">
                      Credit limit ({fmt(creditLimit)}) exceeded! Projected balance: {fmt(totalOutstandingAfter)}
                    </div>
                    <div className="form-check">
                      <input
                        id="creditOverrideCheck"
                        type="checkbox"
                        className="form-check-input"
                        checked={allowCreditOverride}
                        onChange={(e) => setAllowCreditOverride(e.target.checked)}
                      />
                      <label className="form-check-label" htmlFor="creditOverrideCheck">
                        Request Authorized Credit Limit Override (Manager / Admin)
                      </label>
                    </div>
                    {allowCreditOverride && (
                      <input
                        type="text"
                        className="form-control form-control-sm mt-2"
                        placeholder="Override reason (audited)"
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer border-top py-2 flex-shrink-0">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm px-4 fw-bold"
              disabled={submitting || isSplitInvalid || (!isRegisteredCustomer && newInvoiceDue > 0)}
              onClick={handleCompleteSale}
            >
              {submitting
                ? "Processing..."
                : isQuotationMode
                  ? newInvoiceDue > 0
                    ? `Confirm Order (Due: ${fmt(newInvoiceDue)})`
                    : `Confirm Order (${fmt(grandTotal)})`
                  : newInvoiceDue > 0
                    ? `Complete Credit Sale (Due: ${fmt(newInvoiceDue)})`
                    : `Complete Sale (${fmt(grandTotal)})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
