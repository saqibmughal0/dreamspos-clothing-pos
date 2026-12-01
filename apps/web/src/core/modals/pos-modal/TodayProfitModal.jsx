import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "../../apiClient";
import { usePosStore } from "../../posStore";
import { extractApiError, formatCurrency } from "../../utils/businessSettings";

const TodayProfitModal = () => {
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
      const res = await apiClient.get("/pos/today-profit-summary");
      if (res.data?.success && res.data?.data) {
        setData(res.data.data);
      } else {
        setData(null);
        setError("Unable to load today's profit summary.");
      }
    } catch (err) {
      setData(null);
      setError(extractApiError(err, "Failed to load today's profit summary."));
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

  const formatMetric = (value, isSupported = true, missingLabel = "Not Available") => {
    if (!isSupported || value === null || value === undefined) {
      return <span className="text-muted">{missingLabel}</span>;
    }
    const num = Number(value);
    return formatCurrency(num, currency, {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  };

  const formatCardAmount = (value, missingLabel = "Incomplete") => {
    if (value === null || value === undefined) return missingLabel;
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
      id="today-profit"
      tabIndex={-1}
      aria-hidden="true"
    >
      <div className="modal-dialog modal-md modal-dialog-centered" role="document">
        <div className="modal-content">
          <div className="modal-header">
            <div>
              <h5 className="modal-title mb-0">Today&apos;s Profit</h5>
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
                <span className="text-muted">Loading today&apos;s profit summary...</span>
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
                {data.profitLimitationWarning && (
                  <div className="alert alert-warning py-2 px-3 mb-3 fs-13">
                    <strong>Cost Data Required:</strong> {data.profitLimitationWarning}
                  </div>
                )}

                {!data.hasTransactions && (
                  <div className="alert alert-light border text-muted py-2 px-3 mb-3 fs-13">
                    No sales, returns, expenses, or stock adjustments recorded yet for today.
                  </div>
                )}

                <div className="row justify-content-center g-3 mb-3">
                  <div className="col-lg-4 col-md-6 d-flex">
                    <div className="border border-success bg-success-transparent br-8 p-3 flex-fill">
                      <p className="fs-16 text-gray-9 mb-1">Total Sale</p>
                      <h3 className="text-success fs-18 mb-0">
                        {formatCardAmount(m.totalSales)}
                      </h3>
                    </div>
                  </div>
                  <div className="col-lg-4 col-md-6 d-flex">
                    <div className="border border-danger bg-danger-transparent br-8 p-3 flex-fill">
                      <p className="fs-16 text-gray-9 mb-1">Expense</p>
                      <h3 className="text-danger fs-18 mb-0">
                        {formatCardAmount(m.operatingExpenses)}
                      </h3>
                    </div>
                  </div>
                  <div className="col-lg-4 col-md-6 d-flex">
                    <div className="border border-info bg-info-transparent br-8 p-3 flex-fill">
                      <p className="fs-16 text-gray-9 mb-1">Total Profit</p>
                      <h3 className="text-info fs-18 mb-0">
                        {formatCardAmount(m.netProfit, "Missing Cost")}
                      </h3>
                    </div>
                  </div>
                </div>

                <div className="table-responsive">
                  <table className="table table-striped border mb-2">
                    <tbody>
                      <tr>
                        <td>Total Sales</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.totalSales)}
                        </td>
                      </tr>
                      <tr>
                        <td>Product Revenue (Net of Discounts &amp; Returns)</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.productRevenue)}
                        </td>
                      </tr>
                      <tr>
                        <td>Cost of Goods Sold (COGS)</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.costOfGoodsSold, true, "Missing Cost")}
                        </td>
                      </tr>
                      <tr>
                        <td>Gross Profit</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.grossProfit, true, "Missing Cost")}
                        </td>
                      </tr>
                      <tr>
                        <td>Operating Expenses</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.operatingExpenses)}
                        </td>
                      </tr>
                      <tr>
                        <td>Sales Returns</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.salesReturns)}
                        </td>
                      </tr>
                      <tr>
                        <td>Discounts</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.discounts)}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Stock Adjustment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.stockAdjustments)}
                        </td>
                      </tr>
                      <tr>
                        <td>Total Purchase Shipping Cost</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(
                            m.purchaseShippingCost,
                            data?.supported?.purchaseShippingCost
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td>Deposit Payment</td>
                        <td className="text-gray-9 fw-medium text-end">
                          {formatMetric(m.depositPayments, data?.supported?.depositPayments)}
                        </td>
                      </tr>
                      <tr>
                        <td>
                          Closing Stock Value
                          <div className="text-muted" style={{ fontSize: "11px" }}>
                            Inventory asset valuation (excluded from profit)
                          </div>
                        </td>
                        <td className="text-gray-9 fw-medium text-end align-middle">
                          {formatMetric(m.closingStockValue)}
                        </td>
                      </tr>
                      <tr>
                        <td>Net Profit</td>
                        <td className="text-gray-9 fw-bold text-end">
                          {formatMetric(m.netProfit, true, "Missing Cost")}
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

export default TodayProfitModal;
