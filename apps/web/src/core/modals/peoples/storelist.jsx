import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../../core/pagination/datatable";
import TooltipIcons from "../../common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../common/tooltip-content/refresh";
import CollapesIcon from "../../common/tooltip-content/collapes";
import { PlusCircle } from "feather-icons-react/build/IconComponents";
import CommonFooter from "../../common/footer/commonFooter";
import { apiClient } from "../../../core/apiClient";
import { canDeleteOperationalRecords } from "../../../core/utils/rbac";
import {
  exportStoresToPdf,
  exportStoresToExcel,
} from "../../../core/utils/productExport";
import { formatWarehouseStock } from "./warehouses";

export function formatStoreStock(qty) {
  return formatWarehouseStock(qty);
}

export function mapStoreRow(s) {
  const isActive = s.isActive !== false;
  const totalStock = Number.isFinite(Number(s.totalStock)) ? Number(s.totalStock) : 0;
  return {
    id: s.id,
    key: s.id,
    name: s.name,
    code: s.code || "—",
    phone: s.phone || "—",
    whatsapp: s.whatsapp || "—",
    address: s.address || "—",
    totalStock,
    stockDisplay: formatStoreStock(totalStock),
    hasInventoryLocation:
      s.hasInventoryLocation !== undefined
        ? Boolean(s.hasInventoryLocation)
        : Array.isArray(s.warehouses)
          ? s.warehouses.some((w) => w.isActive !== false)
          : true,
    status: isActive ? "Active" : "Inactive",
    isActive,
  };
}

function filterStores(items, searchTerm) {
  const q = searchTerm.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (s) =>
      (s.name || "").toLowerCase().includes(q) ||
      (s.code || "").toLowerCase().includes(q) ||
      (s.phone || "").toLowerCase().includes(q) ||
      (s.whatsapp || "").toLowerCase().includes(q) ||
      (s.address || "").toLowerCase().includes(q)
  );
}

