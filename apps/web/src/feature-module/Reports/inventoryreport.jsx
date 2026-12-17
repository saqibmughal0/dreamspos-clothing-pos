import React, { useState, useEffect, useCallback } from "react";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";
import { getCurrentUser, getEffectiveRole } from "../../core/utils/rbac";
import ReportFilterBar from "./components/ReportFilterBar";
import ReportSummaryCards from "./components/ReportSummaryCards";
import {
  formatPkr,
  formatQty,
  getPakistanPeriodDateRange,
  validateCustomDateRange,
  exportReportToExcel,
  exportReportToPdf,
  printStructuredReport,
} from "../../core/utils/muazzamReportExport";

const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "SUPERVISOR", "INVENTORY"]);

const InventoryReport = () => {
  const user = getCurrentUser();
  const role = getEffectiveRole(user);
  const canSelectAllStores = MULTI_BRANCH_ROLES.has(role);

  const initialRange = getPakistanPeriodDateRange("MONTHLY");
  const [period, setPeriod] = useState("MONTHLY");
  const [storeId, setStoreId] = useState(canSelectAllStores ? "" : user?.storeId || "");
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [productId, setProductId] = useState("");
  const [articleCode, setArticleCode] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [report, setReport] = useState(null);

  const fetchReport = useCallback(async (overrides = {}) => {
    setLoading(true);
    setError("");
    try {
      const p = overrides.period ?? period;
      const st = overrides.storeId ?? storeId;
      const fd = overrides.fromDate ?? fromDate;
      const td = overrides.toDate ?? toDate;
      const pid = overrides.productId ?? productId;
      const art = overrides.articleCode ?? articleCode;

      const dateErr = validateCustomDateRange(p, fd, td);
      if (dateErr) {
        setError(dateErr);
        setLoading(false);
        return;
      }

      const params = { period: p };
      if (st) params.storeId = st;
      if (p === "CUSTOM" && fd) params.startDate = fd;
      if (p === "CUSTOM" && td) params.endDate = td;
      if (pid) params.productId = pid;
      if (art.trim()) params.articleCode = art.trim();

      const res = await apiClient.get("/reports/inventory-branch", { params });
      setReport(res.data?.data || null);
    } catch (err) {
      setReport(null);
      setError(err?.response?.data?.message || err?.message || "Failed to load branch inventory report.");
    } finally {
      setLoading(false);
    }
  }, [period, storeId, fromDate, toDate, productId, articleCode]);

  useEffect(() => {
    fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReset = () => {
    const defaultStore = canSelectAllStores ? "" : user?.storeId || "";
    const defRange = getPakistanPeriodDateRange("MONTHLY");
    setPeriod("MONTHLY");
    setStoreId(defaultStore);
    setFromDate(defRange.fromDate);
    setToDate(defRange.toDate);
    setProductId("");
    setArticleCode("");
    fetchReport({
      period: "MONTHLY",
      storeId: defaultStore,
      fromDate: defRange.fromDate,
      toDate: defRange.toDate,
      productId: "",
      articleCode: "",
    });
  };

  const rows = report?.rows || [];
  const branchComparison = report?.branchComparison || [];
  const consolidated = report?.consolidatedTotals || {};
  const showCost = report?.showCost !== false;
  const filterOptions = report?.filterOptions || {};

  const summaryCards = [
    { label: "Total Closing Stock (Pcs)", value: formatQty(consolidated.closingStock, { showDashOnNull: false }), color: "#0E1B42" },
    { label: "Available Sellable Stock (Pcs)", value: formatQty(consolidated.availableSellableStock, { showDashOnNull: false }), color: "#10B981" },
    ...(showCost
      ? [{ label: "Total Stock Cost Value", value: formatPkr(consolidated.totalStockCostValue), color: "#3B82F6" }]
      : []),
    { label: "Total Stock Retail Value", value: formatPkr(consolidated.totalStockRetailValue), color: "#FE9F43" },
  ];

  const exportColumns = [
    { key: "articleCode", header: "Article Code", wch: 14 },
    { key: "sku", header: "SKU", wch: 13 },
    { key: "productName", header: "Product Name", wch: 20 },
    { key: "category", header: "Category", wch: 14 },
    { key: "storeName", header: "Store", wch: 15 },
    { key: "openingStock", header: "Opening", wch: 9, align: "right", value: (r) => (r.openingStock === null ? "N/A" : formatQty(r.openingStock)), excelValue: (r) => (r.openingStock === null ? "N/A" : Number(r.openingStock)) },
    { key: "purchasedStock", header: "Purchased", wch: 9, align: "right", value: (r) => formatQty(r.purchasedStock), excelValue: (r) => Number(r.purchasedStock || 0) },
    { key: "soldStock", header: "Sold", wch: 8, align: "right", value: (r) => formatQty(r.soldStock), excelValue: (r) => Number(r.soldStock || 0) },
    { key: "salesReturns", header: "Sales Ret", wch: 9, align: "right", value: (r) => formatQty(r.salesReturns), excelValue: (r) => Number(r.salesReturns || 0) },
    { key: "purchaseReturns", header: "Purch Ret", wch: 9, align: "right", value: (r) => formatQty(r.purchaseReturns), excelValue: (r) => Number(r.purchaseReturns || 0) },
    { key: "transferIn", header: "Trans In", wch: 8, align: "right", value: (r) => formatQty(r.transferIn), excelValue: (r) => Number(r.transferIn || 0) },
    { key: "transferOut", header: "Trans Out", wch: 9, align: "right", value: (r) => formatQty(r.transferOut), excelValue: (r) => Number(r.transferOut || 0) },
    { key: "adjustmentIn", header: "Adj In", wch: 8, align: "right", value: (r) => formatQty(r.adjustmentIn), excelValue: (r) => Number(r.adjustmentIn || 0) },
    { key: "adjustmentOut", header: "Adj Out", wch: 8, align: "right", value: (r) => formatQty(r.adjustmentOut), excelValue: (r) => Number(r.adjustmentOut || 0) },
    { key: "damagedStock", header: "Damaged", wch: 9, align: "right", value: (r) => formatQty(r.damagedStock), excelValue: (r) => Number(r.damagedStock || 0) },
    { key: "missingStock", header: "Missing", wch: 9, align: "right", value: (r) => formatQty(r.missingStock), excelValue: (r) => Number(r.missingStock || 0) },
    { key: "closingStock", header: "Closing", wch: 9, align: "right", value: (r) => (r.closingStock === null ? "N/A" : formatQty(r.closingStock)), excelValue: (r) => (r.closingStock === null ? "N/A" : Number(r.closingStock)) },
    { key: "availableSellableStock", header: "Available", wch: 9, align: "right", value: (r) => formatQty(r.availableSellableStock), excelValue: (r) => Number(r.availableSellableStock || 0) },
    ...(showCost
      ? [{ key: "costPrice", header: "Cost Price", wch: 12, align: "right", value: (r) => formatPkr(r.costPrice), excelValue: (r) => Number(r.costPrice || 0) }]
      : []),
    { key: "sellingPrice", header: "Selling Price", wch: 12, align: "right", value: (r) => formatPkr(r.sellingPrice), excelValue: (r) => Number(r.sellingPrice || 0) },
    ...(showCost
      ? [{ key: "totalStockCostValue", header: "Cost Value", wch: 14, align: "right", value: (r) => formatPkr(r.totalStockCostValue), excelValue: (r) => Number(r.totalStockCostValue || 0) }]
      : []),
    { key: "totalStockRetailValue", header: "Retail Value", wch: 14, align: "right", value: (r) => formatPkr(r.totalStockRetailValue), excelValue: (r) => Number(r.totalStockRetailValue || 0) },
  ];

  const footerRow = {
    articleCode: "GRAND TOTAL",
    closingStock: formatQty(consolidated.closingStock, { showDashOnNull: false }),
    availableSellableStock: formatQty(consolidated.availableSellableStock, { showDashOnNull: false }),
    ...(showCost ? { totalStockCostValue: formatPkr(consolidated.totalStockCostValue) } : {}),
    totalStockRetailValue: formatPkr(consolidated.totalStockRetailValue),
  };

  const filterSummary = [
    `Period: ${report?.period || period}${report?.startDate ? ` (${report.startDate} to ${report.endDate})` : ""}`,
    `Store: ${report?.reportBranding?.scopeLabel || "All Stores"}`,
    articleCode ? `Article: ${articleCode}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header mb-3">
          <h4 className="fw-bold mb-1">Branch-Wise Inventory Report</h4>
          <p className="text-muted mb-0 small">
            Store-specific stock movement ledger (store-linked warehouses only; central warehouse stock is never mixed into branch balances)
          </p>
        </div>

        <ReportFilterBar
          stores={filterOptions.stores || []}
          canSelectAllStores={canSelectAllStores}
          storeId={storeId}
          onStoreChange={setStoreId}
          period={period}
          onPeriodChange={(p) => {
            setPeriod(p);
            if (p !== "CUSTOM") {
              const range = getPakistanPeriodDateRange(p);
              setFromDate(range.fromDate);
              setToDate(range.toDate);
              fetchReport({ period: p, fromDate: range.fromDate, toDate: range.toDate });
            }
          }}
          fromDate={fromDate}
          onFromDateChange={setFromDate}
          toDate={toDate}
          onToDateChange={setToDate}
          onApply={() => fetchReport()}
          onReset={handleReset}
          onRefresh={() => fetchReport()}
          loading={loading}
          exportDisabled={!report}
          onExportExcel={() =>
            exportReportToExcel({
              fileName: "Branch_Inventory_Report",
              sheetName: "Branch Inventory",
              reportTitle: "Branch-Wise Inventory Report",
              branding: report?.reportBranding,
              filterSummary,
              columns: exportColumns,
              rows,
              footerRow: {
                articleCode: "GRAND TOTAL",
                closingStock: Number(consolidated.closingStock || 0),
                availableSellableStock: Number(consolidated.availableSellableStock || 0),
                ...(showCost ? { totalStockCostValue: Number(consolidated.totalStockCostValue || 0) } : {}),
                totalStockRetailValue: Number(consolidated.totalStockRetailValue || 0),
              },
            })
          }
          onExportPdf={() =>
            exportReportToPdf({
              fileName: "Branch_Inventory_Report",
              reportTitle: "Branch-Wise Inventory Report",
              branding: report?.reportBranding,
              filterSummary,
              summaryCards,
              columns: exportColumns,
              rows,
              footerRow,
            })
          }
          onPrint={() =>
            printStructuredReport({
              reportTitle: "Branch-Wise Inventory Report",
              branding: report?.reportBranding,
              filterSummary,
              summaryCards,
              columns: exportColumns,
              rows,
              footerRow,
            })
          }
          extraFilters={
            <>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Article Code</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search article code"
                  value={articleCode}
                  onChange={(e) => setArticleCode(e.target.value)}
                />
              </div>
              <div className="col-xl-2 col-lg-3 col-md-4 col-sm-6">
                <label className="form-label small fw-semibold mb-1 text-muted">Product</label>
                <select className="form-select form-select-sm" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">All Products</option>
                  {(filterOptions.products || []).map((p) => (
                    <option key={p.id} value={p.id}>{p.articleCode || p.sku} — {p.name}</option>
                  ))}
                </select>
              </div>
            </>
          }
        />

        {error && <div className="alert alert-danger py-2">{error}</div>}

        {/* Consolidated KPI Cards */}
        <ReportSummaryCards cards={summaryCards} loading={loading} />

        {/* Branch-Wise Comparison (when All Stores selected) */}
        {branchComparison.length > 0 && (
          <div className="card border shadow-sm mb-3">
            <div className="card-header py-2 bg-light">
              <h6 className="mb-0 fw-bold">Branch-Wise Stock Comparison</h6>
            </div>
            <div className="card-body p-0">
              <div className="table-responsive">
                <table className="table table-sm table-hover mb-0">
                  <thead>
                    <tr>
                      <th>Store / Branch</th>
                      <th className="text-end">Closing Stock (Pcs)</th>
                      <th className="text-end">Available Sellable (Pcs)</th>
                      {showCost && <th className="text-end">Total Cost Value</th>}
                      <th className="text-end">Total Retail Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchComparison.map((b) => (
                      <tr key={b.storeId}>
                        <td className="fw-semibold">{b.storeName}</td>
                        <td className="text-end">{formatQty(b.totalClosingStock, { showDashOnNull: false })}</td>
                        <td className="text-end text-success fw-semibold">{formatQty(b.totalAvailableStock, { showDashOnNull: false })}</td>
                        {showCost && <td className="text-end">{formatPkr(b.totalCostValue)}</td>}
                        <td className="text-end fw-semibold">{formatPkr(b.totalRetailValue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 22-Column Branch Inventory Ledger Table */}
        <div className="card border shadow-sm">
          <div className="card-header py-2">
            <h6 className="mb-0 fw-bold">Branch Inventory Movement & Valuation ({rows.length} rows)</h6>
          </div>
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-sm table-striped table-hover align-middle mb-0" style={{ fontSize: "0.8rem" }}>
                <thead className="table-light">
                  <tr>
                    <th>Article Code</th>
                    <th>SKU</th>
                    <th>Product Name</th>
                    <th>Category</th>
                    <th>Store</th>
                    <th className="text-end">Opening</th>
                    <th className="text-end">Purchased</th>
                    <th className="text-end">Sold</th>
                    <th className="text-end">Sales Ret</th>
                    <th className="text-end">Purch Ret</th>
                    <th className="text-end">Trans In</th>
                    <th className="text-end">Trans Out</th>
                    <th className="text-end">Adj In</th>
                    <th className="text-end">Adj Out</th>
                    <th className="text-end">Damaged</th>
                    <th className="text-end">Missing</th>
                    <th className="text-end">Closing</th>
                    <th className="text-end">Available</th>
                    {showCost && <th className="text-end">Cost Price</th>}
                    <th className="text-end">Selling Price</th>
                    {showCost && <th className="text-end">Cost Value</th>}
                    <th className="text-end">Retail Value</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={showCost ? 22 : 20} className="text-center py-4 text-muted">Loading branch inventory report...</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={showCost ? 22 : 20} className="text-center py-4 text-muted">No branch inventory records found for the selected filters.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id}>
                        <td><span className="badge bg-light text-dark border">{r.articleCode}</span></td>
                        <td>{r.sku}</td>
                        <td className="fw-semibold">{r.productName}</td>
                        <td>{r.category}</td>
                        <td>{r.storeName}</td>
                        <td className="text-end">{r.openingStock === null ? <span className="text-muted">N/A</span> : formatQty(r.openingStock)}</td>
                        <td className="text-end">{formatQty(r.purchasedStock)}</td>
                        <td className="text-end">{formatQty(r.soldStock)}</td>
                        <td className="text-end">{formatQty(r.salesReturns)}</td>
                        <td className="text-end">{formatQty(r.purchaseReturns)}</td>
                        <td className="text-end">{formatQty(r.transferIn)}</td>
                        <td className="text-end">{formatQty(r.transferOut)}</td>
                        <td className="text-end">{formatQty(r.adjustmentIn)}</td>
                        <td className="text-end">{formatQty(r.adjustmentOut)}</td>
                        <td className="text-end text-danger">{formatQty(r.damagedStock)}</td>
                        <td className="text-end text-danger">{formatQty(r.missingStock)}</td>
                        <td className="text-end fw-bold">{r.closingStock === null ? <span className="text-muted">N/A</span> : formatQty(r.closingStock)}</td>
                        <td className="text-end fw-bold text-success">{formatQty(r.availableSellableStock)}</td>
                        {showCost && <td className="text-end">{formatPkr(r.costPrice)}</td>}
                        <td className="text-end">{formatPkr(r.sellingPrice)}</td>
                        {showCost && <td className="text-end fw-semibold">{formatPkr(r.totalStockCostValue)}</td>}
                        <td className="text-end fw-semibold">{formatPkr(r.totalStockRetailValue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="table-light fw-bold">
                    <tr>
                      <td colSpan={16}>CONSOLIDATED TOTALS</td>
                      <td className="text-end">{formatQty(consolidated.closingStock, { showDashOnNull: false })}</td>
                      <td className="text-end text-success">{formatQty(consolidated.availableSellableStock, { showDashOnNull: false })}</td>
                      {showCost && <td />}
                      <td />
                      {showCost && <td className="text-end">{formatPkr(consolidated.totalStockCostValue)}</td>}
                      <td className="text-end">{formatPkr(consolidated.totalStockRetailValue)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      </div>
      <CommonFooter />
    </div>
  );
};

export default InventoryReport;
