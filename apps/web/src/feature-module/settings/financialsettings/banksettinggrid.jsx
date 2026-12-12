import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import SettingsSideBar from "../settingssidebar";
import RefreshIcon from "../../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../../core/common/tooltip-content/collapes";
import CommonFooter from "../../../core/common/footer/commonFooter";
import { apiClient } from "../../../core/apiClient";
import { all_routes } from "../../../Router/all_routes";
import { formatCurrency } from "../../../core/utils/businessSettings";

const BankSettingGrid = () => {
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currency, setCurrency] = useState(null);

  const loadBankAccounts = async () => {
    setLoading(true);
    try {
      const [accRes, setRes] = await Promise.all([
        apiClient.get("/finance/accounts"),
        apiClient.get("/settings").catch(() => ({ data: null })),
      ]);
      const items = accRes.data?.data?.items || accRes.data?.data || [];
      const bankAccounts = Array.isArray(items)
        ? items.filter(
            (a) =>
              String(a.type || "").toUpperCase() === "ASSET" &&
              /bank|cash/i.test(`${a.name || ""} ${a.accountNumber || ""}`)
          )
        : [];
      setAccounts(bankAccounts);
      if (setRes?.data?.success && setRes.data.data?.currency) {
        setCurrency(setRes.data.data.currency);
      }
    } catch {
      setAccounts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBankAccounts();
  }, []);

  return (
    <div>
      <div className="page-wrapper">
        <div className="content settings-content">
          <div className="page-header settings-pg-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Settings</h4>
                <h6>Manage your bank &amp; cash accounts</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <RefreshIcon onClick={loadBankAccounts} />
              <CollapesIcon />
            </ul>
          </div>
          <div className="row">
            <div className="col-xl-12">
              <div className="settings-wrapper d-flex">
                <SettingsSideBar />
                <div className="card flex-fill mb-0 w-50">
                  <div className="card-header d-flex align-items-center justify-content-between">
                    <h4>Bank &amp; Cash Accounts</h4>
                    <div className="page-btn">
                      <Link to={all_routes.accountlist} className="btn btn-primary">
                        <i className="ti ti-building-bank me-1" />
                        Manage Chart of Accounts
                      </Link>
                    </div>
                  </div>
                  <div className="card-body pb-3">
                    {loading ? (
                      <div className="text-center py-4 text-muted fs-14">Loading accounts...</div>
                    ) : accounts.length === 0 ? (
                      <div className="text-center py-4 text-muted">
                        <p className="mb-2">No bank accounts configured yet.</p>
                        <Link to={all_routes.accountlist} className="btn btn-sm btn-outline-primary">
                          Configure Accounts in Chart of Accounts
                        </Link>
                      </div>
                    ) : (
                      <div className="row">
                        {accounts.map((acc) => (
                          <div className="col-xxl-4 col-xl-6 col-lg-12 col-sm-6" key={acc.id}>
                            <div className="card bank-box">
                              <div className="card-body">
                                <div className="mb-3">
                                  <h5 className="mb-1">{acc.name}</h5>
                                  <p className="text-muted mb-0">Account #{acc.accountNumber}</p>
                                </div>
                                <div className="d-flex align-items-center justify-content-between">
                                  <div>
                                    <span className="fs-13 text-muted">Current Balance</span>
                                    <h6 className="mb-0">{formatCurrency(Number(acc.balance || 0), currency)}</h6>
                                  </div>
                                  <span className="badge bg-info-transparent text-info">{acc.type}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>
    </div>
  );
};

export default BankSettingGrid;