const StoreList = () => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [form, setForm] = useState({ id: null, name: "", code: "", phone: "", whatsapp: "", address: "", isActive: true });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const isFetchingRef = useRef(false);

  const fetchStores = useCallback(async (opts = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const isRefresh = opts.refresh === true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    if (!opts.keepNotice) setNotice({ type: "", msg: "" });

    try {
      const res = await apiClient.get("/catalog/stores");
      const items = res.data?.data?.items || [];
      setData(items.map(mapStoreRow));
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Failed to load stores";
      if (isRefresh) {
        setNotice({ type: "danger", msg });
      } else {
        setError(msg);
        setData([]);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchStores();
  }, [fetchStores]);

  const handleRefresh = () => fetchStores({ refresh: true });

  const fetchMatchingStoresForExport = async () => {
    const res = await apiClient.get("/catalog/stores");
    const items = (res.data?.data?.items || []).map(mapStoreRow);
    return filterStores(items, searchTerm);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice({ type: "", msg: "" });
    try {
      const rows = await fetchMatchingStoresForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No stores match the current search filter to export." });
        return;
      }
      exportStoresToPdf(rows, { search: searchTerm.trim() });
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
      const rows = await fetchMatchingStoresForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", msg: "No stores match the current search filter to export." });
        return;
      }
      exportStoresToExcel(rows);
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
      setFormError("Store name is required.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name,
        code: form.code || undefined,
        phone: form.phone || "",
        whatsapp: form.whatsapp || "",
        address: form.address || "",
        isActive: form.isActive,
      };
      if (isEdit && form.id) {
        await apiClient.put(`/catalog/stores/${form.id}`, payload);
      } else {
        await apiClient.post("/catalog/stores", payload);
      }
      setForm({ id: null, name: "", code: "", phone: "", whatsapp: "", address: "", isActive: true });
      document.querySelector(isEdit ? "#edit-store .btn-close" : "#add-store .btn-close")?.click();
      fetchStores({ refresh: true, keepNotice: true });
    } catch (err) {
      setFormError(err?.response?.data?.message || err?.message || "Failed to save store");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiClient.delete(`/catalog/stores/${id}`);
      fetchStores({ refresh: true, keepNotice: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Cannot delete store (may have linked sales).");
    }
  };

  const handleConfigureInventory = async (storeRecord) => {
    try {
      setError(null);
      const res = await apiClient.post(`/catalog/stores/${storeRecord.id}/configure-inventory`);
      setNotice(res.data?.message || `Inventory configured for ${storeRecord.name}.`);
      fetchStores({ refresh: true, keepNotice: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to configure store inventory.");
    }
  };

  const filtered = filterStores(data, searchTerm);

  const columns = [
    { title: "Store Name", dataIndex: "name", sorter: (a, b) => a.name.localeCompare(b.name) },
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
    {
      title: "Action",
      key: "actions",
      render: (_, record) => (
        <div className="action-table-data">
          <div className="edit-delete-action">
            {!record.hasInventoryLocation && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary me-2 py-0 px-2"
                title="Configure dedicated store inventory location"
                onClick={() => handleConfigureInventory(record)}
              >
                Configure Inventory
              </button>
            )}
            <Link
              className="me-2 p-2"
              to="#"
              data-bs-toggle="modal"
              data-bs-target="#edit-store"
              onClick={() => {
                setFormError(null);
                setForm({
                  id: record.id,
                  name: record.name,
                  code: record.code === "—" ? "" : (record.code || ""),
                  phone: record.phone === "—" ? "" : record.phone,
                  whatsapp: record.whatsapp === "—" ? "" : (record.whatsapp || ""),
                  address: record.address === "—" ? "" : record.address,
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
              <h4>Stores</h4>
              <h6>Manage your retail store branches</h6>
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
              data-bs-target="#add-store"
              onClick={() => {
                setFormError(null);
                setForm({ id: null, name: "", code: "", phone: "", whatsapp: "", address: "", isActive: true });
              }}
            >
              <PlusCircle className="me-2" /> Add Store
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
                  placeholder="Search stores..."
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
                <div className="text-center py-5 text-muted">No stores found.</div>
              )}
              <div className={loading || error || filtered.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={filtered} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />

      {/* Add Store Modal */}
      <div className="modal fade" id="add-store">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Add Store</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={(e) => handleSave(e, false)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Store Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code</label>
                  <input type="text" className="form-control" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Phone</label>
                  <input type="text" className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 042-35712345" />
                </div>
                <div className="mb-3">
                  <label className="form-label">WhatsApp Number</label>
                  <input type="text" className="form-control" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="e.g. 03214040470 (optional)" />
                </div>
                <div className="mb-3">
                  <label className="form-label">Address</label>
                  <input type="text" className="form-control" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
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
                <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? "Saving..." : "Add Store"}</button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Edit Store Modal */}
      <div className="modal fade" id="edit-store">
        <div className="modal-dialog modal-dialog-centered">
          <div className="modal-content">
            <div className="modal-header">
              <div className="page-title"><h4>Edit Store</h4></div>
              <button type="button" className="close bg-danger text-white fs-16 btn-close" data-bs-dismiss="modal" aria-label="Close"><span aria-hidden="true">×</span></button>
            </div>
            <form onSubmit={(e) => handleSave(e, true)}>
              <div className="modal-body">
                {formError && <div className="alert alert-danger py-2">{formError}</div>}
                <div className="mb-3">
                  <label className="form-label">Store Name<span className="text-danger ms-1">*</span></label>
                  <input type="text" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">Code</label>
                  <input type="text" className="form-control" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Phone</label>
                  <input type="text" className="form-control" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 042-35712345" />
                </div>
                <div className="mb-3">
                  <label className="form-label">WhatsApp Number</label>
                  <input type="text" className="form-control" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="e.g. 03214040470 (optional)" />
                </div>
                <div className="mb-3">
                  <label className="form-label">Address</label>
                  <input type="text" className="form-control" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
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

export default StoreList;
