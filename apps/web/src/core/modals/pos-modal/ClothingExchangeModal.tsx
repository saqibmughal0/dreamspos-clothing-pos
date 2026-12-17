import React, { useState, useEffect, useMemo, useRef } from "react";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";

interface ClothingExchangeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExchangeSuccess?: (exchangeData: any) => void;
  initialSelectedSale?: any;
  initialReturnSelections?: Record<string, ReturnSelection>;
  initialReplacementCart?: ReplacementCartItem[];
}

interface ReturnSelection {
  saleItemId: string;
  quantity: number;
  isRestocked: boolean;
}

interface ReplacementCartItem {
  productId: string;
  articleCode: string;
  name: string;
  sku: string;
  stockQuantity: number;
  unitPrice: number;
  quantity: number;
  unitDiscount: number;
  taxRate: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const fmtRs = (amount: number) =>
  formatCurrency(Number(amount || 0), { code: "PKR", symbol: "Rs", position: "PREFIX" }, {
    minimumFractionDigits: Number(amount || 0) % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });

export const ClothingExchangeModal: React.FC<ClothingExchangeModalProps> = ({
  isOpen,
  onClose,
  onExchangeSuccess,
  initialSelectedSale = null,
  initialReturnSelections = {},
  initialReplacementCart = [],
}) => {
  const [sales, setSales] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  // Step 1: Invoice search & selection
  const [invoiceSearch, setInvoiceSearch] = useState<string>("");
  const [selectedSale, setSelectedSale] = useState<any>(initialSelectedSale);

  // Step 2: Returned items map keyed by saleItemId & optional per-row remarks
  const [returnSelections, setReturnSelections] = useState<Record<string, ReturnSelection>>(initialReturnSelections);
  const [returnRemarks, setReturnRemarks] = useState<Record<string, string>>({});

  // Step 3: Replacement products search & cart
  const [productSearch, setProductSearch] = useState<string>("");
  const [replacementCart, setReplacementCart] = useState<ReplacementCartItem[]>(initialReplacementCart);
  const [orderDiscount, setOrderDiscount] = useState<number>(0);
  const [orderTax, setOrderTax] = useState<number>(0);
  const [reason, setReason] = useState<string>("");

  // Refund settlement state (Lower-Value Exchange)
  const [refundMethod, setRefundMethod] = useState<"CASH" | "BANK_TRANSFER">("CASH");
  const [refundReferenceNumber, setRefundReferenceNumber] = useState<string>("");

  // Step 4: Settlement / Checkout panel (when remainingPayable > 0)
  const [showCheckoutStep, setShowCheckoutStep] = useState<boolean>(false);
  const [paymentMode, setPaymentMode] = useState<"CASH" | "CARD" | "BANK_TRANSFER" | "SPLIT" | "CREDIT">("CASH");
  const [tenderAmount, setTenderAmount] = useState<number>(0);
  const [splitCash, setSplitCash] = useState<number>(0);
  const [splitCard, setSplitCard] = useState<number>(0);
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [useAdvanceAmount, setUseAdvanceAmount] = useState<number>(0);
  const [customerCreditInfo, setCustomerCreditInfo] = useState<any>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const idempotencyKeyRef = useRef<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    setInvoiceSearch("");
    setSelectedSale(initialSelectedSale);
    setReturnSelections(initialReturnSelections);
    setReturnRemarks({});
    setProductSearch("");
    setReplacementCart(initialReplacementCart);
    setOrderDiscount(0);
    setOrderTax(0);
    setReason("");
    setRefundMethod("CASH");
    setRefundReferenceNumber("");
    setShowCheckoutStep(false);
    setPaymentMode("CASH");
    setReferenceNumber("");
    setUseAdvanceAmount(0);
    setCustomerCreditInfo(null);
    idempotencyKeyRef.current = `EX-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    setLoading(true);
    Promise.all([
      apiClient.get("/sales", { params: { limit: 100 } }),
      apiClient.get("/products", { params: { limit: 100 } }),
    ])
      .then(([salesRes, prodRes]) => {
        if (salesRes.data?.success) {
          const validSales = (salesRes.data.data || []).filter(
            (s: any) => !["CANCELLED", "VOIDED"].includes(String(s.status || "").toUpperCase())
          );
          setSales(validSales);
        }
        if (prodRes.data?.success) {
          setProducts(prodRes.data.data?.items || []);
        }
      })
      .catch(() => {
        setError("Failed to load invoices or products for exchange.");
      })
      .finally(() => setLoading(false));
  }, [isOpen]);

  // Fetch registered customer credit summary when an invoice with a registered customer is selected
  useEffect(() => {
    const cid = selectedSale?.customerId || selectedSale?.customer?.id || null;
    if (!cid) {
      setCustomerCreditInfo(null);
      return;
    }
    apiClient
      .get(`/customer-credit/customers/${cid}/summary`)
      .then((res) => {
        if (res.data?.success) setCustomerCreditInfo(res.data.data);
      })
      .catch(() => setCustomerCreditInfo(null));
  }, [selectedSale]);

  // Filter eligible invoices by invoice number, customer name, phone, or date
  const filteredSales = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter((s) => {
      const inv = String(s.invoiceNumber || "").toLowerCase();
      const cust = String(s.customer?.name || "Walk-in Customer").toLowerCase();
      const phone = String(s.customer?.phone || "").toLowerCase();
      const dt = s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK").toLowerCase() : "";
      return inv.includes(q) || cust.includes(q) || phone.includes(q) || dt.includes(q);
    });
  }, [sales, invoiceSearch]);

  // Compute per-item return eligibility & net unit rate from persisted original sale
  const originalItemsWithEligibility = useMemo(() => {
    if (!selectedSale) return [];
    const returnedQtyByItem: Record<string, number> = {};
    for (const ret of selectedSale.returns || []) {
      if (["CANCELLED", "REVERSED"].includes(String(ret.status || "").toUpperCase())) continue;
      for (const ri of ret.items || []) {
        returnedQtyByItem[ri.saleItemId] = (returnedQtyByItem[ri.saleItemId] || 0) + Number(ri.quantity || 0);
      }
    }

    const origSubtotal = round2(Number(selectedSale.subtotal || 0));
    const origOrderDisc = round2(Number(selectedSale.discountAmount || 0));
    const origTotalTax = round2(Number(selectedSale.taxAmount || 0));
    const origItemsTaxSum = (selectedSale.items || []).reduce(
      (sum: number, it: any) => sum + Number(it.taxAmount || 0),
      0
    );
    const origOrderTax = Math.max(0, round2(origTotalTax - origItemsTaxSum));

    return (selectedSale.items || []).map((it: any) => {
      const origQty = Number(it.quantity || 0);
      const prevReturned = returnedQtyByItem[it.id] || 0;
      const remainingQty = Math.max(0, round2(origQty - prevReturned));
      const lineNet = round2(Number(it.totalPrice || 0));
      const shareRatio = origSubtotal > 0 ? lineNet / origSubtotal : 0;
      const orderDiscShare = origOrderDisc > 0 ? round2(shareRatio * origOrderDisc) : 0;
      const itemTax = round2(Number(it.taxAmount || 0));
      const orderTaxShare = origOrderTax > 0 ? round2(shareRatio * origOrderTax) : 0;
      const fullLineEligible = round2(Math.max(0, lineNet - orderDiscShare) + itemTax + orderTaxShare);
      const netUnitRate = origQty > 0 ? round2(fullLineEligible / origQty) : 0;
      const origUnitDisc = origQty > 0 ? round2(Number(it.discountAmount || 0) / origQty) : 0;

      return {
        ...it,
        articleCode: it.product?.articleCode || "",
        productName: it.product?.name || "Item",
        origQty,
        prevReturned,
        remainingQty,
        origUnitPrice: Number(it.unitPrice || 0),
        origUnitDisc,
        netUnitRate,
        fullLineEligible,
      };
    });
  }, [selectedSale]);

  // Compute total eligible return adjustment & unpaid original reconciliation
  const returnFinancials = useMemo(() => {
    if (!selectedSale) {
      return { selectedCount: 0, totalReturnValue: 0, creditReductionOnOrigSale: 0, eligibleExchangeAdjustment: 0 };
    }
    let totalReturnValue = 0;
    let selectedCount = 0;
    for (const item of originalItemsWithEligibility) {
      const sel = returnSelections[item.id];
      if (!sel || sel.quantity <= 0) continue;
      selectedCount++;
      const qty = Math.min(sel.quantity, item.remainingQty);
      const lineAdj = qty === item.origQty ? item.fullLineEligible : round2((item.fullLineEligible / item.origQty) * qty);
      totalReturnValue = round2(totalReturnValue + lineAdj);
    }

    const priorRefunds = (selectedSale.returns || [])
      .filter((r: any) => !["CANCELLED", "REVERSED"].includes(String(r.status || "").toUpperCase()))
      .reduce((sum: number, r: any) => sum + Number(r.refundAmount || 0), 0);

    const origPaid = round2(Number(selectedSale.paidAmount || 0));
    const origDue = round2(Math.max(0, Number(selectedSale.dueAmount || 0)));
    const remainingOrigPaid = Math.max(0, round2(origPaid - priorRefunds));
    const creditReductionOnOrigSale = round2(Math.min(totalReturnValue, origDue));
    const eligibleExchangeAdjustment = round2(
      Math.min(Math.max(0, totalReturnValue - creditReductionOnOrigSale), remainingOrigPaid)
    );

    return { selectedCount, totalReturnValue, creditReductionOnOrigSale, eligibleExchangeAdjustment };
  }, [selectedSale, originalItemsWithEligibility, returnSelections]);

  // Filter available products for replacement (no variants!)
  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = products.filter((p) => Number(p.stockQuantity || 0) > 0);
    if (!q) return list.slice(0, 12);
    return list
      .filter((p) => {
        const name = String(p.name || "").toLowerCase();
        const art = String(p.articleCode || "").toLowerCase();
        const sku = String(p.sku || "").toLowerCase();
        const bc = String(p.barcode || "").toLowerCase();
        return name.includes(q) || art.includes(q) || sku.includes(q) || bc.includes(q);
      })
      .slice(0, 20);
  }, [products, productSearch]);

  // New replacement bill calculations (reusing POS calculation rules)
  const customerDiscountType = selectedSale?.customer?.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
  const customerDiscountPct = selectedSale?.customer?.id ? Number(selectedSale.customer.discountPercent || 0) : 0;
  const hasCustomerAutoDiscount = customerDiscountPct > 0;

  const newBillFinancials = useMemo(() => {
    let grossAmount = 0;
    let itemDiscountTotal = 0;
    let subtotal = 0;
    let autoTax = 0;

    for (const item of replacementCart) {
      const lineGross = round2(item.unitPrice * item.quantity);
      const lineDisc = Math.min(lineGross, round2(item.unitDiscount * item.quantity));
      const lineNet = round2(lineGross - lineDisc);
      const lineTax = item.taxRate > 0 ? round2((lineNet * item.taxRate) / 100) : 0;
      grossAmount = round2(grossAmount + lineGross);
      itemDiscountTotal = round2(itemDiscountTotal + lineDisc);
      subtotal = round2(subtotal + lineNet);
      autoTax = round2(autoTax + lineTax);
    }

    let effectiveOrderDiscount = 0;
    if (hasCustomerAutoDiscount) {
      effectiveOrderDiscount =
        customerDiscountType === "FIXED"
          ? Math.min(subtotal, round2(customerDiscountPct))
          : Math.min(subtotal, round2((subtotal * customerDiscountPct) / 100));
    } else {
      effectiveOrderDiscount = Math.min(subtotal, Math.max(0, round2(orderDiscount)));
    }

    const totalTax = round2(autoTax + Math.max(0, round2(orderTax)));
    const newBillTotal = round2(Math.max(0, subtotal - effectiveOrderDiscount) + totalTax);

    return { grossAmount, itemDiscountTotal, subtotal, effectiveOrderDiscount, autoTax, totalTax, newBillTotal };
  }, [replacementCart, hasCustomerAutoDiscount, customerDiscountType, customerDiscountPct, orderDiscount, orderTax]);

  const rawBalanceDiff = round2(newBillFinancials.newBillTotal - returnFinancials.eligibleExchangeAdjustment);
  const remainingPayable = Math.max(0, rawBalanceDiff);
  const refundToCustomer =
    replacementCart.length > 0 && returnFinancials.selectedCount > 0
      ? Math.max(0, round2(-rawBalanceDiff))
      : 0;

  const isRegisteredCustomer = Boolean(selectedSale?.customerId || selectedSale?.customer?.id);
  const availableAdvance = Number(customerCreditInfo?.summary?.availableAdvance || 0);
  const clampedAdvance = isRegisteredCustomer
    ? Math.min(Math.max(0, Number(useAdvanceAmount) || 0), availableAdvance, remainingPayable)
    : 0;
  const remainingAfterAdvance = Math.max(0, round2(remainingPayable - clampedAdvance));

  const effectiveTender =
    paymentMode === "CREDIT"
      ? 0
      : paymentMode === "SPLIT"
        ? Math.max(0, Number(splitCash) || 0) + Math.max(0, Number(splitCard) || 0)
        : Math.max(0, Number(tenderAmount) || 0);
  const appliedNewPayment = Math.min(effectiveTender, remainingAfterAdvance);
  const newDueAmount = Math.max(0, round2(remainingAfterAdvance - appliedNewPayment));
  const changeDue =
    paymentMode === "CASH" || paymentMode === "SPLIT"
      ? Math.max(0, round2(effectiveTender - remainingAfterAdvance))
      : 0;

  const handleSelectSale = (saleId: string) => {
    const found = sales.find((s) => s.id === saleId) || null;
    setSelectedSale(found);
    setReturnSelections({});
    setReturnRemarks({});
    setShowCheckoutStep(false);
    setError("");
  };

  const handleReturnQtyChange = (item: any, qty: number) => {
    const safeQty = Math.max(0, Math.min(item.remainingQty, Math.floor(qty || 0)));
    setReturnSelections((prev) => {
      if (safeQty <= 0) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }
      return {
        ...prev,
        [item.id]: {
          saleItemId: item.id,
          quantity: safeQty,
          isRestocked: prev[item.id]?.isRestocked ?? true,
        },
      };
    });
    setShowCheckoutStep(false);
  };

  const handleReturnRemarksChange = (saleItemId: string, remarks: string) => {
    setReturnRemarks((prev) => ({ ...prev, [saleItemId]: remarks }));
  };

  const handleAddReplacementProduct = (prod: any) => {
    const stock = Number(prod.stockQuantity || 0);
    if (stock <= 0) return;
    setReplacementCart((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      if (existing) {
        if (existing.quantity >= stock) return prev;
        return prev.map((i) => (i.productId === prod.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [
        ...prev,
        {
          productId: prod.id,
          articleCode: prod.articleCode || "",
          name: prod.name,
          sku: prod.sku || "",
          stockQuantity: stock,
          unitPrice: Number(prod.sellingPrice || 0),
          quantity: 1,
          unitDiscount: 0,
          taxRate: Number(prod.taxRate || 0),
        },
      ];
    });
    setShowCheckoutStep(false);
  };

  const handleUpdateReplacementQty = (productId: string, nextQty: number) => {
    setReplacementCart((prev) =>
      prev
        .map((i) =>
          i.productId === productId
            ? { ...i, quantity: Math.max(0, Math.min(i.stockQuantity, Math.floor(nextQty || 0))) }
            : i
        )
        .filter((i) => i.quantity > 0)
    );
    setShowCheckoutStep(false);
  };

  const handleUpdateReplacementDisc = (productId: string, unitDisc: number) => {
    setReplacementCart((prev) =>
      prev.map((i) =>
        i.productId === productId
          ? { ...i, unitDiscount: Math.min(i.unitPrice, Math.max(0, round2(unitDisc || 0))) }
          : i
      )
    );
    setShowCheckoutStep(false);
  };

  const handleProceedToCheckout = () => {
    setError("");
    setPaymentMode("CASH");
    setTenderAmount(remainingPayable);
    setSplitCash(round2(remainingPayable / 2));
    setSplitCard(round2(remainingPayable - round2(remainingPayable / 2)));
    setReferenceNumber("");
    setUseAdvanceAmount(0);
    setShowCheckoutStep(true);
  };

  const handleSubmitExchange = async () => {
    if (submittingRef.current || submitting) return;
    if (!selectedSale || returnFinancials.selectedCount === 0 || replacementCart.length === 0) return;

    if (refundToCustomer > 0 && !refundMethod) {
      setError("Please select a valid Refund Payment Method before completing the exchange.");
      return;
    }

    if (remainingPayable > 0 && !isRegisteredCustomer && newDueAmount > 0) {
      setError(
        `Walk-in customers must settle the full remaining payable (${fmtRs(remainingPayable)}). Credit requires a registered customer.`
      );
      return;
    }

    let payments: Array<{ method: string; amount: number; referenceNumber?: string }> = [];
    if (remainingPayable > 0) {
      if (paymentMode === "CREDIT") {
        payments = [];
      } else if (paymentMode === "SPLIT") {
        payments = [
          ...(splitCash > 0 ? [{ method: "CASH", amount: round2(splitCash) }] : []),
          ...(splitCard > 0
            ? [{ method: "CARD", amount: round2(splitCard), referenceNumber: referenceNumber.trim() || undefined }]
            : []),
        ];
      } else if (tenderAmount > 0) {
        payments = [
          {
            method: paymentMode,
            amount: round2(tenderAmount),
            referenceNumber: referenceNumber.trim() || undefined,
          },
        ];
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError("");

    try {
      const payload = {
        originalSaleId: selectedSale.id,
        returnItems: Object.values(returnSelections).map((r) => {
          const trimmedRemarks = (returnRemarks[r.saleItemId] || "").trim();
          return {
            saleItemId: r.saleItemId,
            quantity: r.quantity,
            isRestocked: r.isRestocked !== false,
            ...(trimmedRemarks ? { remarks: trimmedRemarks } : {}),
          };
        }),
        replacementItems: replacementCart.map((item) => {
          const lineGross = round2(item.unitPrice * item.quantity);
          const lineDisc = Math.min(lineGross, round2(item.unitDiscount * item.quantity));
          const lineNet = round2(lineGross - lineDisc);
          const lineTax = item.taxRate > 0 ? round2((lineNet * item.taxRate) / 100) : 0;
          return {
            productId: item.productId,
            quantity: item.quantity,
            unitDiscount: item.unitDiscount,
            discountAmount: lineDisc,
            taxAmount: lineTax,
          };
        }),
        orderDiscount: hasCustomerAutoDiscount ? 0 : round2(orderDiscount),
        orderTax: round2(orderTax),
        payments,
        ...(refundToCustomer > 0
          ? {
              refundMethod,
              refundReferenceNumber: refundReferenceNumber.trim() || undefined,
            }
          : {}),
        useAdvanceAmount: clampedAdvance,
        reason: reason.trim() || "Product-to-Product Clothing Exchange",
        idempotencyKey: idempotencyKeyRef.current,
      };

      const res = await apiClient.post("/sales/exchange", payload);
      if (res.data?.success && res.data.data) {
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        if (onExchangeSuccess) {
          onExchangeSuccess(res.data.data);
        }
        onClose();
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || "Exchange could not be completed. Please review inputs.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const canConfirmDirectly =
    selectedSale && returnFinancials.selectedCount > 0 && replacementCart.length > 0 && remainingPayable === 0;
  const canContinueToCheckout =
    selectedSale && returnFinancials.selectedCount > 0 && replacementCart.length > 0 && remainingPayable > 0;

  return (
    <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.6)", overflowY: "auto" }} tabIndex={-1}>
      <div className="modal-dialog modal-dialog-centered modal-xl" style={{ maxWidth: "960px", maxHeight: "92dvh" }}>
        <div className="modal-content d-flex flex-column" style={{ maxHeight: "92dvh" }}>
          <div className="modal-header border-bottom py-3 flex-shrink-0">
            <h5 className="modal-title fs-16 fw-bold">
              <i className="feather-repeat me-2 text-primary"></i> Clothing Exchange
            </h5>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close"></button>
          </div>

          <div className="modal-body p-4 overflow-y-auto">
            {error && <div className="alert alert-danger py-2 fs-13 mb-3">{error}</div>}
            {loading && <div className="text-center py-4 text-muted">Loading invoices and inventory...</div>}

            {!loading && (
              <>
                {/* 1. Select Original Invoice */}
                <div className="card border mb-3">
                  <div className="card-header bg-light py-2">
                    <h6 className="mb-0 fw-bold fs-13">1. Select Original Invoice</h6>
                  </div>
                  <div className="card-body p-3">
                    <div className="row g-2 align-items-center">
                      <div className="col-md-5">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Search by Invoice #, Customer Name, Phone, or Date..."
                          value={invoiceSearch}
                          onChange={(e) => setInvoiceSearch(e.target.value)}
                        />
                      </div>
                      <div className="col-md-7">
                        <select
                          className="form-select form-select-sm"
                          value={selectedSale?.id || ""}
                          onChange={(e) => handleSelectSale(e.target.value)}
                        >
                          <option value="">-- Choose Original Invoice ({filteredSales.length}) --</option>
                          {filteredSales.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.invoiceNumber} — {s.customer?.name || "Walk-in Customer"} — {fmtRs(s.totalAmount)} ({new Date(s.createdAt).toLocaleDateString("en-PK")}) [{s.paymentStatus}]
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {selectedSale && (
                      <div className="row g-2 mt-2 pt-2 border-top fs-12">
                        <div className="col-sm-3">
                          <span className="text-muted d-block">Customer</span>
                          <strong>{selectedSale.customer?.name || "Walk-in Customer"}</strong>
                        </div>
                        <div className="col-sm-3">
                          <span className="text-muted d-block">Original Total</span>
                          <strong>{fmtRs(selectedSale.totalAmount)}</strong>
                        </div>
                        <div className="col-sm-3">
                          <span className="text-muted d-block">Paid / Outstanding</span>
                          <strong>{fmtRs(selectedSale.paidAmount)}</strong>
                          {Number(selectedSale.dueAmount || 0) > 0 && (
                            <span className="text-danger ms-1">(Due: {fmtRs(selectedSale.dueAmount)})</span>
                          )}
                        </div>
                        <div className="col-sm-3">
                          <span className="text-muted d-block">Status</span>
                          <span className="badge bg-info text-dark">{selectedSale.paymentStatus}</span>
                          {(selectedSale.returns || []).length > 0 && (
                            <span className="badge bg-warning text-dark ms-1">Prior Return/Exch</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Select Items Being Returned */}
                {selectedSale && (
                  <div className="card border mb-3">
                    <div className="card-header bg-light py-2 d-flex justify-content-between align-items-center">
                      <h6 className="mb-0 fw-bold fs-13">2. Select Items Being Returned</h6>
                      <span className="fs-12 fw-semibold text-success">
                        Eligible Return Adjustment: {fmtRs(returnFinancials.eligibleExchangeAdjustment)}
                      </span>
                    </div>
                    <div className="card-body p-2">
                      <div className="table-responsive">
                        <table className="table table-sm table-bordered align-middle mb-0 fs-12">
                          <thead className="table-light">
                            <tr>
                              <th style={{ whiteSpace: "nowrap" }}>Article Code</th>
                              <th className="text-center" style={{ whiteSpace: "nowrap" }}>Orig Qty</th>
                              <th className="text-center" style={{ whiteSpace: "nowrap" }}>Eligible</th>
                              <th className="text-end" style={{ whiteSpace: "nowrap" }}>Orig Rate</th>
                              <th className="text-end" style={{ whiteSpace: "nowrap" }}>Disc/Pc</th>
                              <th className="text-end" style={{ whiteSpace: "nowrap" }}>Net Rate</th>
                              <th className="text-center" style={{ width: "86px", whiteSpace: "nowrap" }}>Return Qty</th>
                              <th style={{ minWidth: "185px" }}>Remarks</th>
                              <th className="text-end" style={{ whiteSpace: "nowrap" }}>Adjustment</th>
                            </tr>
                          </thead>
                          <tbody>
                            {originalItemsWithEligibility.map((item: any) => {
                              const sel = returnSelections[item.id];
                              const retQty = sel?.quantity || 0;
                              const adj =
                                retQty > 0
                                  ? retQty === item.origQty
                                    ? item.fullLineEligible
                                    : round2((item.fullLineEligible / item.origQty) * retQty)
                                  : 0;
                              return (
                                <tr key={item.id}>
                                  <td className="fw-medium" style={{ whiteSpace: "nowrap" }}>{item.articleCode || "—"}</td>
                                  <td className="text-center">{item.origQty}</td>
                                  <td className="text-center fw-bold">{item.remainingQty}</td>
                                  <td className="text-end" style={{ whiteSpace: "nowrap" }}>{fmtRs(item.origUnitPrice)}</td>
                                  <td className="text-end text-danger" style={{ whiteSpace: "nowrap" }}>{item.origUnitDisc > 0 ? fmtRs(item.origUnitDisc) : "—"}</td>
                                  <td className="text-end fw-semibold" style={{ whiteSpace: "nowrap" }}>{fmtRs(item.netUnitRate)}</td>
                                  <td>
                                    <input
                                      type="number"
                                      min={0}
                                      max={item.remainingQty}
                                      className="form-control form-control-sm text-center"
                                      value={retQty === 0 ? "" : retQty}
                                      placeholder="0"
                                      disabled={item.remainingQty <= 0}
                                      onChange={(e) => handleReturnQtyChange(item, parseInt(e.target.value, 10) || 0)}
                                    />
                                  </td>
                                  <td>
                                    <input
                                      type="text"
                                      className="form-control form-control-sm"
                                      placeholder="Enter remarks (optional)"
                                      maxLength={500}
                                      disabled={item.remainingQty <= 0}
                                      value={returnRemarks[item.id] ?? ""}
                                      onChange={(e) => handleReturnRemarksChange(item.id, e.target.value)}
                                    />
                                  </td>
                                  <td className="text-end fw-bold text-success" style={{ whiteSpace: "nowrap" }}>{fmtRs(adj)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {returnFinancials.creditReductionOnOrigSale > 0 && (
                        <div className="alert alert-info py-1 px-2 mt-2 mb-0 fs-12">
                          Original invoice has unpaid balance: <strong>{fmtRs(returnFinancials.creditReductionOnOrigSale)}</strong> reduces the original due, and <strong>{fmtRs(returnFinancials.eligibleExchangeAdjustment)}</strong> applies as Previous Bill Adjustment.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 3. Select New Product / Article & Exchange Cart */}
                {selectedSale && returnFinancials.selectedCount > 0 && (
                  <div className="card border mb-3">
                    <div className="card-header bg-light py-2">
                      <h6 className="mb-0 fw-bold fs-13">3. Select New Product / Article</h6>
                    </div>
                    <div className="card-body p-3">
                      <div className="mb-2">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Search replacement product by Article Code, Name, SKU, or Barcode..."
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                        />
                      </div>

                      <div className="d-flex flex-wrap gap-2 mb-3" style={{ maxHeight: "120px", overflowY: "auto" }}>
                        {filteredProducts.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="btn btn-sm btn-outline-primary text-start"
                            onClick={() => handleAddReplacementProduct(p)}
                          >
                            <strong>{p.articleCode || p.name}</strong>
                            {p.articleCode && <span className="ms-1 text-muted">({p.name})</span>}
                            <span className="ms-2 fw-semibold">{fmtRs(p.sellingPrice)}</span>
                            <span className="ms-1 badge bg-light text-dark border">Stock: {p.stockQuantity}</span>
                          </button>
                        ))}
                        {filteredProducts.length === 0 && (
                          <span className="text-muted fs-12">No in-stock products match your search.</span>
                        )}
                      </div>

                      {replacementCart.length > 0 && (
                        <div className="table-responsive">
                          <table className="table table-sm table-bordered align-middle mb-0 fs-12">
                            <thead className="table-light">
                              <tr>
                                <th>Article Code</th>
                                <th>Item Name</th>
                                <th className="text-center" style={{ width: "84px" }}>Qty</th>
                                <th className="text-end">Rate</th>
                                <th className="text-end" style={{ width: "110px" }}>Item Disc / Pcs</th>
                                <th className="text-end">Amount</th>
                                <th className="text-center" style={{ width: "44px" }}></th>
                              </tr>
                            </thead>
                            <tbody>
                              {replacementCart.map((item) => {
                                const lineNet = round2(
                                  Math.max(0, item.unitPrice * item.quantity - item.unitDiscount * item.quantity)
                                );
                                return (
                                  <tr key={item.productId}>
                                    <td className="fw-medium" style={{ whiteSpace: "nowrap" }}>{item.articleCode || "—"}</td>
                                    <td>
                                      <div>{item.name}</div>
                                      <small className="text-muted">Available: {item.stockQuantity}</small>
                                    </td>
                                    <td>
                                      <input
                                        type="number"
                                        min={1}
                                        max={item.stockQuantity}
                                        className="form-control form-control-sm text-center"
                                        value={item.quantity}
                                        onChange={(e) => handleUpdateReplacementQty(item.productId, parseInt(e.target.value, 10) || 0)}
                                      />
                                    </td>
                                    <td className="text-end">{fmtRs(item.unitPrice)}</td>
                                    <td>
                                      <input
                                        type="number"
                                        min={0}
                                        max={item.unitPrice}
                                        step="0.01"
                                        className="form-control form-control-sm text-end"
                                        value={item.unitDiscount === 0 ? "" : item.unitDiscount}
                                        placeholder="0"
                                        onChange={(e) => handleUpdateReplacementDisc(item.productId, parseFloat(e.target.value) || 0)}
                                      />
                                    </td>
                                    <td className="text-end fw-bold">{fmtRs(lineNet)}</td>
                                    <td className="text-center">
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-link text-danger p-0"
                                        onClick={() => handleUpdateReplacementQty(item.productId, 0)}
                                        title="Remove"
                                      >
                                        <i className="ti ti-trash" />
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 4. Exchange Payment Summary */}
                {selectedSale && returnFinancials.selectedCount > 0 && replacementCart.length > 0 && (
                  <div className="card border mb-3">
                    <div className="card-header bg-light py-2">
                      <h6 className="mb-0 fw-bold fs-13">4. Exchange Payment Summary</h6>
                    </div>
                    <div className="card-body p-3">
                      <div className="row g-3">
                        <div className="col-md-6">
                          <label className="form-label fs-12 fw-semibold">Exchange Reason / Notes (Optional)</label>
                          <input
                            type="text"
                            className="form-control form-control-sm mb-2"
                            placeholder="e.g., Customer exchanged for different article"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                          />
                          {refundToCustomer > 0 && (
                            <div className="border border-success rounded p-2 bg-success-subtle">
                              <div className="fs-12 text-success fw-semibold mb-2">
                                Exchange adjustment exceeds the new bill total. Refund{" "}
                                <strong>{fmtRs(refundToCustomer)}</strong> to the customer.
                              </div>
                              <div className="row g-2">
                                <div className="col-sm-6">
                                  <label className="form-label fs-12 fw-semibold mb-1">
                                    Refund Payment Method <span className="text-danger">*</span>
                                  </label>
                                  <select
                                    className="form-select form-select-sm"
                                    value={refundMethod}
                                    onChange={(e) => setRefundMethod(e.target.value as "CASH" | "BANK_TRANSFER")}
                                  >
                                    <option value="CASH">Cash</option>
                                    <option value="BANK_TRANSFER">Bank Transfer</option>
                                  </select>
                                </div>
                                {refundMethod === "BANK_TRANSFER" && (
                                  <div className="col-sm-6">
                                    <label className="form-label fs-12 fw-semibold mb-1">
                                      Refund Reference # (Optional)
                                    </label>
                                    <input
                                      type="text"
                                      className="form-control form-control-sm"
                                      placeholder="Transfer / Ref #"
                                      value={refundReferenceNumber}
                                      onChange={(e) => setRefundReferenceNumber(e.target.value)}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="col-md-6">
                          <table className="table table-sm table-borderless mb-0 fs-13">
                            <tbody>
                              <tr>
                                <td className="text-muted py-1">New Items Gross Amount</td>
                                <td className="text-end fw-semibold py-1">{fmtRs(newBillFinancials.grossAmount)}</td>
                              </tr>
                              {newBillFinancials.itemDiscountTotal > 0 && (
                                <tr>
                                  <td className="text-danger py-1">New Item Discounts</td>
                                  <td className="text-end text-danger fw-semibold py-1">-{fmtRs(newBillFinancials.itemDiscountTotal)}</td>
                                </tr>
                              )}
                              <tr>
                                <td className="text-muted py-1">Sub Total</td>
                                <td className="text-end fw-semibold py-1">{fmtRs(newBillFinancials.subtotal)}</td>
                              </tr>
                              {hasCustomerAutoDiscount ? (
                                <tr>
                                  <td className="text-danger py-1">
                                    Customer Discount ({customerDiscountType === "FIXED" ? `Rs ${customerDiscountPct}` : `${customerDiscountPct}%`})
                                  </td>
                                  <td className="text-end text-danger fw-semibold py-1">-{fmtRs(newBillFinancials.effectiveOrderDiscount)}</td>
                                </tr>
                              ) : (
                                <tr>
                                  <td className="text-muted py-1">Overall Discount (Rs)</td>
                                  <td className="text-end py-1" style={{ width: "120px" }}>
                                    <input
                                      type="number"
                                      min={0}
                                      max={newBillFinancials.subtotal}
                                      step="0.01"
                                      className="form-control form-control-sm text-end"
                                      value={orderDiscount === 0 ? "" : orderDiscount}
                                      placeholder="0"
                                      onChange={(e) => {
                                        const v = parseFloat(e.target.value);
                                        setOrderDiscount(Number.isFinite(v) && v >= 0 ? Math.min(newBillFinancials.subtotal, v) : 0);
                                        setShowCheckoutStep(false);
                                      }}
                                    />
                                  </td>
                                </tr>
                              )}
                              <tr>
                                <td className="text-muted py-1">Sales Tax (Rs)</td>
                                <td className="text-end py-1" style={{ width: "120px" }}>
                                  <input
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    className="form-control form-control-sm text-end"
                                    value={orderTax === 0 ? "" : orderTax}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const v = parseFloat(e.target.value);
                                      setOrderTax(Number.isFinite(v) && v >= 0 ? v : 0);
                                      setShowCheckoutStep(false);
                                    }}
                                  />
                                </td>
                              </tr>
                              <tr className="border-top">
                                <td className="fw-semibold py-1">New Bill Total</td>
                                <td className="text-end fw-bold py-1">{fmtRs(newBillFinancials.newBillTotal)}</td>
                              </tr>
                              <tr>
                                <td className="fw-semibold py-1" style={{ color: "#0E9384" }}>Previous Bill / Return Adjustment</td>
                                <td className="text-end fw-bold py-1" style={{ color: "#0E9384" }}>-{fmtRs(returnFinancials.eligibleExchangeAdjustment)}</td>
                              </tr>
                              <tr className="border-top">
                                <td className="fw-bold fs-15 py-2">Remaining Payable</td>
                                <td className="text-end fw-bold fs-16 py-2" style={{ color: "#E04F16" }}>{fmtRs(remainingPayable)}</td>
                              </tr>
                              {refundToCustomer > 0 && (
                                <tr className="border-top">
                                  <td className="fw-bold fs-15 text-success py-2">Refund to Customer</td>
                                  <td className="text-end fw-bold fs-16 text-success py-2">{fmtRs(refundToCustomer)}</td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 5. Checkout Settlement Step (when remainingPayable > 0 and cashier clicks Continue to Checkout) */}
                {showCheckoutStep && remainingPayable > 0 && (
                  <div className="card border-primary mb-2">
                    <div className="card-header bg-primary text-white py-2 d-flex justify-content-between align-items-center">
                      <h6 className="mb-0 fw-bold fs-13 text-white">5. Settle Remaining Payable ({fmtRs(remainingPayable)})</h6>
                    </div>
                    <div className="card-body p-3">
                      <div className="d-flex flex-wrap gap-2 mb-3">
                        {(["CASH", "CARD", "BANK_TRANSFER", "SPLIT", ...(isRegisteredCustomer ? ["CREDIT"] : [])] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`btn btn-sm ${paymentMode === m ? "btn-primary" : "btn-outline-secondary"}`}
                            onClick={() => {
                              setPaymentMode(m as any);
                              if (m === "CREDIT") setTenderAmount(0);
                              else setTenderAmount(remainingAfterAdvance);
                            }}
                          >
                            {m === "BANK_TRANSFER" ? "Bank Transfer" : m === "CREDIT" ? "Customer Credit" : m}
                          </button>
                        ))}
                      </div>

                      {isRegisteredCustomer && availableAdvance > 0 && (
                        <div className="row g-2 mb-2 align-items-center">
                          <div className="col-sm-6 fs-12">
                            Apply Customer Advance (Available: <strong className="text-success">{fmtRs(availableAdvance)}</strong>)
                          </div>
                          <div className="col-sm-6">
                            <input
                              type="number"
                              min={0}
                              max={Math.min(availableAdvance, remainingPayable)}
                              step="0.01"
                              className="form-control form-control-sm"
                              value={useAdvanceAmount === 0 ? "" : useAdvanceAmount}
                              placeholder="0"
                              onChange={(e) => setUseAdvanceAmount(parseFloat(e.target.value) || 0)}
                            />
                          </div>
                        </div>
                      )}

                      {paymentMode === "SPLIT" ? (
                        <div className="row g-2">
                          <div className="col-sm-6">
                            <label className="form-label fs-12">Cash Amount (Rs)</label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              className="form-control form-control-sm"
                              value={splitCash}
                              onChange={(e) => setSplitCash(parseFloat(e.target.value) || 0)}
                            />
                          </div>
                          <div className="col-sm-6">
                            <label className="form-label fs-12">Card Amount (Rs)</label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              className="form-control form-control-sm"
                              value={splitCard}
                              onChange={(e) => setSplitCard(parseFloat(e.target.value) || 0)}
                            />
                          </div>
                        </div>
                      ) : paymentMode !== "CREDIT" ? (
                        <div className="row g-2">
                          <div className="col-sm-6">
                            <label className="form-label fs-12">Amount Received (Rs)</label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              className="form-control form-control-sm"
                              value={tenderAmount}
                              onChange={(e) => setTenderAmount(parseFloat(e.target.value) || 0)}
                            />
                          </div>
                          <div className="col-sm-6">
                            <label className="form-label fs-12">Reference # (Optional)</label>
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              value={referenceNumber}
                              onChange={(e) => setReferenceNumber(e.target.value)}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="alert alert-info py-2 fs-12 mb-0">
                          Full remaining payable <strong>{fmtRs(remainingAfterAdvance)}</strong> will be added to{" "}
                          <strong>{selectedSale?.customer?.name}</strong>&apos;s credit ledger.
                        </div>
                      )}

                      <div className="d-flex justify-content-between mt-3 pt-2 border-top fs-13">
                        <span>New Payment Applied: <strong>{fmtRs(appliedNewPayment)}</strong></span>
                        {changeDue > 0 && <span className="text-success">Change: <strong>{fmtRs(changeDue)}</strong></span>}
                        {newDueAmount > 0 && <span className="text-danger">Credit Due: <strong>{fmtRs(newDueAmount)}</strong></span>}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="modal-footer border-top py-2 flex-shrink-0 justify-content-between">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <div className="d-flex gap-2">
              {canConfirmDirectly && (
                <button
                  type="button"
                  className="btn btn-success btn-sm px-3 fw-semibold"
                  disabled={submitting || (refundToCustomer > 0 && !refundMethod)}
                  onClick={handleSubmitExchange}
                >
                  {submitting
                    ? "Completing Exchange..."
                    : refundToCustomer > 0
                      ? `Complete Exchange & Refund ${fmtRs(refundToCustomer)}`
                      : "Confirm Exchange (Rs 0 Payable)"}
                </button>
              )}
              {canContinueToCheckout && !showCheckoutStep && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm px-3 fw-semibold"
                  onClick={handleProceedToCheckout}
                >
                  Continue to Checkout ({fmtRs(remainingPayable)})
                </button>
              )}
              {canContinueToCheckout && showCheckoutStep && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm px-3 fw-semibold"
                  disabled={submitting}
                  onClick={handleSubmitExchange}
                >
                  {submitting ? "Processing Exchange..." : `Complete Exchange (${fmtRs(remainingPayable)})`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
