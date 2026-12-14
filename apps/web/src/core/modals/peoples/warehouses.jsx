import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../pagination/datatable";
import CommonFooter from "../../common/footer/commonFooter";
import TooltipIcons from "../../common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../common/tooltip-content/refresh";
import CollapesIcon from "../../common/tooltip-content/collapes";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import { apiClient } from "../../apiClient";
import { canDeleteOperationalRecords } from "../../utils/rbac";
import {
  exportWarehousesToPdf,
  exportWarehousesToExcel,
} from "../../utils/productExport";

export function formatWarehouseStock(qty) {
  const num = Number(qty ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(safe)} Pcs`;
}

export function mapWarehouseRow(w) {
  const isActive = w.isActive !== false;
  const totalStock = Number.isFinite(Number(w.totalStock)) ? Number(w.totalStock) : 0;
  return {
    id: w.id,
    key: w.id,
    warehouse: w.name,
    code: w.code || "—",
    phone: w.phone || "—",
    email: w.email || "—",
    address: w.address || "—",
    storeId: w.storeId || "",
    storeName: w.storeName || w.store?.name || "",
    isInternalStoreLocation: Boolean(
      w.isInternalStoreLocation ||
        (w.storeId && String(w.code || "").toUpperCase().startsWith("STR-INV-"))
    ),
    totalStock,
    stockDisplay: formatWarehouseStock(totalStock),
    isActive,
    status: isActive ? "Active" : "Inactive",
    createdAt: w.createdAt,
    createdon: w.createdAt ? new Date(w.createdAt).toLocaleDateString("en-PK") : "—",
  };
}

function filterWarehouses(items, searchTerm) {
  const q = searchTerm.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (w) =>
      (w.warehouse || "").toLowerCase().includes(q) ||
      (w.code || "").toLowerCase().includes(q) ||
      (w.phone || "").toLowerCase().includes(q) ||
      (w.address || "").toLowerCase().includes(q)
  );
}

const WareHouses = () => {
  const [dataSource, setDataSource] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [form, setForm] = useState({ id: null, name: "", code: "", phone: "", email: "", address: "", storeId: "", isActive: true });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const isFetchingRef = useRef(false);

  const fetchWarehouses = useCallback(async (opts = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const isRefresh = opts.refresh === true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    if (!opts.keepNotice) setNotice({ type: "", msg: "" });

    try {
      const [res, storeRes] = await Promise.all([
        apiClient.get("/catalog/warehouses"),
        apiClient.get("/catalog/stores").catch(() => ({ data: { data: { items: [] } } })),
      ]);
      const items = res.data?.data?.items || [];
      setDataSource(items.map(mapWarehouseRow));
      setStores(storeRes.data?.data?.items || []);
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to load warehouses";
      if (isRefresh) {
        setNotice({ type: "danger", msg });
      } else {
        setError(msg);
        setDataSource([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchWarehouses();
  }, [fetchWarehouses]);

  const handleRefresh = () => fetchWarehouses({ refresh: true });

  const fetchMatchingWarehousesForExport = async () => {
    const res = await apiClient.get("/catalog/warehouses");
    const items = (res.data?.data?.items || []).map(mapWarehouseRow);
    return filterWarehouses(items, searchTerm);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchMatchingWarehousesForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No warehouses match the current search filter to export." });
        return;
      }
      exportWarehousesToPdf(rows, { search: searchTerm.trim() });
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to export PDF";
      setNotice({ type: "danger", msg: `PDF export failed: ${msg}` });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchMatchingWarehousesForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No warehouses match the current search filter to export." });
        return;
      }
      exportWarehousesToExcel(rows);
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to export Excel";
      setNotice({ type: "danger", msg: `Excel export failed: ${msg}` });
    } finally {
      setExporting(false);
    }
  };

  const handleSave = async (e, isEdit = false) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError("Warehouse name is required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name,
        code: form.code || undefined,
        phone: form.phone || undefined,
        email: form.email || undefined,
        address: form.address || undefined,
        storeId: form.storeId ? form.storeId : null,
        isActive: Boolean(form.isActive),
      };
      if (isEdit && form.id) {
        await apiClient.put(`/catalog/warehouses/${form.id}`, payload);
      } else {
        await apiClient.post("/catalog/warehouses", payload);
      }
      setForm({ id: null, name: "", code: "", phone: "", email: "", address: "", storeId: "", isActive: true });
      document.querySelector(isEdit ? "#edit-warehouse .btn-close" : "#add-warehouse .btn-close")?.click();
      fetchWarehouses({ refresh: true, keepNotice: true });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to save warehouse");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiClient.delete(`/catalog/warehouses/${id}`);
      fetchWarehouses({ refresh: true, keepNotice: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Cannot delete warehouse (may have linked stock).");
    }
  };

  const filtered = filterWarehouses(dataSource, searchTerm);

  const columns = [
    {
      title: "Warehouse",
      dataIndex: "warehouse",
      sorter: (a, b) => a.warehouse.localeCompare(b.warehouse),
      render: (text, record) => (
        <div>
          <span>{text}</span>
          {record.isInternalStoreLocation && (
            <span className="badge bg-info-subtle text-info ms-2 fs-10">
              Store Inventory
            </span>
          )}
        </div>
      ),
    },
    { title: "Code", dataIndex: "code" },
    { title: "Phone", dataIndex: "phone" },
    { title: "Address", dataIndex: "address" },
    {
      title: "Stock",
      dataIndex: "totalStock",
      sorter: (a, b) => (a.totalStock || 0) - (b.totalStock || 0),
      render: (_, record) => <span className="fw-medium">{record.stockDisplay}</span>,
    },
    {
      title: "Status",
      dataIndex: "status",
      sorter: (a, b) => a.status.localeCompare(b.status),
      render: (text) => (
        <span className={`badge ${text === "Active" ? "bg-success" : "bg-danger"} badge-xs`}>
          {text}
        </span>
      ),
    },
    { title: "Created On", dataIndex: "createdon" },
    {
      title: "Action",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            <Link
              className="me-2 p-2"
              to="#"
              data-bs-toggle="modal"
              data-bs-target="#edit-warehouse"
              onClick={() => {
                setFormError(null);
                setForm({
                  id: record.id,
                  name: record.warehouse,
                  code: record.code || "",
                  phone: record.phone === "—" ? "" : record.phone,
                  email: record.email === "—" ? "" : record.email,
                  address: record.address === "—" ? "" : record.address,
                  storeId: record.storeId || "",
                  isActive: record.isActive !== false,
                });
              }}
            >
              <i data-feather="edit" className="feather-edit" />
            </Link>
            {canDeleteOperationalRecords() && (
              <Link className="p-2" to="#" onClick={() => handleDelete(record.id)}>
                <i data-feather="trash-2" className="feather-trash-2" />
              </Link>
            )}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Warehouses</h4>
              <h6>Manage your stock warehouses</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
          <div className="page-btn">
            <Link
              to="#"
              className="btn btn-primary"
              data-bs-toggle="modal"
              data-bs-target="#add-warehouse"
              onClick={() => {
                setFormError(null);
                setForm({ id: null, name: "", code: "", phone: "", email: "", address: "", storeId: "", isActive: true });
              }}
            >
              <PlusCircle className="me-2" /> Add Warehouse
            </Link>
          </div>
        </div>

        {notice.msg && (
          <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`} role="alert">
            {notice.msg}
            <button
              type="button"
              className="btn-close"
              onClick={() => setNotice({ type: "", msg: "" })}
              aria-label="Close"
            />
          </div>
        )}

        {exporting && (
          <div className="text-center py-2">
            <span className="spinner-border spinner-border-sm text-primary me-2" />
            <span className="text-muted">Preparing export…</span>
          </div>
        )}

        <div className="card table-list-card">
          <div className="card-header d-flex align-items-center justify-content-between">
            <div className="search-set">
              <div className="search-input">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search warehouses..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="card-body">
            <div className="table-responsive">
              {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && filtered.length === 0 && (
                <div className="text-center py-5 text-muted">No warehouses found.</div>
              )}
              <div className={loading || error || filtered.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={filtered} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* Add Warehouse Modal */}
      <div className="modal fade" id="add-warehouse">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Warehouse</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={(e) => handleSave(e, false)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Warehouse Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code</label>
                  <input type="text" className="form-control" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Phone</label>
                  <input type="text" className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Address</label>
                  <input type="text" className="form-control" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Assigned Store / Branch (Optional)</label>
                  <select
                    className="form-select"
                    value={form.storeId || ""}
                    onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                  >
                    <option value="">Central Warehouse (Unassigned)</option>
                    {stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}{st.isActive === false ? " (Inactive)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">Status</label>
                  <select
                    className="form-select"
                    value={form.isActive ? "ACTIVE" : "INACTIVE"}
                    onChange={(e) => setForm({ ...form, isActive: e.target.value === "ACTIVE" })}
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Warehouse"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit Warehouse Modal */}
      <div className="modal fade" id="edit-warehouse">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Edit Warehouse</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={(e) => handleSave(e, true)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Warehouse Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code</label>
                  <input type="text" className="form-control" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Phone</label>
                  <input type="text" className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Address</label>
                  <input type="text" className="form-control" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Assigned Store / Branch (Optional)</label>
                  <select
                    className="form-select"
                    value={form.storeId || ""}
                    onChange={(e) => setForm({ ...form, storeId: e.target.value })}
                  >
                    <option value="">Central Warehouse (Unassigned)</option>
                    {stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}{st.isActive === false ? " (Inactive)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">Status</label>
                  <select
                    className="form-select"
                    value={form.isActive ? "ACTIVE" : "INACTIVE"}
                    onChange={(e) => setForm({ ...form, isActive: e.target.value === "ACTIVE" })}
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn me-2 btn-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Save Changes"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default WareHouses;
