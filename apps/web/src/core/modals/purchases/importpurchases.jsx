/* eslint-disable react/prop-types */
import React, { useState } from "react";
import * as XLSX from "xlsx";
import { apiClient } from "../../apiClient";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTS = [".csv", ".xlsx", ".xls"];

const ImportPurchases = ({ onSuccess }) => {
  const [fileName, setFileName] = useState("");
  const [previewRows, setPreviewRows] = useState([]);
  const [parsingError, setParsingError] = useState(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);

  const handleDownloadTemplate = () => {
    const sample = [
      {
        PurchaseNumber: "PO-IMPORT-001",
        SupplierName: "Exact Supplier Name",
        WarehouseName: "Main Warehouse",
        SKU: "PROD-SKU-001",
        Quantity: 10,
        UnitCost: 500,
        TaxAmount: 0,
        Status: "ORDERED",
        PaidAmount: 0,
        Notes: "Optional note",
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    ws["!cols"] = [
      { wch: 18 },
      { wch: 24 },
      { wch: 20 },
      { wch: 18 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 20 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PurchaseImportTemplate");
    XLSX.writeFile(wb, "MR_BILAL_Purchase_Import_Template.xlsx");
  };

  const handleFileChange = (e) => {
    setParsingError(null);
    setResult(null);
    setPreviewRows([]);
    const file = e.target.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!ALLOWED_EXTS.some((ext) => lower.endsWith(ext))) {
      setParsingError("Unsupported file type. Please upload a .csv, .xlsx, or .xls file.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setParsingError("File size exceeds 5 MB limit.");
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const workbook = XLSX.read(data, { type: "array" });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const raw = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
        if (!raw || raw.length === 0) {
          setParsingError("The uploaded file has no data rows.");
          return;
        }
        const mapped = raw.map((r, idx) => ({
          rowNumber: idx + 2,
          purchaseNumber: String(r.PurchaseNumber ?? r.purchaseNumber ?? r.Reference ?? "").trim(),
          supplierName: String(r.SupplierName ?? r.supplierName ?? r.Supplier ?? "").trim(),
          warehouseName: String(r.WarehouseName ?? r.warehouseName ?? r.Warehouse ?? "").trim(),
          sku: String(r.SKU ?? r.sku ?? r.ProductSKU ?? "").trim(),
          quantity: Number(r.Quantity ?? r.quantity ?? 0),
          unitCost: Number(r.UnitCost ?? r.unitCost ?? r.Cost ?? 0),
          taxAmount: Number(r.TaxAmount ?? r.taxAmount ?? 0),
          status:
            String(r.Status ?? r.status ?? "ORDERED").trim().toUpperCase() === "RECEIVED"
              ? "RECEIVED"
              : "ORDERED",
          paidAmount: Number(r.PaidAmount ?? r.paidAmount ?? 0),
          notes: String(r.Notes ?? r.notes ?? "").trim(),
        }));
        setPreviewRows(mapped);
      } catch (err) {
        setParsingError("Failed to parse file. Please check that it is a valid CSV/Excel file.");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleConfirmImport = async () => {
    if (importing || previewRows.length === 0) return;
    setImporting(true);
    setParsingError(null);
    setResult(null);
    try {
      const res = await apiClient.post("/purchases/import", { rows: previewRows });
      const data = res.data?.data;
      setResult(data);
      if (data?.importedCount > 0 && onSuccess) {
        onSuccess(`Imported ${data.importedCount} purchase line(s).`);
      }
    } catch (err) {
      setParsingError(err?.response?.data?.message || err?.message || "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const resetModal = () => {
    setFileName("");
    setPreviewRows([]);
    setParsingError(null);
    setResult(null);
  };

  return (
    <div className="modal fade" id="view-notes" tabIndex={-1} aria-modal="true" role="dialog">
      <div className="modal-dialog modal-lg modal-dialog-centered">
        <div className="modal-content">
          <div className="modal-header border-0 custom-modal-header">
            <div className="page-title">
              <h4>Import Purchases (CSV / Excel)</h4>
            </div>
            <button
              type="button"
              className="close btn-close"
              data-bs-dismiss="modal"
              aria-label="Close"
              onClick={resetModal}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>

          <div className="modal-body custom-modal-body">
            {parsingError && <div className="alert alert-danger py-2">{parsingError}</div>}

            {result && (
              <div className={`alert ${result.failedCount > 0 ? "alert-warning" : "alert-success"} py-2`}>
                <div>
                  <strong>Import Complete:</strong> Imported: <strong>{result.importedCount}</strong> | Skipped (duplicates): <strong>{result.skippedCount}</strong> | Failed: <strong>{result.failedCount}</strong>
                </div>
                {result.errors?.length > 0 && (
                  <ul className="mb-0 mt-1 small">
                    {result.errors.slice(0, 10).map((e, i) => (
                      <li key={i}>Row {e.row}: {e.message}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="d-flex justify-content-between align-items-center mb-3">
              <span className="text-muted small">
                Supported formats: <code>.csv</code>, <code>.xlsx</code>, <code>.xls</code> (max 5 MB)
              </span>
              <button
                type="button"
                className="btn btn-outline-primary btn-sm"
                onClick={handleDownloadTemplate}
              >
                <i className="ti ti-download me-1" />
                Download Sample Template
              </button>
            </div>

            <div className="mb-3">
              <label className="form-label">Select CSV / Excel File</label>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                className="form-control"
                onChange={handleFileChange}
              />
              {fileName && <small className="text-muted">Loaded: {fileName} ({previewRows.length} rows)</small>}
            </div>

            {previewRows.length > 0 && (
              <div className="table-responsive" style={{ maxHeight: 240 }}>
                <table className="table table-sm table-bordered">
                  <thead className="table-light">
                    <tr>
                      <th>Row</th>
                      <th>Reference</th>
                      <th>Supplier</th>
                      <th>Warehouse</th>
                      <th>SKU</th>
                      <th>Qty</th>
                      <th>Cost</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.slice(0, 25).map((r, i) => (
                      <tr key={i}>
                        <td>{r.rowNumber}</td>
                        <td>{r.purchaseNumber || "Auto"}</td>
                        <td>{r.supplierName || <span className="text-danger">Missing</span>}</td>
                        <td>{r.warehouseName || <span className="text-danger">Missing</span>}</td>
                        <td>{r.sku || <span className="text-danger">Missing</span>}</td>
                        <td>{r.quantity}</td>
                        <td>Rs {r.unitCost}</td>
                        <td>{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary me-2"
              data-bs-dismiss="modal"
              onClick={resetModal}
            >
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={importing || previewRows.length === 0}
              onClick={handleConfirmImport}
            >
              {importing ? (
                <>
                  <span className="spinner-border spinner-border-sm me-1" />
                  Importing…
                </>
              ) : (
                `Confirm Import (${previewRows.length} rows)`
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImportPurchases;
