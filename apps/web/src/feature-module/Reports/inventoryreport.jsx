import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import { Link } from "react-router-dom";
import Select from "react-select";
import { DatePicker } from "antd";
import Table from "../../core/pagination/datatable";
import { all_routes } from "../../Router/all_routes";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";

const { RangePicker } = DatePicker;

const ALL_CATEGORIES_OPT = { value: "", label: "All Categories" };
const ALL_PRODUCTS_OPT = { value: "", label: "All Products" };
const ALL_UNITS_OPT = { value: "", label: "All Units" };

function extractApiError(err) {
  const resp = err?.response?.data;
  if (resp?.errors?.length) {
    return resp.errors.map((e) => e.message).join("  |  ");
  }
  return resp?.message || err?.message || "Failed to load inventory report.";
}

const InventoryReport = () => {
  const route = all_routes;

  const [data, setData] = useState([]);
  const [summary, setSummary] = useState({
    totalProducts: 0,
    activeProducts: 0,
    archivedProducts: 0,
    totalUnitsInStock: 0,
  });

  const [categoryOptions, setCategoryOptions] = useState([ALL_CATEGORIES_OPT]);
  const [rawProducts, setRawProducts] = useState([]);
  const [unitOptions, setUnitOptions] = useState([ALL_UNITS_OPT]);

  // Filter state
  const [dateRange, setDateRange] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(ALL_CATEGORIES_OPT);
  const [selectedProduct, setSelectedProduct] = useState(ALL_PRODUCTS_OPT);
  const [selectedUnit, setSelectedUnit] = useState(ALL_UNITS_OPT);

  const [appliedLabel, setAppliedLabel] = useState("All Dates | All Categories | All Products | All Units");
  const [dateSemanticsNote, setDateSemanticsNote] = useState("");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const isFetchingRef = useRef(false);
  const requestSeqRef = useRef(0);

  const productOptions = useMemo(() => {
    const catId = selectedCategory?.value || "";
    const filtered = catId ? rawProducts.filter((p) => p.categoryId === catId) : rawProducts;
    const mapped = filtered.map((p) => ({
      value: p.id,
      label: `${p.name} (${p.sku}${p.articleCode ? ` / ${p.articleCode}` : ""})${
        p.isActive === false ? " [Archived]" : ""
      }`,
    }));
    return [ALL_PRODUCTS_OPT, ...mapped];
  }, [rawProducts, selectedCategory]);

  const buildParams = useCallback((rangeVal, catOpt, prodOpt, unitOpt) => {
    const params = {};
    if (rangeVal && rangeVal[0] && rangeVal[1]) {
      params.startDate = rangeVal[0].format("YYYY-MM-DD");
      params.endDate = rangeVal[1].format("YYYY-MM-DD");
    }
    if (catOpt?.value) params.categoryId = catOpt.value;
    if (prodOpt?.value) params.productId = prodOpt.value;
    if (unitOpt?.value) params.unitId = unitOpt.value;
    return params;
  }, []);

  const fetchInventoryReport = useCallback(
    async ({
      rangeVal = dateRange,
      catOpt = selectedCategory,
      prodOpt = selectedProduct,
      unitOpt = selectedUnit,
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

      try {
        const params = buildParams(rangeVal, catOpt, prodOpt, unitOpt);
        const res = await apiClient.get("/reports/inventory", { params });
        if (reqId !== requestSeqRef.current) return;

        const payload = res.data?.data;
        if (payload) {
          const sum = payload.summary || {};
          setSummary({
            totalProducts: Number(sum.totalProducts ?? 0),
            activeProducts: Number(sum.activeProducts ?? 0),
            archivedProducts: Number(sum.archivedProducts ?? 0),
            totalUnitsInStock: Number(sum.totalUnitsInStock ?? 0),
          });

          const rows = (payload.items || []).map((item, idx) => ({
            id: item.id || idx,
            key: item.id || idx,
            img: item.image || "/assets/img/products/no-product-image.svg",
            productName: item.productName,
            isActive: item.isActive !== false,
            sku: item.sku || "—",
            category: item.category || "—",
            brand: item.brand || "—",
            unit: item.unit || "—",
            rawInstockQty: Number(item.instockQty ?? 0),
            instockQty: `${Number(item.instockQty ?? 0)}${
              item.unit && item.unit !== "—" ? ` ${item.unit}` : ""
            }`,
          }));
          setData(rows);

          if (payload.filterOptions) {
            const cats = (payload.filterOptions.categories || []).map((c) => ({
              value: c.id,
              label: c.name,
            }));
            setCategoryOptions([ALL_CATEGORIES_OPT, ...cats]);

            setRawProducts(payload.filterOptions.products || []);

            const units = (payload.filterOptions.units || []).map((u) => ({
              value: u.id,
              label:
                u.shortName && u.shortName.toLowerCase() !== u.name.toLowerCase()
                  ? `${u.name} (${u.shortName})`
                  : u.name,
            }));
            setUnitOptions([ALL_UNITS_OPT, ...units]);
            setDateSemanticsNote(payload.filterOptions.dateSemanticsNote || "");
          } else {
            setDateSemanticsNote("");
          }

          const dateLabel =
            rangeVal && rangeVal[0] && rangeVal[1]
              ? `${rangeVal[0].format("DD/MM/YYYY")} - ${rangeVal[1].format("DD/MM/YYYY")}`
              : "All Dates";
          setAppliedLabel(
            `${dateLabel} | ${catOpt?.label || "All Categories"} | ${
              prodOpt?.label || "All Products"
            } | ${unitOpt?.label || "All Units"}`
          );
        } else {
          setData([]);
        }
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setError(extractApiError(err));
        setData([]);
        setDateSemanticsNote("");
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          isFetchingRef.current = false;
        }
      }
    },
    [buildParams, dateRange, selectedCategory, selectedProduct, selectedUnit]
  );

  useEffect(() => {
    fetchInventoryReport({
      rangeVal: null,
      catOpt: ALL_CATEGORIES_OPT,
      prodOpt: ALL_PRODUCTS_OPT,
      unitOpt: ALL_UNITS_OPT,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCategoryChange = (opt) => {
    const nextCat = opt || ALL_CATEGORIES_OPT;
    setSelectedCategory(nextCat);
    if (nextCat.value && selectedProduct?.value) {
      const prod = rawProducts.find((p) => p.id === selectedProduct.value);
      if (prod && prod.categoryId !== nextCat.value) {
        setSelectedProduct(ALL_PRODUCTS_OPT);
      }
    }
  };

  const handleGenerateReport = (e) => {
    e.preventDefault();
    fetchInventoryReport({
      rangeVal: dateRange,
      catOpt: selectedCategory,
      prodOpt: selectedProduct,
      unitOpt: selectedUnit,
    });
  };

  const handleRefresh = () => {
    fetchInventoryReport({
      rangeVal: dateRange,
      catOpt: selectedCategory,
      prodOpt: selectedProduct,
      unitOpt: selectedUnit,
      isRefresh: true,
    });
  };

  const columns = [
    {
      title: "Product Name",
      dataIndex: "productName",
      render: (text, record) => (
        <span className="productimgname">
          <Link to="#" className="product-img stock-img" onClick={(e) => e.preventDefault()}>
            <ImageWithBasePath alt={text || "Product"} src={record.img} />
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
      title: "Unit",
      dataIndex: "unit",
      sorter: (a, b) => (a.unit || "").localeCompare(b.unit || ""),
    },
    {
      title: "Instock Qty (Current)",
      dataIndex: "instockQty",
      sorter: (a, b) => (a.rawInstockQty ?? 0) - (b.rawInstockQty ?? 0),
    },
  ];

  const portalProps = {
    menuPortalTarget: typeof document !== "undefined" ? document.body : null,
    styles: { menuPortal: (base) => ({ ...base, zIndex: 9999 }) },
  };

  return (
    <>
      <div className="page-wrapper">
        <div className="content">
          <div className="table-tab">
            <ul className="nav nav-pills">
              <li className="nav-item">
                <Link className="nav-link active" to={route.inventoryreport}>
                  Inventory Report
                </Link>
              </li>
              <li className="nav-item">
                <Link className="nav-link" to={route.stockhistory}>
                  Stock History
                </Link>
              </li>
              <li className="nav-item">
                <Link className="nav-link" to={route.soldstock}>
                  Sold Stock
                </Link>
              </li>
            </ul>
          </div>

          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Inventory</h4>
                <h6>View Reports of Inventory</h6>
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
                          <label className="form-label">Category</label>
                          <Select
                            classNamePrefix="react-select"
                            options={categoryOptions}
                            value={selectedCategory}
                            onChange={handleCategoryChange}
                            isSearchable
                            isClearable={Boolean(selectedCategory?.value)}
                            placeholder="All Categories"
                            {...portalProps}
                          />
                        </div>
                      </div>
                      <div className="col-md-3">
                        <div className="mb-3">
                          <label className="form-label">Products</label>
                          <Select
                            classNamePrefix="react-select"
                            options={productOptions}
                            value={selectedProduct}
                            onChange={(opt) => setSelectedProduct(opt || ALL_PRODUCTS_OPT)}
                            isSearchable
                            isClearable={Boolean(selectedProduct?.value)}
                            placeholder="All Products"
                            {...portalProps}
                          />
                        </div>
                      </div>
                      <div className="col-md-3">
                        <div className="mb-3">
                          <label className="form-label">Units</label>
                          <Select
                            classNamePrefix="react-select"
                            options={unitOptions}
                            value={selectedUnit}
                            onChange={(opt) => setSelectedUnit(opt || ALL_UNITS_OPT)}
                            isSearchable
                            isClearable={Boolean(selectedUnit?.value)}
                            placeholder="All Units"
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

          {dateSemanticsNote && (
            <div className="alert alert-info py-2 mb-3" role="alert">
              {dateSemanticsNote}
            </div>
          )}

          {/* /product list */}
          <div className="card table-list-card hide-search">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap row-gap-2">
              <div>
                <h4>Inventory Report</h4>
                <small className="text-muted">
                  {appliedLabel} ({summary.totalProducts} products, {summary.totalUnitsInStock} total current stock)
                </small>
              </div>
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
                    No inventory records found for the selected filters.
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
      </div>
      <CommonFooter />
    </>
  );
};

export default InventoryReport;
