import React, { useEffect, useState } from "react";
import { apiClient } from "../../../core/apiClient";
import { extractApiError } from "../../../core/utils/businessSettings";
import {
  normalizeStockTransferPricingConfig,
  STOCK_TRANSFER_PRICING_OPTIONS,
} from "../../../core/utils/stockTransferPricing";

const StockTransferPricingSection = ({ isSuperAdmin, initialConfig, onConfigSaved }) => {
  const normalizedInitial = normalizeStockTransferPricingConfig(initialConfig);
  const [enabled, setEnabled] = useState(normalizedInitial.enabled);
  const [defaultPricingCategory, setDefaultPricingCategory] = useState(
    normalizedInitial.defaultPricingCategory
  );
  const [savedConfig, setSavedConfig] = useState(normalizedInitial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const next = normalizeStockTransferPricingConfig(initialConfig);
    setEnabled(next.enabled);
    setDefaultPricingCategory(next.defaultPricingCategory);
    setSavedConfig(next);
  }, [initialConfig?.enabled, initialConfig?.defaultPricingCategory]);

  const hasChanges =
    enabled !== savedConfig.enabled ||
    defaultPricingCategory !== savedConfig.defaultPricingCategory;

  const handleSave = async () => {
    if (!isSuperAdmin || saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await apiClient.put("/settings", {
        stockTransferPricing: {
          enabled: Boolean(enabled),
          defaultPricingCategory,
        },
      });
      const updated = normalizeStockTransferPricingConfig(
        res.data?.data?.stockTransferPricing || { enabled, defaultPricingCategory }
      );
      setEnabled(updated.enabled);
      setDefaultPricingCategory(updated.defaultPricingCategory);
      setSavedConfig(updated);
      setSuccess(
        updated.enabled
          ? `Stock Transfer Pricing Control activated (${
              STOCK_TRANSFER_PRICING_OPTIONS.find(
                (o) => o.value === updated.defaultPricingCategory
              )?.label || updated.defaultPricingCategory
            }).`
          : "Stock Transfer Pricing Control saved as INACTIVE (OFF). Previously selected pricing category has been preserved."
      );
      if (typeof onConfigSaved === "function") {
        onConfigSaved(updated);
      }
      setTimeout(() => setSuccess(""), 4500);
    } catch (err) {
      setError(extractApiError(err, "Failed to update Stock Transfer Pricing Control."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 pt-4 border-top" id="stock-transfer-pricing-settings-section">
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <h5 className="fs-16 fw-bold mb-1 d-flex align-items-center gap-2">
            <i className="ti ti-arrows-transfer-up text-primary" />
            Stock Transfer Pricing Control
            <span
              className={`badge ${savedConfig.enabled ? "bg-success" : "bg-secondary"} fs-11`}
            >
              {savedConfig.enabled ? "ACTIVE (ON)" : "INACTIVE (OFF)"}
            </span>
          </h5>
          <p className="text-muted fs-13 mb-0">
            Automatically apply a predefined product pricing category to all internal stock transfers across stores and warehouses.
          </p>
        </div>
      </div>

      {!isSuperAdmin && (
        <div className="alert alert-info py-2 fs-12 mb-3">
          Only a Super Admin is authorized to activate, deactivate, or modify Stock Transfer Pricing Control.
        </div>
      )}

      {error && (
        <div className="alert alert-danger py-2 fs-13 mb-3">
          <i className="ti ti-alert-circle me-1" />
          {error}
        </div>
      )}
      {success && (
        <div className="alert alert-success py-2 fs-13 mb-3">
          <i className="ti ti-circle-check me-1" />
          {success}
        </div>
      )}

      <div className="border rounded p-3 bg-light">
        <div className="row g-3 align-items-end">
          <div className="col-md-5">
            <label
              htmlFor="stock-transfer-pricing-toggle"
              className="form-label fw-semibold fs-13 mb-1 d-block"
            >
              Enable Automatic Stock Transfer Pricing
            </label>
            <div className="form-check form-switch mt-1">
              <input
                id="stock-transfer-pricing-toggle"
                type="checkbox"
                className="form-check-input"
                role="switch"
                checked={enabled}
                disabled={!isSuperAdmin || saving}
                onChange={(e) => {
                  setEnabled(e.target.checked);
                  setError("");
                  setSuccess("");
                }}
              />
              <label
                htmlFor="stock-transfer-pricing-toggle"
                className="form-check-label fs-13 text-dark"
              >
                {enabled ? "Enabled (Automatic Pricing Active)" : "Disabled (Default Behavior)"}
              </label>
            </div>
          </div>

          <div className="col-md-4">
            <label
              htmlFor="stock-transfer-pricing-category"
              className="form-label fw-semibold fs-13 mb-1"
            >
              Default Stock Transfer Price
            </label>
            <select
              id="stock-transfer-pricing-category"
              className="form-select form-select-sm"
              value={defaultPricingCategory}
              disabled={!isSuperAdmin || saving}
              onChange={(e) => {
                setDefaultPricingCategory(e.target.value);
                setError("");
                setSuccess("");
              }}
            >
              {STOCK_TRANSFER_PRICING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="col-md-3 d-flex justify-content-md-end">
            {isSuperAdmin && (
              <button
                type="button"
                className="btn btn-primary btn-sm px-3"
                disabled={saving || !hasChanges}
                onClick={handleSave}
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            )}
          </div>
        </div>

        <div className="fs-12 text-muted mt-2">
          Applies uniformly across all Warehouse-to-Store, Warehouse-to-Warehouse, Store-to-Store, and Store-to-Warehouse transfers. Operates independently of Customer-Based Pricing and Branch-Based Pricing Access.
        </div>
      </div>
    </div>
  );
};

export default StockTransferPricingSection;
