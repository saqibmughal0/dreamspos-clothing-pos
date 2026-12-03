import React from "react";
import ReportPage from "../../core/common/ReportPage";

const columns = [
  {
    title: "SKU",
    dataIndex: "sku",
    isText: true,
    wch: 20,
    sorter: (a, b) => (a.sku || "").localeCompare(b.sku || ""),
  },
  {
    title: "Product Name",
    dataIndex: "productName",
    wch: 28,
    sorter: (a, b) => (a.productName || "").localeCompare(b.productName || ""),
  },
  {
    title: "Category",
    dataIndex: "category",
    wch: 18,
    sorter: (a, b) => (a.category || "").localeCompare(b.category || ""),
  },
  {
    title: "Brand",
    dataIndex: "brand",
    wch: 16,
    sorter: (a, b) => (a.brand || "").localeCompare(b.brand || ""),
  },
  {
    title: "Sold Qty",
    dataIndex: "soldQty",
    isNumeric: true,
    wch: 12,
    sorter: (a, b) => Number(a.soldQty || 0) - Number(b.soldQty || 0),
  },
  {
    title: "Sold Amount",
    dataIndex: "soldAmountFormatted",
    excelKey: "soldAmount",
    excelTitle: "Sold Amount (PKR)",
    csvKey: "soldAmount",
    csvTitle: "Sold Amount (PKR)",
    isCurrency: true,
    wch: 20,
    sorter: (a, b) => Number(a.soldAmount || 0) - Number(b.soldAmount || 0),
  },
  {
    title: "In Stock",
    dataIndex: "instockQty",
    isNumeric: true,
    wch: 12,
    sorter: (a, b) => Number(a.instockQty || 0) - Number(b.instockQty || 0),
  },
];

const mapRow = (item) => ({
  key: item.id,
  sku: item.sku,
  productName: item.productName,
  category: item.category,
  brand: item.brand,
  soldQty: Number(item.soldQty || 0),
  soldAmount: Number(item.soldAmount || 0),
  soldAmountFormatted: `Rs ${Number(item.soldAmount || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`,
  instockQty: Number(item.instockQty || 0),
});

const BestSeller = () => (
  <ReportPage
    title="Best Seller Report"
    subtitle="Top-performing clothing products by units sold and revenue"
    endpoint="/reports/best-sellers"
    columns={columns}
    mapRow={mapRow}
    showStoreFilter
    exportPrefix="MR_BILAL_Best_Seller_Report"
    pdfTitle="M. BILAL — Best Seller Report"
    summaryBuilder={(rows) => [
      { label: "Total Products Sold", value: rows.length },
      { label: "Total Units", value: rows.reduce((s, r) => s + Number(r.soldQty || 0), 0) },
      {
        label: "Total Revenue",
        value: `Rs ${rows.reduce((s, r) => s + Number(r.soldAmount || 0), 0).toLocaleString("en-PK")}`,
      },
    ]}
  />
);

export default BestSeller;
