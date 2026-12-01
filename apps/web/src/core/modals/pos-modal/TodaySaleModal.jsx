import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../apiClient";
import { usePosStore } from "../../posStore";
import { extractApiError, formatCurrency } from "../../utils/businessSettings";

const TodaySaleModal = () => {
  const modalRef = useRef(null);
  const lastCompletedSale = usePosStore((state) => state.lastCompletedSale);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/pos/today-sales-summary");
      if (res.data?.success && res.data?.data) {
        setData(res.data.data);
      } else {
        setData(null);
        setError("Unable to load today's sales summary.");
      }
    } catch (err) {
      setData(null);
      setError(extractApiError(err, "Failed to load today's sales summary."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return undefined;

    const handleShow = () => {
      setIsOpen(true);
      fetchSummary();
    };
    const handleHidden = () => {
      setIsOpen(false);
    };

    el.addEventListener("show.bs.modal", handleShow);
    el.addEventListener("hidden.bs.modal", handleHidden);

    return () => {
      el.removeEventListener("show.bs.modal", handleShow);
      el.removeEventListener("hidden.bs.modal", handleHidden);
    };
  }, [fetchSummary]);

  useEffect(() => {
    if (isOpen && lastCompletedSale) {
      fetchSummary();
    }
  }, [isOpen, lastCompletedSale, fetchSummary]);

  useEffect(() => {
    const handleFinancialUpdate = () => {
      if (isOpen) fetchSummary();
    };
    window.addEventListener("pos:financial-updated", handleFinancialUpdate);
    return () => {
      window.removeEventListener("pos:financial-updated", handleFinancialUpdate);
    };
  }, [isOpen, fetchSummary]);

  const currency = data?.currency || { code: "PKR", symbol: "Rs", position: "PREFIX" };
  const m = data?.metrics;

  const formatMetric = (value, isSupported = true) => {
    if (!isSupported || value === null || value === undefined) {
      return <span className="text-muted">Not Available</span>;
    }
    const num = Number(value);
    return formatCurrency(num, currency, {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  };

  return (
    <div
      ref={modalRef}
      className="modal fade pos-modal"
      id="today-sale"
      tabIndex={-1}
      aria-hidden="true"
    >
      <div className="modal-dialog modal-md modal-dialog-centered" role="document">
        <div className="modal-content">
          <div className="modal-header">
            <div>
              <h5 className="modal-title mb-0">Today&apos;s Sale</h5>
              {data?.businessDate && (
                <small className="text-muted">
                  {data.businessDate} ({data.timezone || "Asia/Karachi"})
                </small>
              )}
            </div>
            <button
              type="button"
              className="close"
              data-bs-dismiss="modal"
              aria-label="Close"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="modal-body">
            {loading && (
              <div className="text-center py-4">
                <div className="spinner-border text-primary spinner-border-sm me-2" role="status" />
                <span className="text-muted">Loading today&apos;s sales summary...</span>
              </div>
            )}

            {!loading && error && (
              <div className="alert alert-danger mb-0 d-flex align-items-center justify-content-between gap-2">
                <span>{error}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger"
                  onClick={fetchSummary}
                >
                  Retry
                </button>
              </div>
            )}

            {!loading && !error && m && (
              <>
                {!data.hasTransactions && (
                  <div className="alert alert-light border text-muted py-2 px-3 mb-3 fs-13">
                    No sales, returns, or expenses recorded yet for today.
                  </div>
                )}
                <div className="table-responsive">
                  <table className="table table-striped border mb-2">
                    <tbody>
                      <tr>
                        <td>Total Sale Amount</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.totalSaleAmount)}
                        </td>
                      </tr>
                      <tr>
                        <td>Cash Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.cashPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Card Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.cardPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Bank Transfer</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.bankTransferPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Cheque Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.chequePayments, data?.supported?.chequePayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Deposit Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.depositPayments, data?.supported?.depositPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Points Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.pointsPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Gift Card Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.giftCardPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Scan &amp; Pay</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.scanAndPayPayments, data?.supported?.scanAndPayPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Pay Later (Due Balance)</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.payLaterAmount)}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Payment Received</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.totalPaymentsReceived)}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Sale Return &amp; Refunds</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.totalSalesReturns)}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Expense</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.totalExpenses)}
                        </td>
                      </tr>
                      <tr>
                        <td className="text-gray-9 fw-bold bg-secondary-transparent">
                          Total Cash
                          <div className="fw-normal text-muted" style={{ fontSize: "11px" }}>
                            Net daily cash movement (excludes opening float)
                          </div>
                        </td>
                        <td className="text-gray-9 fw-bold text-end bg-secondary-transparent align-middle">
                          {formatMetric(m.totalCash)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
          <div className="modal-footer d-flex justify-content-end gap-2 flex-wrap">
            <button
              type="button"
              className="btn btn-md btn-outline-secondary"
              onClick={fetchSummary}
              disabled={loading}
            >
              <i className="ti ti-refresh me-1" />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-md btn-primary"
              data-bs-dismiss="modal"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TodaySaleModal;
