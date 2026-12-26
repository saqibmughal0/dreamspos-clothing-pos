import React, { useState, useEffect, useMemo } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import { BarcodeSvg, buildCode128SvgMarkup } from "../../core/common/BarcodeSvg";

export const MAX_PREVIEW_LABELS = 24;

export function parsePositiveLabelQty(raw) {
  const str = String(raw ?? "").trim();
  if (!str) {
    return { valid: false, value: null, error: "Quantity is required." };
  }
  if (!/^\d+$/.test(str)) {
    return {
      valid: false,
      value: null,
      error: "Quantity must be a positive whole number.",
    };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 1) {
    return {
      valid: false,
      value: null,
      error: "Quantity must be at least 1.",
    };
  }
  return { valid: true, value: num, error: "" };
}

export function buildBarcodeLabelsHtml(items, options) {
  const { activeStoreName, showStoreName, showProductName, showPrice } = options;
  return items
    .map((item) => {
      const parsed = parsePositiveLabelQty(item.qtyInput ?? item.qty);
      if (!parsed.valid) return "";
      const svgMarkup = buildCode128SvgMarkup(item.barcode, {
        height: 53,
        moduleWidth: 1.725,
        quietZoneModules: 10,
      });
      const singleLabelHtml = `
            <div class="barcode-label">
              ${showStoreName ? `<div class="lbl-store">${escapeHtml(activeStoreName)}</div>` : ""}
              ${showProductName ? `<div class="lbl-product">${escapeHtml(item.name)}</div>` : ""}
              <div class="lbl-svg">${svgMarkup}</div>
              <div class="lbl-code">${escapeHtml(item.barcode)}</div>
              ${showPrice ? `<div class="lbl-price">Rs ${Number(item.price || 0).toLocaleString("en-PK")}</div>` : ""}
            </div>
          `;
      return singleLabelHtml.repeat(parsed.value);
    })
    .join("");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PrintBarcode = () => {
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [products, setProducts] = useState([]);
  const [selectedWarehouse, setSelectedWarehouse] = useState("");
  const [selectedStore, setSelectedStore] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState([]);
  const [showStoreName, setShowStoreName] = useState(true);
  const [showProductName, setShowProductName] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [qtyError, setQtyError] = useState("");

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [whRes, stRes, prodRes] = await Promise.all([
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/catalog/stores"),
        apiClient.get("/products", { params: { limit: 100 } }),
      ]);
      const whs = whRes.data?.data?.items || [];
      const sts = stRes.data?.data?.items || [];
      const prods = prodRes.data?.data?.items || [];
      setWarehouses(whs);
      setStores(sts);
      setProducts(prods);
      if (whs[0]) setSelectedWarehouse(whs[0].id);
      if (sts[0]) setSelectedStore(sts[0].id);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load products for barcode printing.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const addProductToQueue = (prod) => {
    setQtyError("");
    setSelectedItems((prev) => {
      const exists = prev.find((x) => x.id === prod.id);
      if (exists) {
        const parsed = parsePositiveLabelQty(exists.qtyInput ?? exists.qty);
        const nextQty = (parsed.valid ? parsed.value : 0) + 1;
        return prev.map((x) =>
          x.id === prod.id ? { ...x, qty: nextQty, qtyInput: String(nextQty) } : x
        );
      }
      return [
        ...prev,
        {
          id: prod.id,
          name: prod.name,
          sku: prod.sku,
          barcode: prod.barcode || prod.sku,
          price: Number(prod.sellingPrice || 0),
          qty: 1,
          qtyInput: "1",
        },
      ];
    });
  };

  const updateQty = (id, delta) => {
    setQtyError("");
    setSelectedItems((prev) =>
      prev.map((x) => {
        if (x.id !== id) return x;
        const parsed = parsePositiveLabelQty(x.qtyInput ?? x.qty);
        const baseQty = parsed.valid ? parsed.value : 0;
        const nextQty = Math.max(1, baseQty + delta);
        return { ...x, qty: nextQty, qtyInput: String(nextQty) };
      })
    );
  };

  const handleQtyInputChange = (id, rawValue) => {
    setQtyError("");
    const cleaned = String(rawValue ?? "").replace(/\s+/g, "");
    setSelectedItems((prev) =>
      prev.map((x) => {
        if (x.id !== id) return x;
        const parsed = parsePositiveLabelQty(cleaned);
        return {
          ...x,
          qtyInput: cleaned,
          qty: parsed.valid ? parsed.value : 0,
        };
      })
    );
  };

  const removeItem = (id) => {
    setQtyError("");
    setSelectedItems((prev) => prev.filter((x) => x.id !== id));
  };

  const validationSummary = useMemo(() => {
    let totalLabels = 0;
    let firstInvalidItem = null;
    for (const item of selectedItems) {
      const parsed = parsePositiveLabelQty(item.qtyInput ?? item.qty);
      if (!parsed.valid) {
        if (!firstInvalidItem) {
          firstInvalidItem = { item, error: parsed.error };
        }
      } else {
        totalLabels += parsed.value;
      }
    }
    return {
      hasInvalidQty: Boolean(firstInvalidItem),
      firstInvalidItem,
      totalLabels,
    };
  }, [selectedItems]);

  const previewLabels = useMemo(() => {
    const out = [];
    for (const item of selectedItems) {
      if (out.length >= MAX_PREVIEW_LABELS) break;
      const parsed = parsePositiveLabelQty(item.qtyInput ?? item.qty);
      if (!parsed.valid) continue;
      const take = Math.min(parsed.value, MAX_PREVIEW_LABELS - out.length);
      for (let i = 0; i < take; i++) {
        out.push({ item, key: `${item.id}-${i}` });
      }
    }
    return out;
  }, [selectedItems]);

  const filteredProducts = products.filter(
    (p) =>
      !searchQuery.trim() ||
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.sku || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.barcode || "").toLowerCase().includes(searchQuery.toLowerCase())
  );

  const activeStoreName = stores.find((s) => s.id === selectedStore)?.name || "M. BILAL POS";

  const handlePrintBarcodes = () => {
    if (selectedItems.length === 0) return;

    if (validationSummary.hasInvalidQty) {
      const bad = validationSummary.firstInvalidItem;
      setQtyError(
        `Invalid label quantity for "${bad.item.name}": ${bad.error} Enter a positive whole number (e.g. 1, 10, 100, 500).`
      );
      return;
    }
    setQtyError("");

    const labelsHtml = buildBarcodeLabelsHtml(selectedItems, {
      activeStoreName,
      showStoreName,
      showProductName,
      showPrice,
    });

    const printHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Barcode Labels</title>
  <style>
    @page {
      margin: 4mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: Arial, Helvetica, sans-serif;
    }
    .barcode-sheet {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(56mm, 1fr));
      gap: 3mm;
      width: 100%;
      padding: 0;
      margin: 0;
    }
    .barcode-label {
      border: 0.5pt solid #d1d5db;
      border-radius: 2mm;
      background: #ffffff;
      padding: 2.5mm 2mm;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      break-inside: avoid;
      page-break-inside: avoid;
      overflow: hidden;
    }
    .lbl-store {
      font-size: 9pt;
      font-weight: 700;
      line-height: 1.2;
      margin-bottom: 1mm;
      color: #000000;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lbl-product {
      font-size: 8.5pt;
      font-weight: 500;
      line-height: 1.2;
      margin-bottom: 1.5mm;
      color: #111827;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lbl-svg {
      width: 100%;
      display: flex;
      justify-content: center;
      align-items: center;
      margin: 0.5mm 0 1mm;
    }
    .lbl-svg svg {
      display: block;
      margin: 0 auto;
      max-width: 100%;
      height: 53px;
      width: auto;
    }
    .lbl-code {
      font-size: 8.5pt;
      font-weight: 600;
      letter-spacing: 0.5px;
      line-height: 1.2;
      color: #000000;
    }
    .lbl-price {
      font-size: 10pt;
      font-weight: 700;
      line-height: 1.25;
      margin-top: 1mm;
      color: #000000;
    }
    @media print {
      html, body {
        width: 100%;
        height: auto;
      }
      .barcode-label {
        border-color: #e5e7eb;
      }
    }
  </style>
</head>
<body>
  <div class="barcode-sheet">${labelsHtml}</div>
</body>
</html>`;

    const existing = document.getElementById("dreamspos-barcode-print-frame");
    if (existing) existing.remove();

    const iframe = document.createElement("iframe");
    iframe.id = "dreamspos-barcode-print-frame";
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      return;
    }

    frameDoc.open();
    frameDoc.write(printHtml);
    frameDoc.close();

    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 500);
    };

    setTimeout(() => {
      try {
        const win = iframe.contentWindow;
        if (win) {
          win.onafterprint = cleanup;
          win.focus();
          win.print();
        } else {
          cleanup();
        }
      } catch {
        cleanup();
      }
    }, 150);
  };

  return (
    <div className="page-wrapper notes-page-wrapper">
      <div className="content">
        <div className="page-header d-print-none">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4 className="fw-bold">Print Barcode</h4>
              <h6>Generate and print Code128 garment hangtag barcodes</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <RefreshIcon onClick={loadData} />
            <CollapesIcon />
          </ul>
        </div>

        {error && <div className="alert alert-danger d-print-none">{error}</div>}
        {qtyError && <div className="alert alert-warning d-print-none py-2">{qtyError}</div>}

        <div className="card mb-4 d-print-none">
          <div className="card-body">
            <div className="row g-3 mb-3">
              <div className="col-md-4">
                <label className="form-label">Warehouse</label>
                <select className="form-select" value={selectedWarehouse} onChange={(e) => setSelectedWarehouse(e.target.value)}>
                  {warehouses.length === 0 && <option value="">No warehouses</option>}
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">Store</label>
                <select className="form-select" value={selectedStore} onChange={(e) => setSelectedStore(e.target.value)}>
                  {stores.length === 0 && <option value="">M. BILAL POS</option>}
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">Search Product / SKU / Barcode</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Type product name or SKU..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {!loading && products.length === 0 ? (
              <div className="text-center py-4 text-muted">No products found in inventory. Add products first.</div>
            ) : (
              <div className="d-flex flex-wrap gap-2 mb-3">
                {filteredProducts.slice(0, 12).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    onClick={() => addProductToQueue(p)}
                  >
                    + {p.name} ({p.sku})
                  </button>
                ))}
              </div>
            )}

            {selectedItems.length > 0 && (
              <div className="table-responsive mb-3">
                <table className="table table-bordered align-middle mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th>Barcode</th>
                      <th>Price</th>
                      <th>Labels Qty</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedItems.map((item) => {
                      const rawInput = item.qtyInput ?? String(item.qty ?? 1);
                      const parsedQty = parsePositiveLabelQty(rawInput);
                      const isInvalid = !parsedQty.valid;
                      return (
                        <tr key={item.id}>
                          <td>{item.name}</td>
                          <td>{item.sku}</td>
                          <td>{item.barcode}</td>
                          <td>Rs {item.price.toFixed(2)}</td>
                          <td style={{ minWidth: 170 }}>
                            <div className="input-group input-group-sm" style={{ width: 156 }}>
                              <button
                                type="button"
                                className="btn btn-outline-secondary"
                                aria-label={`Decrease quantity for ${item.name}`}
                                onClick={() => updateQty(item.id, -1)}
                              >
                                -
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                className={`form-control text-center fw-semibold${isInvalid ? " is-invalid" : ""}`}
                                style={{ minWidth: 82 }}
                                aria-label={`Labels Qty for ${item.name}`}
                                value={rawInput}
                                onChange={(e) => handleQtyInputChange(item.id, e.target.value)}
                              />
                              <button
                                type="button"
                                className="btn btn-outline-secondary"
                                aria-label={`Increase quantity for ${item.name}`}
                                onClick={() => updateQty(item.id, 1)}
                              >
                                +
                              </button>
                            </div>
                            {isInvalid && (
                              <div className="text-danger small mt-1" style={{ fontSize: "0.75rem" }}>
                                {parsedQty.error}
                              </div>
                            )}
                          </td>
                          <td>
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeItem(item.id)}>Remove</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="d-flex align-items-center justify-content-between flex-wrap gap-3">
              <div className="d-flex gap-3">
                <div className="form-check form-switch">
                  <input className="form-check-input" type="checkbox" checked={showStoreName} onChange={(e) => setShowStoreName(e.target.checked)} id="swStore" />
                  <label className="form-check-label" htmlFor="swStore">Store Name</label>
                </div>
                <div className="form-check form-switch">
                  <input className="form-check-input" type="checkbox" checked={showProductName} onChange={(e) => setShowProductName(e.target.checked)} id="swProd" />
                  <label className="form-check-label" htmlFor="swProd">Product Name</label>
                </div>
                <div className="form-check form-switch">
                  <input className="form-check-input" type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} id="swPrice" />
                  <label className="form-check-label" htmlFor="swPrice">Price (Rs)</label>
                </div>
              </div>
              <div className="d-flex gap-2">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setSelectedItems([]);
                    setQtyError("");
                  }}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={selectedItems.length === 0 || validationSummary.hasInvalidQty}
                  onClick={handlePrintBarcodes}
                >
                  <i className="ti ti-printer me-1" /> Print Barcodes
                  {validationSummary.totalLabels > 0 ? ` (${validationSummary.totalLabels})` : ""}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Printable Label Grid (Capped on-screen preview for smooth performance with large print batches) */}
        {selectedItems.length > 0 && validationSummary.totalLabels > 0 && (
          <>
            {validationSummary.totalLabels > MAX_PREVIEW_LABELS && (
              <div className="alert alert-info py-2 small d-print-none mb-3">
                Showing <strong>{MAX_PREVIEW_LABELS}</strong> of{" "}
                <strong>{validationSummary.totalLabels.toLocaleString()}</strong> labels in the on-screen
                preview for smooth performance. Clicking <strong>Print Barcodes</strong> will generate
                all <strong>{validationSummary.totalLabels.toLocaleString()}</strong> labels.
              </div>
            )}
            <div className="row g-3">
              {previewLabels.map(({ item, key }) => (
                <div key={key} className="col-md-3 col-sm-4 col-6">
                  <div className="border bg-white p-3 text-center rounded">
                    {showStoreName && <div className="fw-bold fs-12 mb-1">{activeStoreName}</div>}
                    {showProductName && <div className="fs-13 text-truncate mb-1">{item.name}</div>}
                    <div className="my-1 px-2 d-flex justify-content-center">
                      <BarcodeSvg value={item.barcode} height={53} moduleWidth={1.725} quietZoneModules={10} />
                    </div>
                    <div className="fs-11 text-muted">{item.barcode}</div>
                    {showPrice && <div className="fw-bold fs-14 mt-1">Rs {item.price.toLocaleString()}</div>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <CommonFooter />
    </div>
  );
};

export default PrintBarcode;
