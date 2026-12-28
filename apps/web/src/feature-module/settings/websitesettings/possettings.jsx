import React, { useState, useEffect, useCallback } from 'react';
import SettingsSideBar from '../settingssidebar';
import RefreshIcon from '../../../core/common/tooltip-content/refresh';
import CollapesIcon from '../../../core/common/tooltip-content/collapes';
import CommonFooter from '../../../core/common/footer/commonFooter';
import { apiClient } from '../../../core/apiClient';
import { extractApiError } from '../../../core/utils/businessSettings';
import BranchPricingAccessSection from './BranchPricingAccessSection';
import StockTransferPricingSection from './StockTransferPricingSection';
import { normalizeStockTransferPricingConfig } from '../../../core/utils/stockTransferPricing';

const DEFAULT_RECEIPT = {
    headerMessage: '',
    footerMessage: 'Thank you for your purchase!',
    showBarcode: true,
    showCashier: true,
    showCustomer: true,
};

const DEFAULT_POLICIES = {
    returnWindowDays: 7,
    exchangeWindowDays: 14,
    terms: '',
};

const PosSettings = () => {
    const [receipt, setReceipt] = useState(DEFAULT_RECEIPT);
    const [policies, setPolicies] = useState(DEFAULT_POLICIES);
    const [savedState, setSavedState] = useState({ receipt: DEFAULT_RECEIPT, policies: DEFAULT_POLICIES });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    // Customer-Based Pricing & Discount Control state (OFF by default, Super Admin controlled)
    const [customerPricingEnabled, setCustomerPricingEnabled] = useState(false);
    const [pricingReadiness, setPricingReadiness] = useState(null);
    const [checkingReadiness, setCheckingReadiness] = useState(false);
    const [togglingPricing, setTogglingPricing] = useState(false);
    const [pricingError, setPricingError] = useState('');
    const [pricingSuccess, setPricingSuccess] = useState('');

    // Stock Transfer Pricing Control state (OFF by default, Wholesale Price default, Super Admin controlled)
    const [stockTransferPricing, setStockTransferPricing] = useState(() =>
        normalizeStockTransferPricingConfig(null)
    );

    const isSuperAdmin = (() => {
        try {
            const raw = localStorage.getItem('user');
            const parsed = raw ? JSON.parse(raw) : null;
            return String(parsed?.role || '').toUpperCase() === 'SUPER_ADMIN';
        } catch {
            return false;
        }
    })();

    // Cash Registers Management state (Settings -> App Settings -> POS Settings -> Cash Registers)
    const [registers, setRegisters] = useState([]);
    const [stores, setStores] = useState([]);
    const [registersLoading, setRegistersLoading] = useState(true);
    const [regError, setRegError] = useState('');
    const [regSuccess, setRegSuccess] = useState('');
    const [showRegModal, setShowRegModal] = useState(false);
    const [editingReg, setEditingReg] = useState(null);
    const [regForm, setRegForm] = useState({
        name: '',
        registerCode: '',
        storeId: '',
        isActive: true,
    });
    const [savingReg, setSavingReg] = useState(false);

    const loadRegisters = useCallback(async () => {
        setRegistersLoading(true);
        setRegError('');
        try {
            const [regRes, storeRes] = await Promise.all([
                apiClient.get('/catalog/registers'),
                apiClient.get('/catalog/stores'),
            ]);
            if (regRes.data?.success && Array.isArray(regRes.data.data?.items)) {
                setRegisters(regRes.data.data.items);
            }
            if (storeRes.data?.success && Array.isArray(storeRes.data.data?.items)) {
                setStores(storeRes.data.data.items.filter((s) => s.isActive !== false));
            }
        } catch (err) {
            setRegError(extractApiError(err, 'Failed to load cash registers.'));
        } finally {
            setRegistersLoading(false);
        }
    }, []);

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const res = await apiClient.get('/settings');
            const s = res.data?.data || {};
            const loadedReceipt = {
                headerMessage: s.receipt?.headerMessage || '',
                footerMessage: s.receipt?.footerMessage ?? 'Thank you for your purchase!',
                showBarcode: Boolean(s.receipt?.showBarcode ?? true),
                showCashier: Boolean(s.receipt?.showCashier ?? true),
                showCustomer: Boolean(s.receipt?.showCustomer ?? true),
            };
            const loadedPolicies = {
                returnWindowDays: Number(s.policies?.returnWindowDays ?? 7),
                exchangeWindowDays: Number(s.policies?.exchangeWindowDays ?? 14),
                terms: s.policies?.terms || '',
            };
            setReceipt(loadedReceipt);
            setPolicies(loadedPolicies);
            setSavedState({ receipt: loadedReceipt, policies: loadedPolicies });
            setCustomerPricingEnabled(Boolean(s.customerPricing?.enabled));
            setStockTransferPricing(normalizeStockTransferPricingConfig(s.stockTransferPricing));
        } catch (err) {
            setError(extractApiError(err, 'Failed to load POS and receipt settings.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadSettings();
        loadRegisters();
    }, [loadSettings, loadRegisters]);

    const handleOpenAddRegister = () => {
        setEditingReg(null);
        setRegError('');
        setRegSuccess('');
        setRegForm({
            name: '',
            registerCode: '',
            storeId: stores[0]?.id || '',
            isActive: true,
        });
        setShowRegModal(true);
    };

    const handleOpenEditRegister = (reg) => {
        setEditingReg(reg);
        setRegError('');
        setRegSuccess('');
        setRegForm({
            name: reg.name || '',
            registerCode: reg.registerNumber || reg.terminalId || '',
            storeId: reg.storeId || '',
            isActive: Boolean(reg.isActive),
        });
        setShowRegModal(true);
    };

    const handleSaveRegister = async (e) => {
        e.preventDefault();
        setRegError('');
        setRegSuccess('');
        if (!regForm.name.trim()) {
            setRegError('Register name is required.');
            return;
        }
        if (!regForm.storeId) {
            setRegError('Store / Branch is required.');
            return;
        }
        if (!regForm.registerCode.trim()) {
            setRegError('Register code (e.g. 01, 02) is required.');
            return;
        }
        setSavingReg(true);
        try {
            const payload = {
                name: regForm.name.trim(),
                registerCode: regForm.registerCode.trim(),
                storeId: regForm.storeId,
                isActive: Boolean(regForm.isActive),
            };
            if (editingReg) {
                await apiClient.put(`/catalog/registers/${editingReg.id}`, payload);
                setRegSuccess(`Cash register "${regForm.name.trim()}" updated successfully.`);
            } else {
                await apiClient.post('/catalog/registers', payload);
                setRegSuccess(`Cash register "${regForm.name.trim()}" added successfully.`);
            }
            setShowRegModal(false);
            await loadRegisters();
        } catch (err) {
            setRegError(extractApiError(err, 'Failed to save cash register.'));
        } finally {
            setSavingReg(false);
        }
    };

    const handleToggleRegisterActive = async (reg) => {
        setRegError('');
        setRegSuccess('');
        try {
            await apiClient.put(`/catalog/registers/${reg.id}`, {
                isActive: !reg.isActive,
            });
            setRegSuccess(
                `Cash register "${reg.name}" ${!reg.isActive ? 'activated' : 'deactivated'} successfully.`
            );
            await loadRegisters();
        } catch (err) {
            setRegError(extractApiError(err, 'Failed to update cash register status.'));
        }
    };

    const handleDeleteRegister = async (reg) => {
        setRegError('');
        setRegSuccess('');
        try {
            await apiClient.delete(`/catalog/registers/${reg.id}`);
            setRegSuccess(`Cash register "${reg.name}" deleted successfully.`);
            await loadRegisters();
        } catch (err) {
            setRegError(extractApiError(err, 'Failed to delete cash register.'));
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');

        const retDays = Number(policies.returnWindowDays);
        const exchDays = Number(policies.exchangeWindowDays);
        if (Number.isNaN(retDays) || retDays < 0 || retDays > 365) {
            setError('Return window days must be between 0 and 365.');
            return;
        }
        if (Number.isNaN(exchDays) || exchDays < 0 || exchDays > 365) {
            setError('Exchange window days must be between 0 and 365.');
            return;
        }

        setSaving(true);
        try {
            const payload = {
                receipt: {
                    headerMessage: receipt.headerMessage.trim(),
                    footerMessage: receipt.footerMessage.trim(),
                    showBarcode: Boolean(receipt.showBarcode),
                    showCashier: Boolean(receipt.showCashier),
                    showCustomer: Boolean(receipt.showCustomer),
                },
                policies: {
                    returnWindowDays: retDays,
                    exchangeWindowDays: exchDays,
                    terms: policies.terms.trim(),
                },
            };
            const res = await apiClient.put('/settings', payload);
            const updated = res.data?.data;
            if (updated) {
                const syncedReceipt = { ...DEFAULT_RECEIPT, ...(updated.receipt || {}) };
                const syncedPolicies = { ...DEFAULT_POLICIES, ...(updated.policies || {}) };
                setReceipt(syncedReceipt);
                setPolicies(syncedPolicies);
                setSavedState({ receipt: syncedReceipt, policies: syncedPolicies });
            }
            setSuccess('POS receipt and return policy settings saved successfully.');
        } catch (err) {
            setError(extractApiError(err, 'Failed to save POS and receipt settings.'));
        } finally {
            setSaving(false);
        }
    };

    const handleCheckPricingReadiness = async () => {
        setCheckingReadiness(true);
        setPricingError('');
        try {
            const res = await apiClient.get('/settings/customer-pricing/readiness');
            if (res.data?.success && res.data.data) {
                setPricingReadiness(res.data.data);
                setCustomerPricingEnabled(Boolean(res.data.data.enabled));
            }
        } catch (err) {
            setPricingError(extractApiError(err, 'Failed to check Customer-Based Pricing readiness.'));
        } finally {
            setCheckingReadiness(false);
        }
    };

    const handleToggleCustomerPricing = async (nextEnabled) => {
        setTogglingPricing(true);
        setPricingError('');
        setPricingSuccess('');
        try {
            const res = await apiClient.put('/settings', {
                customerPricing: { enabled: nextEnabled },
            });
            const updatedEnabled = Boolean(res.data?.data?.customerPricing?.enabled);
            setCustomerPricingEnabled(updatedEnabled);
            setPricingSuccess(
                updatedEnabled
                    ? 'Customer-Based Pricing & Discount Control is now ACTIVE.'
                    : 'Customer-Based Pricing & Discount Control has been deactivated. Existing POS pricing behavior is restored.'
            );
            await handleCheckPricingReadiness();
        } catch (err) {
            const readinessData = err?.response?.data?.readiness;
            if (readinessData) {
                setPricingReadiness({ enabled: customerPricingEnabled, ...readinessData });
            }
            setPricingError(
                extractApiError(err, 'Unable to update Customer-Based Pricing setting.')
            );
        } finally {
            setTogglingPricing(false);
        }
    };

    const handleCancel = () => {
        setReceipt(savedState.receipt);
        setPolicies(savedState.policies);
        setError('');
        setSuccess('');
    };

    return (
        <div>
            <div className="page-wrapper">
                <div className="content settings-content">
                    <div className="page-header settings-pg-header">
                        <div className="add-item d-flex">
                            <div className="page-title">
                                <h4>Settings</h4>
                                <h6>Configure POS receipt layout, messages, and return/exchange policies</h6>
                            </div>
                        </div>
                        <ul className="table-top-head">
                            <RefreshIcon onClick={loadSettings} />
                            <CollapesIcon />
                        </ul>
                    </div>
                    <div className="row">
                        <div className="col-xl-12">
                            <div className="settings-wrapper d-flex">
                                <SettingsSideBar />
                                <div className="card flex-fill mb-0">
                                    <div className="card-header">
                                        <h4 className="fs-18 fw-bold mb-0">POS &amp; Receipt Settings</h4>
                                    </div>
                                    <div className="card-body">
                                        {error && (
                                            <div className="alert alert-danger alert-dismissible fade show" role="alert">
                                                <i className="ti ti-alert-circle me-2" />
                                                {error}
                                                <button type="button" className="btn-close" onClick={() => setError('')} aria-label="Close" />
                                            </div>
                                        )}
                                        {success && (
                                            <div className="alert alert-success alert-dismissible fade show" role="alert">
                                                <i className="ti ti-circle-check me-2" />
                                                {success}
                                                <button type="button" className="btn-close" onClick={() => setSuccess('')} aria-label="Close" />
                                            </div>
                                        )}

                                        {loading ? (
                                            <div className="text-center py-5">
                                                <div className="spinner-border text-primary" role="status" />
                                                <p className="mt-2 text-muted mb-0">Loading POS &amp; receipt settings...</p>
                                            </div>
                                        ) : (
                                            <form onSubmit={handleSubmit} noValidate>
                                                <div className="border-bottom mb-3 pb-3">
                                                    <h6 className="fs-16 fw-bold mb-3">
                                                        <i className="ti ti-receipt me-2" />
                                                        Receipt Display Options
                                                    </h6>
                                                    <div className="row">
                                                        <div className="col-md-6">
                                                            <div className="mb-3">
                                                                <label className="form-label">Receipt Header Message (Optional)</label>
                                                                <input
                                                                    type="text"
                                                                    className="form-control"
                                                                    value={receipt.headerMessage}
                                                                    onChange={(e) => {
                                                                        setReceipt((r) => ({ ...r, headerMessage: e.target.value }));
                                                                        setSuccess('');
                                                                    }}
                                                                    placeholder="Optional greeting or tagline shown at top of receipt"
                                                                />
                                                            </div>
                                                        </div>
                                                        <div className="col-md-6">
                                                            <div className="mb-3">
                                                                <label className="form-label">Receipt Footer Message</label>
                                                                <input
                                                                    type="text"
                                                                    className="form-control"
                                                                    value={receipt.footerMessage}
                                                                    onChange={(e) => {
                                                                        setReceipt((r) => ({ ...r, footerMessage: e.target.value }));
                                                                        setSuccess('');
                                                                    }}
                                                                    placeholder="Thank you for your purchase!"
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>

                                                    <div className="row g-3 mt-1">
                                                        <div className="col-md-4">
                                                            <div className="form-check form-switch">
                                                                <input
                                                                    className="form-check-input"
                                                                    type="checkbox"
                                                                    id="receipt-show-barcode"
                                                                    checked={receipt.showBarcode}
                                                                    onChange={(e) => {
                                                                        setReceipt((r) => ({ ...r, showBarcode: e.target.checked }));
                                                                        setSuccess('');
                                                                    }}
                                                                />
                                                                <label className="form-check-label" htmlFor="receipt-show-barcode">
                                                                    Show Invoice Barcode
                                                                </label>
                                                            </div>
                                                        </div>
                                                        <div className="col-md-4">
                                                            <div className="form-check form-switch">
                                                                <input
                                                                    className="form-check-input"
                                                                    type="checkbox"
                                                                    id="receipt-show-cashier"
                                                                    checked={receipt.showCashier}
                                                                    onChange={(e) => {
                                                                        setReceipt((r) => ({ ...r, showCashier: e.target.checked }));
                                                                        setSuccess('');
                                                                    }}
                                                                />
                                                                <label className="form-check-label" htmlFor="receipt-show-cashier">
                                                                    Show Cashier Name
                                                                </label>
                                                            </div>
                                                        </div>
                                                        <div className="col-md-4">
                                                            <div className="form-check form-switch">
                                                                <input
                                                                    className="form-check-input"
                                                                    type="checkbox"
                                                                    id="receipt-show-customer"
                                                                    checked={receipt.showCustomer}
                                                                    onChange={(e) => {
                                                                        setReceipt((r) => ({ ...r, showCustomer: e.target.checked }));
                                                                        setSuccess('');
                                                                    }}
                                                                />
                                                                <label className="form-check-label" htmlFor="receipt-show-customer">
                                                                    Show Customer Name
                                                                </label>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="mb-3">
                                                    <h6 className="fs-16 fw-bold mb-3">
                                                        <i className="ti ti-refresh me-2" />
                                                        Return &amp; Exchange Policy
                                                    </h6>
                                                    <div className="row">
                                                        <div className="col-md-6">
                                                            <div className="mb-3">
                                                                <label className="form-label">Return Window (Days)</label>
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    max="365"
                                                                    className="form-control"
                                                                    value={policies.returnWindowDays}
                                                                    onChange={(e) => {
                                                                        setPolicies((p) => ({ ...p, returnWindowDays: e.target.value }));
                                                                        setSuccess('');
                                                                    }}
                                                                />
                                                            </div>
                                                        </div>
                                                        <div className="col-md-6">
                                                            <div className="mb-3">
                                                                <label className="form-label">Exchange Window (Days)</label>
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    max="365"
                                                                    className="form-control"
                                                                    value={policies.exchangeWindowDays}
                                                                    onChange={(e) => {
                                                                        setPolicies((p) => ({ ...p, exchangeWindowDays: e.target.value }));
                                                                        setSuccess('');
                                                                    }}
                                                                />
                                                            </div>
                                                        </div>
                                                        <div className="col-md-12">
                                                            <div className="mb-3">
                                                                <label className="form-label">Policy Terms Printed on Receipt (Optional)</label>
                                                                <textarea
                                                                    rows={3}
                                                                    className="form-control"
                                                                    value={policies.terms}
                                                                    onChange={(e) => {
                                                                        setPolicies((p) => ({ ...p, terms: e.target.value }));
                                                                        setSuccess('');
                                                                    }}
                                                                    placeholder="Enter your return/exchange terms (optional)"
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="d-flex align-items-center justify-content-end">
                                                    <button
                                                        type="button"
                                                        className="btn btn-secondary me-2"
                                                        onClick={handleCancel}
                                                        disabled={saving}
                                                    >
                                                        Cancel
                                                    </button>
                                                    <button type="submit" className="btn btn-primary" disabled={saving}>
                                                        {saving ? 'Saving...' : 'Save Changes'}
                                                    </button>
                                                </div>
                                            </form>
                                        )}

                                        {/* Customer-Based Pricing & Discount Control Section */}
                                        <div className="mt-4 pt-4 border-top" id="customer-pricing-settings-section">
                                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                                <div>
                                                    <h5 className="fs-16 fw-bold mb-1 d-flex align-items-center gap-2">
                                                        <i className="ti ti-tags text-primary" />
                                                        Customer-Based Pricing &amp; Discount Control
                                                        <span
                                                            className={`badge ${customerPricingEnabled ? 'bg-success' : 'bg-secondary'} fs-11`}
                                                        >
                                                            {customerPricingEnabled ? 'ACTIVE (ON)' : 'OFF (Default)'}
                                                        </span>
                                                    </h5>
                                                    <p className="text-muted fs-13 mb-0">
                                                        Enforces tiered customer pricing (Super Wholesale, Wholesale, Retail / Walk-in) and category-specific discount floors across POS, Sales, Orders, and Quotations.
                                                    </p>
                                                </div>
                                                <div className="d-flex align-items-center gap-2">
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-primary btn-sm"
                                                        disabled={checkingReadiness}
                                                        onClick={handleCheckPricingReadiness}
                                                    >
                                                        <i className="ti ti-checklist me-1" />
                                                        {checkingReadiness ? 'Checking...' : 'Check Readiness'}
                                                    </button>
                                                    {isSuperAdmin && (
                                                        <button
                                                            type="button"
                                                            className={`btn btn-sm ${customerPricingEnabled ? 'btn-outline-danger' : 'btn-success'}`}
                                                            disabled={togglingPricing}
                                                            onClick={() => handleToggleCustomerPricing(!customerPricingEnabled)}
                                                        >
                                                            {togglingPricing
                                                                ? 'Updating...'
                                                                : customerPricingEnabled
                                                                    ? 'Deactivate Feature'
                                                                    : 'Activate Feature'}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            {!isSuperAdmin && (
                                                <div className="alert alert-info py-2 fs-12 mb-3">
                                                    Only a Super Admin can activate or deactivate Customer-Based Pricing &amp; Discount Control.
                                                </div>
                                            )}

                                            {pricingError && (
                                                <div className="alert alert-danger py-2 fs-13 mb-3">
                                                    <i className="ti ti-alert-circle me-1" />
                                                    {pricingError}
                                                </div>
                                            )}
                                            {pricingSuccess && (
                                                <div className="alert alert-success py-2 fs-13 mb-3">
                                                    <i className="ti ti-circle-check me-1" />
                                                    {pricingSuccess}
                                                </div>
                                            )}

                                            {pricingReadiness && (
                                                <div className={`border rounded p-3 mb-3 ${pricingReadiness.ready ? 'border-success bg-light' : 'border-warning bg-light'}`}>
                                                    <div className="d-flex flex-wrap gap-3 fs-13 mb-2">
                                                        <span>
                                                            <strong>Status:</strong>{' '}
                                                            {pricingReadiness.ready ? (
                                                                <span className="text-success fw-semibold">Ready for Activation</span>
                                                            ) : (
                                                                <span className="text-danger fw-semibold">Action Required Before Activation</span>
                                                            )}
                                                        </span>
                                                        <span><strong>Active Products:</strong> {pricingReadiness.totalActiveProducts}</span>
                                                        <span>
                                                            <strong>Missing/Invalid Tiers:</strong>{' '}
                                                            <span className={pricingReadiness.invalidProductCount > 0 ? 'text-danger fw-bold' : 'text-success fw-bold'}>
                                                                {pricingReadiness.invalidProductCount}
                                                            </span>
                                                        </span>
                                                        <span>
                                                            <strong>Customer Discount Conflicts:</strong>{' '}
                                                            <span className={pricingReadiness.discountConflictCount > 0 ? 'text-warning fw-bold' : 'text-success fw-bold'}>
                                                                {pricingReadiness.discountConflictCount}
                                                            </span>
                                                        </span>
                                                    </div>

                                                    {pricingReadiness.invalidProducts?.length > 0 && (
                                                        <div className="mt-2">
                                                            <div className="fw-semibold fs-12 text-danger mb-1">
                                                                Products requiring pricing tier configuration (first {Math.min(10, pricingReadiness.invalidProducts.length)} of {pricingReadiness.invalidProductCount}):
                                                            </div>
                                                            <ul className="mb-0 ps-3 fs-12 text-muted">
                                                                {pricingReadiness.invalidProducts.slice(0, 10).map((p) => (
                                                                    <li key={p.id}>
                                                                        <strong>{p.name}</strong> ({p.sku}): {p.reason}
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    )}

                                                    {pricingReadiness.discountConflicts?.length > 0 && (
                                                        <div className="mt-2">
                                                            <div className="fw-semibold fs-12 text-warning mb-1">
                                                                Customers with automatic discounts exceeding tier margins:
                                                            </div>
                                                            <ul className="mb-0 ps-3 fs-12 text-muted">
                                                                {pricingReadiness.discountConflicts.slice(0, 10).map((c) => (
                                                                    <li key={c.customerId}>
                                                                        <strong>{c.customerName}</strong>: {c.reason}
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Branch-Based Pricing Category Access Section */}
                                        <BranchPricingAccessSection />

                                        {/* Stock Transfer Pricing Control Section */}
                                        <StockTransferPricingSection
                                            isSuperAdmin={isSuperAdmin}
                                            initialConfig={stockTransferPricing}
                                            onConfigSaved={(updated) => setStockTransferPricing(updated)}
                                        />

                                        {/* Cash Registers Management Section */}
                                        <div className="mt-4 pt-4 border-top">
                                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                                <div>
                                                    <h5 className="fs-16 fw-bold mb-1">
                                                        <i className="ti ti-cash-register me-2 text-primary" />
                                                        Branch Cash Registers
                                                    </h5>
                                                    <p className="text-muted fs-13 mb-0">
                                                        Configure active cash registers (e.g. REG: 01, REG: 02) for each store/branch.
                                                    </p>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="btn btn-primary btn-sm"
                                                    onClick={handleOpenAddRegister}
                                                >
                                                    <i className="ti ti-plus me-1" />
                                                    Add Cash Register
                                                </button>
                                            </div>

                                            {regError && (
                                                <div className="alert alert-danger py-2 fs-13 mb-3">
                                                    <i className="ti ti-alert-circle me-1" />
                                                    {regError}
                                                </div>
                                            )}
                                            {regSuccess && (
                                                <div className="alert alert-success py-2 fs-13 mb-3">
                                                    <i className="ti ti-circle-check me-1" />
                                                    {regSuccess}
                                                </div>
                                            )}

                                            {registersLoading ? (
                                                <div className="text-center py-3 text-muted fs-13">
                                                    Loading cash registers...
                                                </div>
                                            ) : registers.length === 0 ? (
                                                <div className="alert alert-warning fs-13 mb-0">
                                                    No cash registers configured yet. Click <strong>Add Cash Register</strong> to configure registers for your branches.
                                                </div>
                                            ) : (
                                                <div className="table-responsive">
                                                    <table className="table table-bordered table-hover align-middle mb-0">
                                                        <thead className="table-light">
                                                            <tr>
                                                                <th>Register Code</th>
                                                                <th>Register Name</th>
                                                                <th>Store / Branch</th>
                                                                <th>Current Shift</th>
                                                                <th>Status</th>
                                                                <th className="text-end">Actions</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {registers.map((reg) => (
                                                                <tr key={reg.id}>
                                                                    <td>
                                                                        <span className="badge badge-dark fs-11 fw-semibold">
                                                                            {reg.registerReference || reg.terminalId}
                                                                        </span>
                                                                    </td>
                                                                    <td className="fw-medium">{reg.name}</td>
                                                                    <td>{reg.storeName || '—'}</td>
                                                                    <td>
                                                                        {reg.hasOpenSession ? (
                                                                            <span className="badge bg-success-transparent text-success">
                                                                                Open{reg.openSessionCashier ? ` (${reg.openSessionCashier})` : ''}
                                                                            </span>
                                                                        ) : (
                                                                            <span className="badge bg-light text-muted border">
                                                                                Closed
                                                                            </span>
                                                                        )}
                                                                    </td>
                                                                    <td>
                                                                        <span className={`badge ${reg.isActive ? 'bg-success' : 'bg-secondary'}`}>
                                                                            {reg.isActive ? 'Active' : 'Inactive'}
                                                                        </span>
                                                                    </td>
                                                                    <td className="text-end">
                                                                        <div className="d-inline-flex gap-1">
                                                                            <button
                                                                                type="button"
                                                                                className="btn btn-sm btn-outline-primary"
                                                                                onClick={() => handleOpenEditRegister(reg)}
                                                                            >
                                                                                Edit
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                className={`btn btn-sm ${reg.isActive ? 'btn-outline-warning' : 'btn-outline-success'}`}
                                                                                onClick={() => handleToggleRegisterActive(reg)}
                                                                                disabled={reg.hasOpenSession && reg.isActive}
                                                                                title={reg.hasOpenSession && reg.isActive ? 'Close active shift before deactivating' : ''}
                                                                            >
                                                                                {reg.isActive ? 'Deactivate' : 'Activate'}
                                                                            </button>
                                                                            {reg.sessionsCount === 0 && (
                                                                                <button
                                                                                    type="button"
                                                                                    className="btn btn-sm btn-outline-danger"
                                                                                    onClick={() => handleDeleteRegister(reg)}
                                                                                >
                                                                                    Delete
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </td>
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
                        </div>
                    </div>
                </div>
                <CommonFooter />
            </div>

            {showRegModal && (
                <div
                    className="modal fade show d-block"
                    style={{ backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1060 }}
                    role="dialog"
                    aria-modal="true"
                >
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content">
                            <div className="modal-header">
                                <h5 className="modal-title fw-bold">
                                    {editingReg ? 'Edit Cash Register' : 'Add New Cash Register'}
                                </h5>
                                <button
                                    type="button"
                                    className="btn-close"
                                    onClick={() => setShowRegModal(false)}
                                    aria-label="Close"
                                />
                            </div>
                            <form onSubmit={handleSaveRegister}>
                                <div className="modal-body">
                                    {regError && (
                                        <div className="alert alert-danger py-2 fs-13 mb-3">{regError}</div>
                                    )}
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">
                                            Store / Branch <span className="text-danger">*</span>
                                        </label>
                                        <select
                                            className="form-select"
                                            value={regForm.storeId}
                                            onChange={(e) => setRegForm({ ...regForm, storeId: e.target.value })}
                                            disabled={Boolean(editingReg && editingReg.sessionsCount > 0)}
                                            required
                                        >
                                            <option value="">Select Store / Branch</option>
                                            {stores.map((st) => (
                                                <option key={st.id} value={st.id}>
                                                    {st.name}
                                                </option>
                                            ))}
                                        </select>
                                        {editingReg && editingReg.sessionsCount > 0 && (
                                            <small className="text-muted">
                                                Store cannot be changed on a register with historical shifts.
                                            </small>
                                        )}
                                    </div>
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">
                                            Register Name <span className="text-danger">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            className="form-control"
                                            value={regForm.name}
                                            onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                                            placeholder="e.g. Canal Road Register 01"
                                            required
                                        />
                                    </div>
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">
                                            Register Code <span className="text-danger">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            className="form-control"
                                            value={regForm.registerCode}
                                            onChange={(e) => setRegForm({ ...regForm, registerCode: e.target.value })}
                                            placeholder="e.g. 01, 02, 03"
                                            required
                                        />
                                        <small className="text-muted">
                                            Leading zeros are preserved (e.g. 01 displays as REG: 01, 02 displays as REG: 02).
                                        </small>
                                    </div>
                                    <div className="mb-0">
                                        <label className="form-label fw-medium">Status</label>
                                        <select
                                            className="form-select"
                                            value={regForm.isActive ? 'active' : 'inactive'}
                                            onChange={(e) => setRegForm({ ...regForm, isActive: e.target.value === 'active' })}
                                        >
                                            <option value="active">Active</option>
                                            <option value="inactive">Inactive</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button
                                        type="button"
                                        className="btn btn-secondary"
                                        onClick={() => setShowRegModal(false)}
                                        disabled={savingReg}
                                    >
                                        Cancel
                                    </button>
                                    <button type="submit" className="btn btn-primary" disabled={savingReg}>
                                        {savingReg ? 'Saving...' : editingReg ? 'Update Register' : 'Create Register'}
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

export default PosSettings;
