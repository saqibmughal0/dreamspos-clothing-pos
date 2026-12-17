import React, { useState, useEffect, useCallback, useMemo } from "react";
import SettingsSideBar from "../settingssidebar";
import CommonFooter from "../../../core/common/footer/commonFooter";
import RefreshIcon from "../../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../../core/common/tooltip-content/collapes";
import { apiClient } from "../../../core/apiClient";
import { extractApiError } from "../../../core/utils/businessSettings";
import { getCurrentUser, isCashierUser } from "../../../core/utils/rbac";
import { resolveMediaUrl } from "../../../core/utils/mediaUrl";
import { ThermalReceiptModal } from "../../../core/modals/pos-modal/ThermalReceiptModal";

const EMPTY_FORM = {
  storeId: "",
  storeName: "",
  storeCode: "",
  storeAddress: "",
  phone: "",
  whatsapp: "",
  email: "",
  website: "",
  logo: "",
  companyDefaultLogo: "",
  receiptHeaderMessage: "",
  receiptFooterMessage: "Thank you for your purchase!",
  showInvoiceBarcode: true,
  showCashierName: true,
  showCustomerName: true,
  policyTerms: "",
  updatedAt: null,
  updatedBy: null,
};

const InvoiceSettings = () => {
  const currentUser = useMemo(() => getCurrentUser(), []);
  const isCashier = isCashierUser(currentUser);

  const [stores, setStores] = useState([]);
  const [canSelectStore, setCanSelectStore] = useState(false);
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [savedForm, setSavedForm] = useState(EMPTY_FORM);

  const [loadingStores, setLoadingStores] = useState(true);
  const [loadingStoreConfig, setLoadingStoreConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  const applyStoreConfig = useCallback((cfg) => {
    const normalized = {
      storeId: cfg.storeId || "",
      storeName: cfg.storeName || "",
      storeCode: cfg.storeCode || "",
      storeAddress: cfg.storeAddress || "",
      phone: cfg.phone || "",
      whatsapp: cfg.whatsapp || "",
      email: cfg.email || "",
      website: cfg.website || "",
      logo: cfg.logo || "",
      companyDefaultLogo: cfg.companyDefaultLogo || "",
      receiptHeaderMessage: cfg.receiptHeaderMessage || "",
      receiptFooterMessage: cfg.receiptFooterMessage || "",
      showInvoiceBarcode: Boolean(cfg.showInvoiceBarcode ?? true),
      showCashierName: Boolean(cfg.showCashierName ?? true),
      showCustomerName: Boolean(cfg.showCustomerName ?? true),
      policyTerms: cfg.policyTerms || "",
      updatedAt: cfg.updatedAt || null,
      updatedBy: cfg.updatedBy || null,
    };
    setForm(normalized);
    setSavedForm(normalized);
  }, []);

  const loadAuthorizedStores = useCallback(async (preferredStoreId = "") => {
    setLoadingStores(true);
    setError("");
    try {
      const res = await apiClient.get("/settings/invoice-stores");
      const payload = res.data?.data || {};
      const list = Array.isArray(payload.stores) ? payload.stores : [];
      setStores(list);
      setCanSelectStore(Boolean(payload.canSelectStore));

      if (list.length === 0) {
        setSelectedStoreId("");
        setForm(EMPTY_FORM);
        setSavedForm(EMPTY_FORM);
        return;
      }

      const target =
        (preferredStoreId && list.find((s) => s.storeId === preferredStoreId)) ||
        list[0];
      setSelectedStoreId(target.storeId);
      applyStoreConfig(target);
    } catch (err) {
      setError(
        extractApiError(
          err,
          "Unable to load store invoice settings. Verify your store assignment and permissions."
        )
      );
      setStores([]);
      setSelectedStoreId("");
      setForm(EMPTY_FORM);
    } finally {
      setLoadingStores(false);
    }
  }, [applyStoreConfig]);

  useEffect(() => {
    loadAuthorizedStores();
  }, [loadAuthorizedStores]);

  const handleStoreChange = async (nextStoreId) => {
    setSelectedStoreId(nextStoreId);
    setError("");
    setSuccess("");
    if (!nextStoreId) return;

    setLoadingStoreConfig(true);
    try {
      const res = await apiClient.get(`/settings/invoice-stores/${encodeURIComponent(nextStoreId)}`);
      if (res.data?.success && res.data.data) {
        applyStoreConfig(res.data.data);
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to load selected store invoice settings."));
    } finally {
      setLoadingStoreConfig(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!selectedStoreId) return;

    setError("");
    setSuccess("");

    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        storeAddress: form.storeAddress.trim(),
        phone: form.phone.trim(),
        whatsapp: form.whatsapp.trim(),
        email: form.email.trim(),
        website: form.website.trim(),
        logo: form.logo.trim(),
        receiptHeaderMessage: form.receiptHeaderMessage.trim(),
        receiptFooterMessage: form.receiptFooterMessage.trim(),
        showInvoiceBarcode: Boolean(form.showInvoiceBarcode),
        showCashierName: Boolean(form.showCashierName),
        showCustomerName: Boolean(form.showCustomerName),
        policyTerms: form.policyTerms.trim(),
      };

      const res = await apiClient.put(
        `/settings/invoice-stores/${encodeURIComponent(selectedStoreId)}`,
        payload
      );

      if (res.data?.success && res.data.data) {
        applyStoreConfig(res.data.data);
        setStores((prev) =>
          prev.map((s) => (s.storeId === selectedStoreId ? res.data.data : s))
        );
      }
      setSuccess(
        `Invoice settings saved for ${form.storeName}. New invoices generated from this store will use these settings while historical invoices retain their original snapshot.`
      );
    } catch (err) {
      setError(extractApiError(err, "Failed to save store invoice settings."));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setForm(savedForm);
    setError("");
    setSuccess("");
  };

  const previewLogoUrl = form.logo
    ? resolveMediaUrl(form.logo)
    : form.companyDefaultLogo
      ? resolveMediaUrl(form.companyDefaultLogo)
      : "/assets/img/logo.png";

  const previewSaleData = useMemo(
    () => ({
      invoiceNumber: "INV-PREVIEW-0001",
      createdAt: new Date().toISOString(),
      storeId: form.storeId || "preview-store",
      storeName: form.storeName || "Store Branch",
      storeAddress: form.storeAddress,
      storePhone: form.phone,
      storeWhatsapp: form.whatsapp,
      registerReference: "REG: 01",
      cashierName: currentUser?.name || "Store Cashier",
      customerName: "Walk-in Customer",
      subtotal: 4500,
      discountAmount: 0,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 4500,
      paidAmount: 4500,
      dueAmount: 0,
      paymentStatus: "PAID",
      payments: [{ method: "CASH", amount: 4500 }],
      items: [
        {
          productId: "preview-prod-1",
          articleCode: "ART-2026-01",
          name: "Sample Garment",
          quantity: 1,
          unitPrice: 4500,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 4500,
        },
      ],
      invoiceSettings: {
        storeId: form.storeId,
        storeName: form.storeName,
        storeAddress: form.storeAddress,
        phone: form.phone,
        whatsapp: form.whatsapp,
        email: form.email,
        website: form.website,
        logo: form.logo || form.companyDefaultLogo,
        receiptHeaderMessage: form.receiptHeaderMessage,
        receiptFooterMessage: form.receiptFooterMessage,
        showInvoiceBarcode: form.showInvoiceBarcode,
        showCashierName: form.showCashierName,
        showCustomerName: form.showCustomerName,
        policyTerms: form.policyTerms,
      },
    }),
    [form, currentUser]
  );

  return (
    <div>
      <div className="page-wrapper">
        <div className="content settings-content">
          <div className="page-header settings-pg-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Invoice Settings</h4>
                <h6>Configure store-wise invoice header, contact details, and receipt presentation</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <RefreshIcon onClick={() => loadAuthorizedStores(selectedStoreId)} />
              <CollapesIcon />
            </ul>
          </div>

          <div className="row">
            <div className="col-xl-12">
              <div className="settings-wrapper d-flex">
                {!isCashier && <SettingsSideBar />}

                <div className="card flex-fill mb-0">
                  <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-2">
                    <div>
                      <h4 className="fs-18 fw-bold mb-0">Store-Wise Invoice Configuration</h4>
                      {form.updatedAt && (
                        <small className="text-muted">
                          Last updated {new Date(form.updatedAt).toLocaleString("en-PK")}
                          {form.updatedBy?.name ? ` by ${form.updatedBy.name}` : ""}
                        </small>
                      )}
                    </div>
                    {selectedStoreId && (
                      <button
                        type="button"
                        className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-1"
                        onClick={() => setShowPreviewModal(true)}
                        disabled={loadingStores || loadingStoreConfig}
                      >
                        <i className="ti ti-eye" />
                        Preview Invoice
                      </button>
                    )}
                  </div>

                  <div className="card-body">
                    {error && (
                      <div className="alert alert-danger py-2 fs-13" role="alert">
                        <i className="ti ti-alert-circle me-2" />
                        {error}
                      </div>
                    )}
                    {success && (
                      <div className="alert alert-success py-2 fs-13" role="status">
                        <i className="ti ti-check me-2" />
                        {success}
                      </div>
                    )}

                    {loadingStores ? (
                      <div className="text-center py-5">
                        <div className="spinner-border text-primary" role="status" />
                        <div className="text-muted mt-2 fs-13">Loading store invoice settings...</div>
                      </div>
                    ) : stores.length === 0 ? (
                      <div className="alert alert-warning mb-0">
                        No authorized active stores are available for invoice configuration.
                      </div>
                    ) : (
                      <form onSubmit={handleSave}>
                        {/* 1. Store Selection */}
                        <div className="border-bottom pb-3 mb-4">
                          <h6 className="fw-bold mb-3 d-flex align-items-center gap-2">
                            <i className="ti ti-building-store text-primary" />
                            Store Selection
                          </h6>
                          <div className="row g-3 align-items-center">
                            {canSelectStore ? (
                              <div className="col-md-6">
                                <label htmlFor="invoiceStoreSelect" className="form-label fw-medium">
                                  Select Store <span className="text-danger">*</span>
                                </label>
                                <select
                                  id="invoiceStoreSelect"
                                  className="form-select"
                                  value={selectedStoreId}
                                  onChange={(e) => handleStoreChange(e.target.value)}
                                  disabled={loadingStoreConfig || saving}
                                >
                                  {stores.map((s) => (
                                    <option key={s.storeId} value={s.storeId}>
                                      {s.storeName} {s.storeCode ? `(${s.storeCode})` : ""}
                                    </option>
                                  ))}
                                </select>
                                <small className="text-muted">
                                  Each store saves its own independent invoice settings.
                                </small>
                              </div>
                            ) : (
                              <div className="col-md-6">
                                <label className="form-label fw-medium">Assigned Store</label>
                                <div className="form-control bg-light fw-semibold d-flex align-items-center justify-content-between">
                                  <span>{form.storeName}</span>
                                  {form.storeCode && (
                                    <span className="badge bg-primary-transparent text-primary">
                                      {form.storeCode}
                                    </span>
                                  )}
                                </div>
                                <small className="text-muted">
                                  You can view and update invoice settings for your assigned store only.
                                </small>
                              </div>
                            )}
                          </div>
                        </div>

                        {loadingStoreConfig ? (
                          <div className="text-center py-4">
                            <div className="spinner-border spinner-border-sm text-primary me-2" />
                            <span className="text-muted fs-13">Loading settings for selected store...</span>
                          </div>
                        ) : (
                          <>
                            {/* 2. Invoice Header Information */}
                            <div className="border-bottom pb-3 mb-4">
                              <h6 className="fw-bold mb-3 d-flex align-items-center gap-2">
                                <i className="ti ti-file-invoice text-primary" />
                                Invoice Header Information
                              </h6>
                              <div className="row g-3">
                                <div className="col-md-6">
                                  <label className="form-label fw-medium">Store Name</label>
                                  <input
                                    type="text"
                                    className="form-control bg-light"
                                    value={form.storeName}
                                    readOnly
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label className="form-label fw-medium">Company Logo</label>
                                  <div className="d-flex align-items-center gap-3 p-2 border rounded bg-light">
                                    <img
                                      src={previewLogoUrl}
                                      alt="Store Invoice Logo"
                                      style={{ maxHeight: "42px", maxWidth: "100px", objectFit: "contain" }}
                                      onError={(e) => {
                                        e.currentTarget.style.display = "none";
                                      }}
                                    />
                                    <div className="small text-muted">
                                      Uses existing company logo by default.
                                    </div>
                                  </div>
                                </div>
                                <div className="col-md-12">
                                  <label htmlFor="storeInvoiceAddress" className="form-label fw-medium">
                                    Store Address
                                  </label>
                                  <input
                                    id="storeInvoiceAddress"
                                    type="text"
                                    className="form-control"
                                    placeholder="Enter store branch address printed on invoices"
                                    value={form.storeAddress}
                                    onChange={(e) => setForm((f) => ({ ...f, storeAddress: e.target.value }))}
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label htmlFor="storeInvoicePhone" className="form-label fw-medium">
                                    Phone Number
                                  </label>
                                  <input
                                    id="storeInvoicePhone"
                                    type="text"
                                    className="form-control"
                                    placeholder="e.g. 042-35712345"
                                    value={form.phone}
                                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label htmlFor="storeInvoiceWhatsapp" className="form-label fw-medium">
                                    WhatsApp Number
                                  </label>
                                  <input
                                    id="storeInvoiceWhatsapp"
                                    type="text"
                                    className="form-control"
                                    placeholder="e.g. 03214040470 (takes precedence with WhatsApp label)"
                                    value={form.whatsapp}
                                    onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))}
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label htmlFor="storeInvoiceEmail" className="form-label fw-medium">
                                    Email Address
                                  </label>
                                  <input
                                    id="storeInvoiceEmail"
                                    type="email"
                                    className="form-control"
                                    placeholder="e.g. info@bilalofficial.com"
                                    value={form.email}
                                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label htmlFor="storeInvoiceWebsite" className="form-label fw-medium">
                                    Website
                                  </label>
                                  <input
                                    id="storeInvoiceWebsite"
                                    type="text"
                                    className="form-control"
                                    placeholder="e.g. www.bilalofficial.com"
                                    value={form.website}
                                    onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                                  />
                                </div>
                              </div>
                            </div>

                            {/* 3. Receipt Display Options */}
                            <div className="border-bottom pb-3 mb-4">
                              <h6 className="fw-bold mb-3 d-flex align-items-center gap-2">
                                <i className="ti ti-receipt text-primary" />
                                Receipt Display Options
                              </h6>
                              <div className="row g-3">
                                <div className="col-md-6">
                                  <label htmlFor="storeReceiptHeaderMsg" className="form-label fw-medium">
                                    Receipt Header Message <span className="text-muted fw-normal">(Optional)</span>
                                  </label>
                                  <input
                                    id="storeReceiptHeaderMsg"
                                    type="text"
                                    className="form-control"
                                    placeholder="Optional tagline printed below store title"
                                    value={form.receiptHeaderMessage}
                                    onChange={(e) =>
                                      setForm((f) => ({ ...f, receiptHeaderMessage: e.target.value }))
                                    }
                                  />
                                </div>
                                <div className="col-md-6">
                                  <label htmlFor="storeReceiptFooterMsg" className="form-label fw-medium">
                                    Receipt Footer Message
                                  </label>
                                  <input
                                    id="storeReceiptFooterMsg"
                                    type="text"
                                    className="form-control"
                                    placeholder="Thank you for your purchase!"
                                    value={form.receiptFooterMessage}
                                    onChange={(e) =>
                                      setForm((f) => ({ ...f, receiptFooterMessage: e.target.value }))
                                    }
                                  />
                                </div>
                                <div className="col-md-4">
                                  <div className="form-check form-switch mt-2">
                                    <input
                                      id="toggleShowBarcode"
                                      type="checkbox"
                                      className="form-check-input"
                                      checked={form.showInvoiceBarcode}
                                      onChange={(e) =>
                                        setForm((f) => ({ ...f, showInvoiceBarcode: e.target.checked }))
                                      }
                                    />
                                    <label className="form-check-label fw-medium" htmlFor="toggleShowBarcode">
                                      Show Invoice Barcode
                                    </label>
                                  </div>
                                </div>
                                <div className="col-md-4">
                                  <div className="form-check form-switch mt-2">
                                    <input
                                      id="toggleShowCashier"
                                      type="checkbox"
                                      className="form-check-input"
                                      checked={form.showCashierName}
                                      onChange={(e) =>
                                        setForm((f) => ({ ...f, showCashierName: e.target.checked }))
                                      }
                                    />
                                    <label className="form-check-label fw-medium" htmlFor="toggleShowCashier">
                                      Show Cashier Name
                                    </label>
                                  </div>
                                </div>
                                <div className="col-md-4">
                                  <div className="form-check form-switch mt-2">
                                    <input
                                      id="toggleShowCustomer"
                                      type="checkbox"
                                      className="form-check-input"
                                      checked={form.showCustomerName}
                                      onChange={(e) =>
                                        setForm((f) => ({ ...f, showCustomerName: e.target.checked }))
                                      }
                                    />
                                    <label className="form-check-label fw-medium" htmlFor="toggleShowCustomer">
                                      Show Customer Name
                                    </label>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* 4. Return & Exchange Policy */}
                            <div className="mb-4">
                              <h6 className="fw-bold mb-2 d-flex align-items-center gap-2">
                                <i className="ti ti-shield-check text-primary" />
                                Return &amp; Exchange Policy
                              </h6>
                              <label htmlFor="storePolicyTerms" className="form-label fw-medium">
                                Policy Terms Printed on Receipt{" "}
                                <span className="text-muted fw-normal">(Optional)</span>
                              </label>
                              <textarea
                                id="storePolicyTerms"
                                rows={3}
                                className="form-control"
                                placeholder="e.g. Garments eligible for exchange within 14 days with original receipt and tags intact."
                                value={form.policyTerms}
                                onChange={(e) => setForm((f) => ({ ...f, policyTerms: e.target.value }))}
                              />
                              <small className="text-muted">
                                Controls presentation text printed on this store&apos;s receipts only; does not alter global return/exchange eligibility rules.
                              </small>
                            </div>

                            {/* Actions */}
                            <div className="d-flex align-items-center justify-content-end gap-2 pt-3 border-top">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={handleReset}
                                disabled={saving}
                              >
                                Reset
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline-primary"
                                onClick={() => setShowPreviewModal(true)}
                                disabled={saving}
                              >
                                <i className="ti ti-eye me-1" />
                                Preview Invoice
                              </button>
                              <button
                                type="submit"
                                className="btn btn-primary"
                                disabled={saving || !selectedStoreId}
                              >
                                {saving ? (
                                  <>
                                    <span className="spinner-border spinner-border-sm me-2" />
                                    Saving...
                                  </>
                                ) : (
                                  <>
                                    <i className="ti ti-device-floppy me-1" />
                                    Save Settings
                                  </>
                                )}
                              </button>
                            </div>
                          </>
                        )}
                      </form>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {showPreviewModal && (
        <ThermalReceiptModal
          saleData={previewSaleData}
          onClose={() => setShowPreviewModal(false)}
        />
      )}
    </div>
  );
};

export default InvoiceSettings;
