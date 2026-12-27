import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { apiClient } from "../../core/apiClient";
import { isSuperAdminUser } from "../../core/utils/rbac";
import CommonFooter from "../../core/common/footer/commonFooter";
import {
  getAvailableSellableStockAtWarehouse,
  getCurrentUserFromStorage,
  getEligibleSourceStores,
  getEligibleSourceWarehouses,
  getIndependentWarehouses,
  resolveEndpointWarehouse,
} from "./stockTransferHelpers";

export function resolveStockCountLocationSelection(locationValue, warehouses = [], stores = []) {
  const val = String(locationValue || "").trim();
  if (!val) {
    return {
      locationType: "",
      warehouseId: "",
      storeId: "",
      label: "",
      status: "NEEDS_SELECTION",
      error: "",
    };
  }
  if (val.startsWith("ST:")) {
    const storeId = val.slice(3);
    const resolved = resolveEndpointWarehouse({
      locationType: "STORE",
      storeId,
      warehouseId: "",
      warehouses,
      stores,
    });
    return {
      locationType: "STORE",
      warehouseId: resolved.warehouseId || "",
      storeId,
      label: resolved.store ? `${resolved.store.name} (Store)` : "",
      warehouseName: resolved.warehouse?.name || "",
      status: resolved.status,
      error: resolved.error || "",
    };
  }
  const warehouseId = val.startsWith("WH:") ? val.slice(3) : val;
  const resolved = resolveEndpointWarehouse({
    locationType: "WAREHOUSE",
    warehouseId,
    storeId: "",
    warehouses,
    stores,
  });
  return {
    locationType: "WAREHOUSE",
    warehouseId: resolved.warehouseId || "",
    storeId: "",
    label: resolved.warehouse ? `${resolved.warehouse.name} (Warehouse)` : "",
    warehouseName: resolved.warehouse?.name || "",
    status: resolved.status,
    error: resolved.error || "",
  };
}

