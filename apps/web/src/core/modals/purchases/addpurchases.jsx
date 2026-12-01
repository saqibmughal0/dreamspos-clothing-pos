/* eslint-disable react/prop-types */
import React, { useState, useEffect, useMemo } from "react";
import Select from "react-select";
import { apiClient } from "../../apiClient";

const AddPurchases = ({ onSuccess }) => {
  const [suppliers, setSuppliers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loadingRefs, setLoadingRefs] = useState(false);

  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [purchaseNumber, setPurchaseNumber] = useState("");
  const [status, setStatus] = useState("ORDERED");
  const [paidAmount, setPaidAmount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [notes, setNotes] = useState("");

  const [productSearch, setProductSearch] = useState("");
  const [items, setItems] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setLoadingRefs(true);
    Promise.all([
      apiClient.get("/suppliers", { params: { limit: 200 } }),
      apiClient.get("/catalog/warehouses"),
      apiClient.get("/products", { params: { limit: 200 } }),
    ])
      .then(([supRes, whRes, prodRes]) => {
        setSuppliers(supRes.data?.data?.items || supRes.data?.data || []);
        const whList = whRes.data?.data?.items || whRes.data?.data || [];
        setWarehouses(whList);
        if (whList.length === 1) setWarehouseId(whList[0].id);
        setProducts(prodRes.data?.data?.items || prodRes.data?.data || []);
      })
      .catch(() => {
        // Handled cleanly via empty states
      })
      .finally(() => setLoadingRefs(false));
  }, []);

  const supplierOptions = useMemo(
    () => suppliers.map((s) => ({ value: s.id, label: s.name })),
    [suppliers]
  );

  const warehouseOptions = useMemo(
    () => warehouses.map((w) => ({ value: w.id, label: w.name })),
    [warehouses]
  );

  const productOptions = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const opts = [];
    for (const p of products) {
      const variants = p.variants || [];
      if (variants.length > 0) {
        for (const v of variants) {
          const label = `${p.name} (${[v.size, v.color].filter(Boolean).join(" / ") || v.sku}) [${v.sku}]`;
          if (
            !q ||
            label.toLowerCase().includes(q) ||
            (p.barcode || "").toLowerCase().includes(q)
          ) {
            opts.push({
              value: `${p.id}::${v.id}`,
              label,
              productId: p.id,
              variantId: v.id,
              productName: p.name,
              variantLabel: [v.size, v.color].filter(Boolean).join(" / ") || v.sku,
              sku: v.sku,
              unitCost: Number(v.costPrice ?? p.costPrice ?? 0),
            });
          }
        }
      } else {
        const label = `${p.name} [${p.sku}]`;
        if (
          !q ||
          label.toLowerCase().includes(q) ||
          (p.barcode || "").toLowerCase().includes(q)
        ) {
          opts.push({
            value: `${p.id}::`,
            label,
            productId: p.id,
            variantId: null,
            productName: p.name,
            variantLabel: "Standard",
            sku: p.sku,
            unitCost: Number(p.costPrice ?? 0),
          });
        }
      }
    }
    return opts;
  }, [products, productSearch]);

  const handleAddProduct = (opt) => {
    if (!opt) return;
    setError(null);
    const exists = items.some(
      (i) => i.productId === opt.productId && (i.variantId || null) === (opt.variantId || null)
    );
    if (exists) {
      setError(`"${opt.label}" is already added to this purchase.`);
      return;
    }
    setItems((prev) => [
      ...prev,
      {
        productId: opt.productId,
        variantId: opt.variantId,
        productName: opt.productName,
        variantLabel: opt.variantLabel,
        sku: opt.sku,
        quantity: 1,
        unitCost: opt.unitCost,
        taxAmount: 0,
      },
    ]);
  };

  const updateItem = (idx, field, val) => {
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: Number(val) } : item))
    );
  };

  const removeItem = (idx) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const subtotal = items.reduce(
    (sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unitCost) || 0),
    0
  );
  const totalTax = items.reduce((sum, i) => sum + (Number(i.taxAmount) || 0), 0);
  const grandTotal = subtotal + totalTax;
  const numPaid = Number(paidAmount || 0);
  const dueAmount = Math.max(0, grandTotal - numPaid);

  const resetForm = () => {
    setSupplierId("");
    setWarehouseId(warehouses.length === 1 ? warehouses[0].id : "");
    setPurchaseNumber("");
    setStatus("ORDERED");
    setPaidAmount("0");
    setPaymentMethod("CASH");
    setNotes("");
    setProductSearch("");
    setItems([]);
    setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!supplierId) {
      setError("Please select a supplier.");
      return;
    }
    if (!warehouseId) {
      setError("Please select a destination warehouse.");
      return;
    }
    if (items.length === 0) {
      setError("Please add at least one product to the purchase.");
      return;
    }
    for (const i of items) {
      if (!Number.isFinite(i.quantity) || i.quantity <= 0) {
        setError(`Quantity for "${i.productName}" must be greater than 0.`);
        return;
      }
      if (!Number.isFinite(i.unitCost) || i.unitCost < 0) {
        setError(`Unit cost for "${i.productName}" cannot be negative.`);
        return;
      }
    }
    if (numPaid < 0 || numPaid > grandTotal + 0.01) {
      setError("Paid amount must be between Rs 0 and the Grand Total.");
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.post("/purchases", {
        supplierId,
        warehouseId,
        purchaseNumber: purchaseNumber.trim() || undefined,
        status,
        paidAmount: numPaid,
        paymentMethod,
        notes: notes.trim() || undefined,
        items: items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId || null,
          quantity: Number(i.quantity),
          unitCost: Number(i.unitCost),
          taxAmount: Number(i.taxAmount || 0),
        })),
      });
      resetForm();
      document.querySelector("#add-units .btn-close, #add-units .close")?.click();
      if (onSuccess) onSuccess("Purchase created successfully.");
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to create purchase");
    } finally {
      setSubmitting(false);
    }
  };

  const selectStyles = {
    menu: (base) => ({ ...base, zIndex: 1060 }),
  };

  return (
    <div className="modal fade" id="add-units" tabIndex={-1} aria-modal="true" role="dialog">
      <div
        className="modal-dialog modal-dialog-centered"
        style={{ width: "92vw", maxWidth: "1100px", margin: "1rem auto" }}
      >
        <div
          className="modal-content"
          style={{ maxHeight: "90vh", display: "flex", flexDirection: "column" }}
        >
          <div className="modal-header border-0 custom-modal-header" style={{ flexShrink: 0 }}>
            <div className="page-title">
              <h4>Add Purchase</h4>
            </div>
            <button
              type="button"
              className="close btn-close"
              data-bs-dismiss="modal"
              aria-label="Close"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <form
            onSubmit={handleSubmit}
            style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0 }}
          >
            <div
              className="modal-body custom-modal-body"
              style={{ overflowY: "auto", flex: "1 1 auto", padding: "1.25rem 1.5rem" }}
            >
              {error && <div className="alert alert-danger py-2">{error}</div>}
              {!loadingRefs && suppliers.length === 0 && (
                <div className="alert alert-warning py-2">
                  No suppliers found in your company. Please add a supplier first.
                </div>
              )}

              {/* Row 1: Supplier, Warehouse, Purchase Status, Reference Number */}
              <div className="row g-3">
                <div className="col-lg-3 col-md-6 col-12">
                  <label className="form-label fw-medium">
                    Supplier <span className="text-danger">*</span>
                  </label>
                  <Select
                    options={supplierOptions}
                    value={supplierOptions.find((o) => o.value === supplierId) || null}
                    onChange={(opt) => setSupplierId(opt?.value || "")}
                    classNamePrefix="react-select"
                    styles={selectStyles}
                    placeholder={loadingRefs ? "Loading..." : "Select Supplier"}
                    isClearable
                  />
                </div>
                <div className="col-lg-3 col-md-6 col-12">
                  <label className="form-label fw-medium">
                    Warehouse <span className="text-danger">*</span>
                  </label>
                  <Select
                    options={warehouseOptions}
                    value={warehouseOptions.find((o) => o.value === warehouseId) || null}
                    onChange={(opt) => setWarehouseId(opt?.value || "")}
                    classNamePrefix="react-select"
                    styles={selectStyles}
                    placeholder={loadingRefs ? "Loading..." : "Select Warehouse"}
                    isClearable
                  />
                </div>
                <div className="col-lg-3 col-md-6 col-12">
                  <label className="form-label fw-medium">Purchase Status</label>
                  <select
                    className="form-select"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="ORDERED">Ordered (Receive Later)</option>
                    <option value="RECEIVED">Received (Add Stock Now)</option>
                  </select>
                </div>
                <div className="col-lg-3 col-md-6 col-12">
                  <label className="form-label fw-medium">Reference Number</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Auto-generated if blank"
                    value={purchaseNumber}
                    onChange={(e) => setPurchaseNumber(e.target.value)}
                  />
                </div>
              </div>

              {/* Row 2: Product / Variant Search */}
              <div className="row g-3 mt-2">
                <div className="col-12">
                  <label className="form-label fw-medium">Add Product / Variant</label>
                  <Select
                    options={productOptions}
                    value={null}
                    onInputChange={(val) => setProductSearch(val)}
                    onChange={handleAddProduct}
                    classNamePrefix="react-select"
                    styles={selectStyles}
                    placeholder="Search product by name, SKU, or barcode..."
                    noOptionsMessage={() => "No matching products found"}
                  />
                </div>
              </div>

              {/* Product Table */}
              <div className="table-responsive mt-3">
                <table className="table table-bordered align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th style={{ minWidth: 160 }}>Product</th>
                      <th style={{ minWidth: 150 }}>Variant / SKU</th>
                      <th style={{ width: 95 }}>Qty</th>
                      <th style={{ width: 120 }}>Unit Cost (Rs)</th>
                      <th style={{ width: 110 }}>Tax (Rs)</th>
                      <th className="text-end" style={{ width: 130 }}>Total</th>
                      <th className="text-center" style={{ width: 56 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center text-muted py-4">
                          No items added yet. Search and select a product above.
                        </td>
                      </tr>
                    ) : (
                      items.map((item, idx) => {
                        const lineTotal =
                          (Number(item.quantity) || 0) * (Number(item.unitCost) || 0) +
                          (Number(item.taxAmount) || 0);
                        return (
                          <tr key={`${item.productId}-${item.variantId || "base"}`}>
                            <td className="fw-medium">{item.productName}</td>
                            <td>
                              <small className="text-muted">
                                {item.variantLabel} ({item.sku})
                              </small>
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                className="form-control form-control-sm"
                                value={item.quantity}
                                onChange={(e) => updateItem(idx, "quantity", e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control form-control-sm"
                                value={item.unitCost}
                                onChange={(e) => updateItem(idx, "unitCost", e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control form-control-sm"
                                value={item.taxAmount}
                                onChange={(e) => updateItem(idx, "taxAmount", e.target.value)}
                              />
                            </td>
                            <td className="text-end fw-semibold text-nowrap">
                              Rs {lineTotal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td className="text-center">
                              <button
                                type="button"
                                className="btn btn-sm btn-link text-danger p-1"
                                onClick={() => removeItem(idx)}
                                title="Remove"
                              >
                                <i className="ti ti-trash" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Payment & Totals Summary */}
              <div className="row g-3 mt-3 align-items-stretch">
                <div className="col-lg-5 col-md-12">
                  <div className="row g-3">
                    <div className="col-sm-6 col-12">
                      <label className="form-label fw-medium">Initial Paid Amount (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control"
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(e.target.value)}
                      />
                    </div>
                    <div className="col-sm-6 col-12">
                      <label className="form-label fw-medium">Payment Method</label>
                      <select
                        className="form-select"
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                      >
                        <option value="CASH">Cash</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="CHEQUE">Cheque</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="col-lg-7 col-md-12">
                  <div className="p-3 bg-light rounded border h-100">
                    <div className="row g-2 text-end">
                      <div className="col-sm-3 col-6 text-start text-sm-end">
                        <div className="text-muted small">Subtotal</div>
                        <div className="fw-semibold text-nowrap">
                          Rs {subtotal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div className="col-sm-3 col-6 text-end">
                        <div className="text-muted small">Tax</div>
                        <div className="fw-semibold text-nowrap">
                          Rs {totalTax.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div className="col-sm-3 col-6 text-start text-sm-end">
                        <div className="text-muted small">Grand Total</div>
                        <div className="fw-bold text-primary text-nowrap">
                          Rs {grandTotal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div className="col-sm-3 col-6 text-end">
                        <div className="text-muted small">Outstanding Due</div>
                        <div className="fw-bold text-danger text-nowrap">
                          Rs {dueAmount.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div className="mt-3">
                <label className="form-label fw-medium">Notes</label>
                <textarea
                  className="form-control"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional purchase notes..."
                />
              </div>
            </div>

            <div className="modal-footer justify-content-end" style={{ flexShrink: 0 }}>
              <button
                type="button"
                className="btn btn-secondary me-2"
                data-bs-dismiss="modal"
                onClick={resetForm}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? (
                  <>
                    <span className="spinner-border spinner-border-sm me-1" />
                    Saving…
                  </>
                ) : (
                  "Save Purchase"
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default AddPurchases;
