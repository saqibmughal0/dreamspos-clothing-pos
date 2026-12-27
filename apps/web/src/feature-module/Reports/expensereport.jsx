import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Select from "react-select";
import { DatePicker } from "antd";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import { apiClient } from "../../core/apiClient";
import { isSuperAdminUser } from "../../core/utils/rbac";
import {
  exportExpenseReportToPdf,
  exportExpenseReportToExcel,
} from "../../core/utils/productExport";

const { RangePicker } = DatePicker;

const ALL_CATEGORIES_OPT = { value: "", label: "All Categories" };
const ALL_PAYMENTS_OPT = { value: "", label: "All Payment Methods" };
const ALL_STATUSES_OPT = { value: "", label: "All Statuses" };

const PAYMENT_LABELS = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank Transfer",
  CARD: "Card",
};

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "Failed to load expense report.";
}

function fmtMoney(val) {
  return Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDateDDMMYYYY(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ExpenseReport = () => {
  const [data, setData] = useState([]);
  const [summary, setSummary] = useState({
    totalExpenses: 0,
    baseAmount: 0,
    taxAmount: 0,
    expenseCount: 0,
  });

  const [categoryOptions, setCategoryOptions] = useState([ALL_CATEGORIES_OPT]);
  const [paymentOptions, setPaymentOptions] = useState([ALL_PAYMENTS_OPT]);
  const [statusOptions, setStatusOptions] = useState([
    ALL_STATUSES_OPT,
    { value: "Recorded", label: "Recorded" },
  ]);

  // Filter state
  const [dateRange, setDateRange] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(ALL_CATEGORIES_OPT);
  const [selectedPayment, setSelectedPayment] = useState(ALL_PAYMENTS_OPT);
  const [selectedStatus, setSelectedStatus] = useState(ALL_STATUSES_OPT);

  const [appliedFilters, setAppliedFilters] = useState({
    dateLabel: "All Dates",
    categoryLabel: "All Categories",
    paymentLabel: "All Payment Methods",
    statusLabel: "All Statuses",
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState({ type: "", msg: "" });

  const isFetchingRef = useRef(false);
  const requestSeqRef = useRef(0);

  const buildParams = useCallback((rangeVal, catOpt, payOpt, statOpt) => {
    const params = { limit: 500 };
    if (rangeVal && rangeVal[0] && rangeVal[1]) {
      params.startDate = rangeVal[0].format("YYYY-MM-DD");
      params.endDate = rangeVal[1].format("YYYY-MM-DD");
    }
    if (catOpt?.value) params.categoryId = catOpt.value;
    if (payOpt?.value) params.paymentMethod = payOpt.value;
    if (statOpt?.value) params.status = statOpt.value;
    return params;
  }, []);

  const fetchExpenseReport = useCallback(
    async ({
      rangeVal = dateRange,
      catOpt = selectedCategory,
      payOpt = selectedPayment,
      statOpt = selectedStatus,
      isRefresh = false,
    } = {}) => {
      if (isFetchingRef.current && !isRefresh) return;
      if (rangeVal && rangeVal[0] && rangeVal[1] && rangeVal[0].isAfter(rangeVal[1], "day")) {
        setError("Start date cannot be after end date.");
        return;
      }

      isFetchingRef.current = true;
      const reqId = ++requestSeqRef.current;

      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      setNotice({ type: "", msg: "" });

      try {
        const params = buildParams(rangeVal, catOpt, payOpt, statOpt);
        const res = await apiClient.get("/reports/expenses", { params });
        if (reqId !== requestSeqRef.current) return;

        const payload = res.data?.data;
        if (payload) {
          const sum = payload.summary || {};
          setSummary({
            totalExpenses: Number(sum.totalExpenses ?? 0),
            baseAmount: Number(sum.baseAmount ?? 0),
            taxAmount: Number(sum.taxAmount ?? 0),
            expenseCount: Number(sum.expenseCount ?? 0),
          });

          const mapped = (payload.items || []).map((e, idx) => {
            const totalAmt = Number(
              e.totalAmount ?? Number(e.amount || 0) + Number(e.taxAmount || 0)
            );
            const rawMethod = e.paymentMethod || "";
            return {
              id: e.id || idx,
              key: e.id || idx,
              expenseName: e.expenseNumber || e.notes || e.categoryName || "—",
              categoryName: e.categoryName || "—",
              description: e.description || e.notes || e.referenceNumber || "—",
              paymentMethod: rawMethod || "—",
              paymentMethodLabel: PAYMENT_LABELS[rawMethod] || rawMethod || "—",
              dateRaw: e.date,
              dateFormatted: fmtDateDDMMYYYY(e.date),
              rawAmount: totalAmt,
              amountFormatted: `Rs ${fmtMoney(totalAmt)}`,
              status: e.status || "Recorded",
            };
          });
          setData(mapped);

          if (payload.filterOptions) {
            const cats = (payload.filterOptions.categories || []).map((c) => ({
              value: c.id,
              label: c.name,
            }));
            setCategoryOptions([ALL_CATEGORIES_OPT, ...cats]);

            const methods = payload.filterOptions.paymentMethods || [];
            setPaymentOptions([ALL_PAYMENTS_OPT, ...methods]);

            const statuses = payload.filterOptions.statuses || [
              { value: "Recorded", label: "Recorded" },
            ];
            setStatusOptions([ALL_STATUSES_OPT, ...statuses]);
          }

          const dateLabel =
            rangeVal && rangeVal[0] && rangeVal[1]
              ? `${rangeVal[0].format("DD/MM/YYYY")} - ${rangeVal[1].format("DD/MM/YYYY")}`
              : "All Dates";
          setAppliedFilters({
            dateLabel,
            categoryLabel: catOpt?.label || "All Categories",
            paymentLabel: payOpt?.label || "All Payment Methods",
            statusLabel: statOpt?.label || "All Statuses",
          });
        } else {
          setData([]);
        }
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setError(extractApiError(err));
        setData([]);
        setSummary({ totalExpenses: 0, baseAmount: 0, taxAmount: 0, expenseCount: 0 });
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          isFetchingRef.current = false;
        }
      }
    },
    [buildParams, dateRange, selectedCategory, selectedPayment, selectedStatus]
  );

  useEffect(() => {
    fetchExpenseReport({
      rangeVal: null,
      catOpt: ALL_CATEGORIES_OPT,
      payOpt: ALL_PAYMENTS_OPT,
      statOpt: ALL_STATUSES_OPT,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerateReport = (e) => {
    e.preventDefault();
    fetchExpenseReport({
      rangeVal: dateRange,
      catOpt: selectedCategory,
      payOpt: selectedPayment,
      statOpt: selectedStatus,
    });
  };

  const handleRefresh = () => {
    fetchExpenseReport({
      rangeVal: dateRange,
      catOpt: selectedCategory,
      payOpt: selectedPayment,
      statOpt: selectedStatus,
      isRefresh: true,
    });
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportExpenseReportToPdf(data, summary, appliedFilters);
      setNotice({
        type: "success",
        msg: `Downloaded Expense Report PDF (${data.length} records).`,
      });
    } catch (err) {
      setNotice({ type: "danger", msg: err?.message || "PDF export failed." });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = () => {
    if (exporting) return;
    setExporting(true);
    try {
      exportExpenseReportToExcel(data, summary, appliedFilters);
      setNotice({
        type: "success",
        msg: `Downloaded Expense Report Excel (${data.length} records).`,
      });
    } catch (err) {
      setNotice({ type: "danger", msg: err?.message || "Excel export failed." });
    } finally {
      setExporting(false);
    }
  };

  const handlePrintReport = (e) => {
    e.preventDefault();
    const win = window.open("", "_blank", "width=1100,height=750");
    if (!win) {
      setNotice({
        type: "warning",
        msg: "Popup blocked by browser. Please allow popups to print the report.",
      });
      return;
    }

    const rowsHtml = data.length
      ? data
          .map(
            (r, idx) => `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td>${escapeHtml(r.expenseName)}</td>
            <td>${escapeHtml(r.categoryName)}</td>
            <td>${escapeHtml(r.description)}</td>
            <td>${escapeHtml(r.paymentMethodLabel)}</td>
            <td style="text-align:center;">${escapeHtml(r.dateFormatted)}</td>
            <td style="text-align:right;">${escapeHtml(r.amountFormatted)}</td>
            <td style="text-align:center;">${escapeHtml(r.status)}</td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="8" style="text-align:center;color:#666;padding:18px;">No expense records found for the selected filters.</td></tr>`;

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>M. BILAL — Expense Report</title>
          <style>
            @page { size: A4 landscape; margin: 12mm; }
            body { font-family: Arial, sans-serif; color: #090D1A; margin: 0; }
            .header { background: #0E1B42; color: #fff; padding: 14px 18px; border-radius: 6px; margin-bottom: 14px; }
            .header h2 { margin: 0 0 4px 0; font-size: 18px; }
            .header p { margin: 0; font-size: 11px; color: #d8e1f5; }
            .summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
            .card { border: 1px solid #d9e2f2; border-radius: 6px; padding: 10px 12px; background: #f8faff; }
            .card small { display: block; color: #5b6780; font-size: 11px; margin-bottom: 4px; }
            .card strong { font-size: 15px; color: #0E1B42; }
            table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
            th { background: #1E62EC; color: #fff; text-align: left; padding: 8px; border: 1px solid #1E62EC; }
            td { padding: 7px 8px; border: 1px solid #e1e6ef; }
            tr:nth-child(even) td { background: #f9fbff; }
          </style>
        </head>
        <body>
          <div class="header">
            <h2>M. BILAL — Expense Report</h2>
            <p>Generated: ${escapeHtml(new Date().toLocaleString("en-PK"))} | Date: ${escapeHtml(
              appliedFilters.dateLabel
            )} | Category: ${escapeHtml(appliedFilters.categoryLabel)} | Payment: ${escapeHtml(
      appliedFilters.paymentLabel
    )} | Status: ${escapeHtml(appliedFilters.statusLabel)}</p>
          </div>
          <div class="summary">
            <div class="card"><small>Total Expenses</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.totalExpenses)
            )}</strong></div>
            <div class="card"><small>Base Amount</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.baseAmount)
            )}</strong></div>
            <div class="card"><small>Tax Amount</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.taxAmount)
            )}</strong></div>
            <div class="card"><small>Expense Records</small><strong>${escapeHtml(
              String(summary.expenseCount)
            )}</strong></div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="text-align:center;">#</th>
                <th>Expense Name</th>
                <th>Category</th>
                <th>Description</th>
                <th>Payment Method</th>
                <th style="text-align:center;">Date</th>
                <th style="text-align:right;">Amount</th>
                <th style="text-align:center;">Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const columns = [
    {
      title: "Expense Name",
      dataIndex: "expenseName",
      sorter: (a, b) => (a.expenseName || "").localeCompare(b.expenseName || ""),
    },
    {
      title: "Category",
      dataIndex: "categoryName",
      sorter: (a, b) => (a.categoryName || "").localeCompare(b.categoryName || ""),
    },
    {
      title: "Description",
      dataIndex: "description",
      sorter: (a, b) => (a.description || "").localeCompare(b.description || ""),
    },
    {
      title: "Payment Method",
      dataIndex: "paymentMethodLabel",
      sorter: (a, b) => (a.paymentMethodLabel || "").localeCompare(b.paymentMethodLabel || ""),
    },
    {
      title: "Date",
      dataIndex: "dateFormatted",
      sorter: (a, b) => new Date(a.dateRaw || 0).getTime() - new Date(b.dateRaw || 0).getTime(),
    },
    {
      title: "Amount",
      dataIndex: "amountFormatted",
      sorter: (a, b) => (a.rawAmount ?? 0) - (b.rawAmount ?? 0),
    },
    {
      title: "Status",
      dataIndex: "status",
      render: (text) => (
        <span
          className={`badge ${
            text === "Recorded" ? "badge-success" : "badge-cyan"
          } d-inline-flex align-items-center badge-xs`}
        >
          {text}
        </span>
      ),
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
    },
    ...(isSuperAdminUser()
      ? [
          {
            title: "Actions",
            key: "actions",
            render: () => (
              <Link
                to="/expense-list"
                className="btn btn-sm btn-outline-primary"
                title="Manage / Edit / Cancel Expense"
              >
                <i className="ti ti-edit me-1" /> Manage
              </Link>
            ),
          },
        ]
      : []),
  ];

  const portalProps = {
    menuPortalTarget: typeof document !== "undefined" ? document.body : null,
    styles: { menuPortal: (base) => ({ ...base, zIndex: 9999 }) },
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Expense Report</h4>
              <h6>View Reports of Expenses</h6>
            </div>
          </div>
          <ul className="table-top-head">
            <RefreshIcon onClick={handleRefresh} loading={refreshing} />
            <CollapesIcon />
          </ul>
        </div>

        <div className="card border-0">
          <div className="card-body pb-1">
            <form onSubmit={handleGenerateReport}>
              <div className="row align-items-end">
                <div className="col-lg-10">
                  <div className="row">
                    <div className="col-md-3">
                      <div className="mb-3">
                        <label className="form-label">Choose Date&nbsp;</label>
                        <RangePicker
                          className="w-100"
                          style={{
                            height: 42,
                            borderRadius: 5,
                            borderColor: "#E9EDF6",
                            display: "flex",
                            alignItems: "center",
                          }}
                          format="DD/MM/YYYY"
                          value={dateRange}
                          onChange={(vals) => setDateRange(vals)}
                          allowClear
                          placeholder={["From Date", "To Date"]}
                        />
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="mb-3">
                        <label className="form-label">Expense Category</label>
                        <Select
                          classNamePrefix="react-select"
                          options={categoryOptions}
                          value={selectedCategory}
                          onChange={(opt) => setSelectedCategory(opt || ALL_CATEGORIES_OPT)}
                          isSearchable
                          isClearable={Boolean(selectedCategory?.value)}
                          placeholder="All Categories"
                          {...portalProps}
                        />
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="mb-3">
                        <label className="form-label">Payment Method</label>
                        <Select
                          classNamePrefix="react-select"
                          options={paymentOptions}
                          value={selectedPayment}
                          onChange={(opt) => setSelectedPayment(opt || ALL_PAYMENTS_OPT)}
                          isSearchable
                          isClearable={Boolean(selectedPayment?.value)}
                          placeholder="All Payment Methods"
                          {...portalProps}
                        />
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="mb-3">
                        <label className="form-label">Status</label>
                        <Select
                          classNamePrefix="react-select"
                          options={statusOptions}
                          value={selectedStatus}
                          onChange={(opt) => setSelectedStatus(opt || ALL_STATUSES_OPT)}
                          isSearchable
                          isClearable={Boolean(selectedStatus?.value)}
                          placeholder="All Statuses"
                          {...portalProps}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="col-lg-2">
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

        {/* /product list */}
        <div className="card table-list-card hide-search">
          <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
            <div>
              <h4>Expense Report</h4>
              <small className="text-muted">
                {appliedFilters.dateLabel} | {appliedFilters.categoryLabel} |{" "}
                {appliedFilters.paymentLabel} | {appliedFilters.statusLabel} (
                {summary.expenseCount} records • Total: Rs {fmtMoney(summary.totalExpenses)})
              </small>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
              <li>
                <Link
                  to="#"
                  data-bs-toggle="tooltip"
                  data-bs-placement="top"
                  title="Print"
                  onClick={handlePrintReport}
                >
                  <i className="ti ti-printer" />
                </Link>
              </li>
            </ul>
          </div>
          <div className="card-body">
            <div className="table-responsive">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                </div>
              )}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && data.length === 0 && (
                <div className="text-center py-5 text-muted">
                  No expense records found for the selected filters.
                </div>
              )}
              <div className={loading || error || data.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={data} />
              </div>
            </div>
          </div>
        </div>
        {/* /product list */}
      </div>
      <CommonFooter />
    </div>
  );
};

export default ExpenseReport;
