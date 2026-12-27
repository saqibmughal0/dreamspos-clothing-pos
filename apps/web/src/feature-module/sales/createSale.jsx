import React, { useState, useEffect, useMemo } from "react";
import { DatePicker } from "antd";
import dayjs from "dayjs";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";
import { canBackdateSales, getCurrentUser } from "../../core/utils/rbac";
import {
  CUSTOMER_PRICING_OPTIONS,
  formatPricingCategoryLabel,
  normalizePricingCategory,
} from "../../core/utils/customerPricing";
import {
  getKarachiTodayIsoDate,
  validateSaleDateSelection,
} from "./saleDateHelpers";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function resolveCreateSaleProductRate(prod, pricingCategory) {
  if (!prod) return 0;
  const cat = normalizePricingCategory(pricingCategory);
  if (cat === "SUPER_WHOLESALE" && prod.superWholesalePrice !== undefined && prod.superWholesalePrice !== null) {
    return Number(prod.superWholesalePrice);
  }
  if (cat === "WHOLESALE" && prod.wholesalePrice !== undefined && prod.wholesalePrice !== null) {
    return Number(prod.wholesalePrice);
  }
  if (prod.effectiveSellingPrice !== undefined && prod.effectiveSellingPrice !== null) {
    return Number(prod.effectiveSellingPrice);
  }
  return Number(prod.sellingPrice || 0);
}

