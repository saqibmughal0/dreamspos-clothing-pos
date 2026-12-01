import React, { useRef, useState } from "react";
import { apiClient } from "../../apiClient";
import {
  downloadProductImportTemplate,
  parseProductImportFile,
} from "../../utils/productExport";
import { extractApiError } from "../../utils/businessSettings";

const ImportProductModal = ({ isOpen, onClose, onImported }) => {
  const fileInputRef = useRef(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState([]);
  const [parseError, setParseError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resultSummary, setResultSummary] = useState(null);

  if (!isOpen) return null;

  const validRows = rows.filter((r) => r.isValid);
  const invalidRows = rows.filter((r) => !r.isValid);

  const handleReset = () => {
    setFileName("");
    setRows([]);
    setParseError("");
    setResultSummary(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParseError("");
    setResultSummary(null);
    setFileName(file.name);

    const ext = file.name.split(".").pop()?.toLowerCase();
    if (!["csv", "xlsx", "xls"].includes(ext || "")) {
      setRows([]);
      setParseError("Please upload a valid .csv, .xlsx, or .xls file.");
      return;
    }

    try {
      const parsed = await parseProductImportFile(file);
      setRows(parsed);
    } catch (err) {
      setRows([]);
      setParseError(err?.message || "Could not parse the uploaded file.");
    }
  };

  const handleConfirmImport = async () => {
    if (submitting || validRows.length === 0) return;
    setSubmitting(true);
    setParseError("");
    setResultSummary(null);

    try {
      const payload = validRows.map((r) => ({
        name: r.name,
        sku: r.sku,
        category: r.category,
        brand: r.brand,
        unit: r.unit,
        costPrice: r.costPrice,
        sellingPrice: r.sellingPrice,
        stockQty: r.stockQty,
        taxRate: r.taxRate,
        alertQuantity: r.alertQuantity,
        barcode: r.barcode,
        articleCode: r.articleCode,
        size: r.size,
        color: r.color,
      }));

      const res = await apiClient.post("/products/import", { items: payload });
      if (res.data?.success && res.data?.data) {
        setResultSummary(res.data.data);
        if (onImported) onImported();
      } else {
        setParseError(res.data?.message || "Import failed.");
      }
    } catch (err) {
      setParseError(extractApiError(err, "Failed to import products."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", overflowY: "auto" }}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
    >
      <div className="modal-dialog modal-lg modal-dialog-centered">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">Import Products (CSV / Excel)</h5>
            <button
              type="button"
              className="btn-close"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close"
            />
          </div>

          <div className="modal-body">
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 p-3 mb-3 bg-light rounded border">
              <div>
                <div className="fw-semibold text-dark fs-14">Step 1: Download Import Template</div>
                <small className="text-muted">
                  Columns: name, sku, category, brand, unit, costPrice, sellingPrice, stockQty, taxRate, size, color
                </small>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                onClick={downloadProductImportTemplate}
              >
                <i className="ti ti-download me-1" />
                Download Template (.xlsx)
              </button>
            </div>

            <div className="mb-3">
              <label className="form-label fw-medium">Step 2: Upload CSV or Excel File</label>
              <div className="d-flex align-items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="form-control"
                  onChange={handleFileChange}
                  disabled={submitting}
                />
                {fileName && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={handleReset}
                    disabled={submitting}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {parseError && (
              <div className="alert alert-danger py-2 fs-13 mb-3">{parseError}</div>
            )}

            {resultSummary && (
              <div className="alert alert-success py-2 fs-13 mb-3">
                <strong>Import Complete:</strong> {resultSummary.imported} product(s) imported
                {resultSummary.skipped > 0 ? `, ${resultSummary.skipped} skipped (duplicate SKU)` : ""}
                {Array.isArray(resultSummary.errors) && resultSummary.errors.length > 0
                  ? `, ${resultSummary.errors.length} server validation error(s)`
                  : ""}.
              </div>
            )}

            {rows.length > 0 && (
              <div>
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <span className="fw-semibold fs-13">
                    Preview ({rows.length} rows —{" "}
                    <span className="text-success">{validRows.length} valid</span>
                    {invalidRows.length > 0 && (
                      <>
                        , <span className="text-danger">{invalidRows.length} invalid</span>
                      </>
                    )}
                    )
                  </span>
                </div>
                <div className="table-responsive border rounded" style={{ maxHeight: "260px" }}>
                  <table className="table table-sm table-striped mb-0 fs-12">
                    <thead className="sticky-top bg-light">
                      <tr>
                        <th>Row</th>
                        <th>SKU</th>
                        <th>Product Name</th>
                        <th>Category</th>
                        <th className="text-end">Price</th>
                        <th className="text-end">Stock</th>
                        <th>Validation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className={r.isValid ? "" : "table-danger"}>
                          <td>{r.rowNumber}</td>
                          <td>{r.sku || "—"}</td>
                          <td>{r.name || "—"}</td>
                          <td>{r.category}</td>
                          <td className="text-end">Rs {r.sellingPrice}</td>
                          <td className="text-end">{r.stockQty}</td>
                          <td>
                            {r.isValid ? (
                              <span className="badge bg-success">Ready</span>
                            ) : (
                              <span className="text-danger">{r.errors.join("; ")}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length > 50 && (
                  <small className="text-muted d-block mt-1">
                    Showing first 50 of {rows.length} rows in preview.
                  </small>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              disabled={submitting}
            >
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting || validRows.length === 0}
              onClick={handleConfirmImport}
            >
              {submitting
                ? "Importing..."
                : `Confirm & Import ${validRows.length} Valid Product${validRows.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImportProductModal;
