import React, { useState, useEffect, useCallback, useRef } from 'react';
import CommonFooter from '../../../core/common/footer/commonFooter';
import TooltipIcons from '../../../core/common/tooltip-content/tooltipIcons';
import RefreshIcon from '../../../core/common/tooltip-content/refresh';
import CollapesIcon from '../../../core/common/tooltip-content/collapes';
import Table from '../../../core/pagination/datatable';
import { apiClient } from '../../../core/apiClient';
import {
    exportAccountStatementToPdf,
    exportAccountStatementToExcel,
} from '../../../core/utils/productExport';

function mapStatementRow(r) {
    const amountNum = Number(r.amount || 0);
    return {
        key: r.id,
        Reference_Number: r.reference,
        Date: new Date(r.date).toLocaleDateString('en-PK'),
        rawDate: r.date,
        Category: r.category,
        Description: r.description,
        amountNum,
        Amount: `Rs ${amountNum.toLocaleString('en-PK', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })}`,
        Transaction_Type: r.type,
        Payment_Status: r.paymentStatus || 'NOT_APPLICABLE',
    };
}

const Accountstatement = () => {
    const [dataSource, setDataSource] = useState([]);
    const [categoryGroups, setCategoryGroups] = useState({
        transactions: ['Sales'],
        expenseCategories: [],
        incomeCategories: [],
    });
    const [loading, setLoading] = useState(true);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState(null);

    // Toolbar Filters (auto-applied)
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [categoryFilter, setCategoryFilter] = useState('ALL');
    const [paymentStatusFilter, setPaymentStatusFilter] = useState('ALL');
    const [typeFilter, setTypeFilter] = useState('ALL');
    const [fromDate, setFromDate] = useState('');
    const [toDate, setToDate] = useState('');
    const [dateRangeError, setDateRangeError] = useState('');
    const [tableResetKey, setTableResetKey] = useState(0);
    const requestSeqRef = useRef(0);

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchTerm.trim());
        }, 250);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const buildQueryParams = useCallback(() => {
        const params = {};
        if (debouncedSearch) params.search = debouncedSearch;
        if (categoryFilter && categoryFilter !== 'ALL') params.category = categoryFilter;
        if (paymentStatusFilter && paymentStatusFilter !== 'ALL') params.paymentStatus = paymentStatusFilter;
        if (typeFilter && typeFilter !== 'ALL') params.type = typeFilter;
        if (fromDate) params.fromDate = fromDate;
        if (toDate) params.toDate = toDate;
        return params;
    }, [debouncedSearch, categoryFilter, paymentStatusFilter, typeFilter, fromDate, toDate]);

    const fetchStatement = useCallback(async () => {
        if (fromDate && toDate && fromDate > toDate) {
            setDateRangeError('From Date cannot be later than To Date.');
            return;
        }
        setDateRangeError('');
        const seq = ++requestSeqRef.current;
        setLoading(true);
        setError(null);

        try {
            const res = await apiClient.get('/finance/account-statement', {
                params: buildQueryParams(),
            });
            if (seq !== requestSeqRef.current) return;

            const payload = res.data?.data || {};
            const items = payload.items || [];
            setDataSource(items.map(mapStatementRow));

            if (payload.filterOptions?.categories) {
                setCategoryGroups({
                    transactions: payload.filterOptions.categories.transactions || ['Sales'],
                    expenseCategories: payload.filterOptions.categories.expenseCategories || [],
                    incomeCategories: payload.filterOptions.categories.incomeCategories || [],
                });
            }
        } catch (err) {
            if (seq !== requestSeqRef.current) return;
            setError(err?.response?.data?.message || err?.message || 'Failed to load account statement');
            setDataSource([]);
        } finally {
            if (seq === requestSeqRef.current) {
                setLoading(false);
            }
        }
    }, [fromDate, toDate, buildQueryParams]);

    useEffect(() => {
        if (fromDate && toDate && fromDate > toDate) {
            setDateRangeError('From Date cannot be later than To Date.');
            return;
        }
        setDateRangeError('');
        setTableResetKey((k) => k + 1);
        fetchStatement();
    }, [debouncedSearch, categoryFilter, paymentStatusFilter, typeFilter, fromDate, toDate, fetchStatement]);

    const hasActiveFilters = Boolean(
        searchTerm ||
        categoryFilter !== 'ALL' ||
        paymentStatusFilter !== 'ALL' ||
        typeFilter !== 'ALL' ||
        fromDate ||
        toDate
    );

    const handleResetFilters = () => {
        setSearchTerm('');
        setDebouncedSearch('');
        setCategoryFilter('ALL');
        setPaymentStatusFilter('ALL');
        setTypeFilter('ALL');
        setFromDate('');
        setToDate('');
        setDateRangeError('');
    };

    const fetchAllForExport = async () => {
        if (fromDate && toDate && fromDate > toDate) {
            throw new Error('From Date cannot be later than To Date.');
        }
        const res = await apiClient.get('/finance/account-statement', {
            params: buildQueryParams(),
        });
        return (res.data?.data?.items || []).map(mapStatementRow);
    };

    const exportMeta = {
        fromDate,
        toDate,
        category: categoryFilter,
        paymentStatus: paymentStatusFilter,
        type: typeFilter,
        search: debouncedSearch,
    };

    const handlePdfExport = async () => {
        if (exporting) return;
        setExporting(true);
        setError(null);
        try {
            const rows = await fetchAllForExport();
            if (rows.length === 0) {
                setError('No account statement entries match the active filters to export.');
                return;
            }
            exportAccountStatementToPdf(rows, exportMeta);
        } catch (err) {
            setError(err?.response?.data?.message || err?.message || 'PDF export failed');
        } finally {
            setExporting(false);
        }
    };

    const handleExcelExport = async () => {
        if (exporting) return;
        setExporting(true);
        setError(null);
        try {
            const rows = await fetchAllForExport();
            if (rows.length === 0) {
                setError('No account statement entries match the active filters to export.');
                return;
            }
            exportAccountStatementToExcel(rows, exportMeta);
        } catch (err) {
            setError(err?.response?.data?.message || err?.message || 'Excel export failed');
        } finally {
            setExporting(false);
        }
    };

    const columns = [
        { title: "Reference Number", dataIndex: "Reference_Number" },
        { title: "Date", dataIndex: "Date" },
        { title: "Category", dataIndex: "Category" },
        { title: "Description", dataIndex: "Description" },
        { title: "Amount", dataIndex: "Amount" },
        {
            title: "Type",
            dataIndex: "Transaction_Type",
            render: (text) => (
                <span className={`badge ${text === "CREDIT" ? "bg-success" : text === "DEBIT" ? "bg-danger" : "bg-info"} badge-xs`}>
                    {text}
                </span>
            ),
        },
    ];

    return (
        <div className="page-wrapper">
            <div className="content">
                <div className="page-header">
                    <div className="add-item d-flex">
                        <div className="page-title">
                            <h4>Account Statement</h4>
                            <h6>Detailed ledger statement from real transactions</h6>
                        </div>
                    </div>
                    <ul className="table-top-head">
                        <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
                        <RefreshIcon onClick={fetchStatement} />
                        <CollapesIcon />
                    </ul>
                </div>

                {dateRangeError && (
                    <div className="alert alert-warning py-2 fs-13 mb-3">{dateRangeError}</div>
                )}

                <div className="card table-list-card">
                    {/* Separate White Filter Toolbar matching Stock Count / Audit */}
                    <div className="card-header bg-white py-3">
                        <div className="d-flex flex-wrap align-items-center" style={{ gap: "8px" }}>
                            {/* Left Side: Search Bar */}
                            <div
                                className="position-relative"
                                style={{ flex: "1 1 245px", minWidth: 180, maxWidth: 255 }}
                            >
                                <i
                                    className="ti ti-search position-absolute top-50 translate-middle-y text-muted"
                                    style={{ left: 10, fontSize: 15, pointerEvents: "none" }}
                                    aria-hidden="true"
                                />
                                <input
                                    id="stmt-search-input"
                                    type="text"
                                    className="form-control form-control-sm"
                                    style={{ paddingLeft: 32, paddingRight: searchTerm ? 28 : 10, height: 34 }}
                                    placeholder="Search Reference / Category..."
                                    aria-label="Search Reference, Category, or Description"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                />
                                {searchTerm && (
                                    <button
                                        type="button"
                                        className="btn btn-link btn-sm p-0 position-absolute end-0 top-50 translate-middle-y me-2 text-muted"
                                        title="Clear search"
                                        aria-label="Clear search"
                                        onClick={() => setSearchTerm('')}
                                    >
                                        <i className="ti ti-x" />
                                    </button>
                                )}
                            </div>

                            {/* Category | Payment Status | Transaction Type | From Date | To Date | Reset */}
                            <select
                                id="stmt-category-filter"
                                className="form-select form-select-sm"
                                style={{ width: 130, height: 34, flex: "0 0 auto" }}
                                aria-label="Filter by Category"
                                value={categoryFilter}
                                onChange={(e) => setCategoryFilter(e.target.value)}
                            >
                                <option value="ALL">All Categories</option>
                                {categoryGroups.transactions.length > 0 && (
                                    <optgroup label="Transactions">
                                        {categoryGroups.transactions.map((name) => (
                                            <option key={`tx-${name}`} value={name}>{name}</option>
                                        ))}
                                    </optgroup>
                                )}
                                {categoryGroups.expenseCategories.length > 0 && (
                                    <optgroup label="Expense Categories">
                                        {categoryGroups.expenseCategories.map((name) => (
                                            <option key={`exp-${name}`} value={name}>{name}</option>
                                        ))}
                                    </optgroup>
                                )}
                                {categoryGroups.incomeCategories.length > 0 && (
                                    <optgroup label="Income Categories">
                                        {categoryGroups.incomeCategories.map((name) => (
                                            <option key={`inc-${name}`} value={name}>{name}</option>
                                        ))}
                                    </optgroup>
                                )}
                            </select>

                            <select
                                id="stmt-payment-status-filter"
                                className="form-select form-select-sm"
                                style={{ width: 158, height: 34, flex: "0 0 auto" }}
                                aria-label="Filter by Payment Status"
                                value={paymentStatusFilter}
                                onChange={(e) => setPaymentStatusFilter(e.target.value)}
                            >
                                <option value="ALL">All Payment Statuses</option>
                                <option value="PAID">Paid</option>
                                <option value="UNPAID">Unpaid / Due</option>
                                <option value="PARTIAL">Partially Paid</option>
                                <option value="NOT_APPLICABLE">Not Applicable</option>
                            </select>

                            <select
                                id="stmt-type-filter"
                                className="form-select form-select-sm"
                                style={{ width: 96, height: 34, flex: "0 0 auto" }}
                                aria-label="Filter by Transaction Type"
                                value={typeFilter}
                                onChange={(e) => setTypeFilter(e.target.value)}
                            >
                                <option value="ALL">All Types</option>
                                <option value="CREDIT">Credit</option>
                                <option value="DEBIT">Debit</option>
                            </select>

                            <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                                <label htmlFor="stmt-from-date" className="mb-0 text-muted fs-12 text-nowrap">
                                    From Date
                                </label>
                                <input
                                    id="stmt-from-date"
                                    type="date"
                                    className="form-control form-control-sm"
                                    style={{ width: 126, height: 34, paddingLeft: 6, paddingRight: 4 }}
                                    aria-label="From Date"
                                    title="From Date"
                                    value={fromDate}
                                    max={toDate || undefined}
                                    onChange={(e) => setFromDate(e.target.value)}
                                />
                            </div>

                            <div className="d-flex align-items-center gap-1" style={{ flex: "0 0 auto" }}>
                                <label htmlFor="stmt-to-date" className="mb-0 text-muted fs-12 text-nowrap">
                                    To Date
                                </label>
                                <input
                                    id="stmt-to-date"
                                    type="date"
                                    className="form-control form-control-sm"
                                    style={{ width: 126, height: 34, paddingLeft: 6, paddingRight: 4 }}
                                    aria-label="To Date"
                                    title="To Date"
                                    value={toDate}
                                    min={fromDate || undefined}
                                    onChange={(e) => setToDate(e.target.value)}
                                />
                            </div>

                            <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary ms-auto"
                                style={{ height: 34, flex: "0 0 auto" }}
                                onClick={handleResetFilters}
                                disabled={!hasActiveFilters}
                                title="Reset"
                            >
                                Reset
                            </button>
                        </div>
                    </div>

                    <div className="card-body">
                        <div className="table-responsive">
                            {loading && <div className="text-center py-5"><div className="spinner-border text-primary" /></div>}
                            {!loading && error && <div className="alert alert-danger">{error}</div>}
                            {!loading && !error && dataSource.length === 0 && (
                                <div className="text-center py-5 text-muted">
                                    {hasActiveFilters
                                        ? 'No account statement entries found for the selected filters.'
                                        : 'No statement entries recorded yet.'}
                                </div>
                            )}
                            {!loading && !error && dataSource.length > 0 && (
                                <Table key={tableResetKey} columns={columns} dataSource={dataSource} hideSearch />
                            )}
                        </div>
                    </div>
                </div>
            </div>
            <CommonFooter />
        </div>
    );
};

export default Accountstatement;
