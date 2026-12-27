import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../../core/apiClient';
import { extractApiError } from '../../../core/utils/businessSettings';
import { formatPricingCategoryLabel, getPricingCategoryBadgeClass } from '../../../core/utils/customerPricing';

const DEFAULT_CATEGORIES = [
  { code: 'SUPER_WHOLESALE', label: 'Super Wholesale' },
  { code: 'WHOLESALE', label: 'Wholesale' },
  { code: 'WALK_IN', label: 'Retail / Walk-in' },
];

const BranchPricingAccessSection = () => {
  const [loading, setLoading] = useState(true);
  const [featureEnabled, setFeatureEnabled] = useState(false);
  const [pendingToggle, setPendingToggle] = useState(false);
  const [savingToggle, setSavingToggle] = useState(false);

  const [rules, setRules] = useState([]);
  const [availableStores, setAvailableStores] = useState([]);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [availableCategories, setAvailableCategories] = useState(DEFAULT_CATEGORIES);

  const [showConfigPanel, setShowConfigPanel] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Add / Edit Rule modal state
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleFormError, setRuleFormError] = useState('');
  const [ruleForm, setRuleForm] = useState({
    storeId: '',
    roleId: '',
    allowedCategories: ['WHOLESALE', 'WALK_IN'],
    defaultCategory: 'WALK_IN',
    isActive: true,
  });

  const canManage = (() => {
    try {
      const raw = localStorage.getItem('user');
      const parsed = raw ? JSON.parse(raw) : null;
      const role = String(parsed?.role || '').toUpperCase();
      return role === 'SUPER_ADMIN' || role === 'ADMIN';
    } catch {
      return false;
    }
  })();

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiClient.get('/settings/branch-pricing-access');
      const d = res.data?.data || {};
      const isEnabled = Boolean(d.enabled);
      setFeatureEnabled(isEnabled);
      setPendingToggle(isEnabled);
      setRules(Array.isArray(d.rules) ? d.rules : []);
      setAvailableStores(Array.isArray(d.availableStores) ? d.availableStores : []);
      setAvailableRoles(Array.isArray(d.availableRoles) ? d.availableRoles : []);
      setAvailableCategories(
        Array.isArray(d.availableCategories) && d.availableCategories.length > 0
          ? d.availableCategories
          : DEFAULT_CATEGORIES
      );
    } catch (err) {
      setError(extractApiError(err, 'Failed to load Branch-Based Pricing Category Access configuration.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canManage) {
      loadConfig();
    } else {
      setLoading(false);
    }
  }, [canManage, loadConfig]);

  const handleSaveToggle = async () => {
    setError('');
    setSuccess('');
    setSavingToggle(true);
    try {
      const res = await apiClient.put('/settings/branch-pricing-access/toggle', {
        enabled: Boolean(pendingToggle),
      });
      const d = res.data?.data || {};
      const nextEnabled = Boolean(d.enabled);
      setFeatureEnabled(nextEnabled);
      setPendingToggle(nextEnabled);
      setSuccess(
        res.data?.message ||
          `Branch-Based Pricing Category Access ${nextEnabled ? 'enabled' : 'disabled'} successfully.`
      );
    } catch (err) {
      setError(extractApiError(err, 'Failed to save feature status.'));
    } finally {
      setSavingToggle(false);
    }
  };

  const getDefaultCashierRoleId = () => {
    const cashier = availableRoles.find((r) => String(r.name || '').toUpperCase() === 'CASHIER');
    return cashier?.id || availableRoles[0]?.id || '';
  };

  const handleOpenAddRule = () => {
    setEditingRule(null);
    setRuleFormError('');
    setError('');
    setSuccess('');
    setRuleForm({
      storeId: availableStores[0]?.id || '',
      roleId: getDefaultCashierRoleId(),
      allowedCategories: ['WHOLESALE', 'WALK_IN'],
      defaultCategory: 'WALK_IN',
      isActive: true,
    });
    setShowRuleModal(true);
  };

  const handleOpenEditRule = (rule) => {
    setEditingRule(rule);
    setRuleFormError('');
    setError('');
    setSuccess('');
    const allowed = Array.isArray(rule.allowedCategories) && rule.allowedCategories.length > 0
      ? [...rule.allowedCategories]
      : ['WALK_IN'];
    setRuleForm({
      storeId: rule.storeId || '',
      roleId: rule.roleId || '',
      allowedCategories: allowed,
      defaultCategory: allowed.includes(rule.defaultCategory) ? rule.defaultCategory : allowed[0],
      isActive: Boolean(rule.isActive),
    });
    setShowRuleModal(true);
  };

  const handleToggleCategoryCheckbox = (code) => {
    setRuleFormError('');
    setRuleForm((prev) => {
      const exists = prev.allowedCategories.includes(code);
      const nextAllowed = exists
        ? prev.allowedCategories.filter((c) => c !== code)
        : [...prev.allowedCategories, code];
      const nextDefault = nextAllowed.includes(prev.defaultCategory)
        ? prev.defaultCategory
        : nextAllowed[0] || '';
      return {
        ...prev,
        allowedCategories: nextAllowed,
        defaultCategory: nextDefault,
      };
    });
  };

  const handleSaveRule = async (e) => {
    e.preventDefault();
    setRuleFormError('');
    setError('');
    setSuccess('');

    if (!ruleForm.storeId) {
      setRuleFormError('Please select a Store / Branch.');
      return;
    }
    if (!ruleForm.roleId) {
      setRuleFormError('Please select an Applicable User Role.');
      return;
    }
    if (!ruleForm.allowedCategories || ruleForm.allowedCategories.length === 0) {
      setRuleFormError('At least one pricing category must be allowed.');
      return;
    }
    if (!ruleForm.defaultCategory || !ruleForm.allowedCategories.includes(ruleForm.defaultCategory)) {
      setRuleFormError('Default Pricing Category must belong to the allowed pricing categories.');
      return;
    }

    setSavingRule(true);
    try {
      const payload = {
        storeId: ruleForm.storeId,
        roleId: ruleForm.roleId,
        allowedCategories: ruleForm.allowedCategories,
        defaultCategory: ruleForm.defaultCategory,
        isActive: Boolean(ruleForm.isActive),
      };
      if (editingRule) {
        const res = await apiClient.put(`/settings/branch-pricing-access/rules/${editingRule.id}`, payload);
        setSuccess(res.data?.message || 'Branch pricing access rule updated successfully.');
      } else {
        const res = await apiClient.post('/settings/branch-pricing-access/rules', payload);
        setSuccess(res.data?.message || 'Branch pricing access rule created successfully.');
      }
      setShowRuleModal(false);
      await loadConfig();
    } catch (err) {
      setRuleFormError(extractApiError(err, 'Failed to save branch pricing access rule.'));
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (rule) => {
    setError('');
    setSuccess('');
    try {
      await apiClient.delete(`/settings/branch-pricing-access/rules/${rule.id}`);
      setSuccess(`Deleted pricing access rule for ${rule.storeName} (${rule.roleName}).`);
      await loadConfig();
    } catch (err) {
      setError(extractApiError(err, 'Failed to delete branch pricing access rule.'));
    }
  };

  const activeRulesCount = rules.filter((r) => r.isActive).length;

  return (
    <div className="mt-4 pt-4 border-top" id="branch-pricing-access-section">
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <h5 className="fs-16 fw-bold mb-1 d-flex align-items-center gap-2">
            <i className="ti ti-building-store text-primary" />
            Branch-Based Pricing Category Access
            <span className={`badge ${featureEnabled ? 'bg-success' : 'bg-secondary'} fs-11`}>
              {featureEnabled ? 'ACTIVE (ON)' : 'OFF (Default)'}
            </span>
          </h5>
          <p className="text-muted fs-13 mb-0">
            Control which customer pricing categories cashiers can access at each store or branch.
          </p>
        </div>
        {canManage && (
          <div className="d-flex align-items-center flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowConfigPanel((v) => !v)}
            >
              <i className="ti ti-adjustments me-1" />
              Configure Branch Access
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleOpenAddRule}
              disabled={availableStores.length === 0 || availableRoles.length === 0}
            >
              <i className="ti ti-plus me-1" />
              Add Branch Rule
            </button>
          </div>
        )}
      </div>

      {!canManage ? (
        <div className="alert alert-info py-2 fs-12 mb-0">
          Only authorized administrators can configure Branch-Based Pricing Category Access rules.
        </div>
      ) : (
        <>
          {error && (
            <div className="alert alert-danger py-2 fs-13 mb-3">
              <i className="ti ti-alert-circle me-1" />
              {error}
            </div>
          )}
          {success && (
            <div className="alert alert-success py-2 fs-13 mb-3">
              <i className="ti ti-circle-check me-1" />
              {success}
            </div>
          )}

          {/* Feature Toggle & Summary Strip */}
          <div className="border rounded p-3 mb-3 bg-light">
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-3">
              <div className="form-check form-switch mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="branch-pricing-access-toggle"
                  checked={pendingToggle}
                  onChange={(e) => {
                    setPendingToggle(e.target.checked);
                    setSuccess('');
                  }}
                />
                <label className="form-check-label fw-semibold fs-13" htmlFor="branch-pricing-access-toggle">
                  Enable Branch-Based Pricing Category Access Restrictions
                </label>
                <div className="text-muted fs-12">
                  When OFF, saved rules are preserved but not enforced. Super Admin always retains unrestricted access.
                </div>
              </div>
              <div className="d-flex align-items-center gap-3">
                <div className="text-muted fs-12">
                  Configured Rules: <strong>{rules.length}</strong> ({activeRulesCount} active)
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingToggle || pendingToggle === featureEnabled}
                  onClick={handleSaveToggle}
                >
                  {savingToggle ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>

          {showConfigPanel && (
            loading ? (
              <div className="text-center py-3 text-muted fs-13">Loading branch pricing rules...</div>
            ) : rules.length === 0 ? (
              <div className="alert alert-secondary fs-13 mb-0">
                No branch pricing access rules configured yet. All branches currently retain unrestricted pricing category access. Click <strong>Add Branch Rule</strong> to configure restrictions for a specific branch.
              </div>
            ) : (
              <div className="table-responsive">
                <table className="table table-bordered align-middle mb-0 fs-13">
                  <thead className="table-light">
                    <tr>
                      <th>Store / Branch</th>
                      <th>Role</th>
                      <th>Allowed Pricing Categories</th>
                      <th>Default Category</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.map((rule) => (
                      <tr key={rule.id}>
                        <td className="fw-semibold">
                          {rule.storeName}
                          {rule.storeCode ? <span className="text-muted fs-12 ms-1">({rule.storeCode})</span> : null}
                        </td>
                        <td>
                          <span className="badge bg-light text-dark border">{rule.roleName}</span>
                        </td>
                        <td>
                          <div className="d-flex flex-wrap gap-1">
                            {(rule.allowedCategories || []).map((cat) => (
                              <span key={cat} className={`badge ${getPricingCategoryBadgeClass(cat)} fs-11`}>
                                {formatPricingCategoryLabel(cat)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <span className="fw-medium">{formatPricingCategoryLabel(rule.defaultCategory)}</span>
                        </td>
                        <td>
                          <span className={`badge ${rule.isActive ? 'bg-success' : 'bg-secondary'}`}>
                            {rule.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="text-end text-nowrap">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary me-1"
                            title="Edit Rule"
                            onClick={() => handleOpenEditRule(rule)}
                          >
                            <i className="ti ti-edit" />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            title="Delete Rule"
                            onClick={() => handleDeleteRule(rule)}
                          >
                            <i className="ti ti-trash" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </>
      )}

      {/* Add / Edit Branch Pricing Access Rule Modal */}
      {showRuleModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(9,13,26,0.55)', zIndex: 1070 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  {editingRule ? 'Edit Branch Pricing Access Rule' : 'Add Branch Pricing Access Rule'}
                </h5>
                <button type="button" className="btn-close" disabled={savingRule} onClick={() => setShowRuleModal(false)} />
              </div>
              <form onSubmit={handleSaveRule}>
                <div className="modal-body fs-13">
                  {ruleFormError && (
                    <div className="alert alert-danger py-2 fs-12 mb-3">
                      <i className="ti ti-alert-circle me-1" />
                      {ruleFormError}
                    </div>
                  )}

                  <div className="mb-3">
                    <label className="form-label fw-medium">
                      Store / Branch <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={ruleForm.storeId}
                      onChange={(e) => setRuleForm((p) => ({ ...p, storeId: e.target.value }))}
                      disabled={savingRule}
                      required
                    >
                      <option value="">Select Store / Branch</option>
                      {availableStores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.code ? `(${s.code})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-medium">
                      Applicable User Role <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={ruleForm.roleId}
                      onChange={(e) => setRuleForm((p) => ({ ...p, roleId: e.target.value }))}
                      disabled={savingRule}
                      required
                    >
                      <option value="">Select Role</option>
                      {availableRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-medium">
                      Allowed Pricing Categories <span className="text-danger">*</span>
                    </label>
                    <div className="border rounded p-2 bg-light">
                      {availableCategories.map((cat) => (
                        <div className="form-check mb-1" key={cat.code}>
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id={`bpa-cat-${cat.code}`}
                            checked={ruleForm.allowedCategories.includes(cat.code)}
                            onChange={() => handleToggleCategoryCheckbox(cat.code)}
                            disabled={savingRule}
                          />
                          <label className="form-check-label" htmlFor={`bpa-cat-${cat.code}`}>
                            {cat.label}
                          </label>
                        </div>
                      ))}
                    </div>
                    <div className="form-text fs-11">
                      Unchecked categories will be completely hidden in POS and blocked server-side (HTTP 403).
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-medium">
                      Default Pricing Category <span className="text-danger">*</span>
                    </label>
                    <select
                      className="form-select"
                      value={ruleForm.defaultCategory}
                      onChange={(e) => setRuleForm((p) => ({ ...p, defaultCategory: e.target.value }))}
                      disabled={savingRule || ruleForm.allowedCategories.length === 0}
                      required
                    >
                      {availableCategories
                        .filter((c) => ruleForm.allowedCategories.includes(c.code))
                        .map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="form-check form-switch">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="bpa-rule-active"
                      checked={ruleForm.isActive}
                      onChange={(e) => setRuleForm((p) => ({ ...p, isActive: e.target.checked }))}
                      disabled={savingRule}
                    />
                    <label className="form-check-label" htmlFor="bpa-rule-active">
                      Rule Active
                    </label>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingRule}
                    onClick={() => setShowRuleModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingRule}>
                    {savingRule ? 'Saving...' : 'Save Rule'}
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

export default BranchPricingAccessSection;
