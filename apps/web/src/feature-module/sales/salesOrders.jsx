import React, { useState, useEffect, useCallback, useMemo } from "react";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";
import {
  CUSTOMER_PRICING_OPTIONS,
  formatPricingCategoryLabel,
  normalizePricingCategory,
} from "../../core/utils/customerPricing";
import { resolveCreateSaleProductRate } from "./createSale";

const fmtRs = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_BADGE = {
  DRAFT: "bg-secondary",
  PENDING: "bg-info",
  CONFIRMED: "bg-primary",
  PROCESSING: "bg-primary",
  PARTIALLY_FULFILLED: "bg-warning text-dark",
  FULFILLED: "bg-success",
  CANCELLED: "bg-danger",
};

const SalesOrders = () => {
  const [orders, setOrders] = useState([]);
  const [stores, setStores] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [isUnrestrictedScope, setIsUnrestrictedScope] = useState(false);
  const [scopeConfigError, setScopeConfigError] = useState("");
  const [pricingAccess, setPricingAccess] = useState({
    featureEnabled: false,
    restricted: false,
    allowedCategories: CUSTOMER_PRICING_OPTIONS.map((o) => o.value),
    defaultCategory: "WALK_IN",
    availableCategories: CUSTOMER_PRICING_OPTIONS.map((o) => ({ code: o.value, label: o.label })),
  });
  const [pricingCategory, setPricingCategory] = useState("WALK_IN");
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateRangeError, setDateRangeError] = useState("");

  // Create Order Modal
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    storeId: "",
    warehouseId: "",
    customerId: "",
    expectedDeliveryDate: "",
    orderDiscount: 0,
    orderTax: 0,
    notes: "",
    items: [{ productId: "", orderedQty: 1, unitPrice: 0, perUnitDiscount: 0 }],
  });
  const [submitting, setSubmitting] = useState(false);

  // Advance Modal
  const [advanceOrder, setAdvanceOrder] = useState(null);
  const [advanceAmount, setAdvanceAmount] = useState("");
  const [advanceMethod, setAdvanceMethod] = useState("CASH");

  // Fulfill Modal
  const [fulfillOrder, setFulfillOrder] = useState(null);
  const [fulfillLines, setFulfillLines] = useState([]);
  const [fulfillPayAmount, setFulfillPayAmount] = useState("");
  const [fulfillPayMethod, setFulfillPayMethod] = useState("CASH");
  const [generatedInvoice, setGeneratedInvoice] = useState(null);

  // Document Preview Modal
  const [docOrder, setDocOrder] = useState(null);

  const loadData = useCallback(async () => {
    if (fromDate && toDate && fromDate > toDate) {
      setDateRangeError("From Date cannot be later than To Date.");
      return;
    }
    setDateRangeError("");
    setLoading(true);
    setError("");
    try {
      const params = { limit: 200 };
      if (statusFilter !== "ALL") params.status = statusFilter;
      if (search.trim()) params.search = search.trim();
      if (fromDate) params.fromDate = fromDate;
      if (toDate) params.toDate = toDate;
      const [oRes, ctxRes, cuRes] = await Promise.all([
        apiClient.get("/sales/orders", { params }),
        apiClient.get("/sales/create-context").catch(() => ({ data: { data: { stores: [], warehouses: [], isUnrestricted: false, configError: "" } } })),
        apiClient.get("/customers", { params: { limit: 300 } }),
      ]);
      const ctx = ctxRes.data?.data || {};
      setOrders(oRes.data?.data?.items || []);
      setStores(Array.isArray(ctx.stores) ? ctx.stores : []);
      setWarehouses(Array.isArray(ctx.warehouses) ? ctx.warehouses : []);
      setIsUnrestrictedScope(Boolean(ctx.isUnrestricted));
      setScopeConfigError(ctx.configError || "");
      setCustomers(Array.isArray(cuRes.data?.data) ? cuRes.data.data : cuRes.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load sales orders.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, fromDate, toDate]);

  const handleResetDates = () => {
    setFromDate("");
    setToDate("");
    setDateRangeError("");
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

  const eligibleWarehouses = useMemo(() => {
    if (!createForm.storeId) return [];
    return warehouses.filter(
      (w) => w.storeId === createForm.storeId || (isUnrestrictedScope && !w.storeId)
    );
  }, [warehouses, createForm.storeId, isUnrestrictedScope]);

  const isBranchLocked = !isUnrestrictedScope && stores.length <= 1;
  const isWarehouseLocked = !isUnrestrictedScope && eligibleWarehouses.length <= 1;

  const selectedOrderCustomer = useMemo(
    () => customers.find((c) => c.id === createForm.customerId) || null,
    [customers, createForm.customerId]
  );

  const effectiveOrderPricingCategory = useMemo(() => {
    if (selectedOrderCustomer) return normalizePricingCategory(selectedOrderCustomer.customerType);
    return pricingCategory || pricingAccess.defaultCategory || "WALK_IN";
  }, [selectedOrderCustomer, pricingCategory, pricingAccess.defaultCategory]);

  const orderCustomerCategoryBlocked = useMemo(() => {
    if (!selectedOrderCustomer || !pricingAccess.featureEnabled) return false;
    return !pricingAccess.allowedCategories.includes(effectiveOrderPricingCategory);
  }, [selectedOrderCustomer, pricingAccess, effectiveOrderPricingCategory]);

  // Refresh effective pricing category access when modal branch changes
  useEffect(() => {
    if (!showCreate || !createForm.storeId) return;
    let cancelled = false;
    apiClient
      .get("/settings/branch-pricing-access/effective", { params: { storeId: createForm.storeId } })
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
        const nextDefault =
          data.defaultCategory && allowed.includes(data.defaultCategory)
            ? data.defaultCategory
            : allowed[0] || "WALK_IN";
        setPricingAccess({
          featureEnabled: Boolean(data.featureEnabled),
          restricted: Boolean(data.restricted),
          allowedCategories: allowed,
          defaultCategory: nextDefault,
          availableCategories: available,
        });
        setPricingCategory(nextDefault);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showCreate, createForm.storeId]);

  // Reload products strictly scoped to selected authorized branch, warehouse & pricing category
  useEffect(() => {
    if (!showCreate || !createForm.storeId || !createForm.warehouseId || orderCustomerCategoryBlocked) return;
    let cancelled = false;
    apiClient
      .get("/products", {
        params: {
          storeId: createForm.storeId,
          warehouseId: createForm.warehouseId,
          customerCategory: effectiveOrderPricingCategory,
          limit: 200,
        },
      })
      .then((res) => {
        if (cancelled) return;
        const items = res.data?.data?.items || [];
        setProducts(items);
        setCreateForm((prev) => ({
          ...prev,
          items: prev.items.map((it) => {
            if (!it.productId) return it;
            const match = items.find((p) => p.id === it.productId);
            return match
              ? { ...it, unitPrice: resolveCreateSaleProductRate(match, effectiveOrderPricingCategory) }
              : it;
          }),
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showCreate, createForm.storeId, createForm.warehouseId, effectiveOrderPricingCategory, orderCustomerCategoryBlocked]);

  const handleOrderBranchChange = (nextStoreId) => {
    if (isBranchLocked || nextStoreId === createForm.storeId) return;
    const hasSelectedArticles = createForm.items.some((i) => i.productId);
    if (hasSelectedArticles) {
      const ok = window.confirm(
        "Changing the branch will clear selected articles so stock and pricing stay accurate for the new branch. Continue?"
      );
      if (!ok) return;
    }
    const nextEligible = warehouses.filter(
      (w) => w.storeId === nextStoreId || (isUnrestrictedScope && !w.storeId)
    );
    const nextDefaultWh = nextEligible.find((w) => w.storeId === nextStoreId) || nextEligible[0];
    setCreateForm((prev) => ({
      ...prev,
      storeId: nextStoreId,
      warehouseId: nextDefaultWh?.id || "",
      items: hasSelectedArticles
        ? [{ productId: "", orderedQty: 1, unitPrice: 0, perUnitDiscount: 0 }]
        : prev.items,
    }));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (scopeConfigError || !createForm.storeId || !createForm.warehouseId) {
      setError(
        scopeConfigError ||
          "No authorized branch or fulfillment warehouse is configured for your account."
      );
      return;
    }
    if (orderCustomerCategoryBlocked) {
      setError("This customer pricing category is not permitted for your branch.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await apiClient.post("/sales/orders", {
        ...createForm,
        customerId: createForm.customerId || null,
        pricingCategory: effectiveOrderPricingCategory,
        expectedDeliveryDate: createForm.expectedDeliveryDate || null,
        orderDiscount: Number(createForm.orderDiscount || 0),
        orderTax: Number(createForm.orderTax || 0),
        items: createForm.items
          .filter((i) => i.productId && Number(i.orderedQty) > 0)
          .map((i) => ({
            productId: i.productId,
            orderedQty: Number(i.orderedQty),
            unitPrice: Number(i.unitPrice || 0),
            perUnitDiscount: Number(i.perUnitDiscount || 0),
          })),
      });
      setShowCreate(false);
      setNotice("Sales Order created as Draft (no stock reserved yet).");
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to create sales order.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (order) => {
    setError("");
    try {
      await apiClient.post(`/sales/orders/${order.id}/confirm`);
      setNotice(`Sales Order ${order.orderNumber} confirmed and stock reserved.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to confirm sales order.");
    }
  };

  const handleCancel = async (order) => {
    const reason = window.prompt(`Cancel reason for Sales Order ${order.orderNumber}:`);
    if (reason === null) return;
    setError("");
    try {
      await apiClient.post(`/sales/orders/${order.id}/cancel`, { reason });
      setNotice(`Sales Order ${order.orderNumber} cancelled and unfulfilled reservations released.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to cancel sales order.");
    }
  };

  const handleReceiveAdvance = async (e) => {
    e.preventDefault();
    if (!advanceOrder || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await apiClient.post(`/sales/orders/${advanceOrder.id}/advance`, {
        amount: Number(advanceAmount || 0),
        paymentMethod: advanceMethod,
      });
      setAdvanceOrder(null);
      setAdvanceAmount("");
      setNotice(`Advance recorded against ${advanceOrder.orderNumber}.`);
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to record advance.");
    } finally {
      setSubmitting(false);
    }
  };

  const openFulfillModal = (order) => {
    setFulfillOrder(order);
    setFulfillLines(
      (order.items || [])
        .filter((i) => i.remainingQty > 0)
        .map((i) => ({
          orderItemId: i.id,
          articleCode: i.articleCode || "—",
          productName: i.productName,
          remainingQty: i.remainingQty,
          quantity: i.remainingQty,
        }))
    );
    setFulfillPayAmount("");
    setFulfillPayMethod("CASH");
  };

  const handleFulfill = async (e) => {
    e.preventDefault();
    if (!fulfillOrder || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const payAmt = Number(fulfillPayAmount || 0);
      const res = await apiClient.post(`/sales/orders/${fulfillOrder.id}/fulfill`, {
        items: fulfillLines
          .filter((l) => Number(l.quantity) > 0)
          .map((l) => ({ orderItemId: l.orderItemId, quantity: Number(l.quantity) })),
        payments: payAmt > 0 ? [{ method: fulfillPayMethod, amount: payAmt }] : [],
        idempotencyKey: `FULFILL-${fulfillOrder.id}-${Date.now()}`,
      });
      setFulfillOrder(null);
      setNotice(`Fulfillment invoice generated for ${fulfillOrder.orderNumber}.`);
      if (res.data?.data?.sale) {
        setGeneratedInvoice(res.data.data.sale);
      }
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to fulfill sales order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Sales Orders</h4>
            <h6>Manage customer sales orders, stock reservations, advance deposits, and partial/full fulfillment</h6>
          </div>
          <div className="page-btn">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const initialStoreId = stores[0]?.id || "";
                const initEligible = warehouses.filter(
                  (w) => w.storeId === initialStoreId || (isUnrestrictedScope && !w.storeId)
                );
                const initWh =
                  initEligible.find((w) => w.storeId === initialStoreId) || initEligible[0];
                setCreateForm({
                  storeId: initialStoreId,
                  warehouseId: initWh?.id || "",
                  customerId: "",
                  expectedDeliveryDate: "",
                  orderDiscount: 0,
                  orderTax: 0,
                  notes: "",
                  items: [{ productId: "", orderedQty: 1, unitPrice: 0, perUnitDiscount: 0 }],
                });
                setShowCreate(true);
              }}
            >
              <i className="ti ti-plus me-1" /> Create Sales Order
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {dateRangeError && <div className="alert alert-warning py-2 fs-13">{dateRangeError}</div>}
        {notice && <div className="alert alert-success py-2 fs-13">{notice}</div>}

        <div className="card">
          <div className="card-header d-flex flex-wrap gap-2 justify-content-between align-items-center">
            <div className="d-flex flex-wrap align-items-center gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                style={{ minWidth: 200, width: 220, height: 34 }}
                placeholder="Search Order # / Customer"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                <label htmlFor="so-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                  From
                </label>
                <input
                  id="so-from-date"
                  type="date"
                  className="form-control form-control-sm"
                  style={{ minWidth: 148, height: 34 }}
                  aria-label="From Date"
                  title="From Date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => setFromDate(e.target.value)}
                />
              </div>
              <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                <label htmlFor="so-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                  To
                </label>
                <input
                  id="so-to-date"
                  type="date"
                  className="form-control form-control-sm"
                  style={{ minWidth: 148, height: 34 }}
                  aria-label="To Date"
                  title="To Date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                style={{ height: 34, flex: "0 0 auto" }}
                onClick={handleResetDates}
                disabled={!fromDate && !toDate}
                title="Reset Dates"
              >
                Reset Dates
              </button>
              <select
                className="form-select form-select-sm"
                style={{ width: 175, height: 34 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="PENDING">Pending</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="PARTIALLY_FULFILLED">Partially Fulfilled</option>
                <option value="FULFILLED">Fulfilled</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              style={{ height: 34, flex: "0 0 auto" }}
              onClick={loadData}
            >
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
          </div>

          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 fs-13">
                <thead className="table-light">
                  <tr>
                    <th>Order #</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Branch</th>
                    <th className="text-end">Total</th>
                    <th className="text-end">Advance</th>
                    <th className="text-end">Invoiced</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={9} className="text-center py-4 text-muted">Loading sales orders...</td></tr>
                  ) : orders.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-4 text-muted">
                        {fromDate || toDate || search.trim() || statusFilter !== "ALL"
                          ? "No sales orders found for the selected filters."
                          : "No sales orders yet."}
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o.id}>
                        <td className="fw-semibold">{o.orderNumber}</td>
                        <td>{o.orderDate ? new Date(o.orderDate).toLocaleDateString() : "—"}</td>
                        <td>{o.customerName}</td>
                        <td>{o.storeName}</td>
                        <td className="text-end fw-semibold">{fmtRs(o.totalAmount)}</td>
                        <td className="text-end text-success">{fmtRs(o.advanceReceived)}</td>
                        <td className="text-end">{fmtRs(o.invoicedAmount)}</td>
                        <td><span className={`badge ${STATUS_BADGE[o.status] || "bg-secondary"}`}>{String(o.status).replace(/_/g, " ")}</span></td>
                        <td className="text-end">
                          <div className="d-inline-flex gap-1">
                            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setDocOrder(o)}>Doc</button>
                            {["DRAFT", "PENDING"].includes(o.status) && (
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => handleConfirm(o)}>Confirm &amp; Reserve</button>
                            )}
                            {!["CANCELLED", "FULFILLED"].includes(o.status) && o.customerId && (
                              <button type="button" className="btn btn-sm btn-outline-info" onClick={() => setAdvanceOrder(o)}>Advance</button>
                            )}
                            {["CONFIRMED", "PROCESSING", "PARTIALLY_FULFILLED"].includes(o.status) && (
                              <button type="button" className="btn btn-sm btn-success" onClick={() => openFulfillModal(o)}>Fulfill</button>
                            )}
                            {!["CANCELLED", "FULFILLED"].includes(o.status) && (
                              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleCancel(o)}>Cancel</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* Create Sales Order Modal */}
      {showCreate && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Create Sales Order</h5>
                <button type="button" className="btn-close" onClick={() => setShowCreate(false)} />
              </div>
              <form onSubmit={handleCreate}>
                <div className="modal-body">
                  {scopeConfigError && <div className="alert alert-warning py-2 fs-13">{scopeConfigError}</div>}
                  <div className="row g-2 mb-3">
                    <div className="col-md-3">
                      <label className="form-label fs-13" htmlFor="so-create-branch">Branch *</label>
                      <select
                        id="so-create-branch"
                        aria-label="Branch"
                        className="form-select form-select-sm"
                        value={createForm.storeId}
                        disabled={isBranchLocked || stores.length === 0}
                        onChange={(e) => handleOrderBranchChange(e.target.value)}
                        required
                      >
                        {stores.length === 0 ? (
                          <option value="">No Authorized Branch</option>
                        ) : (
                          stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)
                        )}
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label fs-13" htmlFor="so-create-warehouse">Fulfillment Warehouse *</label>
                      <select
                        id="so-create-warehouse"
                        aria-label="Fulfillment Warehouse"
                        className="form-select form-select-sm"
                        value={createForm.warehouseId}
                        disabled={isWarehouseLocked || eligibleWarehouses.length === 0}
                        onChange={(e) => setCreateForm({ ...createForm, warehouseId: e.target.value })}
                        required
                      >
                        {eligibleWarehouses.length === 0 ? (
                          <option value="">No Authorized Warehouse</option>
                        ) : (
                          eligibleWarehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
                        )}
                      </select>
                    </div>
                    <div className="col-md-2">
                      <label className="form-label fs-13">Customer</label>
                      <select className="form-select form-select-sm" value={createForm.customerId} onChange={(e) => setCreateForm({ ...createForm, customerId: e.target.value })}>
                        <option value="">Walk-in Customer</option>
                        {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div className="col-md-2">
                      <label className="form-label fs-13" htmlFor="so-create-pricing-category">Pricing Category *</label>
                      <select
                        id="so-create-pricing-category"
                        aria-label="Sales Order Pricing Category"
                        className="form-select form-select-sm"
                        value={effectiveOrderPricingCategory}
                        disabled={Boolean(selectedOrderCustomer) || pricingAccess.availableCategories.length === 0}
                        onChange={(e) => setPricingCategory(e.target.value)}
                        required
                      >
                        {selectedOrderCustomer ? (
                          <option value={effectiveOrderPricingCategory}>
                            {formatPricingCategoryLabel(effectiveOrderPricingCategory)}
                          </option>
                        ) : (
                          pricingAccess.availableCategories.map((opt) => (
                            <option key={opt.code} value={opt.code}>{opt.label}</option>
                          ))
                        )}
                      </select>
                      {orderCustomerCategoryBlocked && (
                        <div className="text-danger small mt-1">Not permitted for your branch.</div>
                      )}
                    </div>
                    <div className="col-md-2">
                      <label className="form-label fs-13">Expected Delivery</label>
                      <input type="date" className="form-control form-control-sm" value={createForm.expectedDeliveryDate} onChange={(e) => setCreateForm({ ...createForm, expectedDeliveryDate: e.target.value })} />
                    </div>
                  </div>
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <strong className="fs-13">Order Articles</strong>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => setCreateForm({ ...createForm, items: [...createForm.items, { productId: "", orderedQty: 1, unitPrice: 0, perUnitDiscount: 0 }] })}
                    >
                      + Add Article
                    </button>
                  </div>
                  {createForm.items.map((it, idx) => (
                    <div key={idx} className="row g-2 mb-2">
                      <div className="col-5">
                        <select
                          className="form-select form-select-sm"
                          value={it.productId}
                          onChange={(e) => {
                            const prod = products.find((p) => p.id === e.target.value);
                            const next = [...createForm.items];
                            next[idx] = {
                              ...next[idx],
                              productId: e.target.value,
                              unitPrice: prod ? resolveCreateSaleProductRate(prod, effectiveOrderPricingCategory) : 0,
                            };
                            setCreateForm({ ...createForm, items: next });
                          }}
                          required
                        >
                          <option value="">Select Article</option>
                          {products.map((p) => <option key={p.id} value={p.id}>{p.articleCode ? `${p.articleCode} — ` : ""}{p.name} (Avail: {p.stockQuantity})</option>)}
                        </select>
                      </div>
                      <div className="col-2">
                        <input type="number" min="1" className="form-control form-control-sm" placeholder="Qty" value={it.orderedQty} onChange={(e) => { const n = [...createForm.items]; n[idx] = { ...n[idx], orderedQty: e.target.value }; setCreateForm({ ...createForm, items: n }); }} required />
                      </div>
                      <div className="col-2">
                        <input type="number" min="0" className="form-control form-control-sm" placeholder="Rate" value={it.unitPrice} onChange={(e) => { const n = [...createForm.items]; n[idx] = { ...n[idx], unitPrice: e.target.value }; setCreateForm({ ...createForm, items: n }); }} />
                      </div>
                      <div className="col-2">
                        <input type="number" min="0" className="form-control form-control-sm" placeholder="Disc/Pc" value={it.perUnitDiscount} onChange={(e) => { const n = [...createForm.items]; n[idx] = { ...n[idx], perUnitDiscount: e.target.value }; setCreateForm({ ...createForm, items: n }); }} />
                      </div>
                      <div className="col-1">
                        {createForm.items.length > 1 && (
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setCreateForm({ ...createForm, items: createForm.items.filter((_, i) => i !== idx) })}>×</button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="row g-2 mt-2">
                    <div className="col-md-3">
                      <label className="form-label fs-12">Overall Discount (Rs)</label>
                      <input type="number" min="0" className="form-control form-control-sm" value={createForm.orderDiscount} onChange={(e) => setCreateForm({ ...createForm, orderDiscount: e.target.value })} />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label fs-12">Sales Tax (Rs)</label>
                      <input type="number" min="0" className="form-control form-control-sm" value={createForm.orderTax} onChange={(e) => setCreateForm({ ...createForm, orderTax: e.target.value })} />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fs-12">Notes</label>
                      <input type="text" className="form-control form-control-sm" value={createForm.notes} onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })} />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Save Draft Order"}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Receive Advance Modal */}
      {advanceOrder && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Receive Advance — {advanceOrder.orderNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setAdvanceOrder(null)} />
              </div>
              <form onSubmit={handleReceiveAdvance}>
                <div className="modal-body">
                  <p className="fs-13 text-muted">Order Total: <strong>{fmtRs(advanceOrder.totalAmount)}</strong> | Advance Received: <strong>{fmtRs(advanceOrder.advanceReceived)}</strong></p>
                  <div className="mb-3">
                    <label className="form-label">Advance Amount (Rs) *</label>
                    <input type="number" min="1" className="form-control" value={advanceAmount} onChange={(e) => setAdvanceAmount(e.target.value)} required />
                  </div>
                  <div className="mb-0">
                    <label className="form-label">Payment Method</label>
                    <select className="form-select" value={advanceMethod} onChange={(e) => setAdvanceMethod(e.target.value)}>
                      <option value="CASH">Cash</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CARD">Card</option>
                    </select>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setAdvanceOrder(null)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>Save Advance</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Fulfill Order Modal */}
      {fulfillOrder && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Fulfill Sales Order — {fulfillOrder.orderNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setFulfillOrder(null)} />
              </div>
              <form onSubmit={handleFulfill}>
                <div className="modal-body">
                  <p className="fs-13 text-muted">Remaining Order Advance Available: <strong>{fmtRs(fulfillOrder.remainingAdvance)}</strong> (automatically applied up to invoice total).</p>
                  <table className="table table-bordered table-sm fs-13">
                    <thead className="table-light"><tr><th>Article Code</th><th>Product</th><th className="text-end">Remaining</th><th style={{ width: 120 }}>Fulfill Qty</th></tr></thead>
                    <tbody>
                      {fulfillLines.map((l, idx) => (
                        <tr key={l.orderItemId}>
                          <td>{l.articleCode}</td>
                          <td>{l.productName}</td>
                          <td className="text-end">{l.remainingQty}</td>
                          <td>
                            <input type="number" min="0" max={l.remainingQty} className="form-control form-control-sm" value={l.quantity} onChange={(e) => { const n = [...fulfillLines]; n[idx] = { ...n[idx], quantity: e.target.value }; setFulfillLines(n); }} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="row g-2">
                    <div className="col-6">
                      <label className="form-label fs-13">Additional Payment Now (Rs)</label>
                      <input type="number" min="0" className="form-control form-control-sm" value={fulfillPayAmount} onChange={(e) => setFulfillPayAmount(e.target.value)} placeholder="0 for credit / covered by advance" />
                    </div>
                    <div className="col-6">
                      <label className="form-label fs-13">Payment Method</label>
                      <select className="form-select form-select-sm" value={fulfillPayMethod} onChange={(e) => setFulfillPayMethod(e.target.value)}>
                        <option value="CASH">Cash</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="CARD">Card</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setFulfillOrder(null)}>Cancel</button>
                  <button type="submit" className="btn btn-success" disabled={submitting}>{submitting ? "Generating Invoice..." : "Confirm Fulfillment & Invoice"}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Branded Sales Order Document Preview (Clearly Distinct from Sales Invoice) */}
      {docOrder && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.6)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Sales Order Document — {docOrder.orderNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setDocOrder(null)} />
              </div>
              <div className="modal-body p-4">
                <div className="d-flex justify-content-between align-items-center border-bottom pb-3 mb-3">
                  <div>
                    <h4 className="fw-bold mb-0">M. Bilal Collection</h4>
                    <div className="fs-12 text-muted">Branch: {docOrder.storeName} | Warehouse: {docOrder.warehouseName}</div>
                  </div>
                  <span className="border border-dark px-3 py-1 fw-bold text-uppercase fs-12">SALES ORDER (NOT AN INVOICE)</span>
                </div>
                <div className="row fs-13 mb-3">
                  <div className="col-6">
                    <div><strong>Customer:</strong> {docOrder.customerName}</div>
                    {docOrder.customerPhone && <div><strong>Phone:</strong> {docOrder.customerPhone}</div>}
                  </div>
                  <div className="col-6 text-end">
                    <div><strong>Order No:</strong> {docOrder.orderNumber}</div>
                    <div><strong>Status:</strong> {docOrder.status}</div>
                    {docOrder.expectedDeliveryDate && <div><strong>Expected Delivery:</strong> {new Date(docOrder.expectedDeliveryDate).toLocaleDateString()}</div>}
                  </div>
                </div>
                <table className="table table-bordered table-sm fs-13">
                  <thead className="table-light">
                    <tr><th>Article Code</th><th>Product</th><th className="text-end">Ordered</th><th className="text-end">Reserved</th><th className="text-end">Fulfilled</th><th className="text-end">Rate</th><th className="text-end">Disc/Pc</th><th className="text-end">Line Total</th></tr>
                  </thead>
                  <tbody>
                    {(docOrder.items || []).map((i) => (
                      <tr key={i.id}>
                        <td>{i.articleCode || "—"}</td>
                        <td>{i.productName}</td>
                        <td className="text-end">{i.orderedQty}</td>
                        <td className="text-end">{i.reservedQty}</td>
                        <td className="text-end">{i.fulfilledQty}</td>
                        <td className="text-end">{fmtRs(i.unitPrice)}</td>
                        <td className="text-end">{fmtRs(i.perUnitDiscount)}</td>
                        <td className="text-end fw-semibold">{fmtRs(i.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="d-flex justify-content-end fs-13">
                  <div style={{ minWidth: 260 }}>
                    <div className="d-flex justify-content-between"><span>Total Order Amount:</span><strong>{fmtRs(docOrder.totalAmount)}</strong></div>
                    <div className="d-flex justify-content-between text-success"><span>Advance Received:</span><strong>{fmtRs(docOrder.advanceReceived)}</strong></div>
                    <div className="d-flex justify-content-between"><span>Amount Invoiced:</span><strong>{fmtRs(docOrder.invoicedAmount)}</strong></div>
                    <div className="d-flex justify-content-between border-top pt-1 mt-1"><span>Remaining Order Value:</span><strong>{fmtRs(docOrder.remainingOrderValue)}</strong></div>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}>Print Order</button>
                <button type="button" className="btn btn-primary" onClick={() => setDocOrder(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {generatedInvoice && (
        <ThermalReceiptModal saleData={generatedInvoice} onClose={() => setGeneratedInvoice(null)} />
      )}
    </div>
  );
};

export default SalesOrders;
