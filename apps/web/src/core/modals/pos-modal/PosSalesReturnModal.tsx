import React, { useState, useEffect, useMemo, useCallback } from "react";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";

const RETURN_REASONS = [
  "Size / Fit Issue",
  "Defective / Damaged Item",
  "Wrong Item Delivered",
  "Customer Changed Mind",
  "Quality Issue",
  "Other",
];

const ITEM_CONDITIONS = [
  { value: "SELLABLE", label: "Sellable (Restock)", isRestocked: true },
  { value: "DAMAGED", label: "Damaged (Do Not Restock)", isRestocked: false },
  { value: "DEFECTIVE", label: "Defective (Do Not Restock)", isRestocked: false },
];

interface PosSalesReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReturnSuccess: (returnData: any) => void;
  activeStoreId?: string | null;
  currency?: any;
}

interface ReturnLineState {
  saleItemId: string;
  productId: string;
  productName: string;
  articleCode: string;
  sku: string;
  soldQty: number;
  prevReturnedQty: number;
  availableQty: number;
  unitPrice: number;
  lineItemDiscount: number;
  effectiveUnitRefund: number;
  returnQty: number;
  condition: string;
  isRestocked: boolean;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeSaleReturnLines(sale: any): ReturnLineState[] {
  if (!sale || !Array.isArray(sale.items)) return [];

  const saleSubtotal = Number(sale.subtotal || 0);
  const saleTax = Number(sale.taxAmount || 0);
  const saleOrderDiscount = Number(sale.discountAmount || 0);
  const merchGross = saleSubtotal + saleTax;
  const orderDiscountFactor =
    merchGross > 0 && saleOrderDiscount > 0
      ? Math.max(0, merchGross - saleOrderDiscount) / merchGross
      : 1;

  // Sum previously returned quantities per saleItemId from non-reversed/non-cancelled returns
  const returnedMap = new Map<string, number>();
  for (const ret of Array.isArray(sale.returns) ? sale.returns : []) {
    const st = String(ret?.status || "COMPLETED").toUpperCase();
    if (st === "CANCELLED" || st === "REVERSED") continue;
    for (const ri of Array.isArray(ret.items) ? ret.items : []) {
      const key = ri.saleItemId;
      if (!key) continue;
      returnedMap.set(key, (returnedMap.get(key) || 0) + Number(ri.quantity || 0));
    }
  }

  return sale.items.map((item: any) => {
    const soldQty = Number(item.quantity || 0);
    const prevReturnedQty = returnedMap.get(item.id) || 0;
    const availableQty = Math.max(0, soldQty - prevReturnedQty);
    const unitPrice = Number(item.unitPrice || 0);
    const lineItemDiscount = Number(item.discountAmount || 0);
    const storedLineTotal = Number(item.totalPrice || 0);
    const fallbackLineTotal =
      Math.max(0, unitPrice * soldQty - lineItemDiscount) + Number(item.taxAmount || 0);
    const effectiveLineTotal = storedLineTotal > 0 ? storedLineTotal : fallbackLineTotal;
    const rawUnitNet = soldQty > 0 ? effectiveLineTotal / soldQty : unitPrice;
    const effectiveUnitRefund = round2(rawUnitNet * orderDiscountFactor);

    return {
      saleItemId: item.id,
      productId: item.productId,
      productName: item.product?.name || item.name || "Product",
      articleCode: item.product?.articleCode || "",
      sku: item.variant?.sku || item.product?.sku || "—",
      soldQty,
      prevReturnedQty,
      availableQty,
      unitPrice,
      lineItemDiscount,
      effectiveUnitRefund,
      returnQty: 0,
      condition: "SELLABLE",
      isRestocked: true,
    };
  });
}

export const PosSalesReturnModal: React.FC<PosSalesReturnModalProps> = ({
  isOpen,
  onClose,
  onReturnSuccess,
  activeStoreId,
  currency,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [invoices, setInvoices] = useState<any[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [selectedSale, setSelectedSale] = useState<any | null>(null);
  const [lines, setLines] = useState<ReturnLineState[]>([]);
  const [reason, setReason] = useState(RETURN_REASONS[0]);
  const [notes, setNotes] = useState("");
  const [refundMethod, setRefundMethod] = useState<"CASH" | "BANK_TRANSFER" | "STORE_CREDIT">("CASH");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const fmt = (val: number) =>
    formatCurrency(Number(val || 0), currency || { code: "PKR", symbol: "Rs", position: "PREFIX" }, {
      minimumFractionDigits: Number(val || 0) % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });

  const fetchInvoices = useCallback(async () => {
    setLoadingInvoices(true);
    setError("");
    try {
      const params: any = { limit: 50 };
      if (searchQuery.trim()) params.search = searchQuery.trim();
      if (dateFilter.trim()) params.date = dateFilter.trim();
      if (activeStoreId) params.storeId = activeStoreId;

      const res = await apiClient.get("/sales", { params });
      const rawList = Array.isArray(res.data?.data) ? res.data.data : [];
      const eligible = rawList.filter((s: any) => {
        const st = String(s.status || "COMPLETED").toUpperCase();
        return st !== "VOIDED" && st !== "CANCELLED";
      });
      setInvoices(eligible);
    } catch (err: any) {
      setError(err?.response?.data?.message || "Failed to search invoices.");
      setInvoices([]);
    } finally {
      setLoadingInvoices(false);
    }
  }, [searchQuery, dateFilter, activeStoreId]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedSale(null);
    setLines([]);
    setReason(RETURN_REASONS[0]);
    setNotes("");
    setRefundMethod("CASH");
    setError("");
    fetchInvoices();
  }, [isOpen, fetchInvoices]);

  const handleSelectInvoice = (sale: any) => {
    setSelectedSale(sale);
    const computed = computeSaleReturnLines(sale);
    setLines(computed);
    setError("");
    if (!sale.customerId && refundMethod === "STORE_CREDIT") {
      setRefundMethod("CASH");
    }
  };

  const handleQtyChange = (saleItemId: string, rawVal: string) => {
    setLines((prev) =>
      prev.map((line) => {
        if (line.saleItemId !== saleItemId) return line;
        if (rawVal === "") return { ...line, returnQty: 0 };
        const parsed = Number.parseInt(rawVal, 10);
        if (!Number.isFinite(parsed) || parsed < 0) return line;
        const clamped = Math.min(line.availableQty, parsed);
        return { ...line, returnQty: clamped };
      })
    );
  };

  const handleConditionChange = (saleItemId: string, nextCondition: string) => {
    const condObj = ITEM_CONDITIONS.find((c) => c.value === nextCondition) || ITEM_CONDITIONS[0];
    setLines((prev) =>
      prev.map((line) =>
        line.saleItemId === saleItemId
          ? { ...line, condition: condObj.value, isRestocked: condObj.isRestocked }
          : line
      )
    );
  };

  const selectedLines = useMemo(() => lines.filter((l) => l.returnQty > 0), [lines]);

  const totalReturnValue = useMemo(
    () =>
      round2(
        selectedLines.reduce((sum, l) => sum + round2(l.returnQty * l.effectiveUnitRefund), 0)
      ),
    [selectedLines]
  );

  const saleDueAmount = Number(selectedSale?.dueAmount || 0);
  const dueAdjustment = selectedSale?.customerId
    ? round2(Math.min(saleDueAmount, totalReturnValue))
    : 0;
  const netPostDueRefund = round2(Math.max(0, totalReturnValue - dueAdjustment));
  const isRegisteredCustomer = Boolean(selectedSale?.customerId);

  const handleConfirmReturn = async () => {
    if (!selectedSale) {
      setError("Please select an original invoice first.");
      return;
    }
    if (selectedLines.length === 0) {
      setError("Enter a return quantity for at least one eligible product.");
      return;
    }
    if (refundMethod === "STORE_CREDIT" && !isRegisteredCustomer) {
      setError("Customer Credit refund is only available for registered customers.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const payload = {
        saleId: selectedSale.id,
        storeId: activeStoreId || selectedSale.storeId || undefined,
        refundMethod,
        reason,
        notes: notes.trim() || undefined,
        items: selectedLines.map((l) => ({
          saleItemId: l.saleItemId,
          quantity: l.returnQty,
          condition: l.condition,
          isRestocked: l.isRestocked,
        })),
      };

      const res = await apiClient.post("/sales/returns", payload);
      if (res.data?.success && res.data.data) {
        onReturnSuccess(res.data.data);
      } else {
        setError(res.data?.message || "Failed to process sales return.");
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Failed to process sales return.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: "rgba(0,0,0,0.6)", overflowY: "auto", zIndex: 1055 }}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
    >
      <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content">
          <div className="modal-header border-bottom py-3">
            <h5 className="modal-title fw-bold d-flex align-items-center gap-2">
              <i className="ti ti-receipt-refund text-dark fs-20" />
              Sales Return
            </h5>
            <button type="button" className="btn-close" onClick={onClose} aria-label="Close" />
          </div>

          <div className="modal-body p-3">
            {error && (
              <div className="alert alert-danger py-2 fs-13 mb-3" role="alert">
                <i className="ti ti-alert-circle me-2" />
                {error}
              </div>
            )}

            {/* Step 1: Search & Select Original Invoice */}
            <div className="card border mb-3">
              <div className="card-header bg-light py-2 d-flex align-items-center justify-content-between flex-wrap gap-2">
                <span className="fw-bold fs-13">1. Search &amp; Select Original Invoice</span>
                {selectedSale && (
                  <button
                    type="button"
                    className="btn btn-xs btn-outline-secondary"
                    onClick={() => {
                      setSelectedSale(null);
                      setLines([]);
                    }}
                  >
                    Change Invoice
                  </button>
                )}
              </div>
              <div className="card-body p-3">
                <div className="row g-2 mb-3">
                  <div className="col-md-6">
                    <div className="input-group input-group-sm">
                      <span className="input-group-text bg-white">
                        <i className="ti ti-search" />
                      </span>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Search by invoice #, customer name, or phone..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            fetchInvoices();
                          }
                        }}
                      />
                    </div>
                  </div>
                  <div className="col-md-3">
                    <input
                      type="date"
                      className="form-control form-control-sm"
                      value={dateFilter}
                      onChange={(e) => setDateFilter(e.target.value)}
                      title="Filter by invoice date"
                    />
                  </div>
                  <div className="col-md-3 d-flex gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary flex-fill"
                      onClick={fetchInvoices}
                      disabled={loadingInvoices}
                    >
                      {loadingInvoices ? "Searching..." : "Search"}
                    </button>
                    {(searchQuery || dateFilter) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        onClick={() => {
                          setSearchQuery("");
                          setDateFilter("");
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {!selectedSale ? (
                  <div className="table-responsive" style={{ maxHeight: "220px" }}>
                    <table className="table table-sm table-hover align-middle mb-0 fs-12">
                      <thead className="table-light">
                        <tr>
                          <th>Invoice #</th>
                          <th>Date</th>
                          <th>Customer</th>
                          <th>Phone</th>
                          <th className="text-end">Total</th>
                          <th className="text-end">Paid</th>
                          <th className="text-end">Due</th>
                          <th className="text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loadingInvoices ? (
                          <tr>
                            <td colSpan={8} className="text-center py-3 text-muted">
                              Loading eligible invoices...
                            </td>
                          </tr>
                        ) : invoices.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="text-center py-3 text-muted">
                              No eligible invoices found for your store.
                            </td>
                          </tr>
                        ) : (
                          invoices.map((sale) => (
                            <tr key={sale.id}>
                              <td className="fw-semibold">{sale.invoiceNumber}</td>
                              <td>
                                {sale.createdAt
                                  ? new Date(sale.createdAt).toLocaleDateString("en-PK")
                                  : "—"}
                              </td>
                              <td>{sale.customer?.name || "Walk-in Customer"}</td>
                              <td>{sale.customer?.phone || "—"}</td>
                              <td className="text-end fw-medium">{fmt(Number(sale.totalAmount || 0))}</td>
                              <td className="text-end text-success">{fmt(Number(sale.paidAmount || 0))}</td>
                              <td className="text-end text-danger">{fmt(Number(sale.dueAmount || 0))}</td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  className="btn btn-xs btn-dark"
                                  onClick={() => handleSelectInvoice(sale)}
                                >
                                  Select
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="d-flex flex-wrap gap-3 align-items-center bg-light p-2 rounded border fs-12">
                    <div>
                      <strong>Invoice:</strong> {selectedSale.invoiceNumber}
                    </div>
                    <div>
                      <strong>Customer:</strong> {selectedSale.customer?.name || "Walk-in Customer"}
                      {selectedSale.customer?.phone ? ` (${selectedSale.customer.phone})` : ""}
                    </div>
                    <div>
                      <strong>Total:</strong> {fmt(Number(selectedSale.totalAmount || 0))}
                    </div>
                    <div>
                      <strong>Paid:</strong> {fmt(Number(selectedSale.paidAmount || 0))}
                    </div>
                    {saleDueAmount > 0 && (
                      <div className="text-danger fw-semibold">
                        <strong>Due:</strong> {fmt(saleDueAmount)}
                      </div>
                    )}
                    {Number(selectedSale.discountAmount || 0) > 0 && (
                      <div className="text-muted">
                        <strong>Overall Disc:</strong> {fmt(Number(selectedSale.discountAmount))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Step 2: Select Return Items & Quantities */}
            {selectedSale && (
              <>
                <div className="card border mb-3">
                  <div className="card-header bg-light py-2">
                    <span className="fw-bold fs-13">2. Select Products &amp; Return Quantities</span>
                  </div>
                  <div className="card-body p-0">
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0 fs-12">
                        <thead className="table-light">
                          <tr>
                            <th>Product</th>
                            <th>SKU</th>
                            <th className="text-end">Sold</th>
                            <th className="text-end">Prev Ret</th>
                            <th className="text-end">Available</th>
                            <th className="text-end">Orig Price</th>
                            <th className="text-end">Discounts</th>
                            <th className="text-center" style={{ width: "92px" }}>Return Qty</th>
                            <th style={{ width: "175px" }}>Condition</th>
                            <th className="text-end">Refund</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((line) => {
                            const lineRefund = round2(line.returnQty * line.effectiveUnitRefund);
                            return (
                              <tr key={line.saleItemId} className={line.availableQty === 0 ? "table-secondary text-muted" : ""}>
                                <td>
                                  <div className="fw-semibold">{line.productName}</div>
                                  {line.articleCode && (
                                    <small className="text-muted">{line.articleCode}</small>
                                  )}
                                </td>
                                <td>{line.sku}</td>
                                <td className="text-end">{line.soldQty}</td>
                                <td className="text-end">{line.prevReturnedQty}</td>
                                <td className="text-end fw-semibold">{line.availableQty}</td>
                                <td className="text-end">{fmt(line.unitPrice)}</td>
                                <td className="text-end text-danger">
                                  {line.lineItemDiscount > 0 ? `-${fmt(line.lineItemDiscount)}` : "Rs 0"}
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min={0}
                                    max={line.availableQty}
                                    step={1}
                                    className="form-control form-control-sm text-center pos-no-spinner"
                                    value={line.returnQty === 0 ? "" : line.returnQty}
                                    placeholder="0"
                                    disabled={line.availableQty === 0}
                                    onChange={(e) => handleQtyChange(line.saleItemId, e.target.value)}
                                  />
                                </td>
                                <td>
                                  <select
                                    className="form-select form-select-sm"
                                    value={line.condition}
                                    disabled={line.availableQty === 0}
                                    onChange={(e) => handleConditionChange(line.saleItemId, e.target.value)}
                                  >
                                    {ITEM_CONDITIONS.map((c) => (
                                      <option key={c.value} value={c.value}>
                                        {c.label}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="text-end fw-bold">{fmt(lineRefund)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Step 3: Reason, Refund Method & Summary */}
                <div className="row g-3">
                  <div className="col-md-7">
                    <div className="card border h-100">
                      <div className="card-header bg-light py-2">
                        <span className="fw-bold fs-13">3. Return Reason &amp; Refund Method</span>
                      </div>
                      <div className="card-body p-3">
                        <div className="row g-2">
                          <div className="col-md-6">
                            <label className="form-label fs-12 fw-semibold">Return Reason</label>
                            <select
                              className="form-select form-select-sm"
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                            >
                              {RETURN_REASONS.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-md-6">
                            <label className="form-label fs-12 fw-semibold">Refund Method</label>
                            <select
                              className="form-select form-select-sm"
                              value={refundMethod}
                              onChange={(e) =>
                                setRefundMethod(e.target.value as "CASH" | "BANK_TRANSFER" | "STORE_CREDIT")
                              }
                            >
                              <option value="CASH">Cash (Active Register)</option>
                              <option value="BANK_TRANSFER">Bank Transfer</option>
                              {isRegisteredCustomer && (
                                <option value="STORE_CREDIT">Customer Credit</option>
                              )}
                            </select>
                          </div>
                          <div className="col-12">
                            <label className="form-label fs-12 fw-semibold">Remarks (Optional)</label>
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Optional notes for audit trail..."
                              value={notes}
                              onChange={(e) => setNotes(e.target.value)}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="col-md-5">
                    <div className="card border h-100">
                      <div className="card-header bg-light py-2">
                        <span className="fw-bold fs-13">Refund Calculation Summary</span>
                      </div>
                      <div className="card-body p-3 fs-13">
                        <div className="d-flex justify-content-between mb-1">
                          <span className="text-muted">Calculated Return Value:</span>
                          <strong className="text-dark">{fmt(totalReturnValue)}</strong>
                        </div>
                        {dueAdjustment > 0 && (
                          <div className="d-flex justify-content-between mb-1 text-warning-emphasis">
                            <span>Outstanding Due Adjusted:</span>
                            <strong>-{fmt(dueAdjustment)}</strong>
                          </div>
                        )}
                        <div className="d-flex justify-content-between border-top pt-2 mt-2 fs-15">
                          <span className="fw-bold">
                            {refundMethod === "STORE_CREDIT" ? "Customer Credit:" : "Net Refund Payout:"}
                          </span>
                          <strong className="text-primary">{fmt(netPostDueRefund)}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="modal-footer border-top py-2">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-dark"
              onClick={handleConfirmReturn}
              disabled={submitting || !selectedSale || selectedLines.length === 0}
            >
              {submitting ? (
                <>
                  <span className="spinner-border spinner-border-sm me-2" />
                  Processing Return...
                </>
              ) : (
                <>
                  <i className="ti ti-check me-1" />
                  Confirm Return ({fmt(totalReturnValue)})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
