/* eslint-disable react/prop-types */
import React, { useState, useEffect, useMemo, useRef } from "react";
import { apiClient } from "../../apiClient";
import { extractApiError } from "../../utils/businessSettings";

const formatPkr = (val) =>
  `Rs ${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const RETURN_REASONS = [
  "Size / Color Issue",
  "Customer Changed Mind",
  "Defective / Damaged Item",
  "Wrong Item Delivered",
  "Quality Issue",
  "Other",
];

const CONDITION_OPTIONS = [
  { value: "GOOD", label: "Good (Resellable)", defaultRestock: true },
  { value: "WRONG_SIZE", label: "Wrong Size / Color", defaultRestock: true },
  { value: "DEFECTIVE", label: "Defective (No Restock)", defaultRestock: false },
  { value: "DAMAGED", label: "Damaged (No Restock)", defaultRestock: false },
];

const AddSalesReturns = ({ isOpen = false, onClose, onSuccess }) => {
  const [salesList, setSalesList] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [isUnrestrictedScope, setIsUnrestrictedScope] = useState(false);
  const [warehouseScopeError, setWarehouseScopeError] = useState("");
  const [loadingInit, setLoadingInit] = useState(false);
  const [saleSearch, setSaleSearch] = useState("");
  const [selectedSaleId, setSelectedSaleId] = useState("");
  const [selectedSale, setSelectedSale] = useState(null);
  const [loadingSaleDetails, setLoadingSaleDetails] = useState(false);

  // Line item return map: saleItemId -> { qty, condition, isRestocked }
  const [lineSelections, setLineSelections] = useState({});
  const [warehouseId, setWarehouseId] = useState("");
  const [refundMethod, setRefundMethod] = useState("CASH");
  const [reasonCategory, setReasonCategory] = useState("Size / Color Issue");
  const [notes, setNotes] = useState("");
  const [customRefundAmount, setCustomRefundAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setError("");
    setSaleSearch("");
    setSelectedSaleId("");
    setSelectedSale(null);
    setLineSelections({});
    setRefundMethod("CASH");
    setReasonCategory("Size / Color Issue");
    setNotes("");
    setCustomRefundAmount("");
    setLoadingInit(true);

    Promise.all([
      apiClient.get("/sales", { params: { limit: 200 } }),
      apiClient.get("/sales/returns/context").catch(() => ({
        data: { data: { warehouses: [], isUnrestricted: false, configError: "Unable to load authorized restock warehouses." } },
      })),
    ])
      .then(([salesRes, ctxRes]) => {
        if (cancelled) return;
        const allSales = Array.isArray(salesRes.data?.data) ? salesRes.data.data : [];
        const returnableSales = allSales.filter(
          (s) =>
            String(s.status || "COMPLETED").toUpperCase() === "COMPLETED" &&
            Array.isArray(s.items) &&
            s.items.length > 0
        );
        setSalesList(returnableSales);

        const ctx = ctxRes.data?.data || {};
        const rawWh = Array.isArray(ctx.warehouses) ? ctx.warehouses : [];
        const unrestricted = Boolean(ctx.isUnrestricted);
        setWarehouses(rawWh);
        setIsUnrestrictedScope(unrestricted);
        setWarehouseScopeError(ctx.configError || "");
        if (rawWh.length > 0) {
          setWarehouseId(rawWh[0].id);
        } else {
          setWarehouseId("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(extractApiError(err, "Failed to load completed invoices for return."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInit(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const filteredSales = useMemo(() => {
    const q = saleSearch.trim().toLowerCase();
    if (!q) return salesList;
    return salesList.filter((s) => {
      const inv = String(s.invoiceNumber || "").toLowerCase();
      const cust = String(s.customer?.name || "Walk-in Customer").toLowerCase();
      const phone = String(s.customer?.phone || "").toLowerCase();
      return inv.includes(q) || cust.includes(q) || phone.includes(q);
    });
  }, [salesList, saleSearch]);

  const handleSelectSale = async (saleId) => {
    setSelectedSaleId(saleId);
    setSelectedSale(null);
    setLineSelections({});
    setCustomRefundAmount("");
    setError("");
    if (!saleId) return;

    setLoadingSaleDetails(true);
    try {
      const res = await apiClient.get(`/sales/${saleId}`);
      const detail = res.data?.success ? res.data.data : null;
      if (!detail) {
        setError("Original invoice details could not be loaded.");
        return;
      }
      setSelectedSale(detail);
      const initialLines = {};
      for (const item of detail.items || []) {
        initialLines[item.id] = {
          qty: 0,
          condition: "GOOD",
          isRestocked: true,
        };
      }
      setLineSelections(initialLines);
    } catch (err) {
      setError(extractApiError(err, "Failed to load original invoice details."));
    } finally {
      setLoadingSaleDetails(false);
    }
  };

  // Compute per-line prior returned quantities, remaining returnable qty, and exact proportional unit refund
  const computedLines = useMemo(() => {
    if (!selectedSale) return [];

    const activeReturns = (selectedSale.returns || []).filter((r) => {
      const st = String(r.status || "COMPLETED").toUpperCase();
      return st !== "CANCELLED" && st !== "REVERSED";
    });

    const returnedBySaleItem = new Map();
    for (const r of activeReturns) {
      for (const ri of r.items || []) {
        const prev = returnedBySaleItem.get(ri.saleItemId) || 0;
        returnedBySaleItem.set(ri.saleItemId, prev + Number(ri.quantity || 0));
      }
    }

    const saleSubtotal = Number(selectedSale.subtotal || 0);
    const saleTax = Number(selectedSale.taxAmount || 0);
    const saleOrderDiscount = Number(selectedSale.discountAmount || 0);
    const merchGross = saleSubtotal + saleTax;
    const orderDiscFactor =
      merchGross > 0 && saleOrderDiscount > 0
        ? Math.max(0, merchGross - saleOrderDiscount) / merchGross
        : 1;

    return (selectedSale.items || []).map((item) => {
      const origQty = Number(item.quantity || 0);
      const alreadyReturned = returnedBySaleItem.get(item.id) || 0;
      const remainingQty = Math.max(0, round2(origQty - alreadyReturned));

      const storedTotal = Number(item.totalPrice || 0);
      const fallbackTotal =
        Math.max(0, Number(item.unitPrice || 0) * origQty - Number(item.discountAmount || 0)) +
        Number(item.taxAmount || 0);
      const lineTotal = storedTotal > 0 ? storedTotal : fallbackTotal;
      const effectiveLineAfterOrderDisc = lineTotal * orderDiscFactor;
      const unitRefundRate = origQty > 0 ? effectiveLineAfterOrderDisc / origQty : 0;

      const sel = lineSelections[item.id] || { qty: 0, condition: "GOOD", isRestocked: true };
      const returnQty = Math.min(remainingQty, Math.max(0, Number(sel.qty || 0)));
      const lineRefund =
        origQty > 0 && returnQty === origQty && alreadyReturned === 0
          ? round2(effectiveLineAfterOrderDisc)
          : round2(unitRefundRate * returnQty);

      const variantLabel = [
        item.color || item.variant?.color,
        item.size || item.variant?.size,
      ]
        .filter(Boolean)
        .join(" / ");

      return {
        ...item,
        origQty,
        alreadyReturned,
        remainingQty,
        variantLabel,
        lineDiscount: Number(item.discountAmount || 0),
        lineTax: Number(item.taxAmount || 0),
        unitRefundRate: round2(unitRefundRate),
        returnQty,
        condition: sel.condition,
        isRestocked: sel.isRestocked,
        lineRefund,
      };
    });
  }, [selectedSale, lineSelections]);

  const saleFinancials = useMemo(() => {
    if (!selectedSale) {
      return {
        totalAmount: 0,
        paidAmount: 0,
        dueAmount: 0,
        alreadyRefunded: 0,
        remainingRefundable: 0,
        remainingPaidRefundable: 0,
      };
    }
    const totalAmount = Number(selectedSale.totalAmount || 0);
    const paidAmount = Number(selectedSale.paidAmount ?? totalAmount);
    const dueAmount = Number(selectedSale.dueAmount ?? Math.max(0, totalAmount - paidAmount));
    const alreadyRefunded = (selectedSale.returns || [])
      .filter((r) => {
        const st = String(r.status || "COMPLETED").toUpperCase();
        return st !== "CANCELLED" && st !== "REVERSED";
      })
      .reduce((sum, r) => sum + Number(r.refundAmount || 0), 0);
    const remainingRefundable = Math.max(0, round2(totalAmount - alreadyRefunded));
    const remainingPaidRefundable = Math.max(0, round2(paidAmount - alreadyRefunded));

    return {
      totalAmount,
      paidAmount,
      dueAmount,
      alreadyRefunded: round2(alreadyRefunded),
      remainingRefundable,
      remainingPaidRefundable,
    };
  }, [selectedSale]);

  const calculatedRefundTotal = useMemo(() => {
    const rawSum = computedLines.reduce((sum, l) => sum + l.lineRefund, 0);
    return round2(Math.min(rawSum, saleFinancials.remainingRefundable));
  }, [computedLines, saleFinancials.remainingRefundable]);

  const selectedItemsCount = useMemo(
    () => computedLines.filter((l) => l.returnQty > 0).length,
    [computedLines]
  );

  const effectiveRefundAmount = useMemo(() => {
    if (customRefundAmount === "" || customRefundAmount === null) {
      return calculatedRefundTotal;
    }
    const parsed = Number(customRefundAmount);
    return Number.isFinite(parsed) ? round2(parsed) : calculatedRefundTotal;
  }, [customRefundAmount, calculatedRefundTotal]);

  const updateLineField = (saleItemId, patch) => {
    setLineSelections((prev) => ({
      ...prev,
      [saleItemId]: {
        ...(prev[saleItemId] || { qty: 0, condition: "GOOD", isRestocked: true }),
        ...patch,
      },
    }));
  };

  const handleReturnFullInvoice = () => {
    const updated = {};
    for (const line of computedLines) {
      updated[line.id] = {
        ...(lineSelections[line.id] || { condition: "GOOD", isRestocked: true }),
        qty: line.remainingQty,
      };
    }
    setLineSelections(updated);
    setCustomRefundAmount("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError("");

    if (!selectedSale) {
      setError("Please select an original completed invoice first.");
      return;
    }

    const itemsToReturn = computedLines
      .filter((l) => l.returnQty > 0)
      .map((l) => ({
        saleItemId: l.id,
        quantity: l.returnQty,
        isRestocked: Boolean(l.isRestocked),
        condition: l.condition,
      }));

    if (itemsToReturn.length === 0) {
      setError("Enter a return quantity (> 0) for at least one item.");
      return;
    }

    if (effectiveRefundAmount <= 0) {
      setError("Refund amount must be greater than zero.");
      return;
    }

    if (effectiveRefundAmount > calculatedRefundTotal + 0.05) {
      setError(
        `Refund amount (${formatPkr(effectiveRefundAmount)}) cannot exceed the calculated return value (${formatPkr(calculatedRefundTotal)}).`
      );
      return;
    }

    if (
      saleFinancials.dueAmount > 0 &&
      refundMethod !== "STORE_CREDIT" &&
      effectiveRefundAmount > saleFinancials.remainingPaidRefundable + 0.01
    ) {
      setError(
        `Monetary refund (${formatPkr(effectiveRefundAmount)}) exceeds remaining paid balance (${formatPkr(saleFinancials.remainingPaidRefundable)}). Select Store Credit or adjust the refund amount.`
      );
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const res = await apiClient.post("/sales/returns", {
        saleId: selectedSale.id,
        items: itemsToReturn,
        refundMethod,
        refundAmount: effectiveRefundAmount,
        warehouseId: warehouseId || undefined,
        reason: reasonCategory,
        notes: notes.trim() || undefined,
      });

      if (res.data?.success) {
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        onSuccess?.(res.data.data);
        onClose?.();
      } else {
        setError(res.data?.message || "Failed to process sales return.");
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to process sales return."));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal fade show d-block"
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1060 }}
    >
      <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content">
          <div className="modal-header border-bottom">
            <div className="page-title">
              <h4 className="mb-0">Add Sales Return</h4>
              <small className="text-muted">
                Process customer return against a real completed invoice
              </small>
            </div>
            <button
              type="button"
              className="close bg-danger text-white fs-16 btn-close"
              aria-label="Close"
              disabled={submitting}
              onClick={onClose}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="modal-body">
              {error && (
                <div className="alert alert-danger py-2 mb-3 small" role="alert">
                  {error}
                </div>
              )}

              {/* Step 1: Find & Select Original Completed Sale */}
              <div className="row g-3 mb-3">
                <div className="col-md-5">
                  <label className="form-label fw-semibold">
                    Search Completed Invoice
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Type invoice #, customer name, or phone..."
                    value={saleSearch}
                    onChange={(e) => setSaleSearch(e.target.value)}
                    disabled={loadingInit || submitting}
                  />
                </div>
                <div className="col-md-7">
                  <label className="form-label fw-semibold">
                    Select Original Sale <span className="text-danger">*</span>
                  </label>
                  <select
                    className="form-select"
                    value={selectedSaleId}
                    onChange={(e) => handleSelectSale(e.target.value)}
                    disabled={loadingInit || submitting}
                  >
                    <option value="">
                      {loadingInit
                        ? "Loading completed invoices..."
                        : `-- Choose Original Invoice (${filteredSales.length} available) --`}
                    </option>
                    {filteredSales.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.invoiceNumber} — {s.customer?.name || "Walk-in Customer"} —{" "}
                        {formatPkr(s.totalAmount)} (
                        {new Date(s.createdAt).toLocaleDateString("en-PK")})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {loadingSaleDetails && (
                <div className="text-center py-4">
                  <div className="spinner-border spinner-border-sm text-primary me-2" />
                  <span className="text-muted">Loading invoice items and prior returns...</span>
                </div>
              )}

              {selectedSale && !loadingSaleDetails && (
                <>
                  {/* Original Sale Details Card */}
                  <div className="card bg-light border mb-3">
                    <div className="card-body py-2 px-3">
                      <div className="row g-2 align-items-center small">
                        <div className="col-md-3">
                          <span className="text-muted d-block">Original Invoice</span>
                          <strong>{selectedSale.invoiceNumber}</strong>{" "}
                          <span className="badge bg-info-subtle text-info ms-1">
                            {selectedSale.channel || "POS"}
                          </span>
                        </div>
                        <div className="col-md-3">
                          <span className="text-muted d-block">Customer</span>
                          <strong>{selectedSale.customer?.name || "Walk-in Customer"}</strong>
                          {selectedSale.customer?.phone && (
                            <span className="text-muted ms-1">
                              ({selectedSale.customer.phone})
                            </span>
                          )}
                        </div>
                        <div className="col-md-3">
                          <span className="text-muted d-block">Sale Date</span>
                          <strong>
                            {new Date(selectedSale.createdAt).toLocaleString("en-PK")}
                          </strong>
                        </div>
                        <div className="col-md-3 text-md-end">
                          <span className="text-muted d-block">Remaining Refundable</span>
                          <strong className="text-primary">
                            {formatPkr(saleFinancials.remainingRefundable)}
                          </strong>
                          {saleFinancials.alreadyRefunded > 0 && (
                            <span className="d-block text-muted">
                              Prev. Refunded: {formatPkr(saleFinancials.alreadyRefunded)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Step 2: Select Return Items */}
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="mb-0 fw-semibold">Invoice Items &amp; Return Quantities</h6>
                    <button
                      type="button"
                      className="btn btn-outline-primary btn-sm"
                      onClick={handleReturnFullInvoice}
                      disabled={
                        submitting ||
                        computedLines.every((l) => l.remainingQty <= 0)
                      }
                    >
                      Return All Remaining
                    </button>
                  </div>

                  <div className="table-responsive border rounded mb-3">
                    <table className="table table-sm align-middle mb-0">
                      <thead className="table-light">
                        <tr>
                          <th>Product / Variant</th>
                          <th className="text-end">Sold</th>
                          <th className="text-end">Returned</th>
                          <th className="text-end">Remaining</th>
                          <th className="text-end">Net Unit Rate</th>
                          <th style={{ width: 110 }}>Return Qty</th>
                          <th style={{ width: 175 }}>Condition</th>
                          <th className="text-center">Restock</th>
                          <th className="text-end">Refund (Rs)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {computedLines.map((line) => (
                          <tr
                            key={line.id}
                            className={line.remainingQty <= 0 ? "table-secondary opacity-75" : ""}
                          >
                            <td>
                              <div className="fw-semibold">
                                {line.product?.name || "Product"}
                              </div>
                              <div className="small text-muted">
                                {line.variantLabel ? (
                                  <span className="me-2">{line.variantLabel}</span>
                                ) : null}
                                {line.product?.sku && <span>SKU: {line.product.sku}</span>}
                                {(line.lineDiscount > 0 || line.lineTax > 0) && (
                                  <span className="d-block">
                                    Line Disc: {formatPkr(line.lineDiscount)} | Tax:{" "}
                                    {formatPkr(line.lineTax)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="text-end">{line.origQty}</td>
                            <td className="text-end text-muted">{line.alreadyReturned}</td>
                            <td className="text-end fw-semibold">{line.remainingQty}</td>
                            <td className="text-end">{formatPkr(line.unitRefundRate)}</td>
                            <td>
                              <input
                                type="number"
                                className="form-control form-control-sm text-end"
                                min={0}
                                max={line.remainingQty}
                                step="any"
                                disabled={submitting || line.remainingQty <= 0}
                                value={line.returnQty}
                                onChange={(e) => {
                                  const raw = Number(e.target.value);
                                  const clamped = Number.isFinite(raw)
                                    ? Math.min(line.remainingQty, Math.max(0, raw))
                                    : 0;
                                  updateLineField(line.id, { qty: clamped });
                                  setCustomRefundAmount("");
                                }}
                              />
                            </td>
                            <td>
                              <select
                                className="form-select form-select-sm"
                                disabled={submitting || line.remainingQty <= 0}
                                value={line.condition}
                                onChange={(e) => {
                                  const cond = e.target.value;
                                  const opt = CONDITION_OPTIONS.find((c) => c.value === cond);
                                  updateLineField(line.id, {
                                    condition: cond,
                                    isRestocked: opt ? opt.defaultRestock : true,
                                  });
                                }}
                              >
                                {CONDITION_OPTIONS.map((c) => (
                                  <option key={c.value} value={c.value}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="text-center">
                              <input
                                type="checkbox"
                                className="form-check-input"
                                disabled={submitting || line.remainingQty <= 0}
                                checked={Boolean(line.isRestocked)}
                                onChange={(e) =>
                                  updateLineField(line.id, { isRestocked: e.target.checked })
                                }
                                title="Restock returned quantity back to inventory"
                              />
                            </td>
                            <td className="text-end fw-semibold">
                              {formatPkr(line.lineRefund)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Step 3: Return Reason, Refund Method, Warehouse, and Amount */}
                  <div className="row g-3">
                    <div className="col-md-3">
                      <label className="form-label fw-semibold">
                        Refund Method <span className="text-danger">*</span>
                      </label>
                      <select
                        className="form-select"
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value)}
                        disabled={submitting}
                      >
                        <option value="CASH">Cash (Requires Open Register)</option>
                        <option value="CARD">Card Refund</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="STORE_CREDIT">Store Credit</option>
                      </select>
                    </div>

                    <div className="col-md-3">
                      <label className="form-label fw-semibold" htmlFor="sr-restock-warehouse">
                        Restock Warehouse
                      </label>
                      <select
                        id="sr-restock-warehouse"
                        aria-label="Restock Warehouse"
                        className="form-select"
                        value={warehouseId}
                        onChange={(e) => setWarehouseId(e.target.value)}
                        disabled={submitting || (!isUnrestrictedScope && warehouses.length <= 1)}
                      >
                        {warehouses.length === 0 ? (
                          <option value="">No Authorized Restock Warehouse</option>
                        ) : (
                          warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} {w.code ? `(${w.code})` : ""}
                            </option>
                          ))
                        )}
                      </select>
                      {warehouseScopeError && (
                        <div className="text-danger small mt-1">{warehouseScopeError}</div>
                      )}
                    </div>

                    <div className="col-md-3">
                      <label className="form-label fw-semibold">Return Reason</label>
                      <select
                        className="form-select"
                        value={reasonCategory}
                        onChange={(e) => setReasonCategory(e.target.value)}
                        disabled={submitting}
                      >
                        {RETURN_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-md-3">
                      <label className="form-label fw-semibold">
                        Refund Amount (PKR) <span className="text-danger">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={calculatedRefundTotal}
                        className="form-control fw-bold"
                        value={
                          customRefundAmount === ""
                            ? calculatedRefundTotal
                            : customRefundAmount
                        }
                        onChange={(e) => setCustomRefundAmount(e.target.value)}
                        disabled={submitting || selectedItemsCount === 0}
                      />
                      <small className="text-muted">
                        Calculated max: {formatPkr(calculatedRefundTotal)}
                      </small>
                    </div>

                    <div className="col-12">
                      <label className="form-label fw-semibold">Optional Notes</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Additional inspection remarks or exchange context..."
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        disabled={submitting}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="modal-footer border-top">
              <div className="me-auto small text-muted">
                {selectedSale && selectedItemsCount > 0 && (
                  <span>
                    Returning <strong>{selectedItemsCount}</strong> line item(s) — Refund:{" "}
                    <strong className="text-dark">
                      {formatPkr(effectiveRefundAmount)}
                    </strong>{" "}
                    via <strong>{refundMethod}</strong>
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={submitting}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || !selectedSale || selectedItemsCount === 0}
              >
                {submitting ? "Processing Return..." : "Confirm Sales Return"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default AddSalesReturns;
