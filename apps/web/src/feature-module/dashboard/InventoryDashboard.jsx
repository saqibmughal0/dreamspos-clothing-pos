import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../core/apiClient';
import { EMPTY_INVENTORY_OVERVIEW, normalizeInventoryOverview } from './dashboardHelpers';

const fmtQty = (val) =>
    `${Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} Pcs`;

const fmtDateTime = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-GB', {
        timeZone: 'Asia/Karachi',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    });
};

const InventoryDashboard = () => {
    const [data, setData] = useState(EMPTY_INVENTORY_OVERVIEW);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [alertDismissed, setAlertDismissed] = useState(false);

    const fetchInventoryDashboard = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await apiClient.get('/dashboard/overview');
            if (res.data?.success && res.data.data) {
                setData(normalizeInventoryOverview(res.data.data));
            } else {
                setData(EMPTY_INVENTORY_OVERVIEW);
            }
        } catch (err) {
            setError(
                err?.response?.data?.message ||
                err?.message ||
                'Failed to load inventory dashboard data.'
            );
            setData(EMPTY_INVENTORY_OVERVIEW);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchInventoryDashboard();
    }, [fetchInventoryDashboard]);

    const { inventoryKpis, lowStockProducts, lowStockTotalCount, stockByLocation, recentStockMovements } = data;

    return (
        <div>
            <div className="page-wrapper">
                <div className="content">
                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-3 mb-2">
                        <div className="mb-3">
                            <h1 className="mb-1">Inventory Dashboard</h1>
                            <p className="fw-medium mb-0">
                                Authorized Stock &amp; Catalog Overview &bull; {data.authorizedLocationsCount} Active Location(s)
                            </p>
                        </div>
                        <div className="d-flex align-items-center flex-wrap gap-2 mb-3">
                            <Link to="/add-product" className="btn btn-sm btn-primary">
                                <i className="ti ti-plus me-1" />
                                Add Product
                            </Link>
                            <Link to="/stock-transfer" className="btn btn-sm btn-outline-primary">
                                <i className="ti ti-arrows-exchange me-1" />
                                Stock Transfer
                            </Link>
                            <Link to="/stock-receiving" className="btn btn-sm btn-outline-secondary">
                                <i className="ti ti-package-import me-1" />
                                Stock Receiving
                            </Link>
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                onClick={fetchInventoryDashboard}
                                disabled={loading}
                            >
                                <i className="ti ti-refresh me-1" />
                                Refresh
                            </button>
                        </div>
                    </div>

                    {error && (
                        <div className="alert alert-danger d-flex align-items-center justify-content-between mb-4" role="alert">
                            <div>
                                <i className="ti ti-alert-triangle me-2" />
                                <strong>Inventory Dashboard Error:</strong> {error}
                            </div>
                            <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={fetchInventoryDashboard}
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {!alertDismissed && lowStockTotalCount > 0 && (
                        <div className="alert bg-orange-transparent alert-dismissible fade show mb-4">
                            <div>
                                <span><i className="ti ti-info-circle fs-14 text-orange me-2" />Inventory Alert: </span>
                                <span className="text-orange fw-semibold">{lowStockTotalCount} product(s) are running low.</span>
                                <Link to="/low-stocks" className="link-orange text-decoration-underline fw-semibold ms-2">
                                    View Low Stock
                                </Link>
                            </div>
                            <button
                                type="button"
                                className="btn-close text-gray-9 fs-14"
                                onClick={() => setAlertDismissed(true)}
                                aria-label="Close"
                            >
                                <i className="ti ti-x" />
                            </button>
                        </div>
                    )}

                    {/* Top 4 Inventory KPI Cards */}
                    <div className="row">
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-primary sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-primary">
                                        <i className="ti ti-box fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Total Products</p>
                                        <h4 className="text-white mb-0">
                                            {loading ? '...' : inventoryKpis.totalProducts.toLocaleString('en-US')}
                                        </h4>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-teal sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-teal">
                                        <i className="ti ti-packages fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Current Stock</p>
                                        <h4 className="text-white mb-0">
                                            {loading ? '...' : fmtQty(inventoryKpis.currentStock)}
                                        </h4>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-info sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-info">
                                        <i className="ti ti-checklist fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Available Stock</p>
                                        <h4 className="text-white mb-0">
                                            {loading ? '...' : fmtQty(inventoryKpis.availableStock)}
                                        </h4>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-secondary sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-secondary">
                                        <i className="ti ti-alert-triangle fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Low Stock Products</p>
                                        <h4 className="text-white mb-0">
                                            {loading ? '...' : inventoryKpis.lowStockCount.toLocaleString('en-US')}
                                        </h4>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Second Row: Out of Stock, In-Transit, Damaged, Pending Receiving */}
                    <div className="row">
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : inventoryKpis.outOfStockCount}</h4>
                                            <p className="mb-0">Out of Stock Products</p>
                                        </div>
                                        <span className="revenue-icon bg-danger-transparent text-danger">
                                            <i className="ti ti-package-off fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Zero physical stock</span>
                                        <Link to="/low-stocks" className="text-decoration-underline fs-13 fw-medium">View All</Link>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : fmtQty(inventoryKpis.inTransitStock)}</h4>
                                            <p className="mb-0">In-Transit Stock</p>
                                        </div>
                                        <span className="revenue-icon bg-cyan-transparent text-cyan">
                                            <i className="ti ti-truck-delivery fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Dispatched transfers</span>
                                        <Link to="/in-transit-stock" className="text-decoration-underline fs-13 fw-medium">View All</Link>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : fmtQty(inventoryKpis.damagedStock)}</h4>
                                            <p className="mb-0">Damaged Stock</p>
                                        </div>
                                        <span className="revenue-icon bg-orange-transparent text-orange">
                                            <i className="ti ti-alert-octagon fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Open damaged records</span>
                                        <Link to="/damaged-stock" className="text-decoration-underline fs-13 fw-medium">View All</Link>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : inventoryKpis.pendingReceivingCount}</h4>
                                            <p className="mb-0">Pending Stock Receiving</p>
                                        </div>
                                        <span className="revenue-icon bg-indigo-transparent text-indigo">
                                            <i className="ti ti-package-import fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Awaiting confirmation</span>
                                        <Link to="/stock-receiving" className="text-decoration-underline fs-13 fw-medium">Receive</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Low Stock Products & Stock by Location */}
                    <div className="row">
                        <div className="col-xl-6 col-12 d-flex">
                            <div className="card flex-fill">
                                <div className="card-header d-flex justify-content-between align-items-center">
                                    <div className="d-inline-flex align-items-center">
                                        <span className="title-icon bg-soft-danger fs-16 me-2"><i className="ti ti-alert-triangle" /></span>
                                        <h5 className="card-title mb-0">Low Stock Products</h5>
                                    </div>
                                    <Link to="/low-stocks" className="fs-13 fw-medium text-decoration-underline">View All</Link>
                                </div>
                                <div className="card-body">
                                    {loading ? (
                                        <div className="text-center py-4 text-muted">Loading low stock products...</div>
                                    ) : lowStockProducts.length === 0 ? (
                                        <div className="text-center py-4 text-muted">
                                            <i className="ti ti-circle-check fs-32 text-success d-block mb-2" />
                                            No products are currently below their low stock threshold.
                                        </div>
                                    ) : (
                                        <div className="table-responsive">
                                            <table className="table table-borderless custom-table mb-0">
                                                <thead className="thead-light">
                                                    <tr>
                                                        <th>Product</th>
                                                        <th>Article / SKU</th>
                                                        <th className="text-end">In Stock</th>
                                                        <th className="text-end">Alert Qty</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {lowStockProducts.map((p) => (
                                                        <tr key={p.id}>
                                                            <td className="fw-medium">{p.name}</td>
                                                            <td>
                                                                <div>{p.articleCode !== '—' ? p.articleCode : p.sku}</div>
                                                                <span className="fs-12 text-muted">{p.sku}</span>
                                                            </td>
                                                            <td className="text-end fw-bold text-orange">{fmtQty(p.stockQty)}</td>
                                                            <td className="text-end text-muted">{p.lowStockAlert} Pcs</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-6 col-12 d-flex">
                            <div className="card flex-fill">
                                <div className="card-header d-flex justify-content-between align-items-center">
                                    <div className="d-inline-flex align-items-center">
                                        <span className="title-icon bg-soft-primary fs-16 me-2"><i className="ti ti-building-warehouse" /></span>
                                        <h5 className="card-title mb-0">Stock by Location</h5>
                                    </div>
                                    <Link to="/manage-stocks" className="fs-13 fw-medium text-decoration-underline">Manage Stock</Link>
                                </div>
                                <div className="card-body">
                                    {loading ? (
                                        <div className="text-center py-4 text-muted">Loading location stock...</div>
                                    ) : stockByLocation.length === 0 ? (
                                        <div className="text-center py-4 text-muted">
                                            <i className="ti ti-building-warehouse fs-32 d-block mb-2" />
                                            No inventory locations assigned or configured yet.
                                        </div>
                                    ) : (
                                        <div className="table-responsive">
                                            <table className="table table-borderless custom-table mb-0">
                                                <thead className="thead-light">
                                                    <tr>
                                                        <th>Location</th>
                                                        <th>Type</th>
                                                        <th className="text-end">Physical</th>
                                                        <th className="text-end">Available</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {stockByLocation.map((loc) => (
                                                        <tr key={loc.id}>
                                                            <td className="fw-medium">{loc.name}</td>
                                                            <td>
                                                                <span className={`badge badge-xs ${loc.locationType === 'STORE' ? 'bg-info' : 'bg-primary'}`}>
                                                                    {loc.locationType}
                                                                </span>
                                                            </td>
                                                            <td className="text-end fw-medium">{fmtQty(loc.physicalQty)}</td>
                                                            <td className="text-end text-success fw-medium">{fmtQty(loc.availableQty)}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Recent Authorized Stock Movements */}
                    <div className="row">
                        <div className="col-12 d-flex">
                            <div className="card flex-fill">
                                <div className="card-header d-flex justify-content-between align-items-center">
                                    <div className="d-inline-flex align-items-center">
                                        <span className="title-icon bg-soft-teal fs-16 me-2"><i className="ti ti-history" /></span>
                                        <h5 className="card-title mb-0">Recent Stock Movements</h5>
                                    </div>
                                    <div className="d-flex gap-3">
                                        <Link to="/inventory-report" className="fs-13 fw-medium text-decoration-underline">Inventory Report</Link>
                                        <Link to="/stock-movement-history" className="fs-13 fw-medium text-decoration-underline">View All</Link>
                                    </div>
                                </div>
                                <div className="card-body p-0">
                                    <div className="table-responsive">
                                        <table className="table table-borderless custom-table mb-0">
                                            <thead className="thead-light">
                                                <tr>
                                                    <th>Date &amp; Time</th>
                                                    <th>Product</th>
                                                    <th>Location</th>
                                                    <th>Movement Type</th>
                                                    <th className="text-end">Quantity</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {loading ? (
                                                    <tr>
                                                        <td colSpan={5} className="text-center py-4 text-muted">
                                                            Loading stock movements...
                                                        </td>
                                                    </tr>
                                                ) : recentStockMovements.length === 0 ? (
                                                    <tr>
                                                        <td colSpan={5} className="text-center py-4 text-muted">
                                                            No stock movements recorded yet.
                                                        </td>
                                                    </tr>
                                                ) : (
                                                    recentStockMovements.map((m) => (
                                                        <tr key={m.id}>
                                                            <td>{fmtDateTime(m.date)}</td>
                                                            <td>
                                                                <div className="fw-medium">{m.productName}</div>
                                                                <span className="fs-12 text-muted">{m.articleCode !== '—' ? m.articleCode : m.sku}</span>
                                                            </td>
                                                            <td>{m.locationName}</td>
                                                            <td>
                                                                <span className="badge bg-light text-dark badge-xs">{m.type}</span>
                                                            </td>
                                                            <td className={`text-end fw-semibold ${m.quantity >= 0 ? 'text-success' : 'text-danger'}`}>
                                                                {m.quantity > 0 ? `+${m.quantity}` : m.quantity} Pcs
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
                    </div>
                </div>
            </div>
        </div>
    );
};

export default InventoryDashboard;
