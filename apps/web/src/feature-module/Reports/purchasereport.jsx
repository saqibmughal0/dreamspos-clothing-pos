import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Select from "react-select";
import { DatePicker } from "antd";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import Table from "../../core/pagination/datatable";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { isSuperAdminUser } from "../../core/utils/rbac";
import {
  exportPurchaseReportToPdf,
  exportPurchaseReportToExcel,
} from "../../core/utils/productExport";

const { RangePicker } = DatePicker;

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "Failed to load purchase report.";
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

const PurchaseReport = () => {
  const [data, setData] = useState([]);
  const [summary, setSummary] = useState({
    totalPurchaseAmount: 0,
    totalPaid: 0,
    totalDue: 0,
    totalPurchasedQty: 0,
    purchasesCount: 0,
  });
  const [storeOptions, setStoreOptions] = useState([ALL_STORES_OPT]);
  const [productOptions, setProductOptions] = useState([ALL_PRODUCTS_OPT]);
  const [storeMappingNote, setStoreMappingNote] = useState("");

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

  const fetchPurchaseReport = useCallback(
    async ({
      rangeVal = dateRange,
      storeOpt = selectedStore,
      productOpt = selectedProduct,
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
        const params = buildParams(rangeVal, storeOpt, productOpt);
        const res = await apiClient.get("/reports/purchases", { params });
        if (reqId !== requestSeqRef.current) return;

        const payload = res.data?.data;
        if (payload) {
          const sum = payload.summary || {};
          setSummary({
            totalPurchaseAmount: Number(sum.totalPurchaseAmount ?? sum.totalSpend ?? 0),
            totalPaid: Number(sum.totalPaid ?? 0),
            totalDue: Number(sum.totalDue ?? 0),
            totalPurchasedQty: Number(sum.totalPurchasedQty ?? 0),
            purchasesCount: Number(sum.purchasesCount ?? 0),
          });

          const rows = (payload.productRows || []).map((r, idx) => ({
            id: r.id || idx,
            key: r.id || idx,
            img: r.image || "/assets/img/products/no-product-image.svg",
            productName: r.productName,
            isActive: r.isActive !== false,
            sku: r.sku || "—",
            supplierName: r.supplierName || "—",
            rawPurchasedQty: Number(r.purchasedQty ?? 0),
            purchasedQty: String(Number(r.purchasedQty ?? 0)),
            rawPurchaseAmount: Number(r.purchaseAmount ?? 0),
            purchaseAmount: `Rs ${fmtMoney(r.purchaseAmount)}`,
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
              label: `${p.name} (${p.sku}${p.articleCode ? ` / ${p.articleCode}` : ""})${
                p.isActive === false ? " [Archived]" : ""
              }`,
            }));
            setProductOptions([ALL_PRODUCTS_OPT, ...products]);
            setStoreMappingNote(payload.filterOptions.storeMappingNote || "");
          } else {
            setStoreMappingNote("");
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
        setStoreMappingNote("");
        setSummary({
          totalPurchaseAmount: 0,
          totalPaid: 0,
          totalDue: 0,
          totalPurchasedQty: 0,
          purchasesCount: 0,
        });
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
    fetchPurchaseReport({ rangeVal: null, storeOpt: ALL_STORES_OPT, productOpt: ALL_PRODUCTS_OPT });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerateReport = (e) => {
    e.preventDefault();
    fetchPurchaseReport({
      rangeVal: dateRange,
      storeOpt: selectedStore,
      productOpt: selectedProduct,
    });
  };

  const handleRefresh = () => {
    fetchPurchaseReport({
      rangeVal: dateRange,
      storeOpt: selectedStore,
      productOpt: selectedProduct,
      isRefresh: true,
    });
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportPurchaseReportToPdf(data, summary, appliedFilters);
      setNotice({
        type: "success",
        msg: `Downloaded Purchase Report PDF (${data.length} product rows).`,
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
      exportPurchaseReportToExcel(data, summary, appliedFilters);
      setNotice({
        type: "success",
        msg: `Downloaded Purchase Report Excel (${data.length} product rows).`,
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
            <td>${escapeHtml(r.productName)}${!r.isActive ? " (Archived)" : ""}</td>
            <td>${escapeHtml(r.sku)}</td>
            <td>${escapeHtml(r.supplierName)}</td>
            <td style="text-align:right;">${escapeHtml(r.purchasedQty)}</td>
            <td style="text-align:right;">${escapeHtml(r.purchaseAmount)}</td>
            <td style="text-align:right;">${escapeHtml(r.instockQty)}</td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="7" style="text-align:center;color:#666;padding:18px;">No purchase records found for the selected filters.</td></tr>`;

    win.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>M. BILAL — Purchase Report</title>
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
            <h2>M. BILAL — Purchase Report</h2>
            <p>Generated: ${escapeHtml(new Date().toLocaleString("en-PK"))} | Date: ${escapeHtml(
              appliedFilters.dateLabel
            )} | Store: ${escapeHtml(appliedFilters.storeLabel)} | Product: ${escapeHtml(
      appliedFilters.productLabel
    )}</p>
          </div>
          <div class="summary">
            <div class="card"><small>Total Purchase Amount</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.totalPurchaseAmount)
            )}</strong></div>
            <div class="card"><small>Total Paid</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.totalPaid)
            )}</strong></div>
            <div class="card"><small>Total Due</small><strong>Rs ${escapeHtml(
              fmtMoney(summary.totalDue)
            )}</strong></div>
            <div class="card"><small>Net Purchased Qty</small><strong>${escapeHtml(
              String(summary.totalPurchasedQty)
            )}</strong></div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="text-align:center;">#</th>
                <th>Product Name</th>
                <th>SKU</th>
                <th>Supplier</th>
                <th style="text-align:right;">Purchase Qty</th>
                <th style="text-align:right;">Purchase Amount (Rs)</th>
                <th style="text-align:right;">Current Stock Qty</th>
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
      title: "Supplier",
      dataIndex: "supplierName",
      sorter: (a, b) => (a.supplierName || "").localeCompare(b.supplierName || ""),
    },
    {
      title: "Purchase Qty",
      dataIndex: "purchasedQty",
      sorter: (a, b) => (a.rawPurchasedQty ?? 0) - (b.rawPurchasedQty ?? 0),
    },
    {
      title: "Purchase Amount (Rs)",
      dataIndex: "purchaseAmount",
      sorter: (a, b) => (a.rawPurchaseAmount ?? 0) - (b.rawPurchaseAmount ?? 0),
    },
    {
      title: "Current Stock Qty",
      dataIndex: "instockQty",
      sorter: (a, b) => (a.rawInstockQty ?? 0) - (b.rawInstockQty ?? 0),
    },
    ...(isSuperAdminUser()
      ? [
          {
            title: "Actions",
            key: "actions",
            render: (_, record) => (
              <div className="d-inline-flex gap-1">
                <Link
                  to="/purchase-list"
                  className="btn btn-sm btn-outline-primary"
                  title="Manage Source Purchases"
                >
                  <i className="ti ti-edit" />
                </Link>
                {record.productId && (
                  <Link
                    to={`/edit-product/${record.productId}`}
                    className="btn btn-sm btn-outline-secondary"
                    title="Edit Product"
                  >
                    <i className="ti ti-package" />
                  </Link>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header">
          <div className="add-item d-flex">
            <div className="page-title">
              <h4>Purchase Report</h4>
              <h6>Manage your Purchase report</h6>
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
                  <p className="fw-medium mb-1">Total Purchase Amount</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.totalPurchaseAmount)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-info sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-info text-white">
                  <i className="ti ti-cash fs-24" />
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
                  <p className="fw-medium mb-1">Total Due</p>
                  <div>
                    <h3>Rs {fmtMoney(summary.totalDue)}</h3>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-xl-3 col-sm-6 col-12 d-flex">
            <div className="card border border-primary sale-widget flex-fill">
              <div className="card-body d-flex align-items-center">
                <span className="sale-icon bg-primary text-white">
                  <i className="ti ti-package fs-24" />
                </span>
                <div className="ms-2">
                  <p className="fw-medium mb-1">Net Purchased Qty</p>
                  <div>
                    <h3>{summary.totalPurchasedQty}</h3>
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
                          isClearable={Boolean(selectedStore?.value)}
                          menuPortalTarget={typeof document !== "undefined" ? document.body : null}
                          styles={{ menuPortal: (base) => ({ ...base, zIndex: 9999 }) }}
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
                          isClearable={Boolean(selectedProduct?.value)}
                          menuPortalTarget={typeof document !== "undefined" ? document.body : null}
                          styles={{ menuPortal: (base) => ({ ...base, zIndex: 9999 }) }}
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

        {storeMappingNote && (
          <div className="alert alert-info py-2 mb-3" role="alert">
            {storeMappingNote}
          </div>
        )}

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

        {/* ── Purchase Report Table ── */}
        <div className="card table-list-card hide-search">
          <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
            <div>
              <h4>Purchase Report</h4>
              <small className="text-muted">
                {appliedFilters.dateLabel} | {appliedFilters.storeLabel} |{" "}
                {appliedFilters.productLabel} ({summary.purchasesCount} purchases)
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
                  No purchase records found for the selected filters.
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

export default PurchaseReport;
