import React, { useState, useEffect, useMemo } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CreateSale = () => {
  const [stores, setStores] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [storeId, setStoreId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [channel, setChannel] = useState("MANUAL");
  const [customerId, setCustomerId] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [lines, setLines] = useState([]);
  const [overallDiscount, setOverallDiscount] = useState(0);
  const [salesTax, setSalesTax] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [paidInput, setPaidInput] = useState("");
  const [useAdvance, setUseAdvance] = useState(0);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completedReceipt, setCompletedReceipt] = useState(null);

  useEffect(() => {
    Promise.all([
      apiClient.get("/catalog/stores"),
      apiClient.get("/catalog/warehouses"),
      apiClient.get("/customers", { params: { limit: 300 } }),
      apiClient.get("/products", { params: { limit: 200 } }),
    ])
      .then(([stRes, whRes, cuRes, prRes]) => {
        const st = stRes.data?.data?.items || [];
        const wh = whRes.data?.data?.items || [];
        setStores(st);
        setWarehouses(wh);
        setCustomers(Array.isArray(cuRes.data?.data) ? cuRes.data.data : cuRes.data?.data?.items || []);
        setProducts(prRes.data?.data?.items || []);
        if (st[0]?.id) setStoreId(st[0].id);
        if (wh[0]?.id) setWarehouseId(wh[0].id);
      })
      .catch(() => setError("Failed to load stores, warehouses, customers, or products."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!storeId) return;
    apiClient
      .get("/products", { params: { storeId, limit: 200 } })
      .then((res) => setProducts(res.data?.data?.items || []))
      .catch(() => {});
  }, [storeId]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customers, customerId]
  );

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 12);
    return products
      .filter(
        (p) =>
          (p.articleCode || "").toLowerCase().includes(q) ||
          (p.name || "").toLowerCase().includes(q) ||
          (p.sku || "").toLowerCase().includes(q) ||
          (p.barcode || "").toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [products, productSearch]);

  const handleAddProduct = (prod) => {
    if (lines.some((l) => l.productId === prod.id)) return;
    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        articleCode: prod.articleCode || "—",
        name: prod.name,
        availableQty: Number(prod.stockQuantity || 0),
        quantity: 1,
        rate: Number(prod.sellingPrice || 0),
        unitDiscount: 0,
      },
    ]);
    setProductSearch("");
  };

  const totals = useMemo(() => {
    let gross = 0;
    let itemDisc = 0;
    for (const l of lines) {
      const q = Math.max(0, Number(l.quantity || 0));
      const r = Math.max(0, Number(l.rate || 0));
      const d = Math.min(r, Math.max(0, Number(l.unitDiscount || 0)));
      gross += q * r;
      itemDisc += q * d;
    }
    const subtotal = Math.max(0, gross - itemDisc);
    const custVal = Number(selectedCustomer?.discountValue ?? selectedCustomer?.discountPercent ?? 0);
    const custType = selectedCustomer?.discountType === "FIXED" ? "FIXED" : "PERCENTAGE";
    const autoCustDisc =
      custVal > 0
        ? Math.min(subtotal, custType === "FIXED" ? custVal : Math.round(((subtotal * custVal) / 100) * 100) / 100)
        : 0;
    const effectiveOrderDisc = autoCustDisc > 0 ? autoCustDisc : Math.min(subtotal, Math.max(0, Number(overallDiscount || 0)));
    const tax = Math.max(0, Number(salesTax || 0));
    const grandTotal = Math.max(0, subtotal - effectiveOrderDisc + tax);
    const paid = Math.max(0, Number(paidInput === "" ? grandTotal : paidInput));
    const adv = Math.max(0, Number(useAdvance || 0));
    const outstanding = Math.max(0, grandTotal - Math.min(grandTotal, paid + adv));
    return { gross, itemDisc, subtotal, autoCustDisc, effectiveOrderDisc, tax, grandTotal, paid, adv, outstanding };
  }, [lines, selectedCustomer, overallDiscount, salesTax, paidInput, useAdvance]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || lines.length === 0) return;
    setError("");
    setSubmitting(true);
    try {
      const payload = {
        storeId,
        warehouseId: warehouseId || undefined,
        channel,
        customerId: customerId || null,
        items: lines.map((l) => ({
          productId: l.productId,
          quantity: Number(l.quantity),
          unitPrice: Number(l.rate),
          discountAmount: Number(l.quantity) * Number(l.unitDiscount || 0),
          taxAmount: 0,
        })),
        orderDiscount: totals.autoCustDisc > 0 ? 0 : Number(overallDiscount || 0),
        orderTax: Number(salesTax || 0),
        useAdvanceAmount: Number(useAdvance || 0),
        shippingFee: 0,
        notes: notes.trim() || undefined,
        payments: totals.paid > 0 ? [{ method: paymentMethod, amount: totals.paid }] : [],
      };
      const res = await apiClient.post("/sales", payload);
      if (res.data?.success && res.data.data) {
        const s = res.data.data;
        setCompletedReceipt({
          ...s,
          storeName: s.store?.name || stores.find((x) => x.id === storeId)?.name || "",
          items: (s.items || []).map((it) => ({
            name: it.product?.name || "Item",
            articleCode: it.product?.articleCode || null,
            quantity: Number(it.quantity),
            unitPrice: Number(it.unitPrice),
            discountAmount: Number(it.discountAmount || 0),
            totalPrice: Number(it.totalPrice),
          })),
        });
        setLines([]);
        setOverallDiscount(0);
        setSalesTax(0);
        setPaidInput("");
        setUseAdvance(0);
        setNotes("");
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create sale.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Create Sale</h4>
            <h6>Create manual or online sales with authoritative POS pricing, discounts, tax, and customer credit rules</h6>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="card mb-3">
            <div className="card-body">
              <div className="row g-3">
                <div className="col-md-3">
                  <label className="form-label fw-medium">Branch / Store *</label>
                  <select className="form-select" value={storeId} onChange={(e) => setStoreId(e.target.value)} required>
                    {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label fw-medium">Warehouse *</label>
                  <select className="form-select" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label fw-medium">Customer</label>
                  <select className="form-select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                    <option value="">Walk-in Customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.phone ? ` (${c.phone})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label fw-medium">Sales Channel</label>
                  <select className="form-select" value={channel} onChange={(e) => setChannel(e.target.value)}>
                    <option value="MANUAL">Manual Sale</option>
                    <option value="ONLINE">Online Sale</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-body">
              <label className="form-label fw-medium">Search &amp; Add Article (Article Code, SKU, Barcode, or Name)</label>
              <input
                type="text"
                className="form-control mb-2"
                placeholder="Type Article Code, Product Name, SKU, or scan barcode..."
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
              />
              {productSearch.trim() && (
                <div className="list-group mb-3" style={{ maxHeight: 200, overflowY: "auto" }}>
                  {filteredProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2"
                      onClick={() => handleAddProduct(p)}
                    >
                      <span>
                        <strong>{p.articleCode || p.sku}</strong> — {p.name}
                      </span>
                      <span className="text-muted fs-12">
                        {fmtRs(p.sellingPrice)} | Avail: {Number(p.stockQuantity || 0)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="table-responsive">
                <table className="table table-bordered align-middle fs-13 mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Article Code</th>
                      <th>Product Name</th>
                      <th className="text-end">Available Qty</th>
                      <th style={{ width: 95 }}>Sale Qty</th>
                      <th className="text-end">Rate</th>
                      <th style={{ width: 125 }}>Item Disc / Pcs</th>
                      <th className="text-end">Amount</th>
                      <th style={{ width: 45 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan={8} className="text-center py-3 text-muted">Loading...</td></tr>
                    ) : lines.length === 0 ? (
                      <tr><td colSpan={8} className="text-center py-3 text-muted">Search and add articles above to build the sale.</td></tr>
                    ) : (
                      lines.map((l, idx) => {
                        const amt = Math.max(0, Number(l.quantity || 0) * (Number(l.rate || 0) - Number(l.unitDiscount || 0)));
                        return (
                          <tr key={l.productId}>
                            <td className="fw-semibold">{l.articleCode}</td>
                            <td>{l.name}</td>
                            <td className="text-end">{l.availableQty}</td>
                            <td>
                              <input
                                type="number"
                                min="1"
                                max={Math.max(1, l.availableQty)}
                                className="form-control form-control-sm"
                                value={l.quantity}
                                onChange={(e) => {
                                  const next = [...lines];
                                  next[idx] = { ...next[idx], quantity: e.target.value };
                                  setLines(next);
                                }}
                              />
                            </td>
                            <td className="text-end">{fmtRs(l.rate)}</td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                max={l.rate}
                                className="form-control form-control-sm"
                                value={l.unitDiscount}
                                onChange={(e) => {
                                  const next = [...lines];
                                  next[idx] = { ...next[idx], unitDiscount: e.target.value };
                                  setLines(next);
                                }}
                              />
                            </td>
                            <td className="text-end fw-bold">{fmtRs(amt)}</td>
                            <td className="text-center">
                              <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="row g-3">
            <div className="col-md-7">
              <div className="card">
                <div className="card-body">
                  <div className="row g-3">
                    <div className="col-md-4">
                      <label className="form-label fs-13">Overall Discount (Rs)</label>
                      <input
                        type="number"
                        min="0"
                        className="form-control"
                        value={overallDiscount}
                        disabled={totals.autoCustDisc > 0}
                        onChange={(e) => setOverallDiscount(e.target.value)}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label fs-13">Sales Tax (Rs)</label>
                      <input type="number" min="0" className="form-control" value={salesTax} onChange={(e) => setSalesTax(e.target.value)} />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label fs-13">Payment Method</label>
                      <select className="form-select" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fs-13">Paid Amount (Rs) — leave blank for full payment</label>
                      <input type="number" min="0" className="form-control" placeholder={String(totals.grandTotal)} value={paidInput} onChange={(e) => setPaidInput(e.target.value)} />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fs-13">Notes</label>
                      <input type="text" className="form-control" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional invoice remarks" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="col-md-5">
              <div className="card">
                <div className="card-body fs-13">
                  <div className="d-flex justify-content-between mb-1"><span>Gross Amount</span><strong>{fmtRs(totals.gross)}</strong></div>
                  <div className="d-flex justify-content-between mb-1"><span>Item Discounts</span><strong className="text-danger">-{fmtRs(totals.itemDisc)}</strong></div>
                  <div className="d-flex justify-content-between mb-1"><span>Sub Total</span><strong>{fmtRs(totals.subtotal)}</strong></div>
                  <div className="d-flex justify-content-between mb-1"><span>{totals.autoCustDisc > 0 ? "Customer Auto Discount" : "Overall Discount"}</span><strong className="text-danger">-{fmtRs(totals.effectiveOrderDisc)}</strong></div>
                  <div className="d-flex justify-content-between mb-1"><span>Sales Tax</span><strong>{fmtRs(totals.tax)}</strong></div>
                  <hr className="my-2" />
                  <div className="d-flex justify-content-between fs-16 fw-bold mb-1"><span>Grand Total</span><span>{fmtRs(totals.grandTotal)}</span></div>
                  <div className="d-flex justify-content-between text-danger fw-semibold mb-3"><span>Outstanding Due</span><span>{fmtRs(totals.outstanding)}</span></div>
                  <button type="submit" className="btn btn-primary w-100 fw-semibold" disabled={submitting || lines.length === 0}>
                    {submitting ? "Generating Invoice..." : "Complete Sale & Generate Invoice"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>
      </div>
      <CommonFooter />

      {completedReceipt && (
        <ThermalReceiptModal saleData={completedReceipt} onClose={() => setCompletedReceipt(null)} />
      )}
    </div>
  );
};

export default CreateSale;
