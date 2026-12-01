/* eslint-disable react/prop-types */
import React, { useState, useEffect, useMemo } from "react";
import Select from "react-select";
import { apiClient } from "../../apiClient";

const AddPurchaseReturn = ({ onSuccess }) => {
  const [eligiblePurchases, setEligiblePurchases] = useState([]);
  const [loadingPurchases, setLoadingPurchases] = useState(false);

  const [selectedPurchaseId, setSelectedPurchaseId] = useState("");
  const [returnQtys, setReturnQtys] = useState({});
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const loadEligible = () => {
    setLoadingPurchases(true);
    apiClient
      .get("/purchases/returns/eligible-purchases")
      .then((res) => {
        setEligiblePurchases(res.data?.data?.items || []);
      })
      .catch(() => {
        setEligiblePurchases([]);
      })
      .finally(() => setLoadingPurchases(false));
  };

  useEffect(() => {
    loadEligible();
  }, []);

  const purchaseOptions = useMemo(
    () =>
      eligiblePurchases.map((p) => ({
        value: p.id,
        label: `${p.purchaseNumber} — ${p.supplierName} (${p.warehouseName}) [${new Date(
          p.createdAt
        ).toLocaleDateString("en-PK")}]`,
      })),
    [eligiblePurchases]
  );

  const selectedPurchase = useMemo(
    () => eligiblePurchases.find((p) => p.id === selectedPurchaseId) || null,
    [eligiblePurchases, selectedPurchaseId]
  );

  const handleSelectPurchase = (opt) => {
    const id = opt?.value || "";
    setSelectedPurchaseId(id);
    setReturnQtys({});
    setError(null);
  };

  const handleQtyChange = (purchaseItemId, val, maxQty) => {
    const num = Number(val);
    if (val === "") {
      setReturnQtys((prev) => ({ ...prev, [purchaseItemId]: "" }));
      return;
    }
    if (!Number.isFinite(num) || num < 0) return;
    setReturnQtys((prev) => ({
      ...prev,
      [purchaseItemId]: num > maxQty ? maxQty : num,
    }));
  };

  const selectedLines = useMemo(() => {
    if (!selectedPurchase) return [];
    return selectedPurchase.items
      .map((item) => {
        const qty = Number(returnQtys[item.purchaseItemId] || 0);
        return { ...item, returnQty: qty, lineTotal: qty * Number(item.unitCost) };
      })
      .filter((item) => item.returnQty > 0);
  }, [selectedPurchase, returnQtys]);

  const totalReturnAmount = selectedLines.reduce((sum, l) => sum + l.lineTotal, 0);

  const resetForm = () => {
    setSelectedPurchaseId("");
    setReturnQtys({});
    setReason("");
    setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!selectedPurchase) {
      setError("Please select an eligible original purchase.");
      return;
    }
    if (selectedLines.length === 0) {
      setError("Enter a return quantity greater than 0 for at least one item.");
      return;
    }

    for (const line of selectedLines) {
      if (line.returnQty > line.remainingReturnableQty) {
        setError(
          `Return quantity for "${line.productName}" exceeds remaining returnable quantity (${line.remainingReturnableQty}).`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      await apiClient.post("/purchases/returns", {
        warehouseId: selectedPurchase.warehouseId,
        supplierId: selectedPurchase.supplierId,
        purchaseId: selectedPurchase.id,
        reason: reason.trim() || "Returned to supplier",
        items: selectedLines.map((l) => ({
          purchaseItemId: l.purchaseItemId,
          productId: l.productId,
          variantId: l.variantId || null,
          quantity: l.returnQty,
          unitCost: Number(l.unitCost),
        })),
      });
      resetForm();
      loadEligible();
      document.querySelector("#add-sales-new .btn-close, #add-sales-new .close")?.click();
      if (onSuccess) onSuccess("Purchase return recorded successfully.");
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to create purchase return");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal fade" id="add-sales-new" tabIndex={-1} aria-modal="true" role="dialog">
      <div
        className="modal-dialog modal-dialog-centered"
        style={{ width: "92vw", maxWidth: "1050px", margin: "1rem auto" }}
      >
        <div
          className="modal-content"
          style={{ maxHeight: "90vh", display: "flex", flexDirection: "column" }}
        >
          <div className="modal-header border-0 custom-modal-header" style={{ flexShrink: 0 }}>
            <div className="page-title">
              <h4>Add Purchase Return</h4>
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
              {!loadingPurchases && eligiblePurchases.length === 0 && (
                <div className="alert alert-warning py-2">
                  No eligible purchases with received stock found for return.
                </div>
              )}

              <div className="row g-3">
                <div className="col-12">
                  <label className="form-label fw-medium">
                    Original Purchase (Received Stock) <span className="text-danger">*</span>
                  </label>
                  <Select
                    options={purchaseOptions}
                    value={purchaseOptions.find((o) => o.value === selectedPurchaseId) || null}
                    onChange={handleSelectPurchase}
                    classNamePrefix="react-select"
                    styles={{ menu: (base) => ({ ...base, zIndex: 1060 }) }}
                    placeholder={
                      loadingPurchases
                        ? "Loading eligible purchases..."
                        : "Search by PO Reference or Supplier..."
                    }
                    isClearable
                  />
                </div>
              </div>

              {selectedPurchase && (
                <>
                  <div className="row g-3 mt-2 p-2 bg-light rounded border small">
                    <div className="col-md-4">
                      <strong>Supplier:</strong> {selectedPurchase.supplierName}
                    </div>
                    <div className="col-md-4">
                      <strong>Warehouse:</strong> {selectedPurchase.warehouseName}
                    </div>
                    <div className="col-md-4">
                      <strong>Purchase Date:</strong>{" "}
                      {new Date(selectedPurchase.createdAt).toLocaleDateString("en-PK")}
                    </div>
                  </div>

                  <div className="table-responsive mt-3">
                    <table className="table table-bordered align-middle mb-0">
                      <thead className="table-light">
                        <tr>
                          <th>Product</th>
                          <th>Variant / SKU</th>
                          <th className="text-end">Purchased</th>
                          <th className="text-end">Received</th>
                          <th className="text-end">Prev. Returned</th>
                          <th className="text-end">Eligible</th>
                          <th className="text-end">Unit Cost</th>
                          <th style={{ width: 110 }}>Return Qty</th>
                          <th className="text-end">Line Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedPurchase.items.map((item) => {
                          const qty = Number(returnQtys[item.purchaseItemId] || 0);
                          const lineTotal = qty * Number(item.unitCost);
                          return (
                            <tr key={item.purchaseItemId}>
                              <td className="fw-medium">{item.productName}</td>
                              <td>
                                <small className="text-muted">
                                  {[item.size, item.color, item.variantSku || item.productSku]
                                    .filter(Boolean)
                                    .join(" / ")}
                                </small>
                              </td>
                              <td className="text-end">{item.purchasedQty}</td>
                              <td className="text-end">{item.receivedQty}</td>
                              <td className="text-end">{item.alreadyReturnedQty}</td>
                              <td className="text-end fw-semibold text-primary">
                                {item.remainingReturnableQty}
                              </td>
                              <td className="text-end">
                                Rs {Number(item.unitCost).toLocaleString("en-PK", { minimumFractionDigits: 2 })}
                              </td>
                              <td>
                                <input
                                  type="number"
                                  min="0"
                                  max={item.remainingReturnableQty}
                                  step="0.01"
                                  className="form-control form-control-sm"
                                  value={returnQtys[item.purchaseItemId] ?? ""}
                                  placeholder="0"
                                  onChange={(e) =>
                                    handleQtyChange(
                                      item.purchaseItemId,
                                      e.target.value,
                                      item.remainingReturnableQty
                                    )
                                  }
                                />
                              </td>
                              <td className="text-end fw-semibold text-nowrap">
                                Rs {lineTotal.toLocaleString("en-PK", { minimumFractionDigits: 2 })}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="row g-3 mt-3 align-items-center">
                    <div className="col-md-7">
                      <label className="form-label fw-medium">Return Reason / Notes</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Defective stitching, wrong size received..."
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </div>
                    <div className="col-md-5 text-end">
                      <div className="p-3 bg-light rounded border">
                        <div className="text-muted small">
                          Total Return Credit (Reduces Supplier Payable)
                        </div>
                        <div className="fs-5 fw-bold text-primary">
                          Rs {totalReturnAmount.toLocaleString("en-PK", { minimumFractionDigits: 2 })}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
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
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || selectedLines.length === 0}
              >
                {submitting ? (
                  <>
                    <span className="spinner-border spinner-border-sm me-1" />
                    Processing…
                  </>
                ) : (
                  "Submit Return"
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default AddPurchaseReturn;