const StockCount = () => {
  const currentUser = getCurrentUserFromStorage();
  const isSuperAdmin = isSuperAdminUser(currentUser);
  const [counts, setCounts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [stores, setStores] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [modalError, setModalError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [detailAudit, setDetailAudit] = useState(null);
  const [editingAudit, setEditingAudit] = useState(null);
  const [editForm, setEditForm] = useState({
    countType: "SELECTED",
    notes: "",
    correctionReason: "",
    confirmReconciliation: false,
    items: [],
  });
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateRangeError, setDateRangeError] = useState("");
  const requestSeqRef = useRef(0);

  const [form, setForm] = useState({
    locationValue: "",
    countType: "SELECTED",
    notes: "",
    items: [{ productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const loadData = useCallback(async (override) => {
    const effSearch = override && override.search !== undefined ? override.search : debouncedSearch;
    const effFrom = override && override.fromDate !== undefined ? override.fromDate : fromDate;
    const effTo = override && override.toDate !== undefined ? override.toDate : toDate;

    if (effFrom && effTo && effFrom > effTo) {
      setDateRangeError("From Date cannot be later than To Date.");
      return;
    }
    setDateRangeError("");

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const countParams = { limit: 200 };
      if (effSearch) countParams.search = effSearch;
      if (effFrom) countParams.fromDate = effFrom;
      if (effTo) countParams.toDate = effTo;

      const [cRes, wRes, sRes, vRes] = await Promise.all([
        apiClient.get("/inventory/counts", { params: countParams }),
        apiClient.get("/catalog/warehouses").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
        apiClient.get("/inventory/valuation").catch(() => ({ data: { data: { items: [] } } })),
      ]);

      // Ignore stale responses if a newer filter request was issued
      if (seq !== requestSeqRef.current) return;

      setCounts(cRes.data?.data?.items || []);
      setWarehouses(wRes.data?.data?.items || []);
      setStores(sRes.data?.data?.items || []);
      setProducts(vRes.data?.data?.items || []);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err?.response?.data?.message || "Failed to load stock audits.");
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, fromDate, toDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleResetFilters = () => {
    setSearchTerm("");
    setDebouncedSearch("");
    setFromDate("");
    setToDate("");
    setDateRangeError("");
  };

  // Role & branch-scoped location pools (reuses exact Stock Transfer rules)
  const eligibleWarehouses = useMemo(
    () => getEligibleSourceWarehouses(warehouses, currentUser),
    [warehouses, currentUser]
  );
  const independentEligibleWarehouses = useMemo(
    () => getIndependentWarehouses(eligibleWarehouses),
    [eligibleWarehouses]
  );
  const eligibleStores = useMemo(
    () => getEligibleSourceStores(stores, currentUser),
    [stores, currentUser]
  );

  const resolvedLocation = useMemo(
    () => resolveStockCountLocationSelection(form.locationValue, eligibleWarehouses, eligibleStores),
    [form.locationValue, eligibleWarehouses, eligibleStores]
  );

  const resolvedWarehouseId = resolvedLocation.warehouseId;

  const getProductSystemQtyForLocation = useCallback(
    (prod) => {
      if (!prod || !resolvedWarehouseId) return 0;
      const whList = Array.isArray(prod.warehouses) ? prod.warehouses : [];
      const exact = whList.find((w) => w.warehouseId === resolvedWarehouseId);
      if (exact) return Number(exact.quantity || 0);
      return getAvailableSellableStockAtWarehouse(prod, resolvedWarehouseId);
    },
    [resolvedWarehouseId]
  );

  const handleLocationChange = (nextLocationValue) => {
    setModalError("");
    const nextResolved = resolveStockCountLocationSelection(
      nextLocationValue,
      eligibleWarehouses,
      eligibleStores
    );
    const nextWhId = nextResolved.warehouseId;
    setForm((prev) => ({
      ...prev,
      locationValue: nextLocationValue,
      items: prev.items.map((it) => {
        if (!it.productId) return { ...it, systemQty: 0 };
        const prod = products.find((p) => p.id === it.productId);
        const exact = prod?.warehouses?.find((w) => w.warehouseId === nextWhId);
        const sysQty = exact ? Number(exact.quantity || 0) : 0;
        return { ...it, systemQty: sysQty, physicalQty: sysQty };
      }),
    }));
  };

  const handleLoadAllLocationArticles = () => {
    if (!resolvedWarehouseId) return;
    const locationProducts = products.filter((p) =>
      (p.warehouses || []).some((w) => w.warehouseId === resolvedWarehouseId && Number(w.quantity || 0) > 0)
    );
    const sourceList = locationProducts.length > 0 ? locationProducts : products;
    if (sourceList.length === 0) return;
    setForm((prev) => ({
      ...prev,
      items: sourceList.map((p) => {
        const sysQty = getProductSystemQtyForLocation(p);
        return {
          productId: p.id,
          systemQty: sysQty,
          physicalQty: sysQty,
          remarks: "",
        };
      }),
    }));
  };

  const handleCreateCount = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setModalError("");
    if (resolvedLocation.status !== "RESOLVED" || !resolvedLocation.warehouseId) {
      setModalError(
        resolvedLocation.error || "Please select a valid Warehouse or Store location with an active inventory balance."
      );
      return;
    }
    const validItems = form.items.filter((i) => i.productId);
    if (validItems.length === 0) {
      setModalError("Select at least one article for the stock count.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await apiClient.post("/inventory/counts", {
        locationType: resolvedLocation.locationType,
        warehouseId: resolvedLocation.warehouseId,
        ...(resolvedLocation.locationType === "STORE" ? { storeId: resolvedLocation.storeId } : {}),
        countType: form.countType,
        notes: form.notes.trim() || undefined,
        items: validItems.map((i) => ({
          productId: i.productId,
          physicalQty: Number(i.physicalQty || 0),
          remarks: i.remarks || undefined,
        })),
      });
      setShowModal(false);
      setNotice(
        `Physical stock count for ${resolvedLocation.label} saved as Draft (no inventory modified yet).`
      );
      await loadData();
    } catch (err) {
      setModalError(err?.response?.data?.message || "Failed to create stock count.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAction = async (id, action) => {
    setError("");
    try {
      await apiClient.post(`/inventory/counts/${id}/${action}`, {});
      setNotice(
        action === "approve"
          ? "Stock audit approved and variance posted through Stock Adjustment."
          : action === "submit"
            ? "Stock audit submitted for manager approval."
            : "Stock audit rejected."
      );
      await loadData();
    } catch (err) {
      setError(err?.response?.data?.message || `Failed to ${action} stock audit.`);
    }
  };

  const isFinalizedAuditStatus = (status) =>
    ["COMPLETED", "ADJUSTMENT_POSTED", "APPROVED"].includes(String(status || "").toUpperCase());

  const openEditAudit = (audit) => {
    setEditError("");
    setEditingAudit(audit);
    const mappedItems = (audit.items || []).map((it) => ({
      productId: it.productId,
      articleCode: it.articleCode || it.sku || "",
      productName: it.productName || "",
      unitName: it.unitName || "Pcs",
      systemQty: Number(it.systemQty || 0),
      originalPhysicalQty: Number(it.physicalQty || 0),
      physicalQty: Number(it.physicalQty || 0),
      remarks: it.remarks || "",
    }));
    setEditForm({
      countType: audit.countType || "SELECTED",
      notes: audit.notes || "",
      correctionReason: "",
      confirmReconciliation: false,
      items:
        mappedItems.length > 0
          ? mappedItems
          : [{ productId: "", articleCode: "", productName: "", unitName: "Pcs", systemQty: 0, originalPhysicalQty: 0, physicalQty: 0, remarks: "" }],
    });
  };

  const getProductSystemQtyForWarehouseId = (prod, whId) => {
    if (!prod || !whId) return 0;
    const whList = Array.isArray(prod.warehouses) ? prod.warehouses : [];
    const exact = whList.find((w) => w.warehouseId === whId);
    if (exact) return Number(exact.quantity || 0);
    return getAvailableSellableStockAtWarehouse(prod, whId);
  };

  const handleSaveEditAudit = async (e) => {
    e.preventDefault();
    if (!editingAudit || savingEdit) return;
    setEditError("");

    const finalized = isFinalizedAuditStatus(editingAudit.status);
    const validItems = editForm.items.filter((i) => i.productId);
    if (validItems.length === 0) {
      setEditError("At least one article is required.");
      return;
    }
    const seen = new Set();
    for (const it of validItems) {
      if (seen.has(it.productId)) {
        setEditError("Duplicate articles are not allowed in the same stock count.");
        return;
      }
      seen.add(it.productId);
      if (it.physicalQty === "" || Number(it.physicalQty) < 0 || !Number.isFinite(Number(it.physicalQty))) {
        setEditError("Physical counted quantity must be 0 or greater.");
        return;
      }
    }

    if (finalized) {
      if (editForm.correctionReason.trim().length < 3) {
        setEditError("Please enter a mandatory correction reason (at least 3 characters).");
        return;
      }
      if (!editForm.confirmReconciliation) {
        setEditError("Please confirm the inventory reconciliation before saving.");
        return;
      }
    }

    setSavingEdit(true);
    setError("");
    setNotice("");
    try {
      const res = await apiClient.put(`/inventory/counts/${editingAudit.id}`, {
        countType: editForm.countType,
        notes: editForm.notes.trim(),
        ...(finalized ? { correctionReason: editForm.correctionReason.trim() } : {}),
        items: validItems.map((i) => ({
          productId: i.productId,
          physicalQty: Number(i.physicalQty),
          remarks: i.remarks || "",
        })),
      });
      setEditingAudit(null);
      setNotice(res.data?.message || `Stock count ${editingAudit.auditNumber} updated.`);
      await loadData();
    } catch (err) {
      setEditError(err?.response?.data?.message || "Failed to update stock count.");
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="page-title">
            <h4>Stock Count / Audit</h4>
            <h6>Perform physical counts for Warehouses and Stores, track shortages/excesses, and post approved adjustments cleanly</h6>
          </div>
          <div className="page-btn">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setModalError("");
                const defaultLoc = independentEligibleWarehouses[0]
                  ? `WH:${independentEligibleWarehouses[0].id}`
                  : eligibleStores[0]
                    ? `ST:${eligibleStores[0].id}`
                    : "";
                setForm({
                  locationValue: defaultLoc,
                  countType: "SELECTED",
                  notes: "",
                  items: [{ productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
                });
                setShowModal(true);
              }}
            >
              <i className="ti ti-clipboard-check me-1" /> New Stock Count
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {dateRangeError && <div className="alert alert-warning py-2 fs-13">{dateRangeError}</div>}
        {notice && <div className="alert alert-success py-2 fs-13">{notice}</div>}

        <div className="card">
          <div className="card-header bg-white py-3">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
              {/* Left Side: Search Bar */}
              <div className="position-relative" style={{ flex: "1 1 280px", maxWidth: 320, minWidth: 220 }}>
                <i
                  className="ti ti-search position-absolute top-50 translate-middle-y text-muted"
                  style={{ left: 10, fontSize: 15, pointerEvents: "none" }}
                  aria-hidden="true"
                />
                <input
                  id="sc-search-input"
                  type="text"
                  className="form-control form-control-sm"
                  style={{ paddingLeft: 32, paddingRight: searchTerm ? 28 : 10, height: 34 }}
                  placeholder="Search Audit Ref / Location..."
                  aria-label="Search Audit Ref or Location"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0 position-absolute end-0 top-50 translate-middle-y me-2 text-muted"
                    title="Clear search"
                    aria-label="Clear search"
                    onClick={() => setSearchTerm("")}
                  >
                    <i className="ti ti-x" />
                  </button>
                )}
              </div>

              {/* Right Side: From Date | To Date | Reset (Automatic Filtering) */}
              <div className="d-flex flex-wrap align-items-center gap-2 ms-auto">
                <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                  <label htmlFor="sc-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                    From Date
                  </label>
                  <input
                    id="sc-from-date"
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
                  <label htmlFor="sc-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                    To Date
                  </label>
                  <input
                    id="sc-to-date"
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
                  onClick={handleResetFilters}
                  disabled={!searchTerm && !fromDate && !toDate}
                >
                  Reset
                </button>
              </div>
            </div>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Audit Ref</th>
                    <th>Date</th>
                    <th>Location</th>
                    <th>Count Type</th>
                    <th className="text-end">Articles</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={7} className="text-center py-4 text-muted">Loading stock counts...</td></tr>
                  ) : counts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center py-4 text-muted">
                        {debouncedSearch || fromDate || toDate
                          ? "No stock audits found for the selected filters."
                          : "No physical stock counts recorded yet."}
                      </td>
                    </tr>
                  ) : (
                    counts.map((c) => (
                      <tr key={c.id}>
                        <td className="fw-semibold">
                          <button
                            type="button"
                            className="btn btn-link p-0 fw-semibold text-decoration-none"
                            onClick={() => setDetailAudit(c)}
                          >
                            {c.auditNumber}
                          </button>
                        </td>
                        <td>{c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "—"}</td>
                        <td>{c.locationLabel || (c.warehouseName ? `${c.warehouseName} (Warehouse)` : "—")}</td>
                        <td>{c.countType}</td>
                        <td className="text-end">{c.items?.length || 0}</td>
                        <td>
                          <span className={`badge ${c.status === "ADJUSTMENT_POSTED" || c.status === "COMPLETED" ? "bg-success" : c.status === "REJECTED" ? "bg-danger" : c.status === "SUBMITTED" ? "bg-warning text-dark" : "bg-secondary"}`}>
                            {String(c.status).replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="text-end">
                          <div className="d-inline-flex gap-1">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              title="View Audit Details"
                              onClick={() => setDetailAudit(c)}
                            >
                              <i className="ti ti-eye" />
                            </button>
                            {isSuperAdmin && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                title={
                                  isFinalizedAuditStatus(c.status)
                                    ? "Correct Completed Stock Count (Super Admin)"
                                    : "Edit Stock Count (Super Admin)"
                                }
                                aria-label="Edit Stock Count"
                                onClick={() => openEditAudit(c)}
                              >
                                <i className="ti ti-edit" aria-hidden="true" />
                              </button>
                            )}
                            {c.status === "DRAFT" && (
                              <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => handleAction(c.id, "submit")}>
                                Submit
                              </button>
                            )}
                            {["DRAFT", "SUBMITTED"].includes(c.status) && (
                              <>
                                <button type="button" className="btn btn-sm btn-success" onClick={() => handleAction(c.id, "approve")}>
                                  Approve &amp; Post
                                </button>
                                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleAction(c.id, "reject")}>
                                  Reject
                                </button>
                              </>
                            )}
                            {isSuperAdmin && ["DRAFT", "REJECTED"].includes(c.status) && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger"
                                title="Delete Audit (Super Admin)"
                                onClick={async () => {
                                  if (!window.confirm(`Permanently delete ${c.status} stock audit ${c.auditNumber}?`)) return;
                                  try {
                                    await apiClient.delete(`/inventory/counts/${c.id}`);
                                    await loadData();
                                  } catch (err) {
                                    setError(err?.response?.data?.message || "Failed to delete stock audit.");
                                  }
                                }}
                              >
                                <i className="ti ti-trash" />
                              </button>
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

      {/* New Physical Stock Count / Audit Modal */}
      {showModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">New Physical Stock Count / Audit</h5>
                <button type="button" className="btn-close" onClick={() => setShowModal(false)} />
              </div>
              <form onSubmit={handleCreateCount}>
                <div className="modal-body">
                  {modalError && <div className="alert alert-danger py-2 small">{modalError}</div>}

                  <div className="row g-3 mb-3">
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Location *</label>
                      <select
                        className="form-select"
                        aria-label="Location"
                        value={form.locationValue}
                        onChange={(e) => handleLocationChange(e.target.value)}
                        required
                      >
                        <option value="">Select Location</option>
                        {independentEligibleWarehouses.length > 0 && (
                          <optgroup label="Warehouses">
                            {independentEligibleWarehouses.map((w) => (
                              <option key={`wh-${w.id}`} value={`WH:${w.id}`}>
                                {w.name} (Warehouse)
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {eligibleStores.length > 0 && (
                          <optgroup label="Stores">
                            {eligibleStores.map((s) => (
                              <option key={`st-${s.id}`} value={`ST:${s.id}`}>
                                {s.name} (Store)
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      {resolvedLocation.locationType === "STORE" && resolvedLocation.status === "RESOLVED" && (
                        <div className="small text-muted mt-1">
                          Linked inventory: <strong>{resolvedLocation.warehouseName}</strong>
                        </div>
                      )}
                      {resolvedLocation.status === "NO_LINKED_WAREHOUSE" && (
                        <div className="alert alert-warning py-1 px-2 small mt-2 mb-0">
                          {resolvedLocation.error}
                        </div>
                      )}
                    </div>
                    <div className="col-md-6">
                      <label className="form-label fw-medium">Count Type</label>
                      <select
                        className="form-select"
                        value={form.countType}
                        onChange={(e) => setForm({ ...form, countType: e.target.value })}
                      >
                        <option value="SELECTED">Selected Articles</option>
                        <option value="FULL">Full Location Stock Count</option>
                        <option value="BRANCH">Branch Stock Count</option>
                        <option value="CYCLE">Cycle Count</option>
                      </select>
                    </div>
                  </div>

                  <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                    <label className="form-label fw-medium mb-0">Counted Articles</label>
                    <div className="d-flex gap-2">
                      {form.countType === "FULL" && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary"
                          disabled={!resolvedWarehouseId}
                          onClick={handleLoadAllLocationArticles}
                        >
                          Load Location Articles
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        onClick={() =>
                          setForm({
                            ...form,
                            items: [...form.items, { productId: "", systemQty: 0, physicalQty: 0, remarks: "" }],
                          })
                        }
                      >
                        + Add Row
                      </button>
                    </div>
                  </div>

                  {form.items.map((it, idx) => {
                    const variance = Number(it.physicalQty || 0) - Number(it.systemQty || 0);
                    return (
                      <div key={idx} className="row g-2 mb-2 align-items-center">
                        <div className="col-4">
                          <select
                            className="form-select form-select-sm"
                            value={it.productId}
                            onChange={(e) => {
                              const prod = products.find((p) => p.id === e.target.value);
                              const sysQty = getProductSystemQtyForLocation(prod);
                              const next = [...form.items];
                              next[idx] = {
                                ...next[idx],
                                productId: e.target.value,
                                systemQty: sysQty,
                                physicalQty: sysQty,
                              };
                              setForm({ ...form, items: next });
                            }}
                            required
                          >
                            <option value="">Select Article</option>
                            {products.map((p) => {
                              const locQty = getProductSystemQtyForLocation(p);
                              return (
                                <option key={p.id} value={p.id}>
                                  {p.articleCode ? `${p.articleCode} — ` : ""}{p.name} (Sys: {locQty})
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="col-2 text-center small">
                          <div className="text-muted" style={{ fontSize: "0.7rem" }}>System</div>
                          <div className="fw-semibold">{it.systemQty}</div>
                        </div>
                        <div className="col-2">
                          <input
                            type="number"
                            min="0"
                            className="form-control form-control-sm"
                            placeholder="Physical"
                            aria-label="Physical Quantity"
                            value={it.physicalQty}
                            onChange={(e) => {
                              const next = [...form.items];
                              next[idx] = { ...next[idx], physicalQty: e.target.value };
                              setForm({ ...form, items: next });
                            }}
                            required
                          />
                        </div>
                        <div className="col-3">
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder="Remarks"
                            value={it.remarks}
                            onChange={(e) => {
                              const next = [...form.items];
                              next[idx] = { ...next[idx], remarks: e.target.value };
                              setForm({ ...form, items: next });
                            }}
                          />
                          {it.productId && variance !== 0 && (
                            <div
                              className={`small fw-semibold ${variance < 0 ? "text-danger" : "text-success"}`}
                              style={{ fontSize: "0.72rem" }}
                            >
                              {variance < 0 ? `Shortage: ${Math.abs(variance)}` : `Excess: +${variance}`}
                            </div>
                          )}
                        </div>
                        <div className="col-1">
                          {form.items.length > 1 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  <textarea
                    rows={2}
                    className="form-control mt-2"
                    placeholder="Audit notes"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={submitting || resolvedLocation.status !== "RESOLVED"}
                  >
                    {submitting ? "Saving..." : "Save Draft Count"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Audit Details Modal */}
      {detailAudit && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1060 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">Stock Audit Details — {detailAudit.auditNumber}</h5>
                <button type="button" className="btn-close" onClick={() => setDetailAudit(null)} />
              </div>
              <div className="modal-body">
                <div className="row g-2 mb-3 small border rounded p-3 bg-light">
                  <div className="col-md-4"><strong>Location:</strong> {detailAudit.locationLabel || `${detailAudit.warehouseName} (Warehouse)`}</div>
                  <div className="col-md-4"><strong>Count Type:</strong> {detailAudit.countType}</div>
                  <div className="col-md-4"><strong>Status:</strong> {String(detailAudit.status).replace(/_/g, " ")}</div>
                  {detailAudit.notes && <div className="col-12 mt-1"><strong>Notes:</strong> {detailAudit.notes}</div>}
                </div>
                <div className="table-responsive">
                  <table className="table table-sm table-bordered align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>Article Code</th>
                        <th>Product</th>
                        <th className="text-end">System Qty</th>
                        <th className="text-end">Physical Qty</th>
                        <th className="text-end">Shortage</th>
                        <th className="text-end">Excess</th>
                        <th>Remarks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(detailAudit.items || []).map((item) => (
                        <tr key={item.id || item.productId}>
                          <td className="fw-semibold">{item.articleCode || item.sku || "—"}</td>
                          <td>{item.productName}</td>
                          <td className="text-end">{item.systemQty} {item.unitName || "Pcs"}</td>
                          <td className="text-end fw-semibold">{item.physicalQty} {item.unitName || "Pcs"}</td>
                          <td className="text-end text-danger">{item.shortageQty > 0 ? item.shortageQty : "—"}</td>
                          <td className="text-end text-success">{item.excessQty > 0 ? item.excessQty : "—"}</td>
                          <td>{item.remarks || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setDetailAudit(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Edit / Correct Stock Count Modal */}
      {isSuperAdmin && editingAudit && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1065 }}>
          <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h5 className="modal-title fw-bold mb-0">
                    {isFinalizedAuditStatus(editingAudit.status)
                      ? `Correct Completed Stock Count — ${editingAudit.auditNumber}`
                      : `Edit Stock Count — ${editingAudit.auditNumber}`}
                  </h5>
                  <small className="text-muted">
                    {isFinalizedAuditStatus(editingAudit.status)
                      ? "Super Admin controlled post-approval correction with automatic inventory reconciliation"
                      : "Super Admin draft/pending stock count editing (no inventory modified until approved)"}
                  </small>
                </div>
                <button type="button" className="btn-close" onClick={() => !savingEdit && setEditingAudit(null)} />
              </div>
              <form onSubmit={handleSaveEditAudit}>
                <div className="modal-body">
                  {editError && <div className="alert alert-danger py-2 small">{editError}</div>}

                  <div className="row g-2 mb-3 small border rounded p-3 bg-light">
                    <div className="col-md-3">
                      <strong>Audit Reference:</strong>
                      <div className="fw-semibold text-dark">{editingAudit.auditNumber}</div>
                    </div>
                    <div className="col-md-3">
                      <strong>Audit Date:</strong>
                      <div>{editingAudit.createdAt ? new Date(editingAudit.createdAt).toLocaleDateString() : "—"}</div>
                    </div>
                    <div className="col-md-3">
                      <strong>Warehouse / Store:</strong>
                      <div>{editingAudit.locationLabel || `${editingAudit.warehouseName || "—"} (Warehouse)`}</div>
                    </div>
                    <div className="col-md-3">
                      <strong>Status:</strong>
                      <div>
                        <span className={`badge ${isFinalizedAuditStatus(editingAudit.status) ? "bg-success" : "bg-secondary"}`}>
                          {String(editingAudit.status).replace(/_/g, " ")}
                        </span>
                      </div>
                    </div>
                  </div>

                  {isFinalizedAuditStatus(editingAudit.status) && (
                    <div className="alert alert-warning py-2 small mb-3">
                      <i className="ti ti-alert-triangle me-1" />
                      <strong>Completed Stock Count Correction:</strong> Updating physical counted quantities will post an audited reconciling stock adjustment for the exact difference (<code>Corrected Physical − Original Physical</code>) without overwriting historical stock movements.
                    </div>
                  )}

                  {!isFinalizedAuditStatus(editingAudit.status) && (
                    <div className="row g-3 mb-3">
                      <div className="col-md-6">
                        <label className="form-label fw-medium small">Count Type</label>
                        <select
                          className="form-select form-select-sm"
                          value={editForm.countType}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, countType: e.target.value }))}
                        >
                          <option value="SELECTED">Selected Articles</option>
                          <option value="FULL">Full Location Stock Count</option>
                          <option value="BRANCH">Branch Stock Count</option>
                          <option value="CYCLE">Cycle Count</option>
                        </select>
                      </div>
                      <div className="col-md-6 d-flex align-items-end justify-content-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary"
                          onClick={() =>
                            setEditForm((prev) => ({
                              ...prev,
                              items: [
                                ...prev.items,
                                {
                                  productId: "",
                                  articleCode: "",
                                  productName: "",
                                  unitName: "Pcs",
                                  systemQty: 0,
                                  originalPhysicalQty: 0,
                                  physicalQty: 0,
                                  remarks: "",
                                },
                              ],
                            }))
                          }
                        >
                          + Add Row
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="table-responsive mb-3">
                    <table className="table table-sm table-bordered align-middle mb-0 fs-13">
                      <thead className="table-light">
                        <tr>
                          <th style={{ minWidth: 220 }}>Article / Product</th>
                          <th className="text-end">System Qty</th>
                          {isFinalizedAuditStatus(editingAudit.status) && <th className="text-end">Original Physical</th>}
                          <th style={{ width: 120 }}>Physical Qty *</th>
                          <th className="text-end">Shortage</th>
                          <th className="text-end">Excess</th>
                          <th className="text-end">Variance</th>
                          {isFinalizedAuditStatus(editingAudit.status) && <th className="text-end">Reconcile Delta</th>}
                          <th>Remarks</th>
                          {!isFinalizedAuditStatus(editingAudit.status) && <th style={{ width: 42 }} />}
                        </tr>
                      </thead>
                      <tbody>
                        {editForm.items.map((it, idx) => {
                          const finalized = isFinalizedAuditStatus(editingAudit.status);
                          const phys = Number(it.physicalQty || 0);
                          const sys = Number(it.systemQty || 0);
                          const variance = phys - sys;
                          const shortage = variance < 0 ? Math.abs(variance) : 0;
                          const excess = variance > 0 ? variance : 0;
                          const delta = finalized ? phys - Number(it.originalPhysicalQty || 0) : 0;
                          return (
                            <tr key={`${it.productId || "new"}-${idx}`}>
                              <td>
                                {finalized ? (
                                  <div>
                                    <div className="fw-semibold">{it.articleCode || "—"}</div>
                                    <div className="small text-muted">{it.productName}</div>
                                  </div>
                                ) : (
                                  <select
                                    className="form-select form-select-sm"
                                    value={it.productId}
                                    onChange={(e) => {
                                      const prod = products.find((p) => p.id === e.target.value);
                                      const sysQty = getProductSystemQtyForWarehouseId(prod, editingAudit.warehouseId);
                                      const next = [...editForm.items];
                                      next[idx] = {
                                        ...next[idx],
                                        productId: e.target.value,
                                        articleCode: prod?.articleCode || prod?.sku || "",
                                        productName: prod?.name || "",
                                        systemQty: sysQty,
                                        physicalQty: sysQty,
                                      };
                                      setEditForm((prev) => ({ ...prev, items: next }));
                                    }}
                                    required
                                  >
                                    <option value="">Select Article</option>
                                    {products.map((p) => {
                                      const locQty = getProductSystemQtyForWarehouseId(p, editingAudit.warehouseId);
                                      return (
                                        <option key={p.id} value={p.id}>
                                          {p.articleCode ? `${p.articleCode} — ` : ""}{p.name} (Sys: {locQty})
                                        </option>
                                      );
                                    })}
                                  </select>
                                )}
                              </td>
                              <td className="text-end fw-semibold text-muted">{sys}</td>
                              {finalized && <td className="text-end text-muted">{it.originalPhysicalQty}</td>}
                              <td>
                                <input
                                  type="number"
                                  min="0"
                                  className="form-control form-control-sm text-end"
                                  aria-label={`Physical Qty Row ${idx + 1}`}
                                  value={it.physicalQty}
                                  onChange={(e) => {
                                    const next = [...editForm.items];
                                    next[idx] = { ...next[idx], physicalQty: e.target.value };
                                    setEditForm((prev) => ({ ...prev, items: next }));
                                  }}
                                  required
                                />
                              </td>
                              <td className="text-end text-danger fw-semibold">{shortage > 0 ? shortage : "—"}</td>
                              <td className="text-end text-success fw-semibold">{excess > 0 ? excess : "—"}</td>
                              <td className={`text-end fw-bold ${variance < 0 ? "text-danger" : variance > 0 ? "text-success" : "text-muted"}`}>
                                {variance > 0 ? `+${variance}` : variance}
                              </td>
                              {finalized && (
                                <td className={`text-end fw-bold ${delta < 0 ? "text-danger" : delta > 0 ? "text-success" : "text-muted"}`}>
                                  {delta > 0 ? `+${delta}` : delta}
                                </td>
                              )}
                              <td>
                                <input
                                  type="text"
                                  className="form-control form-control-sm"
                                  placeholder="Remarks"
                                  value={it.remarks}
                                  onChange={(e) => {
                                    const next = [...editForm.items];
                                    next[idx] = { ...next[idx], remarks: e.target.value };
                                    setEditForm((prev) => ({ ...prev, items: next }));
                                  }}
                                />
                              </td>
                              {!finalized && (
                                <td className="text-center">
                                  {editForm.items.length > 1 && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-danger"
                                      title="Remove Row"
                                      onClick={() =>
                                        setEditForm((prev) => ({
                                          ...prev,
                                          items: prev.items.filter((_, i) => i !== idx),
                                        }))
                                      }
                                    >
                                      ×
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-medium small">Audit Notes / Remarks</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      placeholder="Notes or remarks..."
                      value={editForm.notes}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, notes: e.target.value }))}
                    />
                  </div>

                  {isFinalizedAuditStatus(editingAudit.status) && (
                    <>
                      <div className="mb-2">
                        <label className="form-label fw-semibold small">
                          Correction Reason <span className="text-danger">*</span>
                        </label>
                        <textarea
                          rows={2}
                          className="form-control form-control-sm"
                          required
                          minLength={3}
                          placeholder="Enter mandatory audit reason for correcting this completed stock count..."
                          value={editForm.correctionReason}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, correctionReason: e.target.value }))}
                        />
                      </div>
                      <div className="form-check small">
                        <input
                          id="sc-confirm-reconcile"
                          type="checkbox"
                          className="form-check-input"
                          checked={editForm.confirmReconciliation}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, confirmReconciliation: e.target.checked }))}
                        />
                        <label htmlFor="sc-confirm-reconcile" className="form-check-label fw-medium">
                          I confirm this audited stock count correction and automatic inventory reconciliation.
                        </label>
                      </div>
                    </>
                  )}
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={savingEdit} onClick={() => setEditingAudit(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={savingEdit || (isFinalizedAuditStatus(editingAudit.status) && !editForm.confirmReconciliation)}
                  >
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockCount;
