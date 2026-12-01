import React, { useState, useEffect } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { all_routes } from "../../Router/all_routes";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../core/apiClient";
import { extractApiError, formatCurrency } from "../../core/utils/businessSettings";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { exportSingleInvoicePdf } from "../../core/utils/productExport";
import {
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  safeTrim,
} from "../../core/utils/receiptHelpers";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";

const Invoicedetails = () => {
  const route = all_routes;
  const [searchParams] = useSearchParams();
  const saleId = searchParams.get("id");

  const [settings, setSettings] = useState(null);
  const [sale, setSale] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showThermal, setShowThermal] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError("");

    Promise.all([
      apiClient.get("/settings").catch(() => ({ data: null })),
      saleId
        ? apiClient.get(`/sales/${encodeURIComponent(saleId)}`)
        : apiClient.get("/sales", { params: { limit: 1 } }),
    ])
      .then(([settingsRes, salesRes]) => {
        if (!mounted) return;
        if (settingsRes?.data?.success && settingsRes.data.data) {
          setSettings(settingsRes.data.data);
        }
        if (salesRes?.data?.success && salesRes.data.data) {
          const payload = salesRes.data.data;
          if (saleId) {
            setSale(payload);
          } else if (Array.isArray(payload) && payload.length > 0) {
            setSale(payload[0]);
          } else if (Array.isArray(payload.items) && payload.items.length > 0) {
            setSale(payload.items[0]);
          } else {
            setSale(null);
          }
        } else {
          setSale(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(extractApiError(err, "Failed to load invoice details."));
          setSale(null);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [saleId]);

  const fmt = (val) => formatCurrency(val, settings?.currency);
  const showCompanyDetails = settings?.invoice?.showCompanyDetails ?? true;
  const rawTitle = safeTrim(settings?.shopName || settings?.brandName);
  const displayTitle =
    rawTitle && !/dreams\s*apparel/i.test(rawTitle) ? rawTitle.toUpperCase() : "MR. BILAL";
  const logoSrc = settings?.logo ? resolveMediaUrl(settings.logo) : "/assets/img/logo.png";

  const dueDays = Number(settings?.invoice?.dueDays ?? 0);
  const createdDate = sale?.createdAt ? new Date(sale.createdAt) : null;
  const dueDate = createdDate
    ? new Date(createdDate.getTime() + dueDays * 24 * 60 * 60 * 1000)
    : null;

  const customer = getCustomerDetails(sale);
  const cashierName = getCashierName(sale);
  const items = normalizeReceiptItems(sale?.items);
  const payments = Array.isArray(sale?.payments) ? sale.payments : [];
  const totals = normalizeReceiptTotals(sale, payments);
  const lifecycleStatus = String(sale?.status || "COMPLETED").toUpperCase();

  return (
    <div>
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #invoice-details-printable,
          #invoice-details-printable * {
            visibility: visible !important;
          }
          #invoice-details-printable {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 12mm !important;
            border: none !important;
            box-shadow: none !important;
            background: #fff !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header no-print">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4 className="fw-bold">Invoice Details</h4>
                <h6>Saved transaction invoice preview &amp; print</h6>
              </div>
            </div>
            <div className="page-btn d-flex gap-2 flex-wrap">
              {sale && (
                <>
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={() => setShowThermal(true)}
                  >
                    <i className="ti ti-receipt me-1" />
                    58mm / 80mm Receipt
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => exportSingleInvoicePdf(sale, settings)}
                  >
                    <i className="ti ti-download me-1" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => window.print()}
                  >
                    <i className="ti ti-printer me-1" />
                    Print Invoice
                  </button>
                </>
              )}
              <Link to={route.invoice} className="btn btn-primary">
                <i className="ti ti-arrow-left me-1" />
                Back to Invoices
              </Link>
            </div>
          </div>

          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}

          {loading ? (
            <div className="card">
              <div className="card-body text-center py-5">
                <div className="spinner-border text-primary" role="status" />
                <p className="mt-2 text-muted mb-0">Loading invoice...</p>
              </div>
            </div>
          ) : !sale ? (
            <div className="card">
              <div className="card-body text-center py-5">
                <i className="ti ti-file-invoice fs-36 text-muted mb-2 d-block" />
                <h5 className="mb-1">No Invoice Selected</h5>
                <p className="text-muted mb-3">
                  Select any saved invoice from the Invoices list to inspect, print, or download it.
                </p>
                <Link to={route.invoice} className="btn btn-primary btn-sm">
                  View Invoices List
                </Link>
              </div>
            </div>
          ) : (
            <div className="card" id="invoice-details-printable">
              <div className="card-body">
                <div className="row justify-content-between align-items-center border-bottom mb-3 pb-3">
                  <div className="col-md-6">
                    {showCompanyDetails && (
                      <div>
                        <div className="mb-2">
                          <img
                            src={logoSrc}
                            alt="MR. BILAL Logo"
                            style={{ maxHeight: "54px", objectFit: "contain" }}
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        </div>
                        <h4 className="fw-bold mb-1">{displayTitle}</h4>
                        {settings?.address && <p className="mb-1">{settings.address}</p>}
                        {settings?.phone && <p className="mb-1">Phone: {settings.phone}</p>}
                        {settings?.email && <p className="mb-1">Email: {settings.email}</p>}
                        {settings?.taxNumber && <p className="mb-0">Tax / NTN: {settings.taxNumber}</p>}
                      </div>
                    )}
                  </div>
                  <div className="col-md-6">
                    <div className="text-md-end mb-2">
                      <h5 className="text-gray mb-1">
                        Invoice No{" "}
                        <span className="text-primary fw-bold">
                          {sale.invoiceNumber}
                        </span>
                      </h5>
                      {createdDate && (
                        <p className="mb-1 fw-medium">
                          Invoice Date:{" "}
                          <span className="text-dark">
                            {createdDate.toLocaleDateString("en-PK")}
                          </span>
                        </p>
                      )}
                      {dueDate && (
                        <p className="mb-1 fw-medium">
                          Due Date:{" "}
                          <span className="text-dark">{dueDate.toLocaleDateString("en-PK")}</span>
                        </p>
                      )}
                      <div className="d-inline-flex gap-2 mt-1">
                        <span
                          className={`badge ${
                            totals.paymentStatusLabel === "Paid"
                              ? "bg-success"
                              : totals.paymentStatusLabel === "Partial"
                                ? "bg-warning text-dark"
                                : "bg-danger"
                          }`}
                        >
                          {totals.paymentStatusLabel}
                        </span>
                        <span
                          className={`badge ${
                            lifecycleStatus === "VOIDED" || lifecycleStatus === "CANCELLED"
                              ? "bg-secondary"
                              : "bg-primary"
                          }`}
                        >
                          {lifecycleStatus}
                        </span>
                        {sale.channel && (
                          <span className="badge bg-light text-dark border">{sale.channel}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {settings?.invoice?.headerTerms && (
                  <div className="alert alert-light border py-2 mb-3">
                    {settings.invoice.headerTerms}
                  </div>
                )}

                <div className="row border-bottom mb-3 pb-3">
                  <div className="col-md-6">
                    <p className="text-dark mb-1 fw-semibold">Billed To</p>
                    <h5 className="mb-1">{customer.name}</h5>
                    {customer.phone && <p className="mb-1">Phone: {customer.phone}</p>}
                    {customer.address && <p className="mb-1">Address: {customer.address}</p>}
                    {sale.customer?.email && <p className="mb-0">Email: {sale.customer.email}</p>}
                  </div>
                  <div className="col-md-6 text-md-end">
                    {cashierName && (
                      <p className="mb-1">
                        <strong>Biller / Cashier:</strong> {cashierName}
                      </p>
                    )}
                    {sale.store?.name && (
                      <p className="mb-1">
                        <strong>Store:</strong> {sale.store.name}
                      </p>
                    )}
                    {sale.notes && (
                      <p className="mb-0 text-muted small">
                        <strong>Notes:</strong> {sale.notes}
                      </p>
                    )}
                  </div>
                </div>

                <div className="table-responsive mb-3">
                  <table className="table">
                    <thead className="thead-light">
                      <tr>
                        <th>Item</th>
                        <th className="text-end">Qty</th>
                        <th className="text-end">Unit Price</th>
                        <th className="text-end">Discount</th>
                        <th className="text-end">Tax</th>
                        <th className="text-end">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center text-muted py-3">
                            No line items available for this invoice.
                          </td>
                        </tr>
                      ) : (
                        sale.items.map((item, idx) => (
                          <tr key={item.id || idx}>
                            <td>
                              <h6 className="mb-0">
                                {item.product?.name || item.name || "Item"}
                              </h6>
                              {(item.color || item.size) && (
                                <small className="text-muted">
                                  {item.color || ""} {item.size ? `[${item.size}]` : ""}
                                </small>
                              )}
                            </td>
                            <td className="text-end">{Number(item.quantity || 0)}</td>
                            <td className="text-end">{fmt(item.unitPrice)}</td>
                            <td className="text-end">{fmt(item.discountAmount || 0)}</td>
                            <td className="text-end">{fmt(item.taxAmount || 0)}</td>
                            <td className="text-end fw-medium">
                              {fmt(item.totalPrice ?? item.subtotal ?? 0)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="row border-bottom mb-3 pb-3">
                  <div className="col-md-6">
                    <p className="text-dark mb-1 fw-semibold">Recorded Payments</p>
                    {payments.length === 0 ? (
                      <p className="text-muted small mb-0">No payments recorded yet.</p>
                    ) : (
                      <ul className="list-unstyled small mb-0">
                        {payments.map((p, idx) => (
                          <li key={p.id || idx} className="mb-1">
                            <strong>{p.method}:</strong> {fmt(p.amount)}
                            {(p.referenceNumber || p.referenceNo) && (
                              <span className="text-muted">
                                {" "}
                                ({p.referenceNumber || p.referenceNo})
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="col-md-5 ms-auto">
                    <div className="d-flex justify-content-between mb-2">
                      <span>Sub Total</span>
                      <span className="fw-medium">{fmt(totals.subtotal)}</span>
                    </div>
                    {totals.discountAmount > 0 && (
                      <div className="d-flex justify-content-between mb-2">
                        <span>Discount</span>
                        <span className="fw-medium">-{fmt(totals.discountAmount)}</span>
                      </div>
                    )}
                    {totals.taxAmount > 0 && (
                      <div className="d-flex justify-content-between mb-2">
                        <span>Tax</span>
                        <span className="fw-medium">{fmt(totals.taxAmount)}</span>
                      </div>
                    )}
                    {totals.shippingFee > 0 && (
                      <div className="d-flex justify-content-between mb-2">
                        <span>Shipping</span>
                        <span className="fw-medium">{fmt(totals.shippingFee)}</span>
                      </div>
                    )}
                    <div className="d-flex justify-content-between border-top pt-2 mb-2">
                      <h5 className="mb-0">Grand Total</h5>
                      <h5 className="mb-0">{fmt(totals.netBill)}</h5>
                    </div>
                    <div className="d-flex justify-content-between mb-1">
                      <span>Paid Amount</span>
                      <span className="fw-semibold text-success">{fmt(totals.paidAmount)}</span>
                    </div>
                    {totals.dueAmount > 0 && (
                      <div className="d-flex justify-content-between text-danger fw-bold">
                        <span>Balance Due</span>
                        <span>{fmt(totals.dueAmount)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {(settings?.invoice?.footerTerms || settings?.policies?.terms) && (
                  <div className="mb-2">
                    {settings?.invoice?.footerTerms && (
                      <div className="mb-2">
                        <h6 className="mb-1">Invoice Terms</h6>
                        <p className="mb-0 text-muted">{settings.invoice.footerTerms}</p>
                      </div>
                    )}
                    {settings?.policies?.terms && (
                      <div>
                        <h6 className="mb-1">Return &amp; Exchange Policy</h6>
                        <p className="mb-0 text-muted">{settings.policies.terms}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <CommonFooter />
      </div>

      {showThermal && sale && (
        <ThermalReceiptModal saleData={sale} onClose={() => setShowThermal(false)} />
      )}
    </div>
  );
};

export default Invoicedetails;
