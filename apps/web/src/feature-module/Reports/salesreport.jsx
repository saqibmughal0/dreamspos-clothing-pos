import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Select from "react-select";
import { DatePicker } from "antd";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import {
  exportSalesReportToPdf,
  exportSalesReportToExcel,
} from "../../core/utils/productExport";

const { RangePicker } = DatePicker;

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "Failed to load sales report.";
}

function fmtMoney(val) {
  return Number(val || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ALL_STORES_OPT = { value: "", label: "All Stores" };
const ALL_PRODUCTS_OPT = { value: "", label: "All Products" };

const SalesReport = () => {
  const [data, setData] = useState([]);
  const [summary, setSummary] = useState({
    totalSales: 0,
    totalPaid: 0,
    totalUnpaid: 0,
    overdue: 0,
    ordersCount: 0,
  });
  const [storeOptions, setStoreOptions] = useState([ALL_STORES_OPT]);
  const [productOptions, setProductOptions] = useState([ALL_PRODUCTS_OPT]);

  // Filter state
  const [dateRange, setDateRange] = useState(null);
  const [selectedStore, setSelectedStore] = useState(ALL_STORES_OPT);
  const [selectedProduct, setSelectedProduct] = useState(ALL_PRODUCTS_OPT);

  // Applied filter labels (for exports / print)
  const [appliedFilters, setAppliedFilters] = useState({
    dateLabel: "All Dates",
    storeLabel: "All Stores",
    productLabel: "All Products",
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState({ type: "", msg: "" });

  const isFetchingRef = useRef(false);
  const requestSeqRef = useRef(0);

  const buildParams = useCallback((rangeVal, storeOpt, productOpt) => {
    const params = {};
    if (rangeVal && rangeVal[0] && rangeVal[1]) {
      params.startDate = rangeVal[0].format("YYYY-MM-DD");
      params.endDate = rangeVal[1].format("YYYY-MM-DD");
    }
    if (storeOpt?.value) params.storeId = storeOpt.value;
    if (productOpt?.value) params.productId = productOpt.value;
    return params;
  }, []);

  const fetchSalesReport = useCallback(
    async ({ rangeVal = dateRange, storeOpt = selectedStore, productOpt = selectedProduct, isRefresh = false } = {}) => {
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
        const params = buildParams(rangeVal, storeOpt, productOpt);
        const res = await apiClient.get("/reports/sales", { params });
        if (reqId !== requestSeqRef.current) return;

        const payload = res.data?.data;
        if (payload) {
          const sum = payload.summary || {};
          setSummary({
            totalSales: Number(sum.totalSales ?? 0),
            totalPaid: Number(sum.totalPaid ?? 0),
            totalUnpaid: Number(sum.totalUnpaid ?? 0),
            overdue: Number(sum.overdue ?? 0),
            ordersCount: Number(sum.ordersCount ?? 0),
          });

          const rows = (payload.productRows || []).map((r, idx) => ({
            id: r.id || idx,
            key: r.id || idx,
            img: r.image || "/assets/img/products/no-product-image.svg",
            productName: r.productName,
            isActive: r.isActive !== false,
            sku: r.sku || "—",
            category: r.category || "—",
            brand: r.brand || "—",
            rawSoldQty: Number(r.soldQty ?? 0),
            soldQty: String(Number(r.soldQty ?? 0)),
            rawSoldAmount: Number(r.soldAmount ?? 0),
            soldAmount: `Rs ${fmtMoney(r.soldAmount)}`,
            rawInstockQty: Number(r.instockQty ?? 0),
            instockQty: String(Number(r.instockQty ?? 0)),
          }));
          setData(rows);

          if (payload.filterOptions) {
            const stores = (payload.filterOptions.stores || []).map((s) => ({
              value: s.id,
              label: s.name,
            }));
            setStoreOptions([ALL_STORES_OPT, ...stores]);

            const products = (payload.filterOptions.products || []).map((p) => ({
              value: p.id,
              label: `${p.name} (${p.sku}${p.articleCode ? ` / ${p.articleCode}` : ""})${p.isActive === false ? " [Archived]" : ""}`,
            }));
            setProductOptions([ALL_PRODUCTS_OPT, ...products]);
          }

          const dateLabel =
            rangeVal && rangeVal[0] && rangeVal[1]
              ? `${rangeVal[0].format("DD/MM/YYYY")} - ${rangeVal[1].format("DD/MM/YYYY")}`
              : "All Dates";
          setAppliedFilters({
            dateLabel,
            storeLabel: storeOpt?.label || "All Stores",
            productLabel: productOpt?.label || "All Products",
          });
        }
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setError(extractApiError(err));
        setData([]);
        setSummary({ totalSales: 0, totalPaid: 0, totalUnpaid: 0, overdue: 0, ordersCount: 0 });
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          isFetchingRef.current = false;
        }
      }
    },
    [buildParams, dateRange, selectedStore, selectedProduct]
  );

  useEffect(() => {
    fetchSalesReport({ rangeVal: null, storeOpt: ALL_STORES_OPT, productOpt: ALL_PRODUCTS_OPT });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerateReport = (e) => {
    e.preventDefault();
    fetchSalesReport({
      rangeVal: dateRange,
      storeOpt: selectedStore,
      productOpt: selectedProduct,
    });
  };

  const handleRefresh = () => {
    fetchSalesReport({
      rangeVal: dateRange,
      storeOpt: selectedStore,
      productOpt: selectedProduct,
      isRefresh: true,
    });
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    if (data.length === 0) {
      setNotice({ type: "warning", msg: "No sales report rows available to export." });
      return;
    }
    setExporting(true);
    try {
      await exportSalesReportToPdf(data, summary, appliedFilters);
    } catch (err) {
      setNotice({ type: "danger", msg: `PDF export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = () => {
    if (exporting) return;
    if (data.length === 0) {
      setNotice({ type: "warning", msg: "No sales report rows available to export." });
      return;
    }
    setExporting(true);
    try {
      exportSalesReportToExcel(data, summary, appliedFilters);
    } catch (err) {
      setNotice({ type: "danger", msg: `Excel export failed: ${extractApiError(err)}` });
    } finally {
      setExporting(false);
    }
  };

  const handlePrintReport = (e) => {
    e.preventDefault();
    if (data.length === 0) {
      setNotice({ type: "warning", msg: "No sales report rows available to print." });
      return;
    }

    const win = window.open("", "_blank", "width=1100,height=760");
    if (!win) {
      window.print();
      return;
    }

    const rowsHtml = data
      .map(
        (r, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(r.productName)}${r.isActive ? "" : " <small>(Archived)</small>"}</td>
          <td>${escapeHtml(r.sku)}</td>
          <td>${escapeHtml(r.category)}</td>
          <td>${escapeHtml(r.brand)}</td>
          <td style="text-align:right;">${escapeHtml(r.soldQty)}</td>
          <td style="text-align:right;">${escapeHtml(r.soldAmount)}</td>
          <td style="text-align:right;">${escapeHtml(r.instockQty)}</td>
        </tr>`
      )
      .join("");

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>M. BILAL — Sales Report</title>
          <style>
            @page { size: A4 landscape; margin: 12mm; }
            body { font-family: Arial, Helvetica, sans-serif; color: #090D1A; margin: 0; padding: 16px; }
            .header { background: #0E1B42; color: #fff; padding: 14px 18px; border-radius: 6px; margin-bottom: 12px; }
            .header h2 { margin: 0 0 4px 0; font-size: 18px; }
            .header p { margin: 0; font-size: 12px; opacity: 0.9; }
            .summary { display: flex; gap: 12px; margin-bottom: 14px; }
            .card { flex: 1; border: 1px solid #d9e2ef; background: #f4f7fc; border-radius: 6px; padding: 10px 12px; }
            .card small { display: block; color: #556; font-size: 11px; margin-bottom: 4px; }
            .card strong { font-size: 15px; color: #0E1B42; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th { background: #1E62EC; color: #fff; text-align: left; padding: 8px; border: 1px solid #1E62EC; }
            td { padding: 7px 8px; border: 1px solid #e1e6ef; }
            tr:nth-child(even) td { background: #f9fbff; }
          </style>
        </head>
        <body>
          <div class="header">
            <h2>M. BILAL — Sales Report</h2>
            <p>Generated: ${escapeHtml(new Date().toLocaleString("en-PK"))} | Date: ${escapeHtml(appliedFilters.dateLabel)} | Store: ${escapeHtml(appliedFilters.storeLabel)} | Product: ${escapeHtml(appliedFilters.productLabel)}</p>
          </div>
          <div class="summary">
            <div class="card"><small>Total Amount</small><strong>Rs ${escapeHtml(fmtMoney(summary.totalSales))}</strong></div>
            <div class="card"><small>Total Paid</small><strong>Rs ${escapeHtml(fmtMoney(summary.totalPaid))}</strong></div>
            <div class="card"><small>Total Unpaid</small><strong>Rs ${escapeHtml(fmtMoney(summary.totalUnpaid))}</strong></div>
            <div class="card"><small>Overdue</small><strong>Rs ${escapeHtml(fmtMoney(summary.overdue))}</strong></div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="text-align:center;">#</th>
                <th>Product Name</th>
                <th>SKU</th>
                <th>Category</th>
                <th>Brand</th>
                <th style="text-align:right;">Sold Qty</th>
                <th style="text-align:right;">Sold Amount</th>
                <th style="text-align:right;">Instock Qty (Current)</th>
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
      title: "Product Name",
      dataIndex: "productName",
      render: (text, record) => (
        <span className="productimgname">
          <Link to="#" className="product-img stock-img" onClick={(e) => e.preventDefault()}>
            <ImageWithBasePath alt="" src={record.img} />
          </Link>
          <Link to="#" onClick={(e) => e.preventDefault()}>
            {text}
            {!record.isActive && <span className="badge bg-secondary ms-2 badge-xs">Archived</span>}
          </Link>
        </span>
      ),
      sorter: (a, b) => (a.productName || "").localeCompare(b.productName || ""),
    },
    {
      title: "SKU",
      dataIndex: "sku",
      sorter: (a, b) => (a.sku || "").localeCompare(b.sku || ""),
    },
    {
      title: "Category",
      dataIndex: "category",
      sorter: (a, b) => (a.category || "").localeCompare(b.category || ""),
    },
    {
      title: "Brand",
      dataIndex: "brand",
      sorter: (a, b) => (a.brand || "").localeCompare(b.brand || ""),
    },
    {
      title: "Sold Qty",
      dataIndex: "soldQty",
      sorter: (a, b) => (a.rawSoldQty ?? 0) - (b.rawSoldQty ?? 0),
    },
    {
      title: "Sold Amount",
      dataIndex: "soldAmount",
      sorter: (a, b) => (a.rawSoldAmount ?? 0) - (b.rawSoldAmount ?? 0),
    },
    {
      title: "Instock Qty (Current)",
      dataIndex: "instockQty",
      sorter: (a, b) => (a.rawInstockQty ?? 0) - (b.rawInstockQty ?? 0),
    },
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Sales Report</h4>
              <h6>Manage your Sales report</h6>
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
                  <i className="ti ti-align-box-bottom-left-filled fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Amount</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.totalSales)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-info sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-info text-white">
                  <i className="ti ti-align-box-bottom-left-filled fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Paid</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.totalPaid)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-orange sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-orange text-white">
                  <i className="ti ti-moneybag fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Total Unpaid</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.totalUnpaid)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-danger sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-danger text-white">
                  <i className="ti ti-alert-circle-filled fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Overdue</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.overdue)}</h3>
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
                <div className="col-lg-10">
                  <div className="row">
                    <div className="col-md-4">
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
                    <div className="col-md-4">
                      <div className="mb-3">
                        <label className="form-label">Store</label>
                        <Select
                          classNamePrefix="react-select"
                          options={storeOptions}
                          value={selectedStore}
                          onChange={(opt) => setSelectedStore(opt || ALL_STORES_OPT)}
                          isSearchable
                          placeholder="All Stores"
                        />
                      </div>
                    </div>
                    <div className="col-md-4">
                      <div className="mb-3">
                        <label className="form-label">Products</label>
                        <Select
                          classNamePrefix="react-select"
                          options={productOptions}
                          value={selectedProduct}
                          onChange={(opt) => setSelectedProduct(opt || ALL_PRODUCTS_OPT)}
                          isSearchable
                          placeholder="All Products"
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="col-lg-2">
                  <div className="mb-3">
                    <button className="btn btn-primary w-100" type="submit" disabled={loading}>
                      {loading ? (
                        <><span className="spinner-border spinner-border-sm me-1" /> Loading…</>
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

        {/* ── Sales Report Table ── */}
        <div className="card table-list-card hide-search">
          <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
            <div>
              <h4>Sales Report</h4>
              <small className="text-muted">
                {appliedFilters.dateLabel} | {appliedFilters.storeLabel} | {appliedFilters.productLabel} ({summary.ordersCount} orders)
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
                  No sales found for selected filters.
                </div>
              )}
              <div className={loading || error || data.length === 0 ? "d-none" : ""}>
                <Table columns={columns} dataSource={data} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default SalesReport;
