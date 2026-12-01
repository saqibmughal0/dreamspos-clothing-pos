import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import Table from "../../core/pagination/datatable";
import CommonFooter from "../../core/common/footer/commonFooter";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import { apiClient } from "../../core/apiClient";
import {
  exportPurchaseOrdersToPdf,
  exportPurchaseOrdersToExcel,
} from "../../core/utils/productExport";

const SORT_OPTIONS = [
  { key: "last7days", label: "Last 7 Days", dateFilter: "last7days", sortBy: "newest" },
  { key: "lastMonth", label: "Last Month", dateFilter: "lastMonth", sortBy: "newest" },
  { key: "recentlyAdded", label: "Recently Added", dateFilter: "all", sortBy: "newest" },
  { key: "asc", label: "Ascending", dateFilter: "all", sortBy: "asc" },
  { key: "desc", label: "Descending", dateFilter: "all", sortBy: "desc" },
];

function mapOrderRow(item) {
  const amtNum = Number(item.productAmount ?? 0);
  return {
    id: item.id,
    key: item.id,
    purchaseId: item.purchaseId,
    purchaseNumber: item.purchaseNumber,
    supplierName: item.supplierName || "",
    warehouseName: item.warehouseName || "",
    status: item.status,
    productName: item.productName || item.purchaseNumber,
    productSku: item.productSku || "",
    variantSku: item.variantSku || null,
    size: item.size || null,
    color: item.color || null,
    img: item.productImage || "/assets/img/products/no-product-image.svg",
    productAmountNum: amtNum,
    productAmount: `Rs ${amtNum.toLocaleString("en-PK", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`,
    productQty: Number(item.orderedQty ?? 0),
    orderedQty: Number(item.orderedQty ?? 0),
    receivedQty: Number(item.receivedQty ?? 0),
    instockQty: Number(item.instockQty ?? 0),
    orderDate: item.orderDate,
  };
}

const PurchaseOrderReport = () => {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOption, setSelectedOption] = useState(SORT_OPTIONS[0]); // Last 7 Days

  const isFetchingRef = useRef(false);

  const fetchOrders = useCallback(
    async ({ isRefresh = false, search = searchQuery, option = selectedOption } = {}) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setNotice(null);

      try {
        const params = {
          dateFilter: option.dateFilter,
          sortBy: option.sortBy,
          limit: 200,
        };
        if (search && search.trim()) params.search = search.trim();

        const res = await apiClient.get("/purchases/orders-report", { params });
        const items = res.data?.data?.items || [];
        setDataSource(items.map(mapOrderRow));
      } catch (err) {
        setNotice({
          type: "danger",
          text: err?.response?.data?.message || err?.message || "Failed to load purchase orders",
        });
        setDataSource([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFetchingRef.current = false;
      }
    },
    [searchQuery, selectedOption]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchOrders({ search: searchQuery, option: selectedOption });
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery, selectedOption, fetchOrders]);

  const handleRefresh = useCallback(() => {
    fetchOrders({ isRefresh: true, search: searchQuery, option: selectedOption });
  }, [fetchOrders, searchQuery, selectedOption]);

  const fetchAllMatchingForExport = async () => {
    const params = {
      dateFilter: selectedOption.dateFilter,
      sortBy: selectedOption.sortBy,
      limit: 500,
    };
    if (searchQuery && searchQuery.trim()) params.search = searchQuery.trim();
    const res = await apiClient.get("/purchases/orders-report", { params });
    return (res.data?.data?.items || []).map(mapOrderRow);
  };

  const handlePdfExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No purchase order records match the current filters to export." });
        return;
      }
      exportPurchaseOrdersToPdf(rows, {
        dateLabel: selectedOption.label,
        search: searchQuery,
      });
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "PDF export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, selectedOption, searchQuery]);

  const handleExcelExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const rows = await fetchAllMatchingForExport();
      if (rows.length === 0) {
        setNotice({ type: "warning", text: "No purchase order records match the current filters to export." });
        return;
      }
      exportPurchaseOrdersToExcel(rows);
    } catch (err) {
      setNotice({
        type: "danger",
        text: err?.response?.data?.message || err?.message || "Excel export failed",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, selectedOption, searchQuery]);

  const columns = [
    {
      title: "Product Name",
      dataIndex: "productName",
      className: "d-flex align-items-center p-3 px-2",
      render: (text, data) => (
        <>
          <Link className="avatar avatar-md me-2" to="#" onClick={(e) => e.preventDefault()}>
            <img src={data.img} alt="product" />
          </Link>
          <div>
            <Link to="#" onClick={(e) => e.preventDefault()}>{text}</Link>
            <div className="text-muted small">
              {data.purchaseNumber}
              {data.variantSku || data.productSku ? ` • ${data.variantSku || data.productSku}` : ""}
            </div>
          </div>
        </>
      ),
      sorter: (a, b) => (a.productName || "").localeCompare(b.productName || ""),
    },
    {
      title: "Product Amount",
      dataIndex: "productAmount",
      sorter: (a, b) => (a.productAmountNum || 0) - (b.productAmountNum || 0),
    },
    {
      title: "Product QTY",
      dataIndex: "productQty",
      sorter: (a, b) => (a.productQty || 0) - (b.productQty || 0),
    },
    {
      title: "Instock QTY",
      dataIndex: "instockQty",
      sorter: (a, b) => (a.instockQty || 0) - (b.instockQty || 0),
    },
  ];

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Purchase order</h4>
                <h6>Manage Your Purchase order</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
          </div>

          {notice && (
            <div className={`alert alert-${notice.type} alert-dismissible fade show`} role="alert">
              {notice.text}
              <button
                type="button"
                className="btn-close"
                onClick={() => setNotice(null)}
                aria-label="Close"
              />
            </div>
          )}

          {exporting && (
            <div className="text-center py-2">
              <span className="spinner-border spinner-border-sm text-primary me-2" />
              <span className="text-muted">Preparing export…</span>
            </div>
          )}

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-3">
              <div className="search-set">
                <div className="search-input">
                  <a href="#" className="btn btn-searchset" onClick={(e) => e.preventDefault()}>
                    <i className="ti ti-search fs-14 feather-search" />
                  </a>
                  <input
                    type="search"
                    className="form-control form-control-sm"
                    placeholder="Search product, SKU, or PO reference..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              <div className="d-flex table-dropdown my-xl-auto right-content align-items-center flex-wrap row-gap-3">
                <div className="dropdown">
                  <Link
                    to="#"
                    className="dropdown-toggle btn btn-white btn-md d-inline-flex align-items-center"
                    data-bs-toggle="dropdown"
                  >
                    Sort By : {selectedOption.label}
                  </Link>
                  <ul className="dropdown-menu dropdown-menu-end p-3">
                    {SORT_OPTIONS.map((opt) => (
                      <li key={opt.key}>
                        <Link
                          to="#"
                          className={`dropdown-item rounded-1 ${selectedOption.key === opt.key ? "active" : ""}`}
                          onClick={(e) => {
                            e.preventDefault();
                            setSelectedOption(opt);
                          }}
                        >
                          {opt.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
            <div className="card-body">
              <div className="table-responsive">
                {loading ? (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" />
                  </div>
                ) : (
                  <Table columns={columns} dataSource={dataSource} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>
    </div>
  );
};

export default PurchaseOrderReport;
