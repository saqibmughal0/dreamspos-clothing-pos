import React, { useState, useEffect } from "react";
import { apiClient } from "../../apiClient";
import { formatCurrency } from "../../utils/businessSettings";

interface CashRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
  mandatoryOpen?: boolean;
  currency?: any;
  hasUnpaidCart?: boolean;
  heldOrdersCount?: number;
  onSessionChanged?: (session: any | null, notification?: string) => void;
  onReturnToDashboard?: () => void;
}

export const CashRegisterModal: React.FC<CashRegisterModalProps> = ({
  isOpen,
  onClose,
  mandatoryOpen = false,
  currency,
  hasUnpaidCart = false,
  heldOrdersCount = 0,
  onSessionChanged,
  onReturnToDashboard,
}) => {
  const [activeSession, setActiveSession] = useState<any>(null);
  const [registerContext, setRegisterContext] = useState<any>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [selectedRegisterId, setSelectedRegisterId] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  // Explicit user input (no hardcoded default opening cash)
  const [openingFloatInput, setOpeningFloatInput] = useState<string>("");
  const [closingCashInput, setClosingCashInput] = useState<string>("");
  const [closingNotes, setClosingNotes] = useState<string>("");
  const [acknowledgePendingOrders, setAcknowledgePendingOrders] = useState<boolean>(false);
  const [acknowledgeVariance, setAcknowledgeVariance] = useState<boolean>(false);

  // Cash In / Cash Out inline movement state
  const [movementType, setMovementType] = useState<"IN" | "OUT">("IN");
  const [movementAmountInput, setMovementAmountInput] = useState<string>("");
  const [recordingMovement, setRecordingMovement] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [successMsg, setSuccessMsg] = useState<string>("");

  const fmt = (val: number) => formatCurrency(val, currency);

  const fetchActiveRegister = async () => {
    try {
      setLoading(true);
      setError("");
      const [activeRes, ctxRes] = await Promise.all([
        apiClient.get("/pos/register/active"),
        apiClient.get("/pos/register/context").catch(() => ({ data: null })),
      ]);
      if (ctxRes?.data?.success && ctxRes.data.data) {
        const ctx = ctxRes.data.data;
        setRegisterContext(ctx);
        setSelectedStoreId(ctx.assignedStoreId || ctx.eligibleStores?.[0]?.id || "");
        setSelectedRegisterId(
          ctx.assignedRegisterId ||
            ctx.eligibleStores?.[0]?.registers?.[0]?.id ||
            ""
        );
      }
      if (activeRes.data?.success) {
        const session = activeRes.data.data || null;
        setActiveSession(session);
        setClosingCashInput("");
        setClosingNotes("");
        setAcknowledgePendingOrders(false);
        setAcknowledgeVariance(false);
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Failed to load active cash register status.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setError("");
      setSuccessMsg("");
      setOpeningFloatInput("");
      fetchActiveRegister();
    }
  }, [isOpen]);

  // Refresh reconciliation automatically when an expense or financial transaction changes
  useEffect(() => {
    if (!isOpen) return;
    const handleFinancialUpdated = () => {
      fetchActiveRegister();
    };
    window.addEventListener("pos:financial-updated", handleFinancialUpdated);
    return () => window.removeEventListener("pos:financial-updated", handleFinancialUpdated);
  }, [isOpen]);

  // Block Escape key dismissal while opening cash is mandatory
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (mandatoryOpen && !activeSession) {
          e.preventDefault();
          e.stopPropagation();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, mandatoryOpen, activeSession, onClose]);

  const handleOpenRegister = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError("");
    setSuccessMsg("");

    const trimmed = openingFloatInput.trim();
    if (trimmed === "") {
      setError("Please enter the opening cash float amount (enter 0 if starting with zero cash).");
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("Opening cash must be a valid non-negative number.");
      return;
    }

    try {
      setSubmitting(true);
      const payload: any = { openingFloat: parsed };
      if (registerContext?.isMultiBranch) {
        if (selectedStoreId) payload.storeId = selectedStoreId;
        if (selectedRegisterId) payload.registerId = selectedRegisterId;
      }
      const res = await apiClient.post("/pos/register/open", payload);
      if (res.data?.success && res.data.data) {
        const openedSession = res.data.data;
        setActiveSession(openedSession);
        setOpeningFloatInput("");
        if (onSessionChanged) {
          onSessionChanged(openedSession, `Cash register shift opened with ${fmt(openedSession.openingFloat)} float.`);
        }
        onClose();
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Failed to open cash register.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordCashMovement = async () => {
    if (!activeSession) return;
    setError("");
    setSuccessMsg("");
    const trimmed = movementAmountInput.trim();
    const parsed = Number(trimmed);
    if (trimmed === "" || !Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a valid positive amount for Cash In / Cash Out.");
      return;
    }

    try {
      setRecordingMovement(true);
      const res = await apiClient.post("/pos/register/cash-movement", {
        sessionId: activeSession.id,
        type: movementType,
        amount: parsed,
      });
      if (res.data?.success && res.data.data) {
        setActiveSession(res.data.data);
        setMovementAmountInput("");
        setSuccessMsg(`Cash ${movementType === "IN" ? "In" : "Out"} of ${fmt(parsed)} recorded.`);
        window.dispatchEvent(new CustomEvent("pos:financial-updated"));
        if (onSessionChanged) {
          onSessionChanged(res.data.data);
        }
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Failed to record cash movement.");
    } finally {
      setRecordingMovement(false);
    }
  };

  const handleCloseRegister = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeSession) return;
    setError("");
    setSuccessMsg("");

    if ((hasUnpaidCart || heldOrdersCount > 0) && !acknowledgePendingOrders) {
      setError("Please review the unpaid cart / held orders warning and confirm before closing the shift.");
      return;
    }

    const trimmed = closingCashInput.trim();
    if (trimmed === "") {
      setError("Please enter the actual counted closing cash amount.");
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("Actual closing cash must be a valid non-negative number.");
      return;
    }

    const computedVariance =
      Math.round((parsed - Number(activeSession.expectedCash || 0)) * 100) / 100;
    if (computedVariance !== 0) {
      if (!closingNotes.trim()) {
        setError(
          `A closing reason is required when there is a cash ${
            computedVariance > 0 ? "excess" : "shortage"
          }.`
        );
        return;
      }
      if (!acknowledgeVariance) {
        setError(
          `Please confirm the cash ${
            computedVariance > 0 ? "excess" : "shortage"
          } warning before closing the register.`
        );
        return;
      }
    }

    try {
      setSubmitting(true);
      const res = await apiClient.post("/pos/register/close", {
        sessionId: activeSession.id,
        closingCash: parsed,
        closingNotes: closingNotes.trim() || undefined,
      });
      if (res.data?.success) {
        setActiveSession(null);
        setClosingCashInput("");
        setClosingNotes("");
        setAcknowledgeVariance(false);
        if (onSessionChanged) {
          onSessionChanged(null, "Cash register shift closed and reconciled successfully.");
        }
        onClose();
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "Failed to close register.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isLockedOpening = mandatoryOpen && !activeSession;
  const parsedClosing =
    closingCashInput.trim() !== "" &&
    Number.isFinite(Number(closingCashInput)) &&
    Number(closingCashInput) >= 0
      ? Number(closingCashInput)
      : null;
  const liveDiff =
    activeSession && parsedClosing !== null
      ? Math.round((parsedClosing - Number(activeSession.expectedCash || 0)) * 100) / 100
      : null;
  const hasNonZeroVariance = liveDiff !== null && liveDiff !== 0;
  const varianceDisplayValue =
    liveDiff === null
      ? "Enter counted cash to calculate variance"
      : liveDiff === 0
        ? fmt(0)
        : liveDiff > 0
          ? `+${fmt(liveDiff)}`
          : `-${fmt(Math.abs(liveDiff))}`;
  const varianceStatusMeta =
    liveDiff === null
      ? null
      : liveDiff === 0
        ? {
            label: "Cash Matched",
            color: "#15803D",
            bg: "#DCFCE7",
            border: "#86EFAC",
            icon: "ti-circle-check",
          }
        : liveDiff > 0
          ? {
              label: "Cash Excess Detected",
              color: "#C2410C",
              bg: "#FFEDD5",
              border: "#FDBA74",
              icon: "ti-alert-triangle",
            }
          : {
              label: "Cash Shortage Detected",
              color: "#DC2626",
              bg: "#FEE2E2",
              border: "#FCA5A5",
              icon: "ti-alert-circle",
            };

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: "rgba(0,0,0,0.65)", zIndex: 1060 }}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLockedOpening) {
          onClose();
        }
      }}
    >
      <div
        className="modal-dialog modal-dialog-centered modal-dialog-scrollable"
        style={{ maxWidth: activeSession ? "600px" : "480px" }}
      >
        <div className="modal-content">
          <div className="modal-header border-bottom py-3">
            <h5 className="modal-title fs-16 fw-bold">
              <i className="feather-inbox me-2 text-primary"></i> Cash Register &amp; Shift Reconciliation
            </h5>
            {!isLockedOpening && (
              <button type="button" className="btn-close" onClick={onClose} aria-label="Close"></button>
            )}
          </div>

          <div className="modal-body p-4">
            {error && (
              <div className="alert alert-danger py-2 fs-13 mb-3">
                <i className="ti ti-alert-circle me-1" />
                {error}
              </div>
            )}
            {successMsg && (
              <div className="alert alert-success py-2 fs-13 mb-3">
                <i className="ti ti-circle-check me-1" />
                {successMsg}
              </div>
            )}

            {loading ? (
              <div className="text-center py-4">
                <div className="spinner-border text-primary" role="status"></div>
                <div className="mt-2 text-muted fs-13">Checking active register shift...</div>
              </div>
            ) : activeSession ? (
              <form onSubmit={handleCloseRegister} noValidate>
                <div className="d-flex justify-content-between align-items-center mb-3 p-3 bg-light rounded border">
                  <div>
                    <h6 className="fw-bold mb-1">
                      {activeSession.registerReference || activeSession.registerName || "Checkout Register"}
                    </h6>
                    {activeSession.storeName && (
                      <div className="fs-12 text-primary fw-semibold mb-1">
                        <i className="ti ti-map-pin me-1" />
                        {activeSession.storeName}
                      </div>
                    )}
                    <div className="fs-12 text-muted">
                      Cashier: <strong>{activeSession.cashierName}</strong>
                    </div>
                    <div className="fs-12 text-muted">
                      Opened: {new Date(activeSession.openedAt).toLocaleDateString()}{" "}
                      {new Date(activeSession.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                  <span className="badge bg-success-transparent text-success px-3 py-2 fw-bold">
                    Shift Open
                  </span>
                </div>

                {/* Cash Drawer Reconciliation Breakdown */}
                <div className="table-responsive mb-3">
                  <table className="table table-sm fs-13 mb-0">
                    <tbody>
                      <tr>
                        <td className="text-muted">Opening Cash (Float):</td>
                        <td className="text-end fw-bold">{fmt(Number(activeSession.openingFloat || 0))}</td>
                      </tr>
                      <tr>
                        <td className="text-muted">Total Cash Sales ({activeSession.salesCount || 0} Orders):</td>
                        <td className="text-end fw-bold text-success">+{fmt(Number(activeSession.cashSalesTotal || 0))}</td>
                      </tr>
                      {Number(activeSession.splitCashTotal || 0) > 0 && (
                        <tr>
                          <td className="text-muted ps-3">↳ Cash Component of Split Payments (included above):</td>
                          <td className="text-end text-muted">{fmt(Number(activeSession.splitCashTotal))}</td>
                        </tr>
                      )}
                      {Number(activeSession.cashCustomerPaymentsTotal || 0) > 0 && (
                        <tr>
                          <td className="text-muted">Cash Customer Dues Received:</td>
                          <td className="text-end fw-bold text-success">+{fmt(Number(activeSession.cashCustomerPaymentsTotal || 0))}</td>
                        </tr>
                      )}
                      <tr>
                        <td className="text-muted">Cash Refunds:</td>
                        <td className="text-end fw-bold text-danger">-{fmt(Number(activeSession.cashRefundsTotal || 0))}</td>
                      </tr>
                      <tr>
                        <td className="text-muted">Cash In:</td>
                        <td className="text-end fw-bold text-success">+{fmt(Number(activeSession.cashIn || 0))}</td>
                      </tr>
                      <tr>
                        <td className="text-muted fw-semibold">Total Cash Out:</td>
                        <td className="text-end fw-bold text-danger">
                          -{fmt(Number(activeSession.totalCashOut ?? activeSession.cashOut ?? 0))}
                        </td>
                      </tr>
                      <tr>
                        <td className="text-muted ps-3 fs-12">↳ Manual Cash Out:</td>
                        <td className="text-end text-danger fs-12">
                          -{fmt(Number(activeSession.manualCashOut ?? 0))}
                        </td>
                      </tr>
                      <tr>
                        <td className="text-muted ps-3 fs-12">↳ Cash Expenses (Automatic):</td>
                        <td className="text-end text-danger fs-12">
                          -{fmt(Number(activeSession.cashExpensesTotal ?? 0))}
                        </td>
                      </tr>
                      <tr className="table-active">
                        <td className="fw-bold">Expected Cash in Drawer:</td>
                        <td className="text-end fw-bold text-primary fs-15">
                          {fmt(Number(activeSession.expectedCash || 0))}
                        </td>
                      </tr>
                      <tr>
                        <td className="text-muted pt-2">Card Payments (Non-Drawer):</td>
                        <td className="text-end text-muted pt-2">{fmt(Number(activeSession.cardSalesTotal || 0))}</td>
                      </tr>
                      <tr>
                        <td className="text-muted">Bank Payments (Non-Drawer):</td>
                        <td className="text-end text-muted">{fmt(Number(activeSession.bankSalesTotal || 0))}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Quick Cash In / Cash Out Entry */}
                <div className="p-2 mb-3 bg-light rounded border">
                  <label className="form-label fs-12 fw-semibold mb-1">Record Cash In / Cash Out (Optional)</label>
                  <div className="input-group input-group-sm">
                    <select
                      className="form-select"
                      style={{ maxWidth: "110px" }}
                      value={movementType}
                      onChange={(e) => setMovementType(e.target.value as "IN" | "OUT")}
                    >
                      <option value="IN">Cash In</option>
                      <option value="OUT">Cash Out</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control"
                      placeholder="Amount"
                      value={movementAmountInput}
                      onChange={(e) => setMovementAmountInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-outline-primary"
                      onClick={handleRecordCashMovement}
                      disabled={recordingMovement}
                    >
                      {recordingMovement ? "..." : "Record"}
                    </button>
                  </div>
                </div>

                {/* Warning for unpaid cart / held orders */}
                {(hasUnpaidCart || heldOrdersCount > 0) && (
                  <div className="alert alert-warning py-2 fs-12 mb-3">
                    <div className="fw-bold mb-1">
                      <i className="ti ti-alert-triangle me-1" />
                      Active Unpaid Items Detected
                    </div>
                    <p className="mb-2">
                      {hasUnpaidCart ? "You currently have unpaid items in the POS cart. " : ""}
                      {heldOrdersCount > 0 ? `You have ${heldOrdersCount} held order(s). ` : ""}
                      Closing the shift will lock POS selling until a new shift is opened.
                    </p>
                    <div className="form-check mb-0">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="ack-pending-orders"
                        checked={acknowledgePendingOrders}
                        onChange={(e) => setAcknowledgePendingOrders(e.target.checked)}
                      />
                      <label className="form-check-label fw-medium" htmlFor="ack-pending-orders">
                        I confirm I want to close this register shift now.
                      </label>
                    </div>
                  </div>
                )}

                <div className="mb-3">
                  <label className="form-label fs-13 fw-semibold" htmlFor="actual-counted-closing-cash">
                    Actual Counted Closing Cash ({currency?.symbol || "Rs"}) <span className="text-danger">*</span>
                  </label>
                  <input
                    id="actual-counted-closing-cash"
                    type="number"
                    min="0"
                    step="0.01"
                    className="form-control form-control-lg"
                    placeholder="Enter counted physical cash in drawer"
                    value={closingCashInput}
                    onChange={(e) => {
                      setClosingCashInput(e.target.value);
                      setAcknowledgeVariance(false);
                      setError("");
                    }}
                    required
                  />
                </div>

                {/* Live Read-Only Cash Variance Field */}
                <div className="mb-3">
                  <div className="d-flex justify-content-between align-items-center mb-1">
                    <label className="form-label fs-13 fw-semibold mb-0" htmlFor="live-cash-variance">
                      Cash Variance
                    </label>
                    {varianceStatusMeta && (
                      <span
                        className="badge fw-semibold px-2 py-1 fs-12"
                        style={{
                          backgroundColor: varianceStatusMeta.bg,
                          color: varianceStatusMeta.color,
                          border: `1px solid ${varianceStatusMeta.border}`,
                        }}
                      >
                        <i className={`ti ${varianceStatusMeta.icon} me-1`} />
                        {varianceStatusMeta.label}
                      </span>
                    )}
                  </div>
                  <input
                    id="live-cash-variance"
                    type="text"
                    readOnly
                    className="form-control fw-bold"
                    value={varianceDisplayValue}
                    aria-label="Cash Variance"
                    style={
                      varianceStatusMeta
                        ? {
                            backgroundColor: varianceStatusMeta.bg,
                            color: varianceStatusMeta.color,
                            borderColor: varianceStatusMeta.border,
                          }
                        : { backgroundColor: "#F8FAFC", color: "#64748B" }
                    }
                  />
                </div>

                {/* Mandatory Confirmation Warning for Non-Zero Variance */}
                {hasNonZeroVariance && varianceStatusMeta && (
                  <div
                    className="rounded p-2 px-3 fs-12 mb-3"
                    role="alert"
                    style={{
                      backgroundColor: varianceStatusMeta.bg,
                      color: varianceStatusMeta.color,
                      border: `1px solid ${varianceStatusMeta.border}`,
                    }}
                  >
                    <div className="fw-bold mb-1">
                      <i className={`ti ${varianceStatusMeta.icon} me-1`} />
                      {varianceStatusMeta.label} ({liveDiff! > 0 ? `+${fmt(liveDiff!)}` : `-${fmt(Math.abs(liveDiff!))}`})
                    </div>
                    <p className="mb-2">
                      Actual counted cash does not match the expected drawer balance. Please enter a closing reason below and confirm before closing this shift.
                    </p>
                    <div className="form-check mb-0">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="ack-cash-variance"
                        checked={acknowledgeVariance}
                        onChange={(e) => {
                          setAcknowledgeVariance(e.target.checked);
                          setError("");
                        }}
                      />
                      <label className="form-check-label fw-semibold" htmlFor="ack-cash-variance">
                        I confirm this cash {liveDiff! > 0 ? "excess" : "shortage"} of {fmt(Math.abs(liveDiff!))} and want to close the register.
                      </label>
                    </div>
                  </div>
                )}

                <div className="mb-3">
                  <label className="form-label fs-13 fw-semibold" htmlFor="closing-notes-input">
                    {hasNonZeroVariance ? (
                      <>
                        Closing Reason / Notes <span className="text-danger">*</span>
                      </>
                    ) : (
                      "Closing Notes (Optional)"
                    )}
                  </label>
                  <textarea
                    id="closing-notes-input"
                    rows={2}
                    className="form-control"
                    placeholder={
                      hasNonZeroVariance
                        ? "Required: explain the reason for this cash shortage or excess"
                        : "Optional notes regarding drawer count or variance"
                    }
                    value={closingNotes}
                    onChange={(e) => {
                      setClosingNotes(e.target.value);
                      setError("");
                    }}
                    required={hasNonZeroVariance}
                  />
                </div>

                <div className="d-flex gap-2">
                  {onReturnToDashboard && (
                    <button
                      type="button"
                      className="btn btn-outline-secondary flex-fill py-2"
                      onClick={onReturnToDashboard}
                      disabled={submitting}
                    >
                      Return to Dashboard
                    </button>
                  )}
                  <button
                    type="submit"
                    className="btn btn-danger flex-fill py-2 fw-semibold"
                    disabled={submitting}
                  >
                    {submitting ? "Closing Shift..." : "Close Register & End Shift"}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleOpenRegister} noValidate>
                {registerContext?.configurationError ? (
                  <div className="alert alert-danger fs-13 mb-3">
                    <strong>Branch / Register Configuration Required:</strong>{" "}
                    {registerContext.configurationError}
                  </div>
                ) : (
                  <>
                    <div className="alert alert-light border fs-13 mb-3">
                      <strong>Shift Required:</strong> Please count and enter your actual opening cash float to unlock POS selling. Enter <strong>0</strong> if starting with zero cash.
                    </div>
                    {registerContext && !registerContext.isMultiBranch && registerContext.assignedStoreName && (
                      <div className="d-flex align-items-center justify-content-between p-2 px-3 bg-light rounded border mb-3">
                        <div>
                          <div className="fs-11 text-muted text-uppercase fw-semibold">Assigned Branch</div>
                          <div className="fs-13 fw-bold text-dark">
                            <i className="ti ti-map-pin me-1 text-primary" />
                            {registerContext.assignedStoreName}
                          </div>
                        </div>
                        <span className="badge badge-dark fs-12 fw-semibold">
                          {registerContext.assignedRegisterReference || registerContext.assignedRegisterName || "Register"}
                        </span>
                      </div>
                    )}
                    {registerContext?.isMultiBranch && (!registerContext.eligibleStores || registerContext.eligibleStores.length === 0) && (
                      <div className="alert alert-warning fs-13 mb-3">
                        <strong>Setup Required:</strong> No active stores or cash registers exist yet. Please create a store and cash register before opening a POS shift.
                      </div>
                    )}
                    {registerContext?.isMultiBranch && Array.isArray(registerContext.eligibleStores) && registerContext.eligibleStores.length > 0 && (
                      <div className="row g-2 mb-3">
                        <div className="col-6">
                          <label className="form-label fs-12 fw-semibold mb-1">Branch / Store</label>
                          <select
                            className="form-select form-select-sm"
                            value={selectedStoreId}
                            onChange={(e) => {
                              const nextStoreId = e.target.value;
                              setSelectedStoreId(nextStoreId);
                              const st = registerContext.eligibleStores.find((s: any) => s.id === nextStoreId);
                              setSelectedRegisterId(st?.registers?.[0]?.id || "");
                            }}
                          >
                            {registerContext.eligibleStores.map((st: any) => (
                              <option key={st.id} value={st.id}>
                                {st.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-6">
                          <label className="form-label fs-12 fw-semibold mb-1">Cash Register</label>
                          <select
                            className="form-select form-select-sm"
                            value={selectedRegisterId}
                            onChange={(e) => setSelectedRegisterId(e.target.value)}
                          >
                            {(
                              registerContext.eligibleStores.find((s: any) => s.id === selectedStoreId)?.registers || []
                            ).map((reg: any) => (
                              <option key={reg.id} value={reg.id}>
                                {reg.registerReference} — {reg.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                  </>
                )}
                <div className="mb-3">
                  <label className="form-label fs-13 fw-semibold">
                    Opening Cash Float ({currency?.symbol || "Rs"}) <span className="text-danger">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="form-control form-control-lg"
                    placeholder="Enter actual opening cash amount"
                    value={openingFloatInput}
                    onChange={(e) => setOpeningFloatInput(e.target.value)}
                    disabled={
                      Boolean(registerContext?.configurationError) ||
                      Boolean(registerContext?.isMultiBranch && (!registerContext.eligibleStores || registerContext.eligibleStores.length === 0))
                    }
                    autoFocus
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary w-100 py-2 fw-semibold mb-2"
                  disabled={
                    submitting ||
                    Boolean(registerContext?.configurationError) ||
                    Boolean(registerContext?.isMultiBranch && (!registerContext.eligibleStores || registerContext.eligibleStores.length === 0))
                  }
                >
                  {submitting ? "Opening Register..." : "Open Cash Drawer & Start Shift"}
                </button>
                {onReturnToDashboard && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary w-100 py-2"
                    onClick={onReturnToDashboard}
                    disabled={submitting}
                  >
                    <i className="ti ti-arrow-left me-1" />
                    Return to Dashboard
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