const CreateSale = () => {
  const [stores, setStores] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [isUnrestrictedScope, setIsUnrestrictedScope] = useState(false);
  const [scopeConfigError, setScopeConfigError] = useState("");
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [storeId, setStoreId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [channel, setChannel] = useState("MANUAL");
  const [customerId, setCustomerId] = useState("");
  const [pricingCategory, setPricingCategory] = useState("WALK_IN");
  const [branchPricingAccess, setBranchPricingAccess] = useState({
    featureEnabled: false,
    restricted: false,
    allowedCategories: CUSTOMER_PRICING_OPTIONS.map((o) => o.value),
    defaultCategory: "WALK_IN",
    availableCategories: CUSTOMER_PRICING_OPTIONS.map((o) => ({ code: o.value, label: o.label })),
  });
  const [pricingAccessError, setPricingAccessError] = useState("");
  const [saleDateIso, setSaleDateIso] = useState(() => getKarachiTodayIsoDate());
  const [allowBackdate, setAllowBackdate] = useState(() => canBackdateSales(getCurrentUser()));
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
      apiClient.get("/sales/create-context"),
      apiClient.get("/customers", { params: { limit: 300 } }),
      apiClient.get("/users/me").catch(() => null),
    ])
      .then(([ctxRes, cuRes, meRes]) => {
        const ctx = ctxRes.data?.data || {};
        const st = Array.isArray(ctx.stores) ? ctx.stores : [];
        const wh = Array.isArray(ctx.warehouses) ? ctx.warehouses : [];
        const unrestricted = Boolean(ctx.isUnrestricted);
        setStores(st);
        setWarehouses(wh);
        setIsUnrestrictedScope(unrestricted);
        setScopeConfigError(ctx.configError || "");
        setCustomers(Array.isArray(cuRes.data?.data) ? cuRes.data.data : cuRes.data?.data?.items || []);
        const initialStoreId = st[0]?.id || "";
        if (initialStoreId) {
          setStoreId(initialStoreId);
          const eligibleWh = wh.filter(
            (w) => w.storeId === initialStoreId || (unrestricted && !w.storeId)
          );
          const defaultWh =
            eligibleWh.find((w) => w.storeId === initialStoreId) || eligibleWh[0];
          if (defaultWh?.id) setWarehouseId(defaultWh.id);
        }
        if (meRes?.data?.success && meRes.data?.data) {
          setAllowBackdate(canBackdateSales(meRes.data.data));
        }
      })
      .catch(() => setError("Failed to load authorized branch, warehouse, or customer configuration."))
      .finally(() => setLoading(false));
  }, []);

  // Warehouses strictly eligible for the currently selected authorized branch
  const eligibleWarehouses = useMemo(() => {
    if (!storeId) return [];
    return warehouses.filter(
      (w) => w.storeId === storeId || (isUnrestrictedScope && !w.storeId)
    );
  }, [warehouses, storeId, isUnrestrictedScope]);

  const isBranchLocked = !isUnrestrictedScope && stores.length <= 1;
  const isWarehouseLocked = !isUnrestrictedScope && eligibleWarehouses.length <= 1;

  const handleBranchChange = (nextStoreId) => {
    if (isBranchLocked || nextStoreId === storeId) return;
    if (lines.length > 0) {
      const ok = window.confirm(
        "Changing the branch will clear the current cart items so inventory and pricing stay accurate for the new branch. Continue?"
      );
      if (!ok) return;
      setLines([]);
    }
    setError("");
    setStoreId(nextStoreId);
    const nextEligible = warehouses.filter(
      (w) => w.storeId === nextStoreId || (isUnrestrictedScope && !w.storeId)
    );
    const nextDefaultWh =
      nextEligible.find((w) => w.storeId === nextStoreId) || nextEligible[0];
    setWarehouseId(nextDefaultWh?.id || "");
  };

  const handleWarehouseChange = (nextWhId) => {
    if (isWarehouseLocked || nextWhId === warehouseId) return;
    setError("");
    setWarehouseId(nextWhId);
  };

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customers, customerId]
  );

  const effectivePricingCategory = useMemo(() => {
    if (selectedCustomer) {
      return normalizePricingCategory(selectedCustomer.customerType);
    }
    return pricingCategory || branchPricingAccess.defaultCategory || "WALK_IN";
  }, [selectedCustomer, pricingCategory, branchPricingAccess.defaultCategory]);

  const registeredCustomerCategoryBlocked = useMemo(() => {
    if (!selectedCustomer || !branchPricingAccess.featureEnabled) return false;
    const custCat = normalizePricingCategory(selectedCustomer.customerType);
    return !branchPricingAccess.allowedCategories.includes(custCat);
  }, [selectedCustomer, branchPricingAccess]);

  // Load effective branch & role pricing category access whenever branch changes
  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    setPricingAccessError("");
    apiClient
      .get("/settings/branch-pricing-access/effective", { params: { storeId } })
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data;
        if (!data) return;
        const allowed = Array.isArray(data.allowedCategories) ? data.allowedCategories : [];
        const available = Array.isArray(data.availableCategories)
          ? data.availableCategories
          : CUSTOMER_PRICING_OPTIONS.filter((o) => allowed.includes(o.value)).map((o) => ({
              code: o.value,
              label: o.label,
            }));
        if (data.featureEnabled && available.length === 0) {
          setPricingAccessError("No authorized pricing category is configured for this branch and role.");
        }
        const nextDefault =
          data.defaultCategory && allowed.includes(data.defaultCategory)
            ? data.defaultCategory
            : allowed[0] || "WALK_IN";
        setBranchPricingAccess({
          featureEnabled: Boolean(data.featureEnabled),
          restricted: Boolean(data.restricted),
          allowedCategories: allowed,
          defaultCategory: nextDefault,
          availableCategories: available,
        });
        setPricingCategory(nextDefault);
      })
      .catch(() => {
        if (cancelled) return;
        setPricingAccessError("Unable to load branch pricing category configuration.");
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  // Reload products with active branch, authorized warehouse & pricing category so stock & rates stay authoritative
  useEffect(() => {
    if (!storeId || !warehouseId || !effectivePricingCategory || registeredCustomerCategoryBlocked) return;
    let cancelled = false;
    apiClient
      .get("/products", {
        params: {
          storeId,
          warehouseId,
          customerCategory: effectivePricingCategory,
          ...(customerId ? { customerId } : {}),
          limit: 200,
        },
      })
      .then((res) => {
        if (cancelled) return;
        const items = res.data?.data?.items || [];
        setProducts(items);
        setLines((prev) =>
          prev.map((l) => {
            const match = items.find((p) => p.id === l.productId);
            if (!match) return l;
            return {
              ...l,
              availableQty: Number(match.stockQuantity ?? l.availableQty),
              rate: resolveCreateSaleProductRate(match, effectivePricingCategory),
            };
          })
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storeId, warehouseId, effectivePricingCategory, customerId, registeredCustomerCategoryBlocked]);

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
    const resolvedRate = resolveCreateSaleProductRate(prod, effectivePricingCategory);
    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        articleCode: prod.articleCode || "—",
        name: prod.name,
        availableQty: Number(prod.stockQuantity || 0),
        quantity: 1,
        rate: resolvedRate,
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

  const todayKarachiIso = getKarachiTodayIsoDate();

  const handleSaleDateChange = (dateObj) => {
    if (!dateObj) return;
    const nextIso = dateObj.format("YYYY-MM-DD");
    const check = validateSaleDateSelection(nextIso, { allowBackdate });
    if (!check.valid) {
      setError(check.message);
      return;
    }
    setError("");
    setSaleDateIso(nextIso);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || lines.length === 0) return;

    const dateCheck = validateSaleDateSelection(saleDateIso, { allowBackdate });
    if (!dateCheck.valid) {
      setError(dateCheck.message);
      return;
    }

    if (scopeConfigError || !storeId || !warehouseId) {
      setError(
        scopeConfigError ||
          "No authorized branch or inventory warehouse is configured for your account."
      );
      return;
    }
    if (pricingAccessError) {
      setError(pricingAccessError);
      return;
    }
    if (registeredCustomerCategoryBlocked) {
      setError("This customer pricing category is not permitted for your branch.");
      return;
    }

    setError("");
    setSubmitting(true);
    try {
      const payload = {
        storeId,
        warehouseId: warehouseId || undefined,
        channel,
        saleDate: saleDateIso,
        customerId: customerId || null,
        pricingCategory: effectivePricingCategory,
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
        {scopeConfigError && <div className="alert alert-warning py-2 fs-13">{scopeConfigError}</div>}

        <form onSubmit={handleSubmit}>
          <div className="card mb-3">
            <div className="card-body">
              <div className="row g-3">
                <div className="col-12 col-sm-6 col-lg">
                  <label className="form-label fw-medium" htmlFor="create-sale-branch">
                    Branch / Store *
                  </label>
                  <select
                    id="create-sale-branch"
                    aria-label="Branch / Store"
                    className="form-select"
                    value={storeId}
                    disabled={isBranchLocked || stores.length === 0}
                    onChange={(e) => handleBranchChange(e.target.value)}
                    required
                  >
                    {stores.length === 0 ? (
                      <option value="">No Authorized Branch</option>
                    ) : (
                      stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)
                    )}
                  </select>
                </div>
                <div className="col-12 col-sm-6 col-lg">
                  <label className="form-label fw-medium" htmlFor="create-sale-warehouse">
                    Warehouse *
                  </label>
                  <select
                    id="create-sale-warehouse"
                    aria-label="Warehouse"
                    className="form-select"
                    value={warehouseId}
                    disabled={isWarehouseLocked || eligibleWarehouses.length === 0}
                    onChange={(e) => handleWarehouseChange(e.target.value)}
                    required
                  >
                    {eligibleWarehouses.length === 0 ? (
                      <option value="">No Authorized Warehouse</option>
                    ) : (
                      eligibleWarehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
                    )}
                  </select>
                </div>
                <div className="col-12 col-sm-6 col-lg">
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
                <div className="col-12 col-sm-6 col-lg">
                  <label className="form-label fw-medium" htmlFor="create-sale-pricing-category">
                    Pricing Category *
                  </label>
                  <select
                    id="create-sale-pricing-category"
                    aria-label="Pricing Category"
                    className="form-select"
                    value={effectivePricingCategory}
                    disabled={Boolean(selectedCustomer) || branchPricingAccess.availableCategories.length === 0}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setError("");
                      setPricingCategory(nextCat);
                      setLines((prev) =>
                        prev.map((l) => {
                          const match = products.find((p) => p.id === l.productId);
                          return match
                            ? { ...l, rate: resolveCreateSaleProductRate(match, nextCat) }
                            : l;
                        })
                      );
                    }}
                    required
                  >
                    {selectedCustomer ? (
                      <option value={effectivePricingCategory}>
                        {formatPricingCategoryLabel(effectivePricingCategory)} (Customer Assigned)
                      </option>
                    ) : (
                      branchPricingAccess.availableCategories.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.label}
                        </option>
                      ))
                    )}
                  </select>
                  {registeredCustomerCategoryBlocked && (
                    <div className="text-danger small mt-1">
                      This customer pricing category is not permitted for your branch.
                    </div>
                  )}
                  {pricingAccessError && (
                    <div className="text-danger small mt-1">{pricingAccessError}</div>
                  )}
                </div>
                <div className="col-12 col-sm-6 col-lg">
                  <label className="form-label fw-medium">Sales Channel</label>
                  <select className="form-select" value={channel} onChange={(e) => setChannel(e.target.value)}>
                    <option value="MANUAL">Manual Sale</option>
                    <option value="ONLINE">Online Sale</option>
                  </select>
                </div>
                <div className="col-12 col-sm-6 col-lg">
                  <label className="form-label fw-medium" htmlFor="create-sale-date">
                    Sale Date *
                  </label>
                  <DatePicker
                    id="create-sale-date"
                    className="form-control w-100"
                    style={{ height: "38px" }}
                    format="DD/MM/YYYY"
                    allowClear={false}
                    value={saleDateIso ? dayjs(saleDateIso, "YYYY-MM-DD") : dayjs(todayKarachiIso, "YYYY-MM-DD")}
                    onChange={handleSaleDateChange}
                    disabled={!allowBackdate}
                    disabledDate={(current) => {
                      if (!current) return false;
                      const iso = current.format("YYYY-MM-DD");
                      if (iso > todayKarachiIso) return true;
                      if (!allowBackdate && iso < todayKarachiIso) return true;
                      return false;
                    }}
                    placeholder="DD/MM/YYYY"
                    inputReadOnly={!allowBackdate}
                  />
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
                        {fmtRs(resolveCreateSaleProductRate(p, effectivePricingCategory))} | Avail: {Number(p.stockQuantity || 0)}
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
                  <button
                    type="submit"
                    className="btn btn-primary w-100 fw-semibold"
                    disabled={submitting || lines.length === 0 || Boolean(scopeConfigError) || !storeId || !warehouseId}
                  >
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
