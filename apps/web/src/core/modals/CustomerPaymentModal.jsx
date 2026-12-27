import React, { useState, useEffect, useRef } from "react";
import { apiClient } from "../apiClient";
import CustomerPaymentReceiptModal, { downloadPaymentReceiptPdf } from "./CustomerPaymentReceiptModal";

const PAYMENT_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK_TRANSFER", label: "Bank Transfer" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "CARD", label: "Card" },
  { value: "JAZZCASH", label: "JazzCash" },
  { value: "EASYPAISA", label: "Easypaisa" },
  { value: "OTHER", label: "Other" },
];

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const exportPaymentReceiptPdf = async (payment, businessSettings = null, fallbackCustomer = null) => {
  if (!payment) return;
  await downloadPaymentReceiptPdf(payment, businessSettings, fallbackCustomer);
};

export const CustomerPaymentModal = ({ isOpen, onClose, preselectedCustomer = null, customers = [], onSuccess }) => {
  const [customerId, setCustomerId] = useState(preselectedCustomer?.id || "");
  const [customerSummary, setCustomerSummary] = useState(null);
  const [openInvoices, setOpenInvoices] = useState([]);
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [chequeNumber, setChequeNumber] = useState("");
  const [chequeStatus, setChequeStatus] = useState("CLEARED");
  const [allocationMethod, setAllocationMethod] = useState("FIFO");
  const [manualMap, setManualMap] = useState({});
  const [excessHandling, setExcessHandling] = useState("ADVANCE");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [postedReceipt, setPostedReceipt] = useState(null);
  const idempotencyKeyRef = useRef("");

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    setPostedReceipt(null);
    setAmount("");
    setPaymentMethod("CASH");
    setReferenceNumber("");
    setChequeNumber("");
    setChequeStatus("CLEARED");
    setAllocationMethod("FIFO");
    setManualMap({});
    setExcessHandling("ADVANCE");
    setNotes("");
    setPaymentDate(new Date().toISOString().slice(0, 10));
    idempotencyKeyRef.current = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setCustomerId(preselectedCustomer?.id || "");
  }, [isOpen, preselectedCustomer]);

  useEffect(() => {
    if (!isOpen || !customerId) {
      setCustomerSummary(null);
      setOpenInvoices([]);
      return;
    }
    Promise.all([
      apiClient.get(`/customer-credit/customers/${customerId}/summary`),
      apiClient.get(`/customer-credit/customers/${customerId}/outstanding-invoices`),
    ])
      .then(([sumRes, invRes]) => {
        if (sumRes.data?.success) setCustomerSummary(sumRes.data.data);
        if (invRes.data?.success) setOpenInvoices(invRes.data.data || []);
      })
      .catch(() => {});
  }, [isOpen, customerId]);

  if (!isOpen) return null;

  const currentOutstanding = Number(customerSummary?.summary?.totalOutstanding || 0);
  const numericAmount = Number(amount || 0);
  const manualSum = Object.values(manualMap).reduce((s, v) => s + (Number(v) || 0), 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");

    if (!customerId) {
      setError("Please select a customer.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Please enter a valid payment amount greater than zero.");
      return;
    }

    let allocations;
    if (allocationMethod === "MANUAL") {
      allocations = Object.entries(manualMap)
        .filter(([, val]) => Number(val) > 0)
        .map(([saleId, val]) => ({ saleId, amount: Number(val) }));
      if (allocations.length === 0) {
        setError("Enter at least one invoice allocation amount in Manual mode.");
        return;
      }
      if (manualSum > numericAmount + 0.001) {
        setError(`Total manual allocations (${fmtRs(manualSum)}) exceed payment amount (${fmtRs(numericAmount)}).`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await apiClient.post("/customer-credit/payments", {
        customerId,
        amount: numericAmount,
        paymentMethod,
        allocationMethod,
        allocations,
        excessHandling,
        paymentDate,
        referenceNumber: referenceNumber.trim() || undefined,
        chequeNumber: paymentMethod === "CHEQUE" ? chequeNumber.trim() || undefined : undefined,
        chequeStatus: paymentMethod === "CHEQUE" ? chequeStatus : undefined,
        notes: notes.trim() || undefined,
        idempotencyKey: idempotencyKeyRef.current,
      });
      if (res.data?.success) {
        setPostedReceipt(res.data.data);
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        if (onSuccess) onSuccess(res.data.data);
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to record customer payment.");
    } finally {
      setSubmitting(false);
    }
  };

  if (postedReceipt) {
    return (
      <CustomerPaymentReceiptModal
        payment={postedReceipt}
        fallbackCustomer={customerSummary?.customer || preselectedCustomer}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }} tabIndex={-1}>
      <div className="modal-dialog modal-dialog-centered modal-lg" style={{ maxHeight: "90dvh" }}>
        <div className="modal-content d-flex flex-column" style={{ maxHeight: "90dvh" }}>
          <div className="modal-header border-bottom py-3 flex-shrink-0">
            <h5 className="modal-title fw-bold">
              <i className="ti ti-cash me-2 text-primary" />
              Receive Customer Payment
            </h5>
            <button type="button" className="btn-close" onClick={onClose} />
          </div>

          <div className="modal-body overflow-y-auto p-4">
              <form id="receive-payment-form" onSubmit={handleSubmit}>
                {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

                <div className="row g-3">
                  <div className="col-md-6">
                    <label className="form-label fw-semibold">Customer *</label>
                    <select
                      className="form-select"
                      value={customerId}
                      disabled={Boolean(preselectedCustomer)}
                      onChange={(e) => setCustomerId(e.target.value)}
                      required
                    >
                      <option value="">Select Customer...</option>
                      {preselectedCustomer && (
                        <option value={preselectedCustomer.id}>{preselectedCustomer.name}</option>
                      )}
                      {customers
                        .filter((c) => c.id !== preselectedCustomer?.id)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.phone ? `(${c.phone})` : ""}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="col-md-6">
                    <label className="form-label fw-semibold">Current Outstanding Balance</label>
                    <div className="form-control bg-light fw-bold text-danger">
                      {fmtRs(currentOutstanding)}
                      {Number(customerSummary?.summary?.availableAdvance || 0) > 0 && (
                        <span className="ms-2 text-success small">
                          (Advance: {fmtRs(customerSummary.summary.availableAdvance)})
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="col-md-4">
                    <label className="form-label fw-semibold">Payment Amount (Rs) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="form-control"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="0.00"
                      required
                    />
                  </div>

                  <div className="col-md-4">
                    <label className="form-label fw-semibold">Payment Date *</label>
                    <input
                      type="date"
                      className="form-control"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      required
                    />
                  </div>

                  <div className="col-md-4">
                    <label className="form-label fw-semibold">Payment Method *</label>
                    <select
                      className="form-select"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {paymentMethod === "CHEQUE" && (
                    <>
                      <div className="col-md-6">
                        <label className="form-label fw-semibold">Cheque Number</label>
                        <input
                          type="text"
                          className="form-control"
                          value={chequeNumber}
                          onChange={(e) => setChequeNumber(e.target.value)}
                          placeholder="e.g. CHQ-445210"
                        />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label fw-semibold">Cheque Status</label>
                        <select
                          className="form-select"
                          value={chequeStatus}
                          onChange={(e) => setChequeStatus(e.target.value)}
                        >
                          <option value="CLEARED">Cleared (Settle Immediately)</option>
                          <option value="PENDING">Pending Clearance (Hold Balance)</option>
                        </select>
                      </div>
                    </>
                  )}

                  <div className="col-md-6">
                    <label className="form-label fw-semibold">Reference / Bank Slip #</label>
                    <input
                      type="text"
                      className="form-control"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="Optional transaction reference"
                    />
                  </div>

                  <div className="col-md-3">
                    <label className="form-label fw-semibold">Allocation Method</label>
                    <select
                      className="form-select"
                      value={allocationMethod}
                      onChange={(e) => setAllocationMethod(e.target.value)}
                    >
                      <option value="FIFO">Automatic FIFO (Oldest First)</option>
                      <option value="MANUAL">Manual Invoice Allocation</option>
                    </select>
                  </div>

                  <div className="col-md-3">
                    <label className="form-label fw-semibold">Overpayment Handling</label>
                    <select
                      className="form-select"
                      value={excessHandling}
                      onChange={(e) => setExcessHandling(e.target.value)}
                    >
                      <option value="ADVANCE">Save Excess as Advance</option>
                      <option value="REJECT">Reject Overpayment</option>
                    </select>
                  </div>

                  {allocationMethod === "MANUAL" && (
                    <div className="col-12">
                      <label className="form-label fw-semibold">
                        Select Invoices to Allocate (Allocated: {fmtRs(manualSum)} / {fmtRs(numericAmount)})
                      </label>
                      {openInvoices.length === 0 ? (
                        <div className="alert alert-info py-2 fs-12 mb-0">No unpaid invoices found for this customer.</div>
                      ) : (
                        <div className="table-responsive border rounded">
                          <table className="table table-sm mb-0">
                            <thead className="table-light">
                              <tr>
                                <th>Invoice #</th>
                                <th>Date</th>
                                <th className="text-end">Due Amount</th>
                                <th style={{ width: "160px" }}>Allocate (Rs)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {openInvoices.map((inv) => (
                                <tr key={inv.id}>
                                  <td className="fw-semibold">{inv.invoiceNumber}</td>
                                  <td>{new Date(inv.createdAt).toLocaleDateString()}</td>
                                  <td className="text-end text-danger fw-semibold">{fmtRs(inv.dueAmount)}</td>
                                  <td>
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      max={inv.dueAmount}
                                      className="form-control form-control-sm"
                                      value={manualMap[inv.id] ?? ""}
                                      onChange={(e) =>
                                        setManualMap((prev) => ({ ...prev, [inv.id]: e.target.value }))
                                      }
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="col-12">
                    <label className="form-label fw-semibold">Notes / Remarks</label>
                    <textarea
                      className="form-control"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional payment remarks"
                    />
                  </div>
                </div>
              </form>
          </div>

          <div className="modal-footer border-top py-2 flex-shrink-0">
              <>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={submitting}>
                  Cancel
                </button>
                <button
                  type="submit"
                  form="receive-payment-form"
                  className="btn btn-primary btn-sm px-4 fw-bold"
                  disabled={submitting}
                >
                  {submitting ? "Posting Payment..." : "Save Payment & Generate Receipt"}
                </button>
              </>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CustomerPaymentModal;
