import React, { useState, useEffect, useCallback, useRef } from "react";
import Select from "react-select";
import CommonFooter from "../../core/common/footer/commonFooter";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";

const ALL_STORES_OPT = { value: "", label: "All Stores" };

function getKarachiCurrentYear() {
  const karachiNow = new Date(Date.now() + 5 * 60 * 60 * 1000);
  return karachiNow.getUTCFullYear();
}

function fmtMoney(val) {
  const num = Number(val || 0);
  const abs = Math.abs(num).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-Rs ${abs}` : `Rs ${abs}`;
}

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "Failed to load annual report.";
}

const DEFAULT_YEAR = getKarachiCurrentYear();
const DEFAULT_YEAR_OPTIONS = [DEFAULT_YEAR, DEFAULT_YEAR - 1, DEFAULT_YEAR - 2].map((y) => ({
  value: y,
  label: String(y),
}));

const Annualreport = () => {
  const [selectedYear, setSelectedYear] = useState({
    value: DEFAULT_YEAR,
    label: String(DEFAULT_YEAR),
  });
  const [yearOptions, setYearOptions] = useState(DEFAULT_YEAR_OPTIONS);
  const [selectedStore, setSelectedStore] = useState(ALL_STORES_OPT);
  const [storeOptions, setStoreOptions] = useState([ALL_STORES_OPT]);

  const [report, setReport] = useState({
    year: DEFAULT_YEAR,
    periodLabel: `01 January ${DEFAULT_YEAR} – 31 December ${DEFAULT_YEAR}`,
    store: { id: "", name: "All Stores" },
    basisNote: "",
    storeAttributionNote: null,
    months: [],
    totals: {
      sales: 0,
      purchases: 0,
      expenses: 0,
      otherIncome: 0,
      indicativeBalance: 0,
    },
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const isFetchingRef = useRef(false);
  const requestSeqRef = useRef(0);

  const fetchAnnualReport = useCallback(
    async ({ yearOpt = selectedYear, storeOpt = selectedStore, isRefresh = false } = {}) => {
      if (isFetchingRef.current && !isRefresh) return;

      const yearVal = Number(yearOpt?.value);
      if (!Number.isInteger(yearVal) || yearVal < 2000 || yearVal > 2100) {
        setError("Please select a valid reporting year between 2000 and 2100.");
        return;
      }

      isFetchingRef.current = true;
      const reqId = ++requestSeqRef.current;

      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");

      try {
        const params = { year: yearVal };
        if (storeOpt?.value) params.storeId = storeOpt.value;

        const res = await apiClient.get("/reports/annual", { params });
        if (reqId !== requestSeqRef.current) return;

        const payload = res.data?.data;
        if (payload) {
          setReport({
            year: payload.year ?? yearVal,
            periodLabel:
              payload.periodLabel || `01 January ${yearVal} – 31 December ${yearVal}`,
            store: payload.store || { id: storeOpt?.value || "", name: storeOpt?.label || "All Stores" },
            basisNote: payload.basisNote || "",
            storeAttributionNote: payload.storeAttributionNote || null,
            months: payload.months || [],
            totals: {
              sales: Number(payload.totals?.sales ?? 0),
              purchases: Number(payload.totals?.purchases ?? 0),
              expenses: Number(payload.totals?.expenses ?? 0),
              otherIncome: Number(payload.totals?.otherIncome ?? 0),
              indicativeBalance: Number(payload.totals?.indicativeBalance ?? 0),
            },
          });

          if (payload.filterOptions) {
            const stores = (payload.filterOptions.stores || []).map((s) => ({
              value: s.id,
              label: s.name,
            }));
            setStoreOptions([ALL_STORES_OPT, ...stores]);

            if (payload.filterOptions.years?.length) {
              setYearOptions(
                payload.filterOptions.years.map((y) => ({
                  value: Number(y),
                  label: String(y),
                }))
              );
            }
          }
        }
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setError(extractApiError(err));
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          isFetchingRef.current = false;
        }
      }
    },
    [selectedYear, selectedStore]
  );

  useEffect(() => {
    fetchAnnualReport({
      yearOpt: { value: DEFAULT_YEAR, label: String(DEFAULT_YEAR) },
      storeOpt: ALL_STORES_OPT,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerateReport = (e) => {
    e.preventDefault();
    fetchAnnualReport({ yearOpt: selectedYear, storeOpt: selectedStore });
  };

  const handleRefresh = () => {
    fetchAnnualReport({
      yearOpt: selectedYear,
      storeOpt: selectedStore,
      isRefresh: true,
    });
  };

  const portalProps = {
    menuPortalTarget: typeof document !== "undefined" ? document.body : null,
    styles: { menuPortal: (base) => ({ ...base, zIndex: 9999 }) },
  };

  const hasAnyTransactions = report.months.some(
    (m) =>
      Number(m.sales || 0) !== 0 ||
      Number(m.purchases || 0) !== 0 ||
      Number(m.expenses || 0) !== 0 ||
      Number(m.otherIncome || 0) !== 0
  );

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Annual Report</h4>
              <h6>View Reports of Annual Report</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
        </div>

        {/* ── Summary Cards ── */}
        <div className="row">
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-success sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-success text-white">
                  <i className="ti ti-shopping-cart fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Sales (Net)</p>
                  <div>
                    <h3>{fmtMoney(report.totals.sales)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-info sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-info text-white">
                  <i className="ti ti-truck-delivery fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Purchases (Net)</p>
                  <div>
                    <h3>{fmtMoney(report.totals.purchases)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-orange sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-orange text-white">
                  <i className="ti ti-receipt-2 fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Expenses</p>
                  <div>
                    <h3>{fmtMoney(report.totals.expenses)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-primary sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-primary text-white">
                  <i className="ti ti-cash fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Other Income</p>
                  <div>
                    <h3>{fmtMoney(report.totals.otherIncome)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Filter Card ── */}
        <div className="card border-0">
          <div className="card-body pb-1">
            <form onSubmit={handleGenerateReport}>
              <div className="row align-items-end">
                <div className="col-md-4">
                  <div className="mb-3">
                    <label className="form-label">Reporting Year</label>
                    <Select
                      classNamePrefix="react-select"
                      options={yearOptions}
                      value={selectedYear}
                      onChange={(opt) =>
                        setSelectedYear(opt || { value: DEFAULT_YEAR, label: String(DEFAULT_YEAR) })
                      }
                      isSearchable
                      placeholder="Select Year"
                      {...portalProps}
                    />
                  </div>
                </div>
                <div className="col-md-5">
                  <div className="mb-3">
                    <label className="form-label">Store</label>
                    <Select
                      classNamePrefix="react-select"
                      options={storeOptions}
                      value={selectedStore}
                      onChange={(opt) => setSelectedStore(opt || ALL_STORES_OPT)}
                      isSearchable
                      isClearable={Boolean(selectedStore?.value)}
                      placeholder="All Stores"
                      {...portalProps}
                    />
                  </div>
                </div>
                <div className="col-md-3">
                  <div className="mb-3">
                    <button className="btn btn-primary w-100" type="submit" disabled={loading}>
                      {loading ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-1" /> Loading…
                        </>
                      ) : (
                        "Generate Report"
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </form>
          </div>
        </div>

        {report.storeAttributionNote && (
          <div className="alert alert-info py-2 mb-3" role="alert">
            {report.storeAttributionNote}
          </div>
        )}

        {error && (
          <div className="alert alert-danger py-2 mb-3" role="alert">
            {error}
          </div>
        )}

        {/* ── Annual Table ── */}
        <div className="card">
          <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-2">
            <div>
              <h4 className="mb-1">Annual Report — {report.year}</h4>
              <small className="text-muted">
                Store: <strong>{report.store?.name || "All Stores"}</strong> | Period:{" "}
                {report.periodLabel}
              </small>
            </div>
            {!loading && !error && !hasAnyTransactions && (
              <span className="badge bg-light text-muted border">
                No financial transactions recorded for {report.year}
              </span>
            )}
          </div>
          <div className="card-body p-0">
            {loading ? (
              <div className="text-center py-5">
                <div className="spinner-border text-primary" />
              </div>
            ) : (
              <div className="table-responsive">
                <table className="table mb-0">
                  <thead className="thead-light">
                    <tr>
                      <th>Month</th>
                      <th className="text-end">Sales (Rs)</th>
                      <th className="text-end">Purchases (Rs)</th>
                      <th className="text-end">Expenses (Rs)</th>
                      <th className="text-end">Other Income (Rs)</th>
                      <th className="text-end">Indicative Balance (Rs)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.months.map((m) => (
                      <tr key={m.monthIndex}>
                        <td className="fw-medium">{m.month}</td>
                        <td className="text-end">{fmtMoney(m.sales)}</td>
                        <td className="text-end">{fmtMoney(m.purchases)}</td>
                        <td className="text-end">{fmtMoney(m.expenses)}</td>
                        <td className="text-end">{fmtMoney(m.otherIncome)}</td>
                        <td
                          className={`text-end fw-medium ${
                            Number(m.indicativeBalance) < 0 ? "text-danger" : ""
                          }`}
                        >
                          {fmtMoney(m.indicativeBalance)}
                        </td>
                      </tr>
                    ))}
                    <tr className="custom-table">
                      <td className="bg-light fw-bold p-3 fs-15">Annual Total</td>
                      <td className="bg-light fw-bold p-3 fs-15 text-end">
                        {fmtMoney(report.totals.sales)}
                      </td>
                      <td className="bg-light fw-bold p-3 fs-15 text-end">
                        {fmtMoney(report.totals.purchases)}
                      </td>
                      <td className="bg-light fw-bold p-3 fs-15 text-end">
                        {fmtMoney(report.totals.expenses)}
                      </td>
                      <td className="bg-light fw-bold p-3 fs-15 text-end">
                        {fmtMoney(report.totals.otherIncome)}
                      </td>
                      <td
                        className={`bg-light fw-bold p-3 fs-15 text-end ${
                          Number(report.totals.indicativeBalance) < 0 ? "text-danger" : "text-success"
                        }`}
                      >
                        {fmtMoney(report.totals.indicativeBalance)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {report.basisNote && (
            <div className="card-footer bg-transparent text-muted small">
              <strong>Accounting Basis:</strong> {report.basisNote}
            </div>
          )}
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default Annualreport;
