import React, { useState, useEffect } from 'react'
import TooltipIcons from '../../../core/common/tooltip-content/tooltipIcons';
import RefreshIcon from '../../../core/common/tooltip-content/refresh';
import CollapesIcon from '../../../core/common/tooltip-content/collapes';
import { PlusCircle } from 'feather-icons-react/build/IconComponents';
import Table from "../../../core/pagination/datatable";
import CommonFooter from '../../../core/common/footer/commonFooter';
import { Link } from "react-router-dom";
import AccountListModal from './accountListModal';
import { apiClient } from '../../../core/apiClient';
import { isSuperAdminUser } from '../../../core/utils/rbac';

const Accountlist = () => {
    const isSuperAdmin = isSuperAdminUser();
    const [dataSource, setDataSource] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [modalMode, setModalMode] = useState(null); // "ADD" | "EDIT" | null
    const [editingAccount, setEditingAccount] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [form, setForm] = useState({ name: "", code: "", accountNumber: "", type: "ASSET", description: "", isActive: true });
    const [saving, setSaving] = useState(false);
    const dataSource2 = [];

    const fetchAccounts = () => {
        setLoading(true);
        setError("");
        apiClient.get('/finance/accounts')
            .then((res) => {
                if (res.data?.success && Array.isArray(res.data.data)) {
                    setDataSource(res.data.data.map((a, idx) => ({
                        id: a.id,
                        key: a.id || idx,
                        code: a.code || "",
                        accountholder: a.name,
                        accountno: a.accountNumber || a.code || "—",
                        type: a.type,
                        balanceNum: Number(a.balance || 0),
                        openingbalance: `Rs ${Number(a.balance || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                        note: a.description || a.type,
                        isSystem: Boolean(a.isSystem),
                        isActive: a.isActive !== false,
                        status: a.isActive === false ? 'Closed' : 'Active',
                        raw: a,
                    })));
                } else {
                    setDataSource([]);
                }
            })
            .catch((err) => {
                setError(err?.response?.data?.message || "Failed to load accounts.");
                setDataSource([]);
            })
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        fetchAccounts();
    }, []);

    const openAdd = () => {
        setEditingAccount(null);
        setForm({ name: "", code: "", accountNumber: "", type: "ASSET", description: "", isActive: true });
        setModalMode("ADD");
    };

    const openEdit = (record) => {
        setEditingAccount(record);
        setForm({
            name: record.accountholder || "",
            code: record.code || "",
            accountNumber: record.raw?.accountNumber || "",
            type: record.type || "ASSET",
            description: record.raw?.description || "",
            isActive: record.isActive,
        });
        setModalMode("EDIT");
    };

    const handleSaveAccount = async (e) => {
        e.preventDefault();
        if (!form.name.trim()) return;
        setSaving(true);
        setError("");
        try {
            if (modalMode === "EDIT" && editingAccount) {
                await apiClient.put(`/finance/accounts/${editingAccount.id}`, {
                    name: form.name.trim(),
                    accountNumber: form.accountNumber.trim() || undefined,
                    description: form.description.trim() || null,
                    isActive: form.isActive,
                });
                setNotice(`Account "${form.name.trim()}" updated successfully.`);
            } else {
                await apiClient.post("/finance/accounts", {
                    name: form.name.trim(),
                    code: form.code.trim() || undefined,
                    accountNumber: form.accountNumber.trim() || undefined,
                    type: form.type,
                    description: form.description.trim() || undefined,
                });
                setNotice(`Account "${form.name.trim()}" created successfully.`);
            }
            setModalMode(null);
            setEditingAccount(null);
            fetchAccounts();
        } catch (err) {
            setError(err?.response?.data?.message || "Failed to save account.");
        } finally {
            setSaving(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        setSaving(true);
        setError("");
        try {
            const res = await apiClient.delete(`/finance/accounts/${deleteTarget.id}`);
            setNotice(res.data?.message || `Account "${deleteTarget.accountholder}" deleted.`);
            setDeleteTarget(null);
            fetchAccounts();
        } catch (err) {
            setError(err?.response?.data?.message || "Failed to delete account.");
            setDeleteTarget(null);
        } finally {
            setSaving(false);
        }
    };
    const columns = [
        {
            title: "Account Holder Name",
            dataIndex: "accountholder",
            sorter: (a, b) => a.accountholder.length - b.accountholder.length,
        },
        {
            title: "Account No",
            dataIndex: "accountno",
            sorter: (a, b) => a.accountno.length - b.accountno.length,
        },
        {
            title: "Type",
            dataIndex: "type",
            sorter: (a, b) => a.type.length - b.type.length,
        },
        {
            title: "Current Balance",
            dataIndex: "openingbalance",
            sorter: (a, b) => Number(a.balanceNum || 0) - Number(b.balanceNum || 0),
        },
        {
            title: "Notes",
            dataIndex: "note",
            sorter: (a, b) => String(a.note || "").localeCompare(String(b.note || "")),
        },
        {
            title: "Status",
            dataIndex: "status",
            render: (text) => (
                <div>
                    {text === "Active" && (
                        <span className="badge table-badge bg-success fw-medium fs-10">{text}</span>
                    )}
                    {text === "Closed" && (
                        <span className="badge table-badge bg-danger fw-medium fs-10">{text}</span>
                    )}
                </div>
            ),
            sorter: (a, b) => String(a.status || "").localeCompare(String(b.status || "")),
        },
        ...(isSuperAdmin ? [{
            title: "Actions",
            dataIndex: "actions",
            key: "actions",
            render: (_, record) => (
                <div className="action-table-data">
                    <div className="edit-delete-action d-flex align-items-center gap-1">
                        <button
                            type="button"
                            className="btn btn-link p-2 text-primary border rounded bg-transparent"
                            title="Edit Account (Super Admin)"
                            onClick={() => openEdit(record)}
                        >
                            <i className="ti ti-edit fs-15" />
                        </button>
                        {!record.isSystem && (
                            <button
                                type="button"
                                className="btn btn-link p-2 text-danger border rounded bg-transparent"
                                title="Delete Account (Super Admin)"
                                onClick={() => setDeleteTarget(record)}
                            >
                                <i className="ti ti-trash fs-15" />
                            </button>
                        )}
                    </div>
                </div>
            ),
        }] : []),
    ];
    const column = [
        {
            title: "Type",
            dataIndex: "Type",
            sorter: (a, b) => a.Type.length - b.Type.length,
        },
        {
            title: "Created Date",
            dataIndex: "Created_Date",
            sorter: (a, b) => a.Created_Date.length - b.Created_Date.length,
        },
        {
            title: "Status",
            dataIndex: "Status",
            render: (text) => (
                <div>
                    {text === "Active" && (
                        <span className="badge table-badge bg-success fw-medium fs-10">{text}</span>
                    )}
                    {text === "Inactive" && (
                        <span className="badge table-badge bg-danger fw-medium fs-10">{text}</span>
                    )}
                </div>
            ),
            sorter: (a, b) => a.status.length - b.status.length,
        },

        {
            title: "",
            dataIndex: "actions",
            key: "actions",
            render: () => (
                <div className="action-table-data">
                    <div className="edit-delete-action">
                        <Link
                            className="me-2 p-2"
                            to="#"
                            data-bs-toggle="modal"
                            data-bs-target="#edit-units"
                        >
                            <i data-feather="edit" className="feather-edit"></i>
                        </Link>
                        <Link
                            className="confirm-text p-2"
                            to="#" data-bs-toggle="modal" data-bs-target="#delete-modal"
                        >
                            <i data-feather="trash-2" className="feather-trash-2"></i>
                        </Link>
                    </div>
                </div>
            ),
        },
    ];

    return (
        <div>
            <div className="page-wrapper">
                <div className="content">
                    <div className="d-flex flex-wrap justify-content-between align-items-center mb-3">
                        <ul
                            className="nav nav-pills low-stock-tab d-flex me-2 mb-0"
                            id="pills-tab"
                            role="tablist"
                        >
                            <li className="nav-item" role="presentation">
                                <button
                                    className="nav-link active"
                                    id="pills-home-tab"
                                    data-bs-toggle="pill"
                                    data-bs-target="#pills-home"
                                    type="button"
                                    role="tab"
                                    aria-controls="pills-home"
                                    aria-selected="true"
                                >
                                    Accounts List
                                </button>
                            </li>
                            <li className="nav-item" role="presentation">
                                <button
                                    className="nav-link"
                                    id="pills-profile-tab"
                                    data-bs-toggle="pill"
                                    data-bs-target="#pills-profile"
                                    type="button"
                                    role="tab"
                                    aria-controls="pills-profile"
                                    aria-selected="false"
                                >
                                    Account Type
                                </button>
                            </li>
                        </ul>
                    </div>

                    <div className="tab-content" id="pills-tabContent">
                        <div
                            className="tab-pane fade show active"
                            id="pills-home"
                            role="tabpanel"
                            aria-labelledby="pills-home-tab"
                        >
                            <div className="page-header">
                                <div className="add-item d-flex">
                                    <div className="page-title">
                                        <h4 className="fw-bold">Accounts List</h4>
                                        <h6>Manage your Accounts List</h6>
                                    </div>
                                </div>
                                <ul className="table-top-head">
                                    <TooltipIcons />
                                    <RefreshIcon />
                                    <CollapesIcon />
                                </ul>
                                <div className="page-btn">
                                    <button
                                        type="button"
                                        className="btn btn-primary text-white"
                                        onClick={openAdd}
                                    >
                                      <i className='ti ti-circle-plus me-1'></i>
                                        Add Account
                                    </button>
                                </div>
                            </div>
                            {/* /product list */}
                            <div className="card table-list-card">
                                <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
                                    <div className="search-set">

                                    </div>
                                    <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                                        <div className="dropdown me-2">
                                            <Link
                                                to="#"
                                                className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                                                data-bs-toggle="dropdown"
                                            >
                                                Status
                                            </Link>
                                            <ul className="dropdown-menu  dropdown-menu-end p-3">
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Active
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Inactive
                                                    </Link>
                                                </li>
                                            </ul>
                                        </div>
                                        <div className="dropdown">
                                            <Link
                                                to="#"
                                                className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                                                data-bs-toggle="dropdown"
                                            >
                                                Sort By : Last 7 Days
                                            </Link>
                                            <ul className="dropdown-menu  dropdown-menu-end p-3">
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Recently Added
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Ascending
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Desending
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Last Month
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Last 7 Days
                                                    </Link>
                                                </li>
                                            </ul>
                                        </div>
                                    </div>
                                </div>
                                <div className="card-body">
                                    <div className="table-responsive">
                                        <Table columns={columns} dataSource={dataSource} />
                                    </div>
                                </div>
                            </div>
                            {/* /product list */}
                        </div>
                        <div
                            className="tab-pane fade"
                            id="pills-profile"
                            role="tabpanel"
                            aria-labelledby="pills-profile-tab"
                        >
                            <div className="page-header">
                                <div className="add-item d-flex">
                                    <div className="page-title">
                                        <h4 className="fw-bold">Accounts Type</h4>
                                        <h6>Manage your Accounts Type</h6>
                                    </div>
                                </div>
                                <ul className="table-top-head">
                                    <RefreshIcon />
                                    <CollapesIcon />
                                </ul>
                                <div className="page-btn">
                                    <Link
                                        to="#"
                                        className="btn btn-primary text-white"
                                        data-bs-toggle="modal"
                                        data-bs-target="#add-units2"
                                    >
                                        <PlusCircle  className="me-2"/>
                                        Add Account Type
                                    </Link>
                                </div>
                            </div>
                            {/* /product list */}
                            <div className="card table-list-card">
                                <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
                                    <div className="search-set">

                                    </div>
                                    <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                                        <div className="dropdown me-2">
                                            <Link
                                                to="#"
                                                className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                                                data-bs-toggle="dropdown"
                                            >
                                                Status
                                            </Link>
                                            <ul className="dropdown-menu  dropdown-menu-end p-3">
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Active
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Inactive
                                                    </Link>
                                                </li>
                                            </ul>
                                        </div>
                                        <div className="dropdown">
                                            <Link
                                                to="#"
                                                className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                                                data-bs-toggle="dropdown"
                                            >
                                                Sort By : Last 7 Days
                                            </Link>
                                            <ul className="dropdown-menu  dropdown-menu-end p-3">
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Recently Added
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Ascending
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Desending
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Last Month
                                                    </Link>
                                                </li>
                                                <li>
                                                    <Link
                                                        to="#"
                                                        className="dropdown-item rounded-1"
                                                    >
                                                        Last 7 Days
                                                    </Link>
                                                </li>
                                            </ul>
                                        </div>
                                    </div>
                                </div>
                                <div className="card-body">
                                    <div className="table-responsive">
                                        <Table columns={column} dataSource={dataSource2} />
                                    </div>
                                </div>
                            </div>
                            {/* /product list */}
                        </div>
                    </div>
                </div>
                <CommonFooter />
            </div>
            <AccountListModal />

            {modalMode && (
                <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content">
                            <div className="modal-header">
                                <h5 className="modal-title fw-bold">
                                    {modalMode === "EDIT" ? `Edit Account — ${editingAccount?.accountholder}` : "Add New Account"}
                                </h5>
                                <button type="button" className="btn-close" onClick={() => setModalMode(null)} />
                            </div>
                            <form onSubmit={handleSaveAccount}>
                                <div className="modal-body">
                                    {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">Account Name *</label>
                                        <input type="text" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                                    </div>
                                    {modalMode === "ADD" && (
                                        <div className="row g-2 mb-3">
                                            <div className="col-6">
                                                <label className="form-label fw-medium">Account Code</label>
                                                <input type="text" className="form-control" placeholder="e.g. BANK-02" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
                                            </div>
                                            <div className="col-6">
                                                <label className="form-label fw-medium">Account Type *</label>
                                                <select className="form-select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                                                    <option value="ASSET">Asset / Bank / Cash</option>
                                                    <option value="LIABILITY">Liability</option>
                                                    <option value="EQUITY">Equity</option>
                                                    <option value="REVENUE">Revenue</option>
                                                    <option value="EXPENSE">Expense</option>
                                                </select>
                                            </div>
                                        </div>
                                    )}
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">Account Number</label>
                                        <input type="text" className="form-control" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} />
                                    </div>
                                    <div className="mb-3">
                                        <label className="form-label fw-medium">Description / Notes</label>
                                        <input type="text" className="form-control" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                                    </div>
                                    {modalMode === "EDIT" && !editingAccount?.isSystem && (
                                        <div className="form-check">
                                            <input id="acc-active-chk" type="checkbox" className="form-check-input" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                                            <label className="form-check-label" htmlFor="acc-active-chk">Active Account</label>
                                        </div>
                                    )}
                                </div>
                                <div className="modal-footer">
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModalMode(null)} disabled={saving}>Cancel</button>
                                    <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? "Saving..." : modalMode === "EDIT" ? "Save Changes" : "Create Account"}</button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {deleteTarget && (
                <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9, 13, 26, 0.55)", zIndex: 1065 }}>
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content">
                            <div className="modal-header">
                                <h5 className="modal-title fw-bold text-danger">Delete / Archive Account</h5>
                                <button type="button" className="btn-close" onClick={() => setDeleteTarget(null)} />
                            </div>
                            <div className="modal-body fs-13">
                                <p>Are you sure you want to delete account <strong>{deleteTarget.accountholder}</strong> ({deleteTarget.accountno})?</p>
                                <p className="text-muted mb-0">Accounts with existing journal history or balance will be safely deactivated (archived) instead of permanently deleted.</p>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleteTarget(null)} disabled={saving}>Cancel</button>
                                <button type="button" className="btn btn-danger btn-sm" onClick={handleConfirmDelete} disabled={saving}>{saving ? "Processing..." : "Confirm Delete"}</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

export default Accountlist
