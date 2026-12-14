import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../core/apiClient';
import { formatCurrency } from '../../core/utils/businessSettings';
import { EMPTY_OVERVIEW, normalizeOverview } from './dashboardHelpers';

const PERIOD_LABELS = {
    '1D': 'Today',
    '1W': 'Weekly',
    '1M': 'Monthly',
    '1Y': 'Yearly',
};

const SupervisorDashboard = () => {
    const [overview, setOverview] = useState(EMPTY_OVERVIEW);
    const [businessSettings, setBusinessSettings] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [period, setPeriod] = useState('1Y');

    useEffect(() => {
        apiClient.get('/settings')
            .then((res) => {
                if (res.data?.success && res.data.data) {
                    setBusinessSettings(res.data.data);
                }
            })
            .catch(() => {
                // Non-blocking fallback
            });
    }, []);

    const fmtMoney = (val) =>
        formatCurrency(val, businessSettings?.currency, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

    const fetchDashboard = useCallback(async (activePeriod) => {
        setLoading(true);
        setError(null);
        try {
            const res = await apiClient.get('/dashboard/overview', { params: { period: activePeriod } });
            if (res.data?.success && res.data.data) {
                setOverview(normalizeOverview(res.data.data));
            } else {
                setOverview(EMPTY_OVERVIEW);
            }
        } catch (err) {
            setError(err?.response?.data?.message || err?.message || 'Failed to load supervisor dashboard data.');
            setOverview(EMPTY_OVERVIEW);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchDashboard(period);
    }, [period, fetchDashboard]);

    const { kpis, overallInfo, lowStockProducts, lowStockTotalCount, topSellingProducts, catalogSummary } = overview;

    return (
        <div>
            <div className="page-wrapper">
                <div className="content">
                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-3 mb-2">
                        <div className="mb-3">
                            <h1 className="mb-1">Supervisor Reports Dashboard</h1>
                            <p className="fw-medium mb-0">
                                Read-Only Business Performance Overview &bull; {overallInfo.ordersCount} Orders ({PERIOD_LABELS[period] || 'Selected Range'})
                            </p>
                        </div>
                        <div className="d-flex align-items-center flex-wrap gap-2 mb-3">
                            <div className="btn-group" role="group" aria-label="Period filter">
                                {['1D', '1W', '1M', '1Y'].map((p) => (
                                    <button
                                        key={p}
                                        type="button"
                                        className={`btn btn-sm ${period === p ? 'btn-primary' : 'btn-outline-secondary'}`}
                                        onClick={() => setPeriod(p)}
                                    >
                                        {PERIOD_LABELS[p]}
                                    </button>
                                ))}
                            </div>
                            <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                onClick={() => fetchDashboard(period)}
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
                                <strong>Dashboard Error:</strong> {error}
                            </div>
                            <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={() => fetchDashboard(period)}
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {/* Top 4 Read-Only KPI Cards */}
                    <div className="row">
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-primary sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-primary">
                                        <i className="ti ti-file-text fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Total Sales</p>
                                        <h4 className="text-white mb-0">{loading ? '...' : fmtMoney(kpis.totalSales)}</h4>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-secondary sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-secondary">
                                        <i className="ti ti-repeat fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Total Sales Return</p>
                                        <h4 className="text-white mb-0">{loading ? '...' : fmtMoney(kpis.totalSalesReturns)}</h4>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-teal sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-teal">
                                        <i className="ti ti-gift fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Total Purchase</p>
                                        <h4 className="text-white mb-0">{loading ? '...' : fmtMoney(kpis.totalPurchases)}</h4>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card bg-info sale-widget flex-fill">
                                <div className="card-body d-flex align-items-center">
                                    <span className="sale-icon bg-white text-info">
                                        <i className="ti ti-brand-pocket fs-24" />
                                    </span>
                                    <div className="ms-2">
                                        <p className="text-white mb-1">Total Expenses</p>
                                        <h4 className="text-white mb-0">{loading ? '...' : fmtMoney(kpis.totalExpenses)}</h4>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Second Row: Profit, Invoice Due, Products, Low Stock — All Links Point STRICTLY to Reports */}
                    <div className="row">
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : fmtMoney(kpis.profit)}</h4>
                                            <p className="mb-0">Profit &amp; Loss</p>
                                        </div>
                                        <span className="revenue-icon bg-cyan-transparent text-cyan">
                                            <i className="ti ti-layers-intersect fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Financial summary</span>
                                        <Link to="/profit-loss-report" className="text-decoration-underline fs-13 fw-medium">View Report</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : fmtMoney(kpis.invoiceDue)}</h4>
                                            <p className="mb-0">Invoice Due</p>
                                        </div>
                                        <span className="revenue-icon bg-teal-transparent text-teal">
                                            <i className="ti ti-chart-pie fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Receivables summary</span>
                                        <Link to="/invoice-report" className="text-decoration-underline fs-13 fw-medium">View Report</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : catalogSummary.totalProductsCount}</h4>
                                            <p className="mb-0">Active Products</p>
                                        </div>
                                        <span className="revenue-icon bg-orange-transparent text-orange">
                                            <i className="ti ti-box fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">{catalogSummary.totalCategoriesCount} categories</span>
                                        <Link to="/inventory-report" className="text-decoration-underline fs-13 fw-medium">View Report</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="col-xl-3 col-sm-6 col-12 d-flex">
                            <div className="card revenue-widget flex-fill">
                                <div className="card-body">
                                    <div className="d-flex align-items-center justify-content-between mb-3 pb-3 border-bottom">
                                        <div>
                                            <h4 className="mb-1">{loading ? '...' : lowStockTotalCount}</h4>
                                            <p className="mb-0">Low Stock Alerts</p>
                                        </div>
                                        <span className="revenue-icon bg-danger-transparent text-danger">
                                            <i className="ti ti-alert-triangle fs-16" />
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="fs-13 text-muted">Inventory watch</span>
                                        <Link to="/product-quantity-report" className="text-decoration-underline fs-13 fw-medium">View Report</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Approved Report Shortcuts */}
                    <div className="row">
                        <div className="col-12 mb-4">
                            <div className="card mb-0">
                                <div className="card-header">
                                    <h5 className="card-title mb-0">Quick Access — Approved Reports</h5>
                                </div>
                                <div className="card-body">
                                    <div className="d-flex flex-wrap gap-2">
                                        <Link to="/sales-report" className="btn btn-sm btn-outline-primary">Sales Report</Link>
                                        <Link to="/purchase-report" className="btn btn-sm btn-outline-primary">Purchase Report</Link>
                                        <Link to="/inventory-report" className="btn btn-sm btn-outline-primary">Inventory Report</Link>
                                        <Link to="/invoice-report" className="btn btn-sm btn-outline-primary">Invoice Report</Link>
                                        <Link to="/supplier-report" className="btn btn-sm btn-outline-primary">Supplier Report</Link>
                                        <Link to="/customer-report" className="btn btn-sm btn-outline-primary">Customer Report</Link>
                                        <Link to="/product-report" className="btn btn-sm btn-outline-primary">Product Report</Link>
                                        <Link to="/expense-report" className="btn btn-sm btn-outline-primary">Expense Report</Link>
                                        <Link to="/income-report" className="btn btn-sm btn-outline-primary">Income Report</Link>
                                        <Link to="/tax-report" className="btn btn-sm btn-outline-primary">Tax Report</Link>
                                        <Link to="/profit-loss-report" className="btn btn-sm btn-outline-primary">Profit &amp; Loss</Link>
                                        <Link to="/annual-report" className="btn btn-sm btn-outline-primary">Annual Report</Link>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Top Selling Products & Low Stock Products (Read-Only, Report Links Only) */}
                    <div className="row">
                        <div className="col-xl-6 col-12 d-flex">
                            <div className="card flex-fill">
                                <div className="card-header d-flex justify-content-between align-items-center">
                                    <h5 className="card-title mb-0">Top Selling Products</h5>
                                    <Link to="/best-seller" className="fs-13 fw-medium text-decoration-underline">Best Seller Report</Link>
                                </div>
                                <div className="card-body">
                                    {topSellingProducts.length === 0 ? (
                                        <div className="text-center py-4 text-muted">
                                            No sales recorded in this period.
                                        </div>
                                    ) : (
                                        topSellingProducts.map((p, idx) => (
                                            <div key={p.id || idx} className={`d-flex align-items-center justify-content-between ${idx < topSellingProducts.length - 1 ? 'border-bottom pb-3 mb-3' : ''}`}>
                                                <div>
                                                    <h6 className="fw-bold mb-1">{p.name}</h6>
                                                    <span className="fs-12 text-muted">{p.unitsSold} Sold</span>
                                                </div>
                                                <span className="badge bg-outline-success badge-xs">{fmtMoney(p.revenue)}</span>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="col-xl-6 col-12 d-flex">
                            <div className="card flex-fill">
                                <div className="card-header d-flex justify-content-between align-items-center">
                                    <h5 className="card-title mb-0">Low Stock Products</h5>
                                    <Link to="/inventory-report" className="fs-13 fw-medium text-decoration-underline">Inventory Report</Link>
                                </div>
                                <div className="card-body">
                                    {lowStockProducts.length === 0 ? (
                                        <div className="text-center py-4 text-muted">
                                            All active products have healthy stock.
                                        </div>
                                    ) : (
                                        lowStockProducts.map((p, idx) => (
                                            <div key={p.id || idx} className={`d-flex align-items-center justify-content-between ${idx < lowStockProducts.length - 1 ? 'border-bottom pb-3 mb-3' : ''}`}>
                                                <div>
                                                    <h6 className="fw-bold mb-1">{p.name}</h6>
                                                    <span className="fs-12 text-muted">SKU: {p.sku}</span>
                                                </div>
                                                <span className={`fw-bold ${p.stockQty <= 0 ? 'text-danger' : 'text-orange'}`}>
                                                    {p.stockQty} Pcs
                                                </span>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SupervisorDashboard;
