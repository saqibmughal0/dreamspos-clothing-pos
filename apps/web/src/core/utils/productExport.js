import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { resolveMediaUrl } from "./mediaUrl";
import { generateBrandedReportPdf } from "./reportPdfTemplate";
import { formatPerUnitDiscountDisplay } from "./quotationHelpers";
import {
  getCashierName,
  getCustomerDetails,
  normalizeReceiptItems,
  normalizeReceiptTotals,
  resolveReceiptBranding,
  resolveReceiptPresentationConfig,
  safeTrim,
} from "./receiptHelpers";

/**
 * Prevents spreadsheet formula injection (CSV/Excel DDE attacks)
 * by prefixing cells that start with =, +, -, @, tab, or carriage return.
 */
export function escapeSpreadsheetCell(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Exports real filtered product records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportProductsToPdf(products, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — PRODUCT CATALOG REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  if (filters.categoryLabel && filters.categoryLabel !== "All Categories") {
    filterParts.push(`Category: ${filters.categoryLabel}`);
  }
  if (filters.brandLabel && filters.brandLabel !== "All Brands") {
    filterParts.push(`Brand: ${filters.brandLabel}`);
  }
  const filterSummary =
    filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Active Products";
  doc.text(`${filterSummary}   •   Total Products: ${products.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = products.map((p, idx) => [
    String(idx + 1),
    p.sku || "—",
    p.name || "—",
    p.category || "—",
    p.brand || "—",
    `Rs ${Number(p.sellingPrice || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    p.unit || "Pc",
    String(Number(p.totalStock ?? p.stockQuantity ?? 0)),
    p.status || "Active",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "SKU", "Product Name", "Category", "Brand", "Selling Price", "Unit", "Stock", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26], // #090D1A Dark Navy
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 85 },
      2: { cellWidth: 190 },
      3: { cellWidth: 95 },
      4: { cellWidth: 90 },
      5: { cellWidth: 95, halign: "right" },
      6: { cellWidth: 48, halign: "center" },
      7: { cellWidth: 54, halign: "right" },
      8: { cellWidth: 72, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text(
        `M. BILAL POS — Confidential Inventory Export`,
        36,
        pageHeight - 20
      );
      doc.text(
        `Page ${data.pageNumber}`,
        pageWidth - 70,
        pageHeight - 20
      );
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Products-${dateTag}.pdf`);
}

/**
 * Exports real filtered product records into a valid .xlsx workbook with numeric types
 * and formula-injection sanitization.
 */
export function exportProductsToExcel(products, options = {}) {
  const includeCostAndTiers = options.includeSensitivePricing !== false;
  const rows = products.map((p) => {
    const row = {
      SKU: escapeSpreadsheetCell(p.sku || ""),
      "Product Name": escapeSpreadsheetCell(p.name || ""),
      Category: escapeSpreadsheetCell(p.category || ""),
      Brand: escapeSpreadsheetCell(p.brand || ""),
    };
    if (includeCostAndTiers && p.costPrice !== undefined && p.costPrice !== null) {
      row["Cost Price (PKR)"] = Number(p.costPrice || 0);
    }
    if (includeCostAndTiers && p.superWholesalePrice !== undefined && p.superWholesalePrice !== null) {
      row["Super Wholesale Price (PKR)"] = Number(p.superWholesalePrice);
    }
    if (includeCostAndTiers && p.wholesalePrice !== undefined && p.wholesalePrice !== null) {
      row["Wholesale Price (PKR)"] = Number(p.wholesalePrice);
    }
    row["Retail / Walk-in Price (PKR)"] = Number(p.sellingPrice || 0);
    row.Unit = escapeSpreadsheetCell(p.unit || "Pc");
    row["Stock Quantity"] = Number(p.totalStock ?? p.stockQuantity ?? 0);
    row.Status = escapeSpreadsheetCell(p.status || "Active");
    return row;
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 32 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 10 },
    { wch: 15 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Products");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Products-${dateTag}.xlsx`);
}

/**
 * Downloads a clean empty .xlsx import template matching the real Product API fields.
 */
export function downloadProductImportTemplate() {
  const headers = [
    [
      "name",
      "sku",
      "category",
      "brand",
      "unit",
      "costPrice",
      "superWholesalePrice",
      "wholesalePrice",
      "sellingPrice",
      "stockQty",
      "taxRate",
      "alertQuantity",
      "barcode",
      "articleCode",
      "size",
      "color",
    ],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(headers);
  worksheet["!cols"] = headers[0].map((h) => ({ wch: Math.max(14, h.length + 4) }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Product Import Template");
  XLSX.writeFile(workbook, "MR-BILAL-Product-Import-Template.xlsx");
}

/**
 * Parses an uploaded CSV or Excel (.xlsx/.xls) file into normalized product rows with row-level validation.
 */
export async function parseProductImportFile(file, options = {}) {
  const customerPricingEnabled = Boolean(options?.customerPricingEnabled);
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("The uploaded file contains no readable sheets.");
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error("The uploaded file has no product rows to import.");
  }

  const normalizeKey = (obj, candidates) => {
    for (const key of Object.keys(obj)) {
      const clean = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (candidates.includes(clean)) {
        return obj[key];
      }
    }
    return "";
  };

  const seenSkus = new Set();

  return rawRows.map((raw, idx) => {
    const rowNumber = idx + 2; // Excel row number (header = 1)
    const name = String(normalizeKey(raw, ["name", "productname", "product"])).trim();
    const sku = String(normalizeKey(raw, ["sku", "productsku", "code"])).trim();
    const category = String(normalizeKey(raw, ["category", "categoryname"])).trim();
    const brand = String(normalizeKey(raw, ["brand", "brandname"])).trim();
    const unit = String(normalizeKey(raw, ["unit", "unitname", "uom"])).trim() || "Pc";
    const costRaw = normalizeKey(raw, ["costprice", "cost", "purchaseprice"]);
    const superWholesaleRaw = normalizeKey(raw, [
      "superwholesaleprice",
      "superwholesale",
      "superwholesalepricepkr",
    ]);
    const wholesaleRaw = normalizeKey(raw, ["wholesaleprice", "wholesale", "wholesalepricepkr"]);
    const priceRaw = normalizeKey(raw, [
      "sellingprice",
      "retailprice",
      "retailwalkinprice",
      "retailwalkinpricepkr",
      "price",
      "saleprice",
    ]);
    const stockRaw = normalizeKey(raw, ["stockqty", "stock", "openingstock", "quantity", "qty"]);
    const taxRaw = normalizeKey(raw, ["taxrate", "tax"]);
    const alertRaw = normalizeKey(raw, ["alertquantity", "alertqty", "minstock"]);
    const barcode = String(normalizeKey(raw, ["barcode"])).trim();
    const articleCode = String(normalizeKey(raw, ["articlecode", "article"])).trim();
    const size = String(normalizeKey(raw, ["size"])).trim();
    const color = String(normalizeKey(raw, ["color", "colour"])).trim();

    const costPrice = costRaw === "" ? 0 : Number(costRaw);
    const superWholesalePrice = superWholesaleRaw === "" ? null : Number(superWholesaleRaw);
    const wholesalePrice = wholesaleRaw === "" ? null : Number(wholesaleRaw);
    const sellingPrice = priceRaw === "" ? NaN : Number(priceRaw);
    const stockQty = stockRaw === "" ? 0 : Number(stockRaw);
    const taxRate = taxRaw === "" ? 0 : Number(taxRaw);
    const alertQuantity = alertRaw === "" ? 10 : Number(alertRaw);

    const rowErrors = [];
    if (name.length < 2) rowErrors.push("Name is required (min 2 chars)");
    if (sku.length < 2) rowErrors.push("SKU is required (min 2 chars)");
    if (sku.length >= 2) {
      const k = sku.toLowerCase();
      if (seenSkus.has(k)) rowErrors.push("Duplicate SKU in file");
      seenSkus.add(k);
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      rowErrors.push("Valid non-negative Retail / Walk-in Selling Price is required");
    }
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      rowErrors.push("Cost Price must be non-negative");
    }
    if (customerPricingEnabled) {
      if (costPrice <= 0) rowErrors.push("Cost Price must be greater than 0");
      if (superWholesalePrice === null || !Number.isFinite(superWholesalePrice) || superWholesalePrice < 0) {
        rowErrors.push("Super Wholesale Price is required");
      }
      if (wholesalePrice === null || !Number.isFinite(wholesalePrice) || wholesalePrice < 0) {
        rowErrors.push("Wholesale Price is required");
      }
    } else {
      if (superWholesalePrice !== null && (!Number.isFinite(superWholesalePrice) || superWholesalePrice < 0)) {
        rowErrors.push("Super Wholesale Price must be a valid non-negative number");
      }
      if (wholesalePrice !== null && (!Number.isFinite(wholesalePrice) || wholesalePrice < 0)) {
        rowErrors.push("Wholesale Price must be a valid non-negative number");
      }
    }

    if (Number.isFinite(costPrice) && Number.isFinite(sellingPrice) && sellingPrice < costPrice) {
      rowErrors.push("Selling Price cannot be lower than Cost Price");
    }
    if (
      superWholesalePrice !== null &&
      Number.isFinite(superWholesalePrice) &&
      Number.isFinite(costPrice) &&
      superWholesalePrice < costPrice
    ) {
      rowErrors.push("Super Wholesale Price cannot be lower than Cost Price");
    }
    if (
      wholesalePrice !== null &&
      Number.isFinite(wholesalePrice) &&
      superWholesalePrice !== null &&
      Number.isFinite(superWholesalePrice) &&
      wholesalePrice < superWholesalePrice
    ) {
      rowErrors.push("Wholesale Price cannot be lower than Super Wholesale Price");
    }
    if (
      wholesalePrice !== null &&
      Number.isFinite(wholesalePrice) &&
      Number.isFinite(sellingPrice) &&
      sellingPrice < wholesalePrice
    ) {
      rowErrors.push("Retail / Walk-in Price cannot be lower than Wholesale Price");
    }
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      rowErrors.push("Stock Qty must be non-negative");
    }

    return {
      rowNumber,
      name,
      sku,
      category: category || "General",
      brand,
      unit,
      costPrice: Number.isFinite(costPrice) ? costPrice : 0,
      ...(superWholesalePrice !== null && Number.isFinite(superWholesalePrice)
        ? { superWholesalePrice }
        : {}),
      ...(wholesalePrice !== null && Number.isFinite(wholesalePrice) ? { wholesalePrice } : {}),
      sellingPrice: Number.isFinite(sellingPrice) ? sellingPrice : 0,
      stockQty: Number.isFinite(stockQty) ? stockQty : 0,
      taxRate: Number.isFinite(taxRate) ? taxRate : 0,
      alertQuantity: Number.isFinite(alertQuantity) ? alertQuantity : 10,
      barcode,
      articleCode,
      size,
      color,
      errors: rowErrors,
      isValid: rowErrors.length === 0,
    };
  });
}

/**
 * Exports real filtered categories into a clean, multi-page M. BILAL branded PDF.
 */
export function exportCategoriesToPdf(categories, filters = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — CATEGORY LIST REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = filters.search
    ? `Search: "${filters.search}"`
    : "Filters: All Categories";
  doc.text(`${filterSummary}   •   Total Categories: ${categories.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = categories.map((c, idx) => [
    String(idx + 1),
    c.category || c.name || "—",
    c.categoryslug || c.slug || "—",
    String(Number(c.productCount ?? 0)),
    c.createdon || "—",
    c.status || "Active",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Category Name", "Category Slug", "Products", "Created Date", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 155 },
      2: { cellWidth: 140 },
      3: { cellWidth: 58, halign: "right" },
      4: { cellWidth: 82, halign: "center" },
      5: { cellWidth: 60, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Category Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Categories-${dateTag}.pdf`);
}

/**
 * Exports real filtered categories into a valid .xlsx workbook with numeric product counts,
 * formatted dates, and formula-injection escaping.
 */
export function exportCategoriesToExcel(categories) {
  const rows = categories.map((c) => ({
    "Category Name": escapeSpreadsheetCell(c.category || c.name || ""),
    "Category Slug": escapeSpreadsheetCell(c.categoryslug || c.slug || ""),
    "Product Count": Number(c.productCount ?? 0),
    "Created Date": escapeSpreadsheetCell(c.createdon || ""),
    Status: escapeSpreadsheetCell(c.status || "Active"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 26 },
    { wch: 15 },
    { wch: 16 },
    { wch: 12 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Categories");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Categories-${dateTag}.xlsx`);
}

/**
 * Exports real filtered sub-categories into a clean, multi-page M. BILAL branded PDF.
 */
export function exportSubCategoriesToPdf(subCategories, filters = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — SUB CATEGORY LIST REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = filters.search
    ? `Search: "${filters.search}"`
    : "Filters: All Sub Categories";
  doc.text(`${filterSummary}   •   Total Sub Categories: ${subCategories.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = subCategories.map((s, idx) => [
    String(idx + 1),
    s.category || s.parentcategory || "—",
    s.subcategory || s.name || "—",
    s.categorycode || s.code || "—",
    s.description && s.description !== "—" ? s.description : "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Parent Category", "Sub Category Name", "Category Code", "Description"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 115 },
      2: { cellWidth: 120 },
      3: { cellWidth: 85 },
      4: { cellWidth: 175 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Sub Category Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-SubCategories-${dateTag}.pdf`);
}

/**
 * Exports real filtered sub-categories into a valid .xlsx workbook with formula-injection escaping.
 */
export function exportSubCategoriesToExcel(subCategories) {
  const rows = subCategories.map((s) => ({
    "Parent Category": escapeSpreadsheetCell(s.category || s.parentcategory || ""),
    "Sub Category Name": escapeSpreadsheetCell(s.subcategory || s.name || ""),
    "Category Code": escapeSpreadsheetCell(s.categorycode || s.code || ""),
    Description: escapeSpreadsheetCell(
      s.description && s.description !== "—" ? s.description : ""
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 24 },
    { wch: 26 },
    { wch: 18 },
    { wch: 42 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Sub Categories");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-SubCategories-${dateTag}.xlsx`);
}

/**
 * Exports real filtered brands into a clean, multi-page M. BILAL branded PDF.
 */
export function exportBrandsToPdf(brands, filters = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — BRAND LIST REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = filters.search
    ? `Search: "${filters.search}"`
    : "Filters: All Brands";
  doc.text(`${filterSummary}   •   Total Brands: ${brands.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = brands.map((b, idx) => [
    String(idx + 1),
    b.brand || b.name || "—",
    String(Number(b.productCount ?? 0)),
    b.createdon || "—",
    b.status || "Active",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Brand Name", "Products", "Created Date", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 34, halign: "center" },
      1: { cellWidth: 240 },
      2: { cellWidth: 75, halign: "right" },
      3: { cellWidth: 96, halign: "center" },
      4: { cellWidth: 78, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Brand Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Brands-${dateTag}.pdf`);
}

/**
 * Exports real filtered brands into a valid .xlsx workbook with numeric product counts
 * and formula-injection escaping.
 */
export function exportBrandsToExcel(brands) {
  const rows = brands.map((b) => ({
    "Brand Name": escapeSpreadsheetCell(b.brand || b.name || ""),
    "Product Count": Number(b.productCount ?? 0),
    "Created Date": escapeSpreadsheetCell(b.createdon || ""),
    Status: escapeSpreadsheetCell(b.status || "Active"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 30 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Brands");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Brands-${dateTag}.xlsx`);
}

/**
 * Exports real filtered units into a clean, multi-page M. BILAL branded PDF.
 */
export function exportUnitsToPdf(units, filters = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — UNITS LIST REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = filters.search
    ? `Search: "${filters.search}"`
    : "Filters: All Units";
  doc.text(`${filterSummary}   •   Total Units: ${units.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = units.map((u, idx) => [
    String(idx + 1),
    u.unit || u.name || "—",
    u.shortname || u.shortName || "—",
    String(Number(u.productCount ?? u.noofproducts ?? 0)),
    u.createdon || "—",
    u.status || "Active",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Unit Name", "Short Name", "Products", "Created Date", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 32, halign: "center" },
      1: { cellWidth: 165 },
      2: { cellWidth: 100 },
      3: { cellWidth: 68, halign: "right" },
      4: { cellWidth: 92, halign: "center" },
      5: { cellWidth: 66, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Units Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Units-${dateTag}.pdf`);
}

/**
 * Exports real filtered units into a valid .xlsx workbook with numeric product counts
 * and formula-injection escaping.
 */
export function exportUnitsToExcel(units) {
  const rows = units.map((u) => ({
    "Unit Name": escapeSpreadsheetCell(u.unit || u.name || ""),
    "Short Name": escapeSpreadsheetCell(u.shortname || u.shortName || ""),
    "Product Count": Number(u.productCount ?? u.noofproducts ?? 0),
    "Created Date": escapeSpreadsheetCell(u.createdon || ""),
    Status: escapeSpreadsheetCell(u.status || "Active"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Units");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Units-${dateTag}.xlsx`);
}

/**
 * Exports real filtered variant attributes into a clean, multi-page M. BILAL branded PDF.
 */
export function exportVariantAttributesToPdf(attributes, filters = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — VARIANT ATTRIBUTES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = filters.search
    ? `Search: "${filters.search}"`
    : "Filters: All Variant Attributes";
  doc.text(`${filterSummary}   •   Total Attributes: ${attributes.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = attributes.map((a, idx) => [
    String(idx + 1),
    a.variant || a.name || "—",
    Array.isArray(a.values) ? a.values.join(", ") : a.values || "—",
    a.createdon || "—",
    a.status || "Active",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Attribute Name", "Attribute Values", "Created Date", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 32, halign: "center" },
      1: { cellWidth: 125 },
      2: { cellWidth: 205 },
      3: { cellWidth: 92, halign: "center" },
      4: { cellWidth: 69, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Variant Attributes Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Variant-Attributes-${dateTag}.pdf`);
}

/**
 * Exports real filtered variant attributes into a valid .xlsx workbook with formula-injection escaping.
 */
export function exportVariantAttributesToExcel(attributes) {
  const rows = attributes.map((a) => ({
    "Attribute Name": escapeSpreadsheetCell(a.variant || a.name || ""),
    Values: escapeSpreadsheetCell(
      Array.isArray(a.values) ? a.values.join(", ") : a.values || ""
    ),
    "Created Date": escapeSpreadsheetCell(a.createdon || ""),
    Status: escapeSpreadsheetCell(a.status || "Active"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 24 },
    { wch: 38 },
    { wch: 16 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Variant Attributes");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Variant-Attributes-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Manage Stock rows into a clean, multi-page M. BILAL branded PDF.
 */
export function exportManageStockToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — MANAGE STOCK REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  if (filters.store && filters.store !== "ALL") filterParts.push(`Store: ${filters.store}`);
  if (filters.warehouse && filters.warehouse !== "ALL") filterParts.push(`Warehouse: ${filters.warehouse}`);
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Inventory";
  doc.text(`${filterSummary}   •   Total Items: ${rows.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.productName || "—",
    r.sku || r.articleCode || "—",
    r.warehouseDisplay || "—",
    `${Number(r.quantity || 0)} ${r.unit || "Pcs"}`,
    r.stockStatus || "In Stock",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [["#", "Product Name", "SKU / Article", "Warehouse", "Current Stock", "Status"]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 32, halign: "center" },
      1: { cellWidth: 235 },
      2: { cellWidth: 135 },
      3: { cellWidth: 175 },
      4: { cellWidth: 95, halign: "right" },
      5: { cellWidth: 90, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Manage Stock Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Manage-Stock-${dateTag}.pdf`);
}

/**
 * Exports real filtered Manage Stock rows into a valid .xlsx workbook with numeric quantities
 * and formula-injection escaping.
 */
export function exportManageStockToExcel(rows) {
  const data = rows.map((r) => ({
    "Product Name": escapeSpreadsheetCell(r.productName || ""),
    "SKU / Article Code": escapeSpreadsheetCell(r.sku || r.articleCode || ""),
    "Warehouse": escapeSpreadsheetCell(r.warehouseDisplay || ""),
    "Current Stock": Number(r.quantity || 0),
    "Unit": escapeSpreadsheetCell(r.unit || "Pcs"),
    "Stock Status": escapeSpreadsheetCell(r.stockStatus || "In Stock"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 30 },
    { wch: 20 },
    { wch: 24 },
    { wch: 14 },
    { wch: 10 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Manage Stock");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Manage-Stock-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Stock Adjustment records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportStockAdjustmentsToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — STOCK ADJUSTMENT REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  if (filters.warehouse && filters.warehouse !== "ALL") filterParts.push(`Warehouse: ${filters.warehouse}`);
  if (filters.range && filters.range !== "ALL") filterParts.push(`Range: ${filters.range}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Adjustments";
  doc.text(`${filterSummary}   •   Total Records: ${rows.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.adjustmentNumber || "—",
    r.dateFormatted || "—",
    r.warehouseName || "—",
    r.productName || "—",
    r.variantDisplay || "—",
    r.typeLabel || r.type || "—",
    r.signedQtyDisplay || String(r.totalQty || 0),
    r.status || "COMPLETED",
    r.reason || "—",
    r.createdByName || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Ref #",
      "Date",
      "Warehouse",
      "Product",
      "SKU / Variant",
      "Type",
      "Adj. Qty",
      "Status",
      "Reason",
      "Recorded By",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.2,
      cellPadding: 4,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "center" },
      1: { cellWidth: 74 },
      2: { cellWidth: 58 },
      3: { cellWidth: 85 },
      4: { cellWidth: 95 },
      5: { cellWidth: 82 },
      6: { cellWidth: 66 },
      7: { cellWidth: 48, halign: "right" },
      8: { cellWidth: 58, halign: "center" },
      9: { cellWidth: 112 },
      10: { cellWidth: 70 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Stock Adjustment Audit Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Stock-Adjustments-${dateTag}.pdf`);
}

/**
 * Exports real filtered Stock Adjustment records into a valid .xlsx workbook with numeric quantities
 * and formula-injection escaping.
 */
export function exportStockAdjustmentsToExcel(rows) {
  const data = rows.map((r) => ({
    "Adjustment Ref": escapeSpreadsheetCell(r.adjustmentNumber || ""),
    "Date": escapeSpreadsheetCell(r.dateFormatted || ""),
    "Warehouse": escapeSpreadsheetCell(r.warehouseName || ""),
    "Product": escapeSpreadsheetCell(r.productName || ""),
    "SKU / Variant": escapeSpreadsheetCell(r.variantDisplay || ""),
    "Adjustment Type": escapeSpreadsheetCell(r.typeLabel || r.type || ""),
    "Adjustment Qty": Number(r.signedQty ?? r.totalQty ?? 0),
    "Status": escapeSpreadsheetCell(r.status || "COMPLETED"),
    "Reason / Notes": escapeSpreadsheetCell(r.reason || ""),
    "Recorded By": escapeSpreadsheetCell(r.createdByName || "—"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
    { wch: 22 },
    { wch: 16 },
    { wch: 15 },
    { wch: 14 },
    { wch: 30 },
    { wch: 20 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Stock Adjustments");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Stock-Adjustments-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Stock Transfer records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportStockTransfersToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — STOCK TRANSFER REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  if (filters.fromWarehouse && filters.fromWarehouse !== "ALL") filterParts.push(`From: ${filters.fromWarehouse}`);
  if (filters.toWarehouse && filters.toWarehouse !== "ALL") filterParts.push(`To: ${filters.toWarehouse}`);
  if (filters.range && filters.range !== "ALL") filterParts.push(`Range: ${filters.range}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Transfers";
  doc.text(`${filterSummary}   •   Total Transfers: ${rows.length}   •   Generated: ${generatedAt}`, 36, 48);

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.refNumber || r.transferNumber || "—",
    r.dateTimeDisplay || r.date || "—",
    r.fromLocationLabel || r.fromWarehouse || "—",
    r.toLocationLabel || r.toWarehouse || "—",
    String(Number(r.noOfProducts || 0)),
    String(Number(r.totalQuantity || 0)),
    r.status || "COMPLETED",
    r.createdByName || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Transfer Ref",
      "Date & Time",
      "From Location",
      "To Location",
      "Products",
      "Quantity",
      "Status",
      "Created By",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 105 },
      2: { cellWidth: 72, halign: "center" },
      3: { cellWidth: 130 },
      4: { cellWidth: 130 },
      5: { cellWidth: 58, halign: "right" },
      6: { cellWidth: 64, halign: "right" },
      7: { cellWidth: 74, halign: "center" },
      8: { cellWidth: 96 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Stock Transfer Audit Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Stock-Transfers-${dateTag}.pdf`);
}

/**
 * Exports real filtered Stock Transfer records into a valid .xlsx workbook with numeric quantities
 * and formula-injection escaping.
 */
export function exportStockTransfersToExcel(rows, filters = {}) {
  const data = rows.map((r) => ({
    "Transfer Reference": escapeSpreadsheetCell(r.refNumber || r.transferNumber || ""),
    "Date & Time": escapeSpreadsheetCell(r.dateTimeDisplay || r.date || ""),
    "From Location": escapeSpreadsheetCell(r.fromLocationLabel || r.fromWarehouse || ""),
    "To Location": escapeSpreadsheetCell(r.toLocationLabel || r.toWarehouse || ""),
    "Number of Products": Number(r.noOfProducts || 0),
    "Quantity": Number(r.totalQuantity || 0),
    "Status": escapeSpreadsheetCell(r.status || "COMPLETED"),
    "Created By": escapeSpreadsheetCell(r.createdByName || "—"),
    "Notes": escapeSpreadsheetCell(r.notes || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 20 },
    { wch: 18 },
    { wch: 24 },
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 30 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Stock Transfers");

  const dateTag =
    filters.fromDate || filters.toDate
      ? `${filters.fromDate || "start"}_to_${filters.toDate || "end"}`
      : new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Stock-Transfers-${dateTag}.xlsx`);
}

/**
 * Exports filtered Missing Stock records into an M. BILAL branded landscape PDF.
 */
export function exportMissingStockToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66);
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL COLLECTIONS — MISSING STOCK REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [
    filters.range ? `Date: ${filters.range}` : "Date: All Dates",
    filters.fromLocation && filters.fromLocation !== "ALL" ? `From: ${filters.fromLocation}` : null,
    filters.toLocation && filters.toLocation !== "ALL" ? `To: ${filters.toLocation}` : null,
    filters.status && filters.status !== "ALL" ? `Status: ${filters.status}` : null,
    filters.search ? `Search: "${filters.search}"` : null,
  ].filter(Boolean);
  doc.text(filterParts.join("  |  "), 36, 48);

  const tableRows = (rows || []).map((r) => [
    r.transferNumber || "—",
    r.dateTimeDisplay || r.date || "—",
    r.fromLocationLabel || "—",
    r.toLocationLabel || "—",
    r.articleCode || "—",
    String(Number(r.transferredQty || 0)),
    String(Number(r.receivedQty || 0)),
    String(Number(r.missingQty || 0)),
    String(Number(r.resolvedQty || 0)),
    String(Number(r.pendingMissingQty || 0)),
    r.reportedByName || "—",
    String(r.status || "UNRESOLVED").replace(/_/g, " "),
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "Transfer Ref",
      "Date & Time",
      "From Location",
      "To Location",
      "Article Code",
      "Transferred",
      "Received",
      "Missing",
      "Resolved",
      "Pending Missing",
      "Reported By",
      "Status",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [16, 30, 64],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.2,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 7.8,
      cellPadding: 4,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Missing Stock Report", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Missing-Stock-${dateTag}.pdf`);
}

/**
 * Exports filtered Missing Stock records into a valid .xlsx workbook.
 */
export function exportMissingStockToExcel(rows) {
  const data = (rows || []).map((r) => ({
    "Transfer Ref": escapeSpreadsheetCell(r.transferNumber || ""),
    "Date & Time": escapeSpreadsheetCell(r.dateTimeDisplay || r.date || ""),
    "From Location": escapeSpreadsheetCell(r.fromLocationLabel || ""),
    "To Location": escapeSpreadsheetCell(r.toLocationLabel || ""),
    "Article Code": escapeSpreadsheetCell(r.articleCode || ""),
    "Transferred Qty": Number(r.transferredQty || 0),
    "Received Qty": Number(r.receivedQty || 0),
    "Missing Qty": Number(r.missingQty || 0),
    "Resolved Qty": Number(r.resolvedQty || 0),
    "Pending Missing Qty": Number(r.pendingMissingQty || 0),
    "Reported By": escapeSpreadsheetCell(r.reportedByName || "—"),
    "Status": escapeSpreadsheetCell(String(r.status || "UNRESOLVED").replace(/_/g, " ")),
    "Remarks": escapeSpreadsheetCell(r.remarks || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 24 },
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 18 },
    { wch: 28 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Missing Stock");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Missing-Stock-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Sales (Online or POS) into a clean, multi-page M. BILAL branded PDF.
 */
export function exportSalesToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const reportTitle = options.title || "M. BILAL — SALES REPORT";

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(reportTitle, 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (options.search) filterParts.push(`Search: "${options.search}"`);
  if (options.customer && options.customer !== "ALL") filterParts.push(`Customer: ${options.customer}`);
  if (options.status && options.status !== "ALL") filterParts.push(`Status: ${options.status}`);
  if (options.paymentStatus && options.paymentStatus !== "ALL") filterParts.push(`Payment: ${options.paymentStatus}`);
  if (options.range && options.range !== "ALL") filterParts.push(`Range: ${options.range}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Matching Sales";
  doc.text(`${filterSummary}   •   Total Orders: ${rows.length}   •   Generated: ${generatedAt}`, 36, 48);

  const fmtPkr = (val) =>
    `Rs ${Number(val || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.reference || "—",
    r.date || "—",
    r.customer || "Walk-in Customer",
    r.channel || "—",
    r.status || "—",
    fmtPkr(r.totalNum),
    fmtPkr(r.paidNum),
    fmtPkr(r.dueNum),
    r.paymentstatus || "—",
    r.biller || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Invoice #",
      "Date",
      "Customer",
      "Channel",
      "Status",
      "Grand Total",
      "Paid",
      "Due",
      "Payment",
      "Biller",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.3,
      cellPadding: 4.5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 24, halign: "center" },
      1: { cellWidth: 92 },
      2: { cellWidth: 60, halign: "center" },
      3: { cellWidth: 105 },
      4: { cellWidth: 50, halign: "center" },
      5: { cellWidth: 62, halign: "center" },
      6: { cellWidth: 80, halign: "right" },
      7: { cellWidth: 76, halign: "right" },
      8: { cellWidth: 72, halign: "right" },
      9: { cellWidth: 58, halign: "center" },
      10: { cellWidth: 85 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Sales Audit Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const slug = options.filePrefix || "MR-BILAL-Sales";
  doc.save(`${slug}-${dateTag}.pdf`);
}

/**
 * Exports real filtered Sales into a valid .xlsx workbook with numeric monetary values
 * and formula-injection escaping.
 */
export function exportSalesToExcel(rows, options = {}) {
  const data = rows.map((r) => ({
    "Invoice Number": escapeSpreadsheetCell(r.reference || ""),
    "Date": escapeSpreadsheetCell(r.date || ""),
    "Customer": escapeSpreadsheetCell(r.customer || "Walk-in Customer"),
    "Channel": escapeSpreadsheetCell(r.channel || ""),
    "Sale Status": escapeSpreadsheetCell(r.status || ""),
    "Grand Total (PKR)": Number(r.totalNum || 0),
    "Paid Amount (PKR)": Number(r.paidNum || 0),
    "Due Amount (PKR)": Number(r.dueNum || 0),
    "Payment Status": escapeSpreadsheetCell(r.paymentstatus || ""),
    "Biller / Cashier": escapeSpreadsheetCell(r.biller || "—"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 14 },
    { wch: 24 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 15 },
    { wch: 20 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, options.sheetName || "Sales");

  const dateTag = new Date().toISOString().slice(0, 10);
  const slug = options.filePrefix || "MR-BILAL-Sales";
  XLSX.writeFile(workbook, `${slug}-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Invoices into a clean, multi-page M. BILAL branded PDF.
 */
export function exportInvoicesToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — INVOICES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (options.search) filterParts.push(`Search: "${options.search}"`);
  if (options.customer && options.customer !== "ALL") filterParts.push(`Customer: ${options.customer}`);
  if (options.saleStatus && options.saleStatus !== "ALL") filterParts.push(`Invoice Status: ${options.saleStatus}`);
  if (options.paymentStatus && options.paymentStatus !== "ALL") filterParts.push(`Payment: ${options.paymentStatus}`);
  if (options.range && options.range !== "ALL") filterParts.push(`Range: ${options.range}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Invoices";
  doc.text(`${filterSummary}   •   Total Invoices: ${rows.length}   •   Generated: ${generatedAt}`, 36, 48);

  const fmtPkr = (val) =>
    `Rs ${Number(val || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.invoiceno || "—",
    r.customer || "Walk-in Customer",
    r.invoiceDate || "—",
    r.duedate || "—",
    fmtPkr(r.totalNum),
    fmtPkr(r.paidNum),
    fmtPkr(r.dueNum),
    r.status || "—",
    r.lifecycleStatus || "Completed",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Invoice No",
      "Customer",
      "Invoice Date",
      "Due Date",
      "Grand Total",
      "Paid Amount",
      "Due Amount",
      "Payment Status",
      "Invoice Status",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.3,
      cellPadding: 4.5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 24, halign: "center" },
      1: { cellWidth: 102 },
      2: { cellWidth: 112 },
      3: { cellWidth: 68, halign: "center" },
      4: { cellWidth: 68, halign: "center" },
      5: { cellWidth: 82, halign: "right" },
      6: { cellWidth: 80, halign: "right" },
      7: { cellWidth: 78, halign: "right" },
      8: { cellWidth: 76, halign: "center" },
      9: { cellWidth: 74, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Invoice Ledger Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Invoices-${dateTag}.pdf`);
}

/**
 * Exports real filtered Invoices into a valid .xlsx workbook with numeric amounts
 * and formula-injection escaping.
 */
export function exportInvoicesToExcel(rows) {
  const data = rows.map((r) => ({
    "Invoice Number": escapeSpreadsheetCell(r.invoiceno || ""),
    "Customer": escapeSpreadsheetCell(r.customer || "Walk-in Customer"),
    "Channel": escapeSpreadsheetCell(r.channel || ""),
    "Invoice Date": escapeSpreadsheetCell(r.invoiceDate || ""),
    "Due Date": escapeSpreadsheetCell(r.duedate || ""),
    "Grand Total (PKR)": Number(r.totalNum || 0),
    "Paid Amount (PKR)": Number(r.paidNum || 0),
    "Due Amount (PKR)": Number(r.dueNum || 0),
    "Payment Status": escapeSpreadsheetCell(r.status || ""),
    "Invoice Status": escapeSpreadsheetCell(r.lifecycleStatus || "Completed"),
    "Cashier / Biller": escapeSpreadsheetCell(r.biller || "—"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 24 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Invoices");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Invoices-${dateTag}.xlsx`);
}

const pdfLogoCache = new Map();

/**
 * Computes proportional width/height to fit an image inside maxWidth x maxHeight
 * without stretching or distortion.
 */
export function computeFittedLogoDimensions(naturalWidth, naturalHeight, maxWidth = 68, maxHeight = 52) {
  const w = Number(naturalWidth || 0);
  const h = Number(naturalHeight || 0);
  if (w <= 0 || h <= 0) {
    return { width: maxWidth, height: maxHeight };
  }
  const scale = Math.min(maxWidth / w, maxHeight / h);
  return {
    width: Number((w * scale).toFixed(2)),
    height: Number((h * scale).toFixed(2)),
  };
}

function getDefaultPdfLogoUrl() {
  const base =
    typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
      ? String(import.meta.env.BASE_URL)
      : "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}assets/img/logo.png`;
}

/**
 * Loads an image URL in the browser and converts it to a PNG data URL with
 * natural pixel dimensions for jsPDF.addImage(). Returns null on failure.
 */
export async function loadPdfImageAsDataUrl(url, timeoutMs = 4000) {
  const cleanUrl = safeTrim(url);
  if (!cleanUrl) return null;
  if (pdfLogoCache.has(cleanUrl)) {
    return pdfLogoCache.get(cleanUrl);
  }
  if (typeof window === "undefined" || typeof Image === "undefined" || typeof document === "undefined") {
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result) {
        pdfLogoCache.set(cleanUrl, result);
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          finish(null);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/png");
        finish({ dataUrl, width, height });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = cleanUrl;
  });
}

/**
 * Resolves the invoice PDF logo using the same priority as invoicedetails.jsx
 * and ThermalReceiptModal.tsx (settings.logo -> official /assets/img/logo.png).
 */
export async function resolveInvoicePdfLogo(settings = {}, imageLoader = loadPdfImageAsDataUrl) {
  const defaultLogoUrl = getDefaultPdfLogoUrl();
  const candidates = [];

  if (settings?.logo) {
    const resolved = resolveMediaUrl(settings.logo);
    if (resolved) candidates.push(resolved);
  }
  if (!candidates.includes(defaultLogoUrl)) {
    candidates.push(defaultLogoUrl);
  }

  for (const url of candidates) {
    try {
      const loaded = await imageLoader(url);
      if (loaded?.dataUrl) {
        return loaded;
      }
    } catch {
      // Fall through to next candidate or graceful no-logo render
    }
  }
  return null;
}

/**
 * Generates an A4 M. Bilal Collection branded PDF for a single saved invoice/sale
 * using the same shared branding and financial normalization as the POS receipt preview.
 */
export async function exportSingleInvoicePdf(sale, settings = {}, options = {}) {
  if (!sale) return null;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 32;
  const contentWidth = pageWidth - margin * 2;

  const receiptBranding = resolveReceiptBranding(settings);
  const logoAsset = await resolveInvoicePdfLogo(settings, options.imageLoader || loadPdfImageAsDataUrl);
  const customer = getCustomerDetails(sale);
  const cashierName = getCashierName(sale) || "—";
  const normalizedItems = normalizeReceiptItems(sale.items || []);
  const payments = Array.isArray(sale.payments) ? sale.payments : [];
  const totals = normalizeReceiptTotals(sale, payments);
  const totalQty = normalizedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  const displayInvoice = safeTrim(sale.invoiceNumber) || "N/A";
  const dueDays = Number(settings?.invoice?.dueDays ?? 0);
  const created = sale.createdAt ? new Date(sale.createdAt) : new Date();
  const due = new Date(created.getTime() + dueDays * 24 * 60 * 60 * 1000);

  const fmtPkr = (v) =>
    `Rs ${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const paymentLabels = {
    CASH: "Cash",
    CARD: "Card",
    BANK_TRANSFER: "Bank Transfer",
    MOBILE_PAYMENT: "Mobile Pay",
    CHEQUE: "Cheque",
    STORE_CREDIT: "Store Credit",
  };

  // Header Section (matches approved bordered A4 Sales Invoice design)
  let headerY = margin + 12;

  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(receiptBranding.heading, pageWidth / 2, headerY, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(51, 51, 51);

  const presentation = resolveReceiptPresentationConfig(sale, settings);
  if (presentation.address) {
    headerY += 14;
    doc.text(presentation.address, pageWidth / 2, headerY, { align: "center" });
  }

  const contactParts = [];
  if (presentation.contactValue) contactParts.push(`${presentation.contactLabel}: ${presentation.contactValue}`);
  if (presentation.email) contactParts.push(presentation.email);
  if (contactParts.length > 0) {
    headerY += 13;
    doc.text(contactParts.join("  |  "), pageWidth / 2, headerY, { align: "center" });
  }

  if (presentation.website) {
    headerY += 13;
    doc.text(presentation.website, pageWidth / 2, headerY, { align: "center" });
  }

  if (presentation.headerMessage) {
    headerY += 12;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.text(presentation.headerMessage, pageWidth / 2, headerY, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
  }

  if (receiptBranding.taxNumber) {
    headerY += 12;
    doc.text(`NTN / Tax: ${receiptBranding.taxNumber}`, pageWidth / 2, headerY, { align: "center" });
  }

  // Top-right boxed SALES INVOICE badge
  const badgeW = 104;
  const badgeH = 22;
  const badgeX = pageWidth - margin - badgeW;
  const badgeY = margin;
  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(1.2);
  doc.rect(badgeX, badgeY, badgeW, badgeH);
  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text("SALES INVOICE", badgeX + badgeW / 2, badgeY + 14, { align: "center" });

  const fittedLogo = logoAsset
    ? computeFittedLogoDimensions(logoAsset.width, logoAsset.height, 68, 52)
    : null;
  const minLogoDividerY = fittedLogo ? margin + fittedLogo.height + 10 : 0;

  const dividerY = Math.max(headerY + 10, badgeY + badgeH + 14, minLogoDividerY);

  // Top-left official M. BILAL logo (proportional, vertically centered in header)
  if (logoAsset?.dataUrl && fittedLogo) {
    try {
      const logoY = margin + Math.max(0, (dividerY - margin - 6 - fittedLogo.height) / 2);
      doc.addImage(logoAsset.dataUrl, "PNG", margin, logoY, fittedLogo.width, fittedLogo.height);
    } catch {
      // Never break PDF download if image embedding fails
    }
  }

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(1.2);
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  // Bordered Customer & Invoice Metadata Box
  const metaTopY = dividerY + 10;
  const leftLines = [`Customer: ${customer.name}`];
  if (customer.phone) leftLines.push(`Phone: ${customer.phone}`);
  if (customer.address) leftLines.push(`Address: ${customer.address}`);

  const rightLines = [
    ["Invoice #:", displayInvoice],
    ["Date:", created.toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })],
    ...(dueDays > 0 ? [["Due Date:", due.toLocaleDateString("en-PK")]] : []),
    ["Cashier:", cashierName],
    ["Status:", totals.paymentStatusLabel],
  ];

  const metaRows = Math.max(leftLines.length, rightLines.length);
  const metaHeight = Math.max(54, metaRows * 14 + 16);
  const midX = margin + contentWidth * 0.52;

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(0.7);
  doc.rect(margin, metaTopY, contentWidth, metaHeight);
  doc.line(midX, metaTopY, midX, metaTopY + metaHeight);

  doc.setTextColor(17, 17, 17);
  doc.setFontSize(9);
  leftLines.forEach((line, idx) => {
    doc.setFont("helvetica", idx === 0 ? "bold" : "normal");
    doc.text(line, margin + 8, metaTopY + 15 + idx * 14, { maxWidth: midX - margin - 16 });
  });

  rightLines.forEach(([label, val], idx) => {
    const rowY = metaTopY + 15 + idx * 14;
    doc.setFont("helvetica", "bold");
    doc.text(label, midX + 8, rowY);
    doc.setFont("helvetica", idx === 0 ? "bold" : "normal");
    doc.text(String(val), pageWidth - margin - 8, rowY, { align: "right" });
  });

  // Items Table: 6 columns when at least one item has discount > 0; 5 columns otherwise
  const hasItemDiscount = normalizedItems.some((it) => Number(it.discountAmount || 0) > 0);
  const itemRows = normalizedItems.map((it, idx) => {
    const variantParts = [it.color, it.size].filter(Boolean);
    const metaSuffix = variantParts.length ? `\n${variantParts.join(" / ")}` : "";
    const row = [
      String(idx + 1),
      `${it.articleCode || "—"}${metaSuffix}`,
      String(it.quantity),
      fmtPkr(it.unitPrice),
    ];
    if (hasItemDiscount) {
      row.push(formatPerUnitDiscountDisplay(it.discountAmount, it.quantity, fmtPkr));
    }
    row.push(fmtPkr(it.totalPrice));
    return row;
  });

  autoTable(doc, {
    startY: metaTopY + metaHeight + 12,
    margin: { left: margin, right: margin },
    head: [
      hasItemDiscount
        ? ["Sr #", "Article Code", "Qty", "Rate", "Item Disc / Pcs", "Amount"]
        : ["Sr #", "Article Code", "Qty", "Rate", "Amount"],
    ],
    body: itemRows,
    theme: "grid",
    headStyles: {
      fillColor: [242, 242, 242],
      textColor: [17, 17, 17],
      fontStyle: "bold",
      fontSize: 8.5,
      lineColor: [34, 34, 34],
      lineWidth: 0.6,
    },
    bodyStyles: {
      textColor: [17, 17, 17],
      fontSize: 8.5,
      cellPadding: 5,
      lineColor: [34, 34, 34],
      lineWidth: 0.4,
    },
    columnStyles: hasItemDiscount
      ? {
          0: { cellWidth: 34, halign: "center" },
          1: { cellWidth: "auto", halign: "left" },
          2: { cellWidth: 46, halign: "right" },
          3: { cellWidth: 82, halign: "right" },
          4: { cellWidth: 96, halign: "right" },
          5: { cellWidth: 88, halign: "right", fontStyle: "bold" },
        }
      : {
          0: { cellWidth: 38, halign: "center" },
          1: { cellWidth: "auto", halign: "left" },
          2: { cellWidth: 58, halign: "right" },
          3: { cellWidth: 98, halign: "right" },
          4: { cellWidth: 108, halign: "right", fontStyle: "bold" },
        },
  });

  let bottomY = (doc.lastAutoTable?.finalY || metaTopY + metaHeight + 60) + 14;
  if (bottomY > pageHeight - 175) {
    doc.addPage();
    bottomY = margin + 10;
  }

  // Left: Payment Details Box & Right: Totals Table
  const gap = 14;
  const leftBoxW = contentWidth * 0.52 - gap / 2;
  const rightBoxW = contentWidth - leftBoxW - gap;
  const rightBoxX = margin + leftBoxW + gap;

  const paymentRows = [
    ["Total Qty:", String(totalQty)],
    ["Payment Status:", totals.paymentStatusLabel],
    ...payments.map((p) => [
      `${paymentLabels[p.method] || p.method || "Payment"}:`,
      fmtPkr(p.amount),
    ]),
    ["Paid Amount:", fmtPkr(totals.paidAmount)],
    ...(totals.changeDue > 0 ? [["Change Returned:", fmtPkr(totals.changeDue)]] : []),
    ...(totals.dueAmount > 0 ? [["Balance Due:", fmtPkr(totals.dueAmount)]] : []),
  ];

  const savedCustomerDiscountPct = Number(sale?.customerDiscountPercent || 0);
  const savedCustomerDiscountType = sale?.customerDiscountType === "FIXED" ? "FIXED" : "PERCENTAGE";
  const discountLabel =
    savedCustomerDiscountPct > 0
      ? savedCustomerDiscountType === "FIXED"
        ? `Customer Discount (Rs ${savedCustomerDiscountPct})`
        : `Customer Discount (${savedCustomerDiscountPct}%)`
      : "Overall Discount";

  const isExchangePdf = Boolean(
    sale?.isExchange || (Array.isArray(sale?.returnedItems) && sale.returnedItems.length > 0)
  );
  const prevBillAdjPdf = isExchangePdf ? Number(sale?.previousBillAdjustment || 0) : 0;
  const refundToCustPdf = isExchangePdf
    ? Number(sale?.refundToCustomer ?? Math.max(0, prevBillAdjPdf - totals.netBill))
    : 0;
  const refundMethodPdf =
    String(sale?.refundMethod || "").toUpperCase() === "CASH"
      ? "Cash"
      : String(sale?.refundMethod || "").toUpperCase() === "BANK_TRANSFER"
        ? "Bank Transfer"
        : "";

  const totalRows = [
    ["Gross Amount", fmtPkr(totals.grossAmount)],
    ...(totals.itemDiscountTotal > 0
      ? [
          ["Item Discounts", `-${fmtPkr(totals.itemDiscountTotal)}`],
          ["Sub Total", fmtPkr(totals.subtotal)],
        ]
      : []),
    ...(totals.discountAmount > 0 ? [[discountLabel, `-${fmtPkr(totals.discountAmount)}`]] : []),
    ...(totals.taxAmount > 0 ? [["Sales Tax", fmtPkr(totals.taxAmount)]] : []),
    ...(totals.shippingFee > 0 ? [["Shipping", fmtPkr(totals.shippingFee)]] : []),
    ["Net Bill", fmtPkr(totals.netBill)],
    ...(isExchangePdf && prevBillAdjPdf > 0
      ? [["Previous Bill Adjustment", `-${fmtPkr(prevBillAdjPdf)}`]]
      : []),
    ...(isExchangePdf && refundToCustPdf > 0
      ? [[`Refund to Customer${refundMethodPdf ? ` (${refundMethodPdf})` : ""}`, fmtPkr(refundToCustPdf)]]
      : []),
  ];

  const leftBoxH = 26 + paymentRows.length * 14 + 8;
  const rightBoxH = totalRows.length * 20;
  const sectionH = Math.max(leftBoxH, rightBoxH);

  // Draw Payment Details Box
  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(0.7);
  doc.rect(margin, bottomY, leftBoxW, leftBoxH);
  doc.setFillColor(242, 242, 242);
  doc.rect(margin, bottomY, leftBoxW, 20, "FD");
  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Payment Details", margin + 8, bottomY + 13);

  paymentRows.forEach(([label, val], idx) => {
    const rowY = bottomY + 34 + idx * 14;
    const isDue = label === "Balance Due:";
    const isPaid = label === "Paid Amount:";
    doc.setTextColor(isDue ? 176 : 17, isDue ? 0 : 17, isDue ? 32 : 17);
    doc.setFont("helvetica", isDue || isPaid ? "bold" : "normal");
    doc.setFontSize(8.5);
    doc.text(label, margin + 8, rowY);
    doc.text(val, margin + leftBoxW - 8, rowY, { align: "right" });
  });

  // Draw Totals Table Box
  doc.setTextColor(17, 17, 17);
  totalRows.forEach(([label, val], idx) => {
    const rowY = bottomY + idx * 20;
    const isNet = label === "Net Bill";
    doc.setDrawColor(34, 34, 34);
    doc.setLineWidth(0.7);
    if (isNet) {
      doc.setFillColor(242, 242, 242);
      doc.rect(rightBoxX, rowY, rightBoxW, 20, "FD");
    } else {
      doc.rect(rightBoxX, rowY, rightBoxW, 20);
    }
    doc.setFont("helvetica", isNet ? "bold" : "normal");
    doc.setFontSize(isNet ? 10 : 9);
    doc.text(label, rightBoxX + 8, rowY + 13);
    doc.text(val, rightBoxX + rightBoxW - 8, rowY + 13, { align: "right" });
  });

  // Footer: Return / Exchange Policy (exact two centered lines matching Invoice Details)
  let footerY = bottomY + sectionH + 16;
  if (footerY + 34 > pageHeight - margin) {
    doc.addPage();
    footerY = margin + 8;
  }

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(1.0);
  doc.line(margin, footerY, pageWidth - margin, footerY);

  doc.setTextColor(34, 34, 34);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(
    "Garments eligible for return/exchange within 14 days of purchase with original receipt and hangtags intact.",
    pageWidth / 2,
    footerY + 14,
    { align: "center", maxWidth: contentWidth }
  );

  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text(
    "Thank you for shopping with us! Returns within 14 days, exchanges within 30 days.",
    pageWidth / 2,
    footerY + 27,
    { align: "center", maxWidth: contentWidth }
  );

  if (!options.skipSave) {
    doc.save(`${safeTrim(sale.invoiceNumber) || "Invoice"}.pdf`);
  }
  return doc;
}

/**
 * Generates an A4 M. Bilal Collection branded PDF for a single multi-article Quotation.
 * Uses the same official M. BILAL logo and header design as the approved invoice layout,
 * clearly titled QUOTATION (never SALES INVOICE).
 */
export async function exportSingleQuotationPdf(quotation, settings = {}, options = {}) {
  if (!quotation) return null;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 32;
  const contentWidth = pageWidth - margin * 2;

  const receiptBranding = resolveReceiptBranding(settings);
  const logoAsset = await resolveInvoicePdfLogo(
    settings,
    options.imageLoader || loadPdfImageAsDataUrl
  );

  const displayQuotationNo = safeTrim(quotation.quotationNumber) || "N/A";
  const created = quotation.createdAt ? new Date(quotation.createdAt) : new Date();
  const validUntil = quotation.validUntil ? new Date(quotation.validUntil) : null;

  const customerName =
    safeTrim(quotation.customer?.name) ||
    safeTrim(quotation.customerName) ||
    "Walk-in Customer";
  const customerPhone =
    safeTrim(quotation.customer?.phone) || safeTrim(quotation.customerPhone);
  const customerAddress =
    safeTrim(quotation.customer?.address) || safeTrim(quotation.customerAddress);
  const rawCustType = quotation.customer?.customerType || quotation.customerType || "";
  const customerTypeLabels = {
    SUPER_WHOLESALE: "Super Wholesale",
    WHOLESALE: "Wholesale",
    WALK_IN: "Walk-in / Retail",
  };
  const customerTypeLabel = customerTypeLabels[rawCustType] || "";

  const items = Array.isArray(quotation.items) ? quotation.items : [];
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);

  const fmtPkr = (v) =>
    `Rs ${Number(v || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  // Header Section
  let headerY = margin + 12;

  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(receiptBranding.heading, pageWidth / 2, headerY, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(51, 51, 51);

  if (receiptBranding.address) {
    headerY += 14;
    doc.text(receiptBranding.address, pageWidth / 2, headerY, { align: "center" });
  }

  const contactParts = [];
  if (receiptBranding.whatsapp) contactParts.push(`WhatsApp: ${receiptBranding.whatsapp}`);
  if (receiptBranding.email) contactParts.push(receiptBranding.email);
  if (contactParts.length > 0) {
    headerY += 13;
    doc.text(contactParts.join("  |  "), pageWidth / 2, headerY, { align: "center" });
  }

  if (receiptBranding.website) {
    headerY += 13;
    doc.text(receiptBranding.website, pageWidth / 2, headerY, { align: "center" });
  }

  // Top-right boxed single-line QUOTATION badge
  const badgeW = 96;
  const badgeH = 22;
  const badgeX = pageWidth - margin - badgeW;
  const badgeY = margin;
  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(1.2);
  doc.rect(badgeX, badgeY, badgeW, badgeH);
  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("QUOTATION", badgeX + badgeW / 2, badgeY + 14.5, { align: "center" });

  const fittedLogo = logoAsset
    ? computeFittedLogoDimensions(logoAsset.width, logoAsset.height, 68, 52)
    : null;
  const minLogoDividerY = fittedLogo ? margin + fittedLogo.height + 10 : 0;
  const dividerY = Math.max(headerY + 10, badgeY + badgeH + 14, minLogoDividerY);

  // Top-left official M. BILAL logo
  if (logoAsset?.dataUrl && fittedLogo) {
    try {
      const logoY = margin + Math.max(0, (dividerY - margin - 6 - fittedLogo.height) / 2);
      doc.addImage(logoAsset.dataUrl, "PNG", margin, logoY, fittedLogo.width, fittedLogo.height);
    } catch {
      // Never break PDF download if image embedding fails
    }
  }

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(1.2);
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  // Bordered Customer & Quotation Metadata Box
  const metaTopY = dividerY + 10;
  const leftLines = [`Customer: ${customerName}`];
  if (customerTypeLabel) leftLines.push(`Type: ${customerTypeLabel}`);
  if (customerPhone) leftLines.push(`Phone: ${customerPhone}`);
  if (customerAddress) leftLines.push(`Address: ${customerAddress}`);

  const rightLines = [
    ["Quotation #:", displayQuotationNo],
    ["Date:", created.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })],
    ...(validUntil && !Number.isNaN(validUntil.getTime())
      ? [["Valid Until:", validUntil.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })]]
      : []),
    ["Status:", String(quotation.status || "PENDING")],
  ];

  const metaRows = Math.max(leftLines.length, rightLines.length);
  const metaHeight = Math.max(54, metaRows * 14 + 16);
  const midX = margin + contentWidth * 0.52;

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(0.7);
  doc.rect(margin, metaTopY, contentWidth, metaHeight);
  doc.line(midX, metaTopY, midX, metaTopY + metaHeight);

  doc.setTextColor(17, 17, 17);
  doc.setFontSize(9);
  leftLines.forEach((line, idx) => {
    doc.setFont("helvetica", idx === 0 ? "bold" : "normal");
    doc.text(line, margin + 8, metaTopY + 15 + idx * 14, { maxWidth: midX - margin - 16 });
  });

  rightLines.forEach(([label, val], idx) => {
    const rowY = metaTopY + 15 + idx * 14;
    doc.setFont("helvetica", "bold");
    doc.text(label, midX + 8, rowY);
    doc.setFont("helvetica", idx === 0 ? "bold" : "normal");
    doc.text(String(val), pageWidth - margin - 8, rowY, { align: "right" });
  });

  // Article-wise Item Table (6 columns: Sr #, Article Code, Qty, Rate, Item Disc / Pcs, Amount)
  const itemRows = items.map((it, idx) => {
    const articleCode = safeTrim(it.articleCode) || safeTrim(it.sku) || "—";
    const qty = Number(it.quantity || 0);
    const rate = Number(it.unitPrice || 0);
    const disc = Number(it.discountAmount || 0);
    const total = Number(it.totalPrice ?? Math.max(0, qty * rate - disc));
    return [
      String(idx + 1),
      articleCode,
      String(qty),
      fmtPkr(rate),
      formatPerUnitDiscountDisplay(disc, qty, fmtPkr),
      fmtPkr(total),
    ];
  });

  autoTable(doc, {
    startY: metaTopY + metaHeight + 12,
    margin: { left: margin, right: margin },
    head: [[
      "Sr #",
      "Article Code",
      "Qty",
      { content: "Rate", styles: { halign: "center" } },
      "Item Disc / Pcs",
      "Amount",
    ]],
    body: itemRows,
    theme: "grid",
    headStyles: {
      fillColor: [242, 242, 242],
      textColor: [17, 17, 17],
      fontStyle: "bold",
      fontSize: 8.5,
      lineColor: [34, 34, 34],
      lineWidth: 0.6,
    },
    bodyStyles: {
      textColor: [17, 17, 17],
      fontSize: 8.5,
      cellPadding: 5,
      lineColor: [34, 34, 34],
      lineWidth: 0.4,
    },
    columnStyles: {
      0: { cellWidth: 34, halign: "center" },
      1: { cellWidth: "auto", fontStyle: "bold" },
      2: { cellWidth: 46, halign: "center" },
      3: { cellWidth: 82, halign: "right" },
      4: { cellWidth: 92, halign: "right" },
      5: { cellWidth: 88, halign: "right", fontStyle: "bold" },
    },
  });

  let bottomY = (doc.lastAutoTable?.finalY || metaTopY + metaHeight + 60) + 14;
  if (bottomY > pageHeight - 160) {
    doc.addPage();
    bottomY = margin + 10;
  }

  // Left: Summary & Notes | Right: Totals Table
  const gap = 14;
  const leftBoxW = contentWidth * 0.52 - gap / 2;
  const rightBoxW = contentWidth - leftBoxW - gap;
  const rightBoxX = margin + leftBoxW + gap;

  const subtotal = Number(quotation.subtotal || 0);
  const discountAmount = Number(quotation.discountAmount || 0);
  const taxAmount = Number(quotation.taxAmount || 0);
  const totalAmount = Number(quotation.totalAmount || 0);
  const notesText = safeTrim(quotation.notes);

  const summaryInfoRows = [
    ["Total Articles:", String(items.length)],
    ["Total Quantity:", String(totalQty)],
  ];

  const totalRows = [
    ["Subtotal", fmtPkr(subtotal)],
    ...(discountAmount > 0 ? [["Overall Discount", `-${fmtPkr(discountAmount)}`]] : []),
    ...(taxAmount > 0 ? [["Sales Tax", fmtPkr(taxAmount)]] : []),
    ["Grand Total", fmtPkr(totalAmount)],
  ];

  const notesLines = notesText
    ? doc.splitTextToSize(`Notes / Terms: ${notesText}`, leftBoxW - 16)
    : [];
  const leftBoxH = 26 + summaryInfoRows.length * 14 + (notesLines.length ? notesLines.length * 12 + 10 : 8);
  const rightBoxH = totalRows.length * 20;
  const sectionH = Math.max(leftBoxH, rightBoxH);

  // Left Summary Box
  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(0.7);
  doc.rect(margin, bottomY, leftBoxW, leftBoxH);
  doc.setFillColor(242, 242, 242);
  doc.rect(margin, bottomY, leftBoxW, 20, "FD");
  doc.setTextColor(17, 17, 17);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Quotation Summary", margin + 8, bottomY + 13);

  summaryInfoRows.forEach(([label, val], idx) => {
    const rowY = bottomY + 34 + idx * 14;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(label, margin + 8, rowY);
    doc.setFont("helvetica", "bold");
    doc.text(val, margin + leftBoxW - 8, rowY, { align: "right" });
  });

  if (notesLines.length > 0) {
    const notesStartY = bottomY + 34 + summaryInfoRows.length * 14 + 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(51, 51, 51);
    doc.text(notesLines, margin + 8, notesStartY);
  }

  // Right Totals Box
  doc.setTextColor(17, 17, 17);
  totalRows.forEach(([label, val], idx) => {
    const rowY = bottomY + idx * 20;
    const isGrand = label === "Grand Total";
    doc.setDrawColor(34, 34, 34);
    doc.setLineWidth(0.7);
    if (isGrand) {
      doc.setFillColor(242, 242, 242);
      doc.rect(rightBoxX, rowY, rightBoxW, 20, "FD");
    } else {
      doc.rect(rightBoxX, rowY, rightBoxW, 20);
    }
    doc.setFont("helvetica", isGrand ? "bold" : "normal");
    doc.setFontSize(isGrand ? 10 : 9);
    doc.text(label, rightBoxX + 8, rowY + 13);
    doc.text(val, rightBoxX + rightBoxW - 8, rowY + 13, { align: "right" });
  });

  // Clean Professional Footer
  let footerY = bottomY + sectionH + 16;
  if (footerY + 26 > pageHeight - margin) {
    doc.addPage();
    footerY = margin + 8;
  }

  doc.setDrawColor(34, 34, 34);
  doc.setLineWidth(0.9);
  doc.line(margin, footerY, pageWidth - margin, footerY);

  doc.setTextColor(51, 51, 51);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(
    "This is a price quotation prepared by M. Bilal Collection and does not constitute a tax invoice or stock reservation.",
    pageWidth / 2,
    footerY + 14,
    { align: "center", maxWidth: contentWidth }
  );

  if (!options.skipSave) {
    doc.save(`${safeTrim(quotation.quotationNumber) || "Quotation"}.pdf`);
  }
  return doc;
}

/**
 * Downloads a clean empty .xlsx import template for Stock Transfers.
 */
export function downloadTransferImportTemplate() {
  const headers = [
    [
      "transferReference",
      "fromWarehouseCode",
      "toWarehouseCode",
      "productSku",
      "variantSku",
      "quantity",
      "notes",
    ],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(headers);
  worksheet["!cols"] = headers[0].map((h) => ({ wch: Math.max(16, h.length + 4) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Transfer Import Template");
  XLSX.writeFile(workbook, "MR-BILAL-Transfer-Import-Template.xlsx");
}

/**
 * Parses an uploaded CSV or Excel (.xlsx/.xls) transfer file into validated rows.
 */
export async function parseTransferImportFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error("The uploaded file contains no readable sheets.");
  }
  const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error("The uploaded file has no transfer rows to import.");
  }

  const pick = (obj, candidates) => {
    for (const key of Object.keys(obj)) {
      const clean = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (candidates.includes(clean)) return obj[key];
    }
    return "";
  };

  return rawRows.map((raw, idx) => {
    const rowNumber = idx + 2;
    const transferReference = String(pick(raw, ["transferreference", "reference", "ref", "transfernumber"])).trim();
    const fromWarehouseCode = String(pick(raw, ["fromwarehousecode", "fromwarehouse", "sourcewarehouse", "from"])).trim();
    const toWarehouseCode = String(pick(raw, ["towarehousecode", "towarehouse", "destinationwarehouse", "to"])).trim();
    const productSku = String(pick(raw, ["productsku", "sku"])).trim();
    const variantSku = String(pick(raw, ["variantsku", "variant"])).trim();
    const qtyRaw = pick(raw, ["quantity", "qty"]);
    const quantity = qtyRaw === "" ? NaN : Number(qtyRaw);
    const notes = String(pick(raw, ["notes", "reason", "description"])).trim();

    const errors = [];
    if (!fromWarehouseCode) errors.push("From Warehouse Code is required");
    if (!toWarehouseCode) errors.push("To Warehouse Code is required");
    if (fromWarehouseCode && toWarehouseCode && fromWarehouseCode.toLowerCase() === toWarehouseCode.toLowerCase()) {
      errors.push("From and To warehouse cannot be the same");
    }
    if (!productSku) errors.push("Product SKU is required");
    if (!Number.isFinite(quantity) || quantity <= 0) errors.push("Quantity must be > 0");

    return {
      rowNumber,
      transferReference,
      fromWarehouseCode,
      toWarehouseCode,
      productSku,
      variantSku,
      quantity: Number.isFinite(quantity) ? quantity : 0,
      notes,
      errors,
      isValid: errors.length === 0,
    };
  });
}

/**
 * Exports real filtered Sales Return records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportSalesReturnsToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — SALES RETURNS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterParts = [];
  if (options.search) filterParts.push(`Search: "${options.search}"`);
  if (options.customer && options.customer !== "ALL") filterParts.push(`Customer: ${options.customer}`);
  if (options.status && options.status !== "ALL") filterParts.push(`Status: ${options.status}`);
  if (options.paymentStatus && options.paymentStatus !== "ALL") {
    filterParts.push(`Payment: ${options.paymentStatus}`);
  }
  if (options.range && options.range !== "ALL") filterParts.push(`Date/Sort: ${options.range}`);
  const filterSummary = filterParts.length > 0 ? `Filters: ${filterParts.join(" | ")}` : "Filters: All Returns";
  const totalRefundSum = rows.reduce((sum, r) => sum + Number(r.refundNum || 0), 0);
  const fmtPkr = (val) =>
    `Rs ${Number(val || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  doc.text(
    `${filterSummary}   •   Total Returns: ${rows.length}   •   Total Refund: ${fmtPkr(totalRefundSum)}   •   Generated: ${generatedAt}`,
    36,
    48
  );

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.returnNumber || "—",
    r.invoiceNumber || "—",
    r.date || "—",
    r.productSummary || r.productname || "—",
    r.customer || "Walk-in Customer",
    String(r.totalQty ?? 0),
    fmtPkr(r.refundNum),
    `${r.paymentstatus || "—"} (${r.refundMethod || "—"})`,
    r.status || "—",
    r.createdByName || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Return Ref",
      "Original Invoice",
      "Return Date",
      "Product / Variant",
      "Customer",
      "Qty",
      "Refund Amount",
      "Payment / Method",
      "Status",
      "Created By",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.2,
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.0,
      cellPadding: 4,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "center" },
      1: { cellWidth: 82 },
      2: { cellWidth: 86 },
      3: { cellWidth: 60, halign: "center" },
      4: { cellWidth: 122 },
      5: { cellWidth: 84 },
      6: { cellWidth: 32, halign: "right" },
      7: { cellWidth: 74, halign: "right" },
      8: { cellWidth: 78, halign: "center" },
      9: { cellWidth: 64, halign: "center" },
      10: { cellWidth: 66 },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Sales Return Ledger Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR-BILAL-Sales-Returns-${dateTag}.pdf`);
}

/**
 * Exports real filtered Sales Return records into a valid .xlsx workbook
 * preserving numeric quantities and PKR amounts with formula-injection protection.
 */
export function exportSalesReturnsToExcel(rows) {
  const data = rows.map((r) => ({
    "Return Reference": escapeSpreadsheetCell(r.returnNumber || ""),
    "Original Invoice": escapeSpreadsheetCell(r.invoiceNumber || ""),
    "Return Date": escapeSpreadsheetCell(r.date || ""),
    "Product / Variant": escapeSpreadsheetCell(r.productSummary || r.productname || ""),
    "Customer": escapeSpreadsheetCell(r.customer || "Walk-in Customer"),
    "Return Quantity": Number(r.totalQty || 0),
    "Return Amount (PKR)": Number(r.refundNum || 0),
    "Refund Amount (PKR)": Number(r.refundNum || 0),
    "Paid Amount (PKR)": Number(r.paidNum || 0),
    "Due Amount (PKR)": Number(r.dueNum || 0),
    "Refund Method": escapeSpreadsheetCell(r.refundMethod || ""),
    "Payment Status": escapeSpreadsheetCell(r.paymentstatus || ""),
    "Return Status": escapeSpreadsheetCell(r.status || ""),
    "Created By": escapeSpreadsheetCell(r.createdByName || "—"),
    "Reason / Notes": escapeSpreadsheetCell(r.reason || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 22 },
    { wch: 14 },
    { wch: 32 },
    { wch: 22 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 20 },
    { wch: 30 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Sales Returns");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR-BILAL-Sales-Returns-${dateTag}.xlsx`);
}

/**
 * Exports real filtered Quotation records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportQuotationsToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — QUOTATIONS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = options.search
    ? `Search: "${options.search}"`
    : "Filters: All Quotations";
  const totalAmountSum = rows.reduce(
    (sum, r) => sum + Number(r.totalAmountNum ?? r.totalAmount ?? 0),
    0
  );
  const fmtPkr = (val) =>
    `Rs ${Number(val || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  doc.text(
    `${filterSummary}   •   Total Quotations: ${rows.length}   •   Total Value: ${fmtPkr(totalAmountSum)}   •   Generated: ${generatedAt}`,
    36,
    48
  );

  const tableRows = rows.map((r, idx) => [
    String(idx + 1),
    r.quotationNumber || "—",
    r.Product_Name || r.productName || "—",
    r.Custmer_Name || r.customerName || "Walk-in Customer",
    r.Date || "—",
    fmtPkr(r.totalAmountNum ?? r.totalAmount),
    r.Status || r.status || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Quotation Number",
      "Product / Summary",
      "Customer",
      "Quotation Date",
      "Total Amount (PKR)",
      "Status",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.2,
    },
    bodyStyles: {
      textColor: [9, 13, 26], // #090D1A Dark Navy
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 110 },
      2: { cellWidth: 220 },
      3: { cellWidth: 145 },
      4: { cellWidth: 85, halign: "center" },
      5: { cellWidth: 110, halign: "right" },
      6: { cellWidth: 70, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Quotation Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Quotations_${dateTag}.pdf`);
}

/**
 * Exports real filtered Quotation records into a valid .xlsx workbook
 * preserving numeric PKR amounts with formula-injection protection.
 */
export function exportQuotationsToExcel(rows) {
  const data = rows.map((r) => ({
    "Quotation Number": escapeSpreadsheetCell(r.quotationNumber || ""),
    "Product / Summary": escapeSpreadsheetCell(r.Product_Name || r.productName || ""),
    "Customer": escapeSpreadsheetCell(r.Custmer_Name || r.customerName || "Walk-in Customer"),
    "Date": escapeSpreadsheetCell(r.Date || ""),
    "Total Amount (PKR)": Number(r.totalAmountNum ?? r.totalAmount ?? 0),
    "Status": escapeSpreadsheetCell(r.Status || r.status || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 20 },
    { wch: 34 },
    { wch: 24 },
    { wch: 16 },
    { wch: 20 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Quotations");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Quotations_${dateTag}.xlsx`);
}

/**
 * Exports real filtered Coupon records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportCouponsToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — PROMOTIONAL COUPONS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const filterSummary = options.search
    ? `Search: "${options.search}"`
    : "Filters: All Coupons";
  doc.text(
    `${filterSummary}   •   Total Coupons: ${rows.length}   •   Generated: ${generatedAt}`,
    36,
    48
  );

  const fmtDiscount = (c) => {
    const val = Number(c.discountValueNum ?? c.value ?? 0);
    if (c.Type === "FIXED" || c.type === "FIXED") {
      return `Rs ${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    return `${val}%`;
  };

  const tableRows = rows.map((c, idx) => [
    String(idx + 1),
    c.Name || c.name || "—",
    c.Code || c.code || "—",
    c.Type || c.type || "—",
    fmtDiscount(c),
    String(c.usedCount ?? 0),
    c.maxUses !== null && c.maxUses !== undefined ? String(c.maxUses) : "Unlimited",
    c.Valid || "No Expiry",
    c.Status || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Coupon Name",
      "Code",
      "Type",
      "Discount",
      "Used",
      "Usage Limit",
      "Valid Until",
      "Status",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.0,
    },
    bodyStyles: {
      textColor: [9, 13, 26], // #090D1A Dark Navy
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 155 },
      2: { cellWidth: 95 },
      3: { cellWidth: 80, halign: "center" },
      4: { cellWidth: 85, halign: "right" },
      5: { cellWidth: 50, halign: "right" },
      6: { cellWidth: 75, halign: "right" },
      7: { cellWidth: 90, halign: "center" },
      8: { cellWidth: 110, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Promotional Coupons Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Coupons_${dateTag}.pdf`);
}

/**
 * Exports real filtered Coupon records into a valid .xlsx workbook
 * preserving numeric discount values and usage counts with formula-injection protection.
 */
export function exportCouponsToExcel(rows) {
  const data = rows.map((c) => ({
    "Coupon Name": escapeSpreadsheetCell(c.Name || c.name || ""),
    "Coupon Code": escapeSpreadsheetCell(c.Code || c.code || ""),
    "Discount Type": escapeSpreadsheetCell(c.Type || c.type || ""),
    "Discount Value": Number(c.discountValueNum ?? c.value ?? 0),
    "Usage Count": Number(c.usedCount ?? 0),
    "Usage Limit": c.maxUses !== null && c.maxUses !== undefined ? Number(c.maxUses) : "Unlimited",
    "Valid Until": escapeSpreadsheetCell(c.Valid || "No Expiry"),
    "Status": escapeSpreadsheetCell(c.Status || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 24 },
    { wch: 16 },
    { wch: 15 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 22 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Coupons");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Coupons_${dateTag}.xlsx`);
}

/**
 * Exports real Gift Card records into a clean, multi-page M. BILAL branded PDF.
 */
export function exportGiftCardsToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66); // #0E1B42 Navy Blue
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("M. BILAL — GIFT CARDS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const generatedAt = new Date().toLocaleString("en-PK");
  const totalIssued = rows.reduce((sum, g) => sum + Number(g.initialBalanceNum ?? 0), 0);
  const totalRemaining = rows.reduce((sum, g) => sum + Number(g.currentBalanceNum ?? 0), 0);
  const fmtPkr = (val) =>
    `Rs ${Number(val || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const filterLabel = options.search ? `Search: "${options.search}"` : "All Gift Cards";

  doc.text(
    `${filterLabel}   •   Total Cards: ${rows.length}   •   Issued: ${fmtPkr(totalIssued)}   •   Remaining: ${fmtPkr(totalRemaining)}   •   Generated: ${generatedAt}`,
    36,
    48
  );

  const tableRows = rows.map((g, idx) => [
    String(idx + 1),
    g.GiftCard || "—",
    g.Customer || "Walk-in Customer",
    g.IssuedDate || "—",
    g.ExpiryDate || "No Expiry",
    fmtPkr(g.initialBalanceNum),
    fmtPkr(g.currentBalanceNum),
    g.Status || "—",
  ]);

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Gift Card Reference",
      "Customer",
      "Issued Date",
      "Expiry Date",
      "Original Amount",
      "Remaining Balance",
      "Status",
    ]],
    body: tableRows,
    theme: "grid",
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.2,
    },
    bodyStyles: {
      textColor: [9, 13, 26], // #090D1A Dark Navy
      fontSize: 8.8,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 115 },
      2: { cellWidth: 165 },
      3: { cellWidth: 85, halign: "center" },
      4: { cellWidth: 85, halign: "center" },
      5: { cellWidth: 105, halign: "right" },
      6: { cellWidth: 110, halign: "right" },
      7: { cellWidth: 77, halign: "center" },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Gift Cards Ledger Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Gift_Cards_${dateTag}.pdf`);
}

/**
 * Exports real Gift Card records into a valid .xlsx workbook
 * preserving numeric PKR amounts with formula-injection protection.
 */
export function exportGiftCardsToExcel(rows) {
  const data = rows.map((g) => ({
    "Gift Card Reference": escapeSpreadsheetCell(g.GiftCard || ""),
    "Customer": escapeSpreadsheetCell(g.Customer || "Walk-in Customer"),
    "Issued Date": escapeSpreadsheetCell(g.IssuedDate || ""),
    "Expiry Date": escapeSpreadsheetCell(g.ExpiryDate || "No Expiry"),
    "Original Amount (PKR)": Number(g.initialBalanceNum ?? 0),
    "Remaining Balance (PKR)": Number(g.currentBalanceNum ?? 0),
    "Status": escapeSpreadsheetCell(g.Status || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 26 },
    { wch: 16 },
    { wch: 16 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Gift Cards");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Gift_Cards_${dateTag}.xlsx`);
}

// ─── DISCOUNT PLANS ──────────────────────────────────────────────────────────

export function exportDiscountPlansToPdf(rows, options = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — DISCOUNT PLANS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Plans: ${rows.length}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Plan Name", "Customer Group", "Status", "Created Date"]],
    body: rows.map((r, idx) => [
      String(idx + 1),
      String(r.PlanName ?? r.name ?? ""),
      String(r.Customers ?? r.targetCustomers ?? "ALL"),
      String(r.Status ?? (r.isActive ? "Active" : "Inactive")),
      r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-PK") : "—",
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26], // #090D1A Dark Navy
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 36, halign: "center" },
      1: { cellWidth: 260 },
      2: { cellWidth: 160 },
      3: { cellWidth: 110, halign: "center" },
      4: { cellWidth: 140, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Discount Plans Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Discount_Plans_${dateTag}.pdf`);
}

export function exportDiscountPlansToExcel(rows) {
  const data = rows.map((r) => ({
    "Plan Name": escapeSpreadsheetCell(r.PlanName ?? r.name ?? ""),
    "Customer Group": escapeSpreadsheetCell(r.Customers ?? r.targetCustomers ?? "ALL"),
    Status: escapeSpreadsheetCell(r.Status ?? (r.isActive ? "Active" : "Inactive")),
    "Created Date": escapeSpreadsheetCell(
      r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-PK") : ""
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 32 },
    { wch: 22 },
    { wch: 14 },
    { wch: 18 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Discount Plans");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Discount_Plans_${dateTag}.xlsx`);
}

// ─── DISCOUNTS ───────────────────────────────────────────────────────────────

export function exportDiscountsToPdf(rows) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — DISCOUNTS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Discounts: ${rows.length}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Discount Name", "Type", "Value", "Discount Plan", "Validity", "Status"]],
    body: rows.map((d, idx) => {
      const formattedVal =
        d.type === "PERCENTAGE"
          ? `${Number(d.rawValue ?? 0)}%`
          : `Rs ${Number(d.rawValue ?? 0).toLocaleString("en-PK", {
              minimumFractionDigits: 0,
              maximumFractionDigits: 2,
            })}`;
      return [
        String(idx + 1),
        String(d.Name ?? d.name ?? ""),
        d.type === "FIXED" ? "Fixed (PKR)" : "Percentage (%)",
        formattedVal,
        String(d.DiscountPlan ?? d.plan?.name ?? "General"),
        String(d.Validity ?? "No Expiry"),
        String(d.Status ?? "Active"),
      ];
    }),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 32, halign: "center" },
      1: { cellWidth: 185 },
      2: { cellWidth: 105 },
      3: { cellWidth: 100, halign: "right" },
      4: { cellWidth: 145 },
      5: { cellWidth: 105, halign: "center" },
      6: { cellWidth: 90, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Discounts Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Discounts_${dateTag}.pdf`);
}

export function exportDiscountsToExcel(rows) {
  const data = rows.map((d) => ({
    "Discount Name": escapeSpreadsheetCell(d.Name ?? d.name ?? ""),
    "Discount Type": escapeSpreadsheetCell(d.type === "FIXED" ? "Fixed (PKR)" : "Percentage (%)"),
    "Discount Value": Number(d.rawValue ?? d.value ?? 0),
    "Discount Plan": escapeSpreadsheetCell(d.DiscountPlan ?? d.plan?.name ?? "General"),
    "Valid From": escapeSpreadsheetCell(d.ValidFrom || "—"),
    "Valid Until": escapeSpreadsheetCell(d.Validity || "No Expiry"),
    "Status": escapeSpreadsheetCell(d.Status || "Active"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 22 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Discounts");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Discounts_${dateTag}.xlsx`);
}

// ─── PURCHASES ───────────────────────────────────────────────────────────────

export function exportPurchasesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — PURCHASES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.paymentStatus && filters.paymentStatus !== "ALL") {
    filterParts.push(`Payment: ${filters.paymentStatus}`);
  }
  if (filters.search) {
    filterParts.push(`Search: "${filters.search}"`);
  }
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Purchases: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Reference",
      "Supplier",
      "Date",
      "Status",
      "Grand Total (PKR)",
      "Paid (PKR)",
      "Due (PKR)",
      "Payment Status",
    ]],
    body: rows.map((p, idx) => [
      String(idx + 1),
      String(p.reference || p.purchaseNumber || ""),
      String(p.supplierName || ""),
      String(p.date || (p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-PK") : "")),
      String(p.statusLabel || p.status || ""),
      `Rs ${Number(p.totalAmountNum ?? p.totalAmount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      `Rs ${Number(p.paidAmountNum ?? p.paidAmount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      `Rs ${Number(p.dueAmountNum ?? p.dueAmount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      String(p.paymentStatusLabel || p.paymentStatus || ""),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.5,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 26, halign: "center" },
      1: { cellWidth: 95 },
      2: { cellWidth: 135 },
      3: { cellWidth: 75, halign: "center" },
      4: { cellWidth: 75, halign: "center" },
      5: { cellWidth: 98, halign: "right" },
      6: { cellWidth: 92, halign: "right" },
      7: { cellWidth: 92, halign: "right" },
      8: { cellWidth: 82, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Purchases Ledger Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Purchases_${dateTag}.pdf`);
}

export function exportPurchasesToExcel(rows) {
  const data = rows.map((p) => ({
    "Reference": escapeSpreadsheetCell(p.reference || p.purchaseNumber || ""),
    "Supplier": escapeSpreadsheetCell(p.supplierName || ""),
    "Warehouse": escapeSpreadsheetCell(p.warehouseName || ""),
    "Date": escapeSpreadsheetCell(
      p.date || (p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-PK") : "")
    ),
    "Purchase Status": escapeSpreadsheetCell(p.statusLabel || p.status || ""),
    "Grand Total (PKR)": Number(p.totalAmountNum ?? p.totalAmount ?? 0),
    "Paid Amount (PKR)": Number(p.paidAmountNum ?? p.paidAmount ?? 0),
    "Due Amount (PKR)": Number(p.dueAmountNum ?? p.dueAmount ?? 0),
    "Payment Status": escapeSpreadsheetCell(p.paymentStatusLabel || p.paymentStatus || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 24 },
    { wch: 20 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Purchases");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Purchases_${dateTag}.xlsx`);
}

// ─── PURCHASE ORDERS REPORT ──────────────────────────────────────────────────

export function exportPurchaseOrdersToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — PURCHASE ORDERS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.dateLabel) filterParts.push(`Range: ${filters.dateLabel}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Lines: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "PO Ref",
      "Product",
      "SKU / Variant",
      "Supplier",
      "Warehouse",
      "Amount (PKR)",
      "Ordered",
      "Received",
      "In-Stock",
      "Date",
      "Status",
    ]],
    body: rows.map((r, idx) => [
      String(idx + 1),
      String(r.purchaseNumber || ""),
      String(r.productName || ""),
      String(
        [r.variantSku || r.productSku, r.size, r.color].filter(Boolean).join(" / ") || "—"
      ),
      String(r.supplierName || ""),
      String(r.warehouseName || ""),
      `Rs ${Number(r.productAmountNum ?? r.productAmount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      String(r.orderedQty ?? 0),
      String(r.receivedQty ?? 0),
      String(r.instockQty ?? 0),
      r.orderDate ? new Date(r.orderDate).toLocaleDateString("en-PK") : "",
      String(r.status || ""),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8,
      cellPadding: 4,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "center" },
      1: { cellWidth: 68 },
      2: { cellWidth: 110 },
      3: { cellWidth: 85 },
      4: { cellWidth: 85 },
      5: { cellWidth: 72 },
      6: { cellWidth: 78, halign: "right" },
      7: { cellWidth: 46, halign: "right" },
      8: { cellWidth: 48, halign: "right" },
      9: { cellWidth: 48, halign: "right" },
      10: { cellWidth: 56, halign: "center" },
      11: { cellWidth: 52, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Purchase Orders Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Purchase_Orders_${dateTag}.pdf`);
}

export function exportPurchaseOrdersToExcel(rows) {
  const data = rows.map((r) => ({
    "PO Reference": escapeSpreadsheetCell(r.purchaseNumber || ""),
    "Product Name": escapeSpreadsheetCell(r.productName || ""),
    "SKU / Variant": escapeSpreadsheetCell(
      [r.variantSku || r.productSku, r.size, r.color].filter(Boolean).join(" / ") || "—"
    ),
    "Supplier": escapeSpreadsheetCell(r.supplierName || ""),
    "Warehouse": escapeSpreadsheetCell(r.warehouseName || ""),
    "Product Amount (PKR)": Number(r.productAmountNum ?? r.productAmount ?? 0),
    "Ordered QTY": Number(r.orderedQty ?? 0),
    "Received QTY": Number(r.receivedQty ?? 0),
    "In-Stock QTY": Number(r.instockQty ?? 0),
    "Order Date": escapeSpreadsheetCell(
      r.orderDate ? new Date(r.orderDate).toLocaleDateString("en-PK") : ""
    ),
    "Status": escapeSpreadsheetCell(r.status || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 16 },
    { wch: 26 },
    { wch: 22 },
    { wch: 20 },
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Purchase Orders");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Purchase_Orders_${dateTag}.xlsx`);
}

// ─── PURCHASE RETURNS ────────────────────────────────────────────────────────

export function exportPurchaseReturnsToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — PURCHASE RETURNS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  if (filters.dateLabel) filterParts.push(`Range: ${filters.dateLabel}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Returns: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Return Ref",
      "Purchase Ref",
      "Date",
      "Supplier",
      "Product / Variant",
      "Qty",
      "Total (PKR)",
      "Credited (PKR)",
      "Status",
      "Payment",
    ]],
    body: rows.map((r, idx) => [
      String(idx + 1),
      String(r.reference || r.returnNumber || ""),
      String(r.purchaseNumber || "—"),
      String(r.date || (r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-PK") : "")),
      String(r.supplier || r.supplierName || ""),
      String(r.productSummary || "—"),
      String(r.totalQty ?? 0),
      `Rs ${Number(r.refundAmountNum ?? r.refundAmount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      `Rs ${Number(r.creditedAmountNum ?? (r.status === "CANCELLED" ? 0 : r.refundAmountNum ?? 0)).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      String(r.status || ""),
      String(r.paymentStatus || "Credited"),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8,
      cellPadding: 4,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 22, halign: "center" },
      1: { cellWidth: 72 },
      2: { cellWidth: 72 },
      3: { cellWidth: 58, halign: "center" },
      4: { cellWidth: 92 },
      5: { cellWidth: 130 },
      6: { cellWidth: 38, halign: "right" },
      7: { cellWidth: 78, halign: "right" },
      8: { cellWidth: 78, halign: "right" },
      9: { cellWidth: 66, halign: "center" },
      10: { cellWidth: 64, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Purchase Returns Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Purchase_Returns_${dateTag}.pdf`);
}

export function exportPurchaseReturnsToExcel(rows) {
  const data = rows.map((r) => ({
    "Return Reference": escapeSpreadsheetCell(r.reference || r.returnNumber || ""),
    "Original Purchase": escapeSpreadsheetCell(r.purchaseNumber || "—"),
    "Return Date": escapeSpreadsheetCell(
      r.date || (r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-PK") : "")
    ),
    "Supplier": escapeSpreadsheetCell(r.supplier || r.supplierName || ""),
    "Warehouse": escapeSpreadsheetCell(r.warehouseName || ""),
    "Product / Variant": escapeSpreadsheetCell(r.productSummary || "—"),
    "Returned Quantity": Number(r.totalQty ?? 0),
    "Total Return Amount (PKR)": Number(r.refundAmountNum ?? r.refundAmount ?? 0),
    "Credited / Adjusted (PKR)": Number(
      r.creditedAmountNum ?? (r.status === "CANCELLED" ? 0 : r.refundAmountNum ?? 0)
    ),
    "Return Status": escapeSpreadsheetCell(r.status || ""),
    "Payment Status": escapeSpreadsheetCell(r.paymentStatus || "Credited"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 22 },
    { wch: 18 },
    { wch: 30 },
    { wch: 16 },
    { wch: 22 },
    { wch: 22 },
    { wch: 14 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Purchase Returns");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Purchase_Returns_${dateTag}.xlsx`);
}

// ─── EXPENSES ────────────────────────────────────────────────────────────────

export function exportExpensesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — EXPENSES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.fromDate && filters.toDate) {
    filterParts.push(`Date Range: ${filters.fromDate} to ${filters.toDate}`);
  } else if (filters.fromDate) {
    filterParts.push(`From: ${filters.fromDate}`);
  } else if (filters.toDate) {
    filterParts.push(`Up to: ${filters.toDate}`);
  }
  if (filters.categoryName && filters.categoryName !== "ALL") {
    filterParts.push(`Category: ${filters.categoryName}`);
  }
  if (filters.status && filters.status !== "ALL") {
    filterParts.push(`Status: ${filters.status}`);
  }
  if (filters.search) {
    filterParts.push(`Search: "${filters.search}"`);
  }
  const grandTotal = rows.reduce((sum, e) => sum + Number(e.totalAmountNum ?? e.amountNum ?? 0), 0);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Expenses: ${rows.length}   |   Filtered Total: Rs ${grandTotal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [[
      "#",
      "Reference",
      "Category Name",
      "Description / Notes",
      "Date",
      "Payment Method",
      "Amount (PKR)",
      "Status",
    ]],
    body: rows.map((e, idx) => [
      String(idx + 1),
      String(e.reference || e.expenseNumber || ""),
      String(e.categoryName || ""),
      String(e.description || e.notes || "—"),
      String(e.date || (e.rawDate ? new Date(e.rawDate).toLocaleDateString("en-PK") : "")),
      String(e.paymentMethod || "CASH"),
      `Rs ${Number(e.totalAmountNum ?? e.amountNum ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
      String(e.status || "Recorded"),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 8.5,
      cellPadding: 5,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 26, halign: "center" },
      1: { cellWidth: 95 },
      2: { cellWidth: 120 },
      3: { cellWidth: 205 },
      4: { cellWidth: 75, halign: "center" },
      5: { cellWidth: 90, halign: "center" },
      6: { cellWidth: 95, halign: "right" },
      7: { cellWidth: 64, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Expenses Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Expenses_${dateTag}.pdf`);
}

export function exportExpensesToExcel(rows, filters = {}) {
  const data = rows.map((e) => ({
    "Expense Reference": escapeSpreadsheetCell(e.reference || e.expenseNumber || ""),
    "Category Name": escapeSpreadsheetCell(e.categoryName || ""),
    "Description": escapeSpreadsheetCell(e.description || e.notes || "—"),
    "Expense Date": escapeSpreadsheetCell(
      e.date || (e.rawDate ? new Date(e.rawDate).toLocaleDateString("en-PK") : "")
    ),
    "Payment Method": escapeSpreadsheetCell(e.paymentMethod || "CASH"),
    "Amount (PKR)": Number(e.amountNum ?? 0),
    "Tax (PKR)": Number(e.taxAmountNum ?? 0),
    "Total Amount (PKR)": Number(e.totalAmountNum ?? e.amountNum ?? 0),
    "Status": escapeSpreadsheetCell(e.status || "Recorded"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 22 },
    { wch: 32 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Expenses");

  const rangeTag =
    filters.fromDate || filters.toDate
      ? `${filters.fromDate || "start"}_to_${filters.toDate || "end"}`
      : new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Expenses_${rangeTag}.xlsx`);
}

// ─── ACCOUNT STATEMENT ───────────────────────────────────────────────────────

export function exportAccountStatementToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(14, 27, 66);
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — ACCOUNT STATEMENT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const rangeLabel =
    filters.fromDate && filters.toDate
      ? `Date Range: ${filters.fromDate} to ${filters.toDate}`
      : filters.fromDate
        ? `From: ${filters.fromDate}`
        : filters.toDate
          ? `Up to: ${filters.toDate}`
          : "All Dates";

  const totalCredits = rows
    .filter((r) => r.Transaction_Type === "CREDIT")
    .reduce((sum, r) => sum + Number(r.amountNum ?? 0), 0);
  const totalDebits = rows
    .filter((r) => r.Transaction_Type === "DEBIT")
    .reduce((sum, r) => sum + Number(r.amountNum ?? 0), 0);

  const filterParts = [rangeLabel];
  if (filters.category && filters.category !== "ALL") filterParts.push(`Category: ${filters.category}`);
  if (filters.paymentStatus && filters.paymentStatus !== "ALL") filterParts.push(`Payment: ${filters.paymentStatus}`);
  if (filters.type && filters.type !== "ALL") filterParts.push(`Type: ${filters.type}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);

  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   ${filterParts.join(" | ")}   |   Entries: ${rows.length}   |   Credits: Rs ${totalCredits.toLocaleString("en-PK", { minimumFractionDigits: 2 })}   |   Debits: Rs ${totalDebits.toLocaleString("en-PK", { minimumFractionDigits: 2 })}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Reference Number", "Date", "Category", "Description", "Amount (PKR)", "Type"]],
    body: rows.map((r, i) => [
      i + 1,
      r.Reference_Number || "—",
      r.Date || "—",
      r.Category || "—",
      r.Description || "—",
      r.Amount || `Rs ${Number(r.amountNum || 0).toFixed(2)}`,
      r.Transaction_Type || "—",
    ]),
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [16, 30, 64], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [244, 247, 252] },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 120 },
      2: { cellWidth: 85, halign: "center" },
      3: { cellWidth: 115 },
      4: { cellWidth: 245 },
      5: { cellWidth: 105, halign: "right" },
      6: { cellWidth: 72, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Account Statement (Powered by Blank Slate Technology Pvt. Ltd.)", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const rangeTag =
    filters.fromDate || filters.toDate
      ? `${filters.fromDate || "start"}_to_${filters.toDate || "end"}`
      : new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Account_Statement_${rangeTag}.pdf`);
}

export function exportAccountStatementToExcel(rows, filters = {}) {
  const data = rows.map((r) => ({
    "Reference Number": escapeSpreadsheetCell(r.Reference_Number || ""),
    "Date": escapeSpreadsheetCell(r.Date || ""),
    "Category": escapeSpreadsheetCell(r.Category || ""),
    "Description": escapeSpreadsheetCell(r.Description || ""),
    "Amount (PKR)": Number(r.amountNum ?? 0),
    "Type": escapeSpreadsheetCell(r.Transaction_Type || ""),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 22 },
    { wch: 14 },
    { wch: 20 },
    { wch: 36 },
    { wch: 16 },
    { wch: 14 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Account Statement");

  const rangeTag =
    filters.fromDate || filters.toDate
      ? `${filters.fromDate || "start"}_to_${filters.toDate || "end"}`
      : new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Account_Statement_${rangeTag}.xlsx`);
}

// ─── EXPENSE CATEGORIES ──────────────────────────────────────────────────────

export function exportExpenseCategoriesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — EXPENSE CATEGORIES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  if (filters.dateLabel) filterParts.push(`Range: ${filters.dateLabel}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Categories: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Category Name", "Code", "Description", "Linked Expenses", "Status", "Created Date"]],
    body: rows.map((c, idx) => [
      String(idx + 1),
      String(c.categoryName || c.name || ""),
      String(c.code || "—"),
      String(c.description || "—"),
      String(c.expenseCount ?? 0),
      String(c.status || "Active"),
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : "—",
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 155 },
      2: { cellWidth: 95 },
      3: { cellWidth: 230 },
      4: { cellWidth: 90, halign: "right" },
      5: { cellWidth: 75, halign: "center" },
      6: { cellWidth: 95, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Expense Categories Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Expense_Categories_${dateTag}.pdf`);
}

export function exportExpenseCategoriesToExcel(rows) {
  const data = rows.map((c) => ({
    "Category Name": escapeSpreadsheetCell(c.categoryName || c.name || ""),
    "Code": escapeSpreadsheetCell(c.code || ""),
    "Description": escapeSpreadsheetCell(c.description || "—"),
    "Linked Expenses": Number(c.expenseCount ?? 0),
    "Status": escapeSpreadsheetCell(c.status || "Active"),
    "Created Date": escapeSpreadsheetCell(
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : ""
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 26 },
    { wch: 16 },
    { wch: 36 },
    { wch: 16 },
    { wch: 12 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Expense Categories");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Expense_Categories_${dateTag}.xlsx`);
}

// ─── INCOME ──────────────────────────────────────────────────────────────────

export function exportIncomesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — INCOME REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterSuffix = filters.search ? `   |   Search: "${filters.search}"` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Records: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Date", "Reference", "Category", "Notes / Description", "Payment Method", "Amount (PKR)"]],
    body: rows.map((i, idx) => [
      String(idx + 1),
      String(i.Date || (i.rawDate ? new Date(i.rawDate).toLocaleDateString("en-PK") : "")),
      String(i.Reference || i.incomeNumber || ""),
      String(i.Category || i.categoryName || "—"),
      String(i.Notes || i.notes || "—"),
      String(i.Method || i.paymentMethod || "CASH"),
      `Rs ${Number(i.amountNum ?? i.amount ?? 0).toLocaleString("en-PK", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 85, halign: "center" },
      2: { cellWidth: 105 },
      3: { cellWidth: 120 },
      4: { cellWidth: 230 },
      5: { cellWidth: 95, halign: "center" },
      6: { cellWidth: 105, halign: "right" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Income Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Income_${dateTag}.pdf`);
}

export function exportIncomesToExcel(rows) {
  const data = rows.map((i) => ({
    "Income Date": escapeSpreadsheetCell(
      i.Date || (i.rawDate ? new Date(i.rawDate).toLocaleDateString("en-PK") : "")
    ),
    "Income Reference": escapeSpreadsheetCell(i.Reference || i.incomeNumber || ""),
    "Income Category": escapeSpreadsheetCell(i.Category || i.categoryName || "—"),
    "Notes": escapeSpreadsheetCell(i.Notes || i.notes || "—"),
    "Payment Method": escapeSpreadsheetCell(i.Method || i.paymentMethod || "CASH"),
    "External Reference": escapeSpreadsheetCell(i.referenceNumber || "—"),
    "Amount (PKR)": Number(i.amountNum ?? i.amount ?? 0),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 14 },
    { wch: 18 },
    { wch: 22 },
    { wch: 32 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Income");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Income_${dateTag}.xlsx`);
}


// ─── INCOME CATEGORIES ───────────────────────────────────────────────────────

export function exportIncomeCategoriesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — INCOME CATEGORIES REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Categories: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Category Name", "Code", "Description", "Linked Incomes", "Added Date"]],
    body: rows.map((c, idx) => [
      String(idx + 1),
      String(c.name || ""),
      String(c.code || "—"),
      String(c.description || "—"),
      String(c.incomeCount ?? 0),
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : "—",
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 165 },
      2: { cellWidth: 100 },
      3: { cellWidth: 240 },
      4: { cellWidth: 90, halign: "right" },
      5: { cellWidth: 100, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Income Categories Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Income_Categories_${dateTag}.pdf`);
}

export function exportIncomeCategoriesToExcel(rows) {
  const data = rows.map((c) => ({
    "Category Name": escapeSpreadsheetCell(c.name || ""),
    "Code": escapeSpreadsheetCell(c.code || "—"),
    "Description": escapeSpreadsheetCell(c.description || "—"),
    "Linked Incomes": Number(c.incomeCount ?? 0),
    "Added Date": escapeSpreadsheetCell(
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : ""
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 26 },
    { wch: 16 },
    { wch: 36 },
    { wch: 16 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Income Categories");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Income_Categories_${dateTag}.xlsx`);
}


// ─── CUSTOMERS ───────────────────────────────────────────────────────────────

const CUSTOMER_TYPE_EXPORT_LABELS = {
  SUPER_WHOLESALE: "Super Wholesale",
  WHOLESALE: "Wholesale",
  WALK_IN: "Walk-in Customer",
};

function formatCustomerTypeExport(val) {
  return CUSTOMER_TYPE_EXPORT_LABELS[val] || "Not Assigned";
}

export function exportCustomersToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — CUSTOMERS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  if (filters.customerType && filters.customerType !== "ALL") {
    filterParts.push(`Type: ${formatCustomerTypeExport(filters.customerType)}`);
  }
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Customers: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Code", "Customer Name", "Customer Type", "Email", "Phone", "Country", "Status", "Created Date"]],
    body: rows.map((c, idx) => [
      String(idx + 1),
      String(c.Code || "—"),
      String(c.CustomerName || c.name || ""),
      formatCustomerTypeExport(c.customerType),
      String(c.Email || c.email || "—"),
      String(c.Phone || c.phone || "—"),
      String(c.Country || c.country || "Pakistan"),
      String(c.status || "Active"),
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : "—",
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 26, halign: "center" },
      1: { cellWidth: 58 },
      2: { cellWidth: 130 },
      3: { cellWidth: 100 },
      4: { cellWidth: 145 },
      5: { cellWidth: 95 },
      6: { cellWidth: 68 },
      7: { cellWidth: 62, halign: "center" },
      8: { cellWidth: 86, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Customers Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Customers_${dateTag}.pdf`);
}

export function exportCustomersToExcel(rows) {
  const data = rows.map((c) => ({
    "Customer Code": escapeSpreadsheetCell(c.Code || "—"),
    "Customer Name": escapeSpreadsheetCell(c.CustomerName || c.name || ""),
    "Customer Type": escapeSpreadsheetCell(formatCustomerTypeExport(c.customerType)),
    "Email": escapeSpreadsheetCell(c.Email || c.email || "—"),
    "Phone": escapeSpreadsheetCell(c.Phone || c.phone || "—"),
    "Country": escapeSpreadsheetCell(c.Country || c.country || "Pakistan"),
    "Status": escapeSpreadsheetCell(c.status || "Active"),
    "Total Orders": Number(c.totalOrders ?? 0),
    "Created Date": escapeSpreadsheetCell(
      c.createdAt ? new Date(c.createdAt).toLocaleDateString("en-PK") : ""
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 14 },
    { wch: 24 },
    { wch: 20 },
    { wch: 28 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 16 },
  ];

  // Force Customer Code and Phone columns to string type to preserve leading zeros
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [0, 4]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Customers");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Customers_${dateTag}.xlsx`);
}


// ─── BILLERS ─────────────────────────────────────────────────────────────────

export function exportBillersToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — BILLERS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Billers: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Code", "Biller Name", "Company Name", "Email", "Phone", "Country", "Status"]],
    body: rows.map((b, idx) => [
      String(idx + 1),
      String(b.code || "—"),
      String(b.biller || b.name || ""),
      String(b.company || b.companyName || "—"),
      String(b.email || "—"),
      String(b.phone || "—"),
      String(b.country || "Pakistan"),
      String(b.status || (b.isActive ? "Active" : "Inactive")),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 70 },
      2: { cellWidth: 135 },
      3: { cellWidth: 135 },
      4: { cellWidth: 155 },
      5: { cellWidth: 100 },
      6: { cellWidth: 80 },
      7: { cellWidth: 67, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Billers Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Billers_${dateTag}.pdf`);
}

export function exportBillersToExcel(rows) {
  const data = rows.map((b) => ({
    "Biller Code": escapeSpreadsheetCell(b.code || "—"),
    "Biller Name": escapeSpreadsheetCell(b.biller || b.name || ""),
    "Company Name": escapeSpreadsheetCell(b.company || b.companyName || "—"),
    "Email": escapeSpreadsheetCell(b.email || "—"),
    "Phone": escapeSpreadsheetCell(b.phone || "—"),
    "Country": escapeSpreadsheetCell(b.country || "Pakistan"),
    "Status": escapeSpreadsheetCell(b.status || (b.isActive ? "Active" : "Inactive")),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
    { wch: 28 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
  ];

  // Force Biller Code and Phone columns to text to preserve leading zeros
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [0, 4]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Billers");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Billers_${dateTag}.xlsx`);
}

// ─── SUPPLIERS ───────────────────────────────────────────────────────────────

export function exportSuppliersToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — SUPPLIERS REPORT", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterParts = [];
  if (filters.status && filters.status !== "ALL") filterParts.push(`Status: ${filters.status}`);
  if (filters.search) filterParts.push(`Search: "${filters.search}"`);
  const filterSuffix = filterParts.length ? `   |   ${filterParts.join(" | ")}` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Suppliers: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Code", "Supplier Name", "Email", "Phone", "Country", "Status", "Created Date"]],
    body: rows.map((s, idx) => [
      String(idx + 1),
      String(s.code || "—"),
      String(s.supplierName || s.name || ""),
      String(s.email || "—"),
      String(s.phone || "—"),
      String(s.country || "Pakistan"),
      String(s.status || (s.isActive === false ? "Inactive" : "Active")),
      s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK") : "—",
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 72 },
      2: { cellWidth: 165 },
      3: { cellWidth: 165 },
      4: { cellWidth: 105 },
      5: { cellWidth: 78 },
      6: { cellWidth: 68, halign: "center" },
      7: { cellWidth: 89, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Suppliers Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Suppliers_${dateTag}.pdf`);
}

export function exportSuppliersToExcel(rows) {
  const data = rows.map((s) => ({
    "Supplier Code": escapeSpreadsheetCell(s.code || "—"),
    "Supplier Name": escapeSpreadsheetCell(s.supplierName || s.name || ""),
    "Email": escapeSpreadsheetCell(s.email || "—"),
    "Phone": escapeSpreadsheetCell(s.phone || "—"),
    "Country": escapeSpreadsheetCell(s.country || "Pakistan"),
    "Status": escapeSpreadsheetCell(s.status || (s.isActive === false ? "Inactive" : "Active")),
    "Created Date": escapeSpreadsheetCell(
      s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK") : "—"
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 15 },
    { wch: 26 },
    { wch: 28 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 16 },
  ];

  // Force Supplier Code and Phone columns to text to preserve leading zeros
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [0, 3]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Suppliers");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Suppliers_${dateTag}.xlsx`);
}

// ─── STORES ──────────────────────────────────────────────────────────────────

export function exportStoresToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Stores Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterSuffix = filters.search ? `   |   Search: "${filters.search}"` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Stores: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  const fmtStoreStock = (s) => {
    if (s.stockDisplay) return String(s.stockDisplay);
    const num = Number(s.totalStock ?? 0);
    const safe = Number.isFinite(num) ? num : 0;
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(safe)} Pcs`;
  };
  const fmtStoreStatus = (s) => s.status || (s.isActive === false ? "Inactive" : "Active");

  autoTable(doc, {
    startY: 78,
    head: [["#", "Store Name", "Store Code", "Phone Number", "Address", "Stock", "Status"]],
    body: rows.map((s, idx) => [
      String(idx + 1),
      String(s.name || ""),
      String(s.code || "—"),
      String(s.phone || "—"),
      String(s.address || "—"),
      fmtStoreStock(s),
      fmtStoreStatus(s),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 30, halign: "center" },
      1: { cellWidth: 160 },
      2: { cellWidth: 90 },
      3: { cellWidth: 110 },
      4: { cellWidth: 230 },
      5: { cellWidth: 80, halign: "right" },
      6: { cellWidth: 70, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Stores Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Stores_${dateTag}.pdf`);
}

export function exportStoresToExcel(rows) {
  const fmtStoreStock = (s) => {
    if (s.stockDisplay) return String(s.stockDisplay);
    const num = Number(s.totalStock ?? 0);
    const safe = Number.isFinite(num) ? num : 0;
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(safe)} Pcs`;
  };
  const data = rows.map((s) => ({
    "Store Name": escapeSpreadsheetCell(s.name || ""),
    "Code": escapeSpreadsheetCell(s.code || "—"),
    "Phone": escapeSpreadsheetCell(s.phone || "—"),
    "Address": escapeSpreadsheetCell(s.address || "—"),
    "Stock": escapeSpreadsheetCell(fmtStoreStock(s)),
    "Status": escapeSpreadsheetCell(s.status || (s.isActive === false ? "Inactive" : "Active")),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 16 },
    { wch: 18 },
    { wch: 36 },
    { wch: 16 },
    { wch: 12 },
  ];

  // Force Store Code and Phone columns to text to preserve numeric codes & leading zeros
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [1, 2]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Stores");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Stores_${dateTag}.xlsx`);
}

// ─── WAREHOUSES ──────────────────────────────────────────────────────────────

export function exportWarehousesToPdf(rows, filters = {}) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Warehouses Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  const filterSuffix = filters.search ? `   |   Search: "${filters.search}"` : "";
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Warehouses: ${rows.length}${filterSuffix}`,
    36,
    48
  );

  const fmtWhStock = (w) => {
    if (w.stockDisplay) return String(w.stockDisplay);
    const num = Number(w.totalStock ?? 0);
    const safe = Number.isFinite(num) ? num : 0;
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(safe)} Pcs`;
  };
  const fmtWhStatus = (w) => w.status || (w.isActive === false ? "Inactive" : "Active");

  autoTable(doc, {
    startY: 78,
    head: [["#", "Warehouse Name", "Warehouse Code", "Phone Number", "Address", "Stock", "Status", "Created On"]],
    body: rows.map((w, idx) => [
      String(idx + 1),
      String(w.warehouse || w.name || ""),
      String(w.code || "—"),
      String(w.phone || "—"),
      String(w.address || "—"),
      fmtWhStock(w),
      fmtWhStatus(w),
      String(w.createdon || (w.createdAt ? new Date(w.createdAt).toLocaleDateString("en-PK") : "—")),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 145 },
      2: { cellWidth: 85 },
      3: { cellWidth: 100 },
      4: { cellWidth: 192 },
      5: { cellWidth: 75, halign: "right" },
      6: { cellWidth: 65, halign: "center" },
      7: { cellWidth: 80, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Warehouses Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Warehouses_${dateTag}.pdf`);
}

export function exportWarehousesToExcel(rows) {
  const fmtWhStock = (w) => {
    if (w.stockDisplay) return String(w.stockDisplay);
    const num = Number(w.totalStock ?? 0);
    const safe = Number.isFinite(num) ? num : 0;
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(safe)} Pcs`;
  };
  const data = rows.map((w) => ({
    "Warehouse Name": escapeSpreadsheetCell(w.warehouse || w.name || ""),
    "Code": escapeSpreadsheetCell(w.code || "—"),
    "Phone": escapeSpreadsheetCell(w.phone || "—"),
    "Address": escapeSpreadsheetCell(w.address || "—"),
    "Stock": escapeSpreadsheetCell(fmtWhStock(w)),
    "Status": escapeSpreadsheetCell(w.status || (w.isActive === false ? "Inactive" : "Active")),
    "Created On": escapeSpreadsheetCell(
      w.createdon || (w.createdAt ? new Date(w.createdAt).toLocaleDateString("en-PK") : "—")
    ),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 16 },
    { wch: 18 },
    { wch: 36 },
    { wch: 16 },
    { wch: 12 },
    { wch: 16 },
  ];

  // Force Warehouse Code and Phone columns to text to preserve numeric codes & leading zeros
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [1, 2]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Warehouses");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Warehouses_${dateTag}.xlsx`);
}

// ─── EMPLOYEES ───────────────────────────────────────────────────────────────

export function exportEmployeesToPdf(rows, options = {}) {
  const includeSalary = options.includeSalary !== false;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Employees Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Employees: ${rows.length}`,
    36,
    48
  );

  const head = includeSalary
    ? [["#", "Employee ID", "Employee Name", "Designation", "Department", "Phone", "Basic Salary (PKR)", "Status"]]
    : [["#", "Employee ID", "Employee Name", "Designation", "Department", "Phone", "Status"]];

  const body = rows.map((e, idx) => {
    const base = [
      String(idx + 1),
      String(e.empCode || e.ID || "—"),
      String(e.Employee || `${e.firstName || ""} ${e.lastName || ""}`.trim() || "—"),
      String(e.Designation || e.designation?.name || "—"),
      String(e.Department || e.department?.name || "—"),
      String(e.Phone || e.phone || "—"),
    ];
    if (includeSalary) {
      const sal = Number(e.rawSalary ?? e.basicSalary ?? 0);
      base.push(`Rs ${sal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    }
    base.push(String(e.Status || e.status || "ACTIVE"));
    return base;
  });

  const columnStyles = includeSalary
    ? {
        0: { cellWidth: 28, halign: "center" },
        1: { cellWidth: 85 },
        2: { cellWidth: 145 },
        3: { cellWidth: 110 },
        4: { cellWidth: 110 },
        5: { cellWidth: 105 },
        6: { cellWidth: 112, halign: "right" },
        7: { cellWidth: 75, halign: "center" },
      }
    : {
        0: { cellWidth: 32, halign: "center" },
        1: { cellWidth: 95 },
        2: { cellWidth: 175 },
        3: { cellWidth: 130 },
        4: { cellWidth: 130 },
        5: { cellWidth: 120 },
        6: { cellWidth: 88, halign: "center" },
      };

  autoTable(doc, {
    startY: 78,
    head,
    body,
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles,
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Employees Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Employees_${dateTag}.pdf`);
}

export function exportEmployeesToExcel(rows, options = {}) {
  const includeSalary = options.includeSalary !== false;
  const data = rows.map((e) => {
    const row = {
      "Employee ID": escapeSpreadsheetCell(e.empCode || e.ID || "—"),
      "Employee Name": escapeSpreadsheetCell(
        e.Employee || `${e.firstName || ""} ${e.lastName || ""}`.trim() || "—"
      ),
      "Designation": escapeSpreadsheetCell(e.Designation || e.designation?.name || "—"),
      "Department": escapeSpreadsheetCell(e.Department || e.department?.name || "—"),
      "Phone": escapeSpreadsheetCell(e.Phone || e.phone || "—"),
    };
    if (includeSalary) {
      row["Basic Salary (PKR)"] = Number(e.rawSalary ?? e.basicSalary ?? 0);
    }
    row["Status"] = escapeSpreadsheetCell(e.Status || e.status || "ACTIVE");
    return row;
  });

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = includeSalary
    ? [
        { wch: 15 },
        { wch: 24 },
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
        { wch: 12 },
      ]
    : [
        { wch: 15 },
        { wch: 24 },
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
        { wch: 12 },
      ];

  // Force Employee ID (col 0) and Phone (col 4) to text; format Basic Salary (col 5) as numeric
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [0, 4]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
    if (includeSalary) {
      const salAddr = XLSX.utils.encode_cell({ r: R, c: 5 });
      if (worksheet[salAddr]) {
        worksheet[salAddr].t = "n";
        worksheet[salAddr].v = Number(worksheet[salAddr].v ?? 0);
        worksheet[salAddr].z = "#,##0.00";
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Employees");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Employees_${dateTag}.xlsx`);
}

export function exportDepartmentsToPdf(rows) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Departments Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Departments: ${rows.length}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Department Name", "Department Code", "Total Members", "Created On", "Status"]],
    body: rows.map((d, idx) => [
      String(idx + 1),
      String(d.department || d.name || ""),
      String(d.code || "—"),
      String(d.totalmembers ?? d._count?.employees ?? 0),
      String(d.createdon || (d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-PK") : "—")),
      String(d.status || (d.isActive === false ? "Inactive" : "Active")),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 36, halign: "center" },
      1: { cellWidth: 230 },
      2: { cellWidth: 130 },
      3: { cellWidth: 110, halign: "center" },
      4: { cellWidth: 140, halign: "center" },
      5: { cellWidth: 120, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Departments Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Departments_${dateTag}.pdf`);
}

export function exportDepartmentsToExcel(rows) {
  const data = rows.map((d) => ({
    "Department Name": escapeSpreadsheetCell(d.department || d.name || ""),
    "Department Code": escapeSpreadsheetCell(d.code && d.code !== "—" ? String(d.code) : "—"),
    "Total Members": Number(d.totalmembers ?? d._count?.employees ?? 0),
    "Created On": escapeSpreadsheetCell(
      d.createdon || (d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-PK") : "—")
    ),
    "Status": escapeSpreadsheetCell(d.status || (d.isActive === false ? "Inactive" : "Active")),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
  ];

  // Force Department Code (col 1) to text to preserve leading zeros; Total Members (col 2) as numeric
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    const codeAddr = XLSX.utils.encode_cell({ r: R, c: 1 });
    if (worksheet[codeAddr]) {
      worksheet[codeAddr].t = "s";
      worksheet[codeAddr].v = String(worksheet[codeAddr].v ?? "");
    }
    const membersAddr = XLSX.utils.encode_cell({ r: R, c: 2 });
    if (worksheet[membersAddr]) {
      worksheet[membersAddr].t = "n";
      worksheet[membersAddr].v = Number(worksheet[membersAddr].v ?? 0);
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Departments");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Departments_${dateTag}.xlsx`);
}

export function exportDesignationsToPdf(rows) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Designations Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Designations: ${rows.length}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Designation Name", "Total Members", "Created On", "Status"]],
    body: rows.map((d, idx) => [
      String(idx + 1),
      String(d.designation || d.name || ""),
      String(d.members ?? d._count?.employees ?? 0),
      String(d.createdon || (d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-PK") : "—")),
      String(d.status || (d.isActive === false ? "Inactive" : "Active")),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 40, halign: "center" },
      1: { cellWidth: 320 },
      2: { cellWidth: 120, halign: "center" },
      3: { cellWidth: 150, halign: "center" },
      4: { cellWidth: 130, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Designations Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Designations_${dateTag}.pdf`);
}

export function exportDesignationsToExcel(rows) {
  const data = rows.map((d) => ({
    "Designation Name": escapeSpreadsheetCell(d.designation || d.name || ""),
    "Total Members": Number(d.members ?? d._count?.employees ?? 0),
    "Created On": escapeSpreadsheetCell(
      d.createdon || (d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-PK") : "—")
    ),
    "Status": escapeSpreadsheetCell(d.status || (d.isActive === false ? "Inactive" : "Active")),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 30 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
  ];

  // Store Total Members (col 1) as numeric
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    const membersAddr = XLSX.utils.encode_cell({ r: R, c: 1 });
    if (worksheet[membersAddr]) {
      worksheet[membersAddr].t = "n";
      worksheet[membersAddr].v = Number(worksheet[membersAddr].v ?? 0);
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Designations");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Designations_${dateTag}.xlsx`);
}

export function exportShiftsToPdf(rows) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Branded Navy header band
  doc.setFillColor(14, 27, 66); // #0E1B42
  doc.rect(0, 0, pageWidth, 64, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("M. BILAL — Shifts Report", 36, 30);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    `Generated: ${new Date().toLocaleString("en-PK")}   |   Total Shifts: ${rows.length}`,
    36,
    48
  );

  autoTable(doc, {
    startY: 78,
    head: [["#", "Shift Name", "Start Time", "End Time", "Break Duration", "Created On", "Status"]],
    body: rows.map((s, idx) => [
      String(idx + 1),
      String(s.shiftname || s.name || ""),
      String(s.startTime || "—"),
      String(s.endTime || "—"),
      `${Number(s.breakMinutes ?? 0)} mins`,
      String(s.createdon || (s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK") : "—")),
      String(s.status || (s.isActive === false ? "Inactive" : "Active")),
    ]),
    headStyles: {
      fillColor: [30, 98, 236], // #1E62EC Royal Blue
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9.5,
      halign: "left",
    },
    bodyStyles: {
      textColor: [9, 13, 26],
      fontSize: 9,
      cellPadding: 6,
      overflow: "linebreak",
    },
    alternateRowStyles: {
      fillColor: [244, 247, 252],
    },
    columnStyles: {
      0: { cellWidth: 34, halign: "center" },
      1: { cellWidth: 200 },
      2: { cellWidth: 95, halign: "center" },
      3: { cellWidth: 95, halign: "center" },
      4: { cellWidth: 110, halign: "center" },
      5: { cellWidth: 120, halign: "center" },
      6: { cellWidth: 110, halign: "center" },
    },
    margin: { left: 36, right: 36 },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(90, 100, 120);
      doc.text("M. BILAL POS — Shifts Export", 36, pageHeight - 20);
      doc.text(`Page ${data.pageNumber}`, pageWidth - 70, pageHeight - 20);
    },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`MR_BILAL_Shifts_${dateTag}.pdf`);
}

export function exportShiftsToExcel(rows) {
  const data = rows.map((s) => ({
    "Shift Name": escapeSpreadsheetCell(s.shiftname || s.name || ""),
    "Start Time": escapeSpreadsheetCell(s.startTime || "—"),
    "End Time": escapeSpreadsheetCell(s.endTime || "—"),
    "Break Duration (minutes)": Number(s.breakMinutes ?? 0),
    "Created On": escapeSpreadsheetCell(
      s.createdon || (s.createdAt ? new Date(s.createdAt).toLocaleDateString("en-PK") : "—")
    ),
    "Status": escapeSpreadsheetCell(s.status || (s.isActive === false ? "Inactive" : "Active")),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 24 },
    { wch: 16 },
    { wch: 14 },
  ];

  // Force Start Time (1) and End Time (2) as text; Break Duration (3) as numeric
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    for (const C of [1, 2]) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (worksheet[addr]) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      }
    }
    const brkAddr = XLSX.utils.encode_cell({ r: R, c: 3 });
    if (worksheet[brkAddr]) {
      worksheet[brkAddr].t = "n";
      worksheet[brkAddr].v = Number(worksheet[brkAddr].v ?? 0);
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Shifts");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Shifts_${dateTag}.xlsx`);
}

export async function exportSalesReportToPdf(rows, summary = {}, filters = {}, options = {}) {
  const fmtRs = (v) =>
    `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const metadataParts = [
    `Generated: ${new Date().toLocaleString("en-PK")}`,
    `Products: ${rows.length}`,
    filters.dateLabel ? `Date: ${filters.dateLabel}` : "",
    filters.storeLabel ? `Store: ${filters.storeLabel}` : "",
    filters.productLabel ? `Product: ${filters.productLabel}` : "",
  ];

  const summaryMetrics = [
    { label: "Total Amount", value: fmtRs(summary.totalSales) },
    { label: "Total Paid", value: fmtRs(summary.totalPaid) },
    { label: "Total Unpaid", value: fmtRs(summary.totalUnpaid) },
    { label: "Overdue", value: fmtRs(summary.overdue) },
  ];

  const dateTag = new Date().toISOString().slice(0, 10);
  return generateBrandedReportPdf({
    reportTitle: "Sales Report",
    metadataParts,
    summaryMetrics,
    head: [["#", "Product Name", "SKU", "Category", "Brand", "Sold Qty", "Sold Amount", "Instock Qty (Current)"]],
    body: rows.map((r, idx) => [
      String(idx + 1),
      String(r.productName || ""),
      String(r.sku || "—"),
      String(r.category || "—"),
      String(r.brand || "—"),
      String(Number(r.rawSoldQty ?? r.soldQty ?? 0)),
      fmtRs(r.rawSoldAmount ?? r.soldAmount ?? 0),
      String(Number(r.rawInstockQty ?? r.instockQty ?? 0)),
    ]),
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 185 },
      2: { cellWidth: 115 },
      3: { cellWidth: 100 },
      4: { cellWidth: 85 },
      5: { cellWidth: 65, halign: "right" },
      6: { cellWidth: 105, halign: "right" },
      7: { cellWidth: 85, halign: "right" },
    },
    orientation: "landscape",
    filename: `MR_BILAL_Sales_Report_${dateTag}.pdf`,
    options,
  });
}

export function exportSalesReportToExcel(rows, summary = {}, filters = {}) {
  const data = rows.map((r) => ({
    "Product Name": escapeSpreadsheetCell(r.productName || ""),
    "SKU": escapeSpreadsheetCell(r.sku || "—"),
    "Category": escapeSpreadsheetCell(r.category || "—"),
    "Brand": escapeSpreadsheetCell(r.brand || "—"),
    "Sold Qty": Number(r.rawSoldQty ?? r.soldQty ?? 0),
    "Sold Amount (Rs)": Number(r.rawSoldAmount ?? r.soldAmount ?? 0),
    "Instock Qty (Current)": Number(r.rawInstockQty ?? r.instockQty ?? 0),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 20 },
    { wch: 18 },
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
    { wch: 20 },
  ];

  // Force SKU (col 1) to string to preserve leading zeros; numeric formatting for qty/amount
  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    const skuAddr = XLSX.utils.encode_cell({ r: R, c: 1 });
    if (worksheet[skuAddr]) {
      worksheet[skuAddr].t = "s";
      worksheet[skuAddr].v = String(worksheet[skuAddr].v ?? "");
    }
    const qtyAddr = XLSX.utils.encode_cell({ r: R, c: 4 });
    if (worksheet[qtyAddr]) {
      worksheet[qtyAddr].t = "n";
      worksheet[qtyAddr].v = Number(worksheet[qtyAddr].v ?? 0);
    }
    const amtAddr = XLSX.utils.encode_cell({ r: R, c: 5 });
    if (worksheet[amtAddr]) {
      worksheet[amtAddr].t = "n";
      worksheet[amtAddr].v = Number(worksheet[amtAddr].v ?? 0);
      worksheet[amtAddr].z = "#,##0.00";
    }
    const stockAddr = XLSX.utils.encode_cell({ r: R, c: 6 });
    if (worksheet[stockAddr]) {
      worksheet[stockAddr].t = "n";
      worksheet[stockAddr].v = Number(worksheet[stockAddr].v ?? 0);
    }
  }

  const summaryRows = [
    { Metric: "Date Filter", Value: escapeSpreadsheetCell(filters.dateLabel || "All Dates") },
    { Metric: "Store Filter", Value: escapeSpreadsheetCell(filters.storeLabel || "All Stores") },
    { Metric: "Product Filter", Value: escapeSpreadsheetCell(filters.productLabel || "All Products") },
    { Metric: "Total Amount (Rs)", Value: Number(summary.totalSales ?? 0) },
    { Metric: "Total Paid (Rs)", Value: Number(summary.totalPaid ?? 0) },
    { Metric: "Total Unpaid (Rs)", Value: Number(summary.totalUnpaid ?? 0) },
    { Metric: "Overdue (Rs)", Value: Number(summary.overdue ?? 0) },
    { Metric: "Eligible Orders", Value: Number(summary.ordersCount ?? 0) },
  ];
  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet["!cols"] = [{ wch: 24 }, { wch: 32 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Sales Report");
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Sales_Report_${dateTag}.xlsx`);
}

export async function exportGenericReportToPdf({
  reportTitle,
  rows,
  columns,
  summaryItems = [],
  filterLabel = "",
  filenamePrefix,
  orientation,
  options = {},
}) {
  const metadataParts = [
    `Generated: ${new Date().toLocaleString("en-PK")}`,
    `Total Records: ${rows.length}`,
    filterLabel || "",
  ];

  const colStyles = {
    0: { cellWidth: 26, halign: "center" },
  };
  columns.forEach((c, idx) => {
    if (c.isNumeric || c.isCurrency) {
      colStyles[idx + 1] = { halign: "right" };
    }
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  return generateBrandedReportPdf({
    reportTitle,
    metadataParts,
    summaryMetrics: summaryItems,
    head: [["#", ...columns.map((c) => c.title)]],
    body: rows.map((row, idx) => [
      String(idx + 1),
      ...columns.map((c) => String(row[c.dataIndex] ?? "—")),
    ]),
    columnStyles: colStyles,
    orientation: orientation || (columns.length > 5 ? "landscape" : "portrait"),
    filename: `${filenamePrefix}_${dateTag}.pdf`,
    options,
  });
}

export function exportGenericReportToExcel({
  sheetName = "Report",
  rows,
  columns,
  summaryItems = [],
  filterLabel = "",
  filenamePrefix,
}) {
  const data = rows.map((row) => {
    const obj = {};
    for (const c of columns) {
      const key = c.excelKey || c.dataIndex;
      const val = row[key];
      if (c.isNumeric || c.isCurrency) {
        obj[c.excelTitle || c.title] = Number(val ?? 0);
      } else {
        obj[c.excelTitle || c.title] = escapeSpreadsheetCell(val ?? "—");
      }
    }
    return obj;
  });

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = columns.map((c) => ({ wch: c.wch || Math.max(16, (c.title || "").length + 6) }));

  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    columns.forEach((c, C) => {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (!worksheet[addr]) return;
      if (c.isText) {
        worksheet[addr].t = "s";
        worksheet[addr].v = String(worksheet[addr].v ?? "");
      } else if (c.isCurrency) {
        worksheet[addr].t = "n";
        worksheet[addr].v = Number(worksheet[addr].v ?? 0);
        worksheet[addr].z = "#,##0.00";
      } else if (c.isNumeric) {
        worksheet[addr].t = "n";
        worksheet[addr].v = Number(worksheet[addr].v ?? 0);
      }
    });
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));

  if (summaryItems.length > 0 || filterLabel) {
    const summaryRows = [
      ...(filterLabel ? [{ Metric: "Active Filters", Value: escapeSpreadsheetCell(filterLabel) }] : []),
      ...summaryItems.map((s) => ({
        Metric: escapeSpreadsheetCell(s.label),
        Value: escapeSpreadsheetCell(s.value),
      })),
    ];
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    summarySheet["!cols"] = [{ wch: 26 }, { wch: 38 }];
    XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");
  }

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filenamePrefix}_${dateTag}.xlsx`);
}

export function exportGenericReportToCsv({ rows, columns, filenamePrefix }) {
  const headers = columns.map((c) => {
    const safe = escapeSpreadsheetCell(c.csvTitle || c.title);
    return `"${String(safe).replace(/"/g, '""')}"`;
  });

  const bodyLines = rows.map((row) =>
    columns
      .map((c) => {
        const key = c.csvKey || c.dataIndex;
        const raw = row[key];
        if (c.isNumeric || c.isCurrency) {
          const num = Number(raw ?? 0);
          return Number.isFinite(num) ? String(num) : "0";
        }
        const safe = escapeSpreadsheetCell(raw ?? "");
        return `"${String(safe).replace(/"/g, '""')}"`;
      })
      .join(",")
  );

  const csvContent = "\uFEFF" + [headers.join(","), ...bodyLines].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateTag = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filenamePrefix}_${dateTag}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportPurchaseReportToPdf(rows, summary = {}, filters = {}, options = {}) {
  const fmtRs = (v) =>
    `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const metadataParts = [
    `Generated: ${new Date().toLocaleString("en-PK")}`,
    `Products: ${rows.length}`,
    filters.dateLabel ? `Date: ${filters.dateLabel}` : "",
    filters.storeLabel ? `Store: ${filters.storeLabel}` : "",
    filters.productLabel ? `Product: ${filters.productLabel}` : "",
  ];

  const summaryMetrics = [
    { label: "Total Purchases", value: fmtRs(summary.totalPurchaseAmount) },
    { label: "Total Paid", value: fmtRs(summary.totalPaid) },
    { label: "Total Due", value: fmtRs(summary.totalDue) },
    { label: "Purchased Qty", value: String(Number(summary.totalPurchasedQty ?? 0)) },
  ];

  const bodyRows = rows.length
    ? rows.map((r, idx) => [
        String(idx + 1),
        String(r.productName || ""),
        String(r.sku || "—"),
        String(r.supplierName || "—"),
        String(Number(r.rawPurchasedQty ?? r.purchasedQty ?? 0)),
        fmtRs(r.rawPurchaseAmount ?? r.purchaseAmount ?? 0),
        String(Number(r.rawInstockQty ?? r.instockQty ?? 0)),
      ])
    : [["—", "No purchase records found for the selected filters.", "—", "—", "0", "Rs 0.00", "0"]];

  const dateTag = new Date().toISOString().slice(0, 10);
  return generateBrandedReportPdf({
    reportTitle: "Purchase Report",
    metadataParts,
    summaryMetrics,
    head: [["#", "Product Name", "SKU", "Supplier", "Purchase Qty", "Purchase Amount (Rs)", "Current Stock Qty"]],
    body: bodyRows,
    columnStyles: {
      0: { cellWidth: 28, halign: "center" },
      1: { cellWidth: 195 },
      2: { cellWidth: 115 },
      3: { cellWidth: 145 },
      4: { cellWidth: 75, halign: "right" },
      5: { cellWidth: 115, halign: "right" },
      6: { cellWidth: 95, halign: "right" },
    },
    orientation: "landscape",
    filename: `MR_BILAL_Purchase_Report_${dateTag}.pdf`,
    options,
  });
}

export function exportPurchaseReportToExcel(rows, summary = {}, filters = {}) {
  const data = rows.map((r) => ({
    "Product Name": escapeSpreadsheetCell(r.productName || ""),
    "SKU": escapeSpreadsheetCell(r.sku || "—"),
    "Supplier": escapeSpreadsheetCell(r.supplierName || "—"),
    "Purchase Qty": Number(r.rawPurchasedQty ?? r.purchasedQty ?? 0),
    "Purchase Amount (Rs)": Number(r.rawPurchaseAmount ?? r.purchaseAmount ?? 0),
    "Current Stock Qty": Number(r.rawInstockQty ?? r.instockQty ?? 0),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 20 },
    { wch: 24 },
    { wch: 14 },
    { wch: 22 },
    { wch: 18 },
  ];

  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    const skuAddr = XLSX.utils.encode_cell({ r: R, c: 1 });
    if (worksheet[skuAddr]) {
      worksheet[skuAddr].t = "s";
      worksheet[skuAddr].v = String(worksheet[skuAddr].v ?? "");
    }
    const qtyAddr = XLSX.utils.encode_cell({ r: R, c: 3 });
    if (worksheet[qtyAddr]) {
      worksheet[qtyAddr].t = "n";
      worksheet[qtyAddr].v = Number(worksheet[qtyAddr].v ?? 0);
    }
    const amtAddr = XLSX.utils.encode_cell({ r: R, c: 4 });
    if (worksheet[amtAddr]) {
      worksheet[amtAddr].t = "n";
      worksheet[amtAddr].v = Number(worksheet[amtAddr].v ?? 0);
      worksheet[amtAddr].z = "#,##0.00";
    }
    const stockAddr = XLSX.utils.encode_cell({ r: R, c: 5 });
    if (worksheet[stockAddr]) {
      worksheet[stockAddr].t = "n";
      worksheet[stockAddr].v = Number(worksheet[stockAddr].v ?? 0);
    }
  }

  const summaryRows = [
    { Metric: "Date Filter", Value: escapeSpreadsheetCell(filters.dateLabel || "All Dates") },
    { Metric: "Store Filter", Value: escapeSpreadsheetCell(filters.storeLabel || "All Stores") },
    { Metric: "Product Filter", Value: escapeSpreadsheetCell(filters.productLabel || "All Products") },
    { Metric: "Total Purchase Amount (Rs)", Value: Number(summary.totalPurchaseAmount ?? 0) },
    { Metric: "Total Paid (Rs)", Value: Number(summary.totalPaid ?? 0) },
    { Metric: "Total Due (Rs)", Value: Number(summary.totalDue ?? 0) },
    { Metric: "Net Purchased Qty", Value: Number(summary.totalPurchasedQty ?? 0) },
    { Metric: "Eligible Purchases", Value: Number(summary.purchasesCount ?? 0) },
  ];
  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet["!cols"] = [{ wch: 26 }, { wch: 34 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Purchase Report");
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Purchase_Report_${dateTag}.xlsx`);
}

export async function exportExpenseReportToPdf(rows, summary = {}, filters = {}, options = {}) {
  const fmtRs = (v) =>
    `Rs ${Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const metadataParts = [
    `Generated: ${new Date().toLocaleString("en-PK")}`,
    `Records: ${rows.length}`,
    filters.dateLabel ? `Date: ${filters.dateLabel}` : "",
    filters.categoryLabel ? `Category: ${filters.categoryLabel}` : "",
    filters.paymentLabel ? `Payment: ${filters.paymentLabel}` : "",
    filters.statusLabel ? `Status: ${filters.statusLabel}` : "",
  ];

  const summaryMetrics = [
    { label: "Total Expenses", value: fmtRs(summary.totalExpenses) },
    { label: "Base Amount", value: fmtRs(summary.baseAmount) },
    { label: "Tax", value: fmtRs(summary.taxAmount) },
    { label: "Count", value: String(Number(summary.expenseCount ?? rows.length)) },
  ];

  const bodyRows = rows.length
    ? rows.map((r, idx) => [
        String(idx + 1),
        String(r.expenseName || ""),
        String(r.categoryName || "—"),
        String(r.description || "—"),
        String(r.paymentMethodLabel || r.paymentMethod || "—"),
        String(r.dateFormatted || "—"),
        fmtRs(r.rawAmount ?? 0),
        String(r.status || "Recorded"),
      ])
    : [["—", "No expense records found for the selected filters.", "—", "—", "—", "—", "Rs 0.00", "—"]];

  const dateTag = new Date().toISOString().slice(0, 10);
  return generateBrandedReportPdf({
    reportTitle: "Expense Report",
    metadataParts,
    summaryMetrics,
    head: [["#", "Expense Name", "Category", "Description", "Payment Method", "Date", "Amount (Rs)", "Status"]],
    body: bodyRows,
    columnStyles: {
      0: { cellWidth: 26, halign: "center" },
      1: { cellWidth: 105 },
      2: { cellWidth: 100 },
      3: { cellWidth: 175 },
      4: { cellWidth: 95 },
      5: { cellWidth: 80, halign: "center" },
      6: { cellWidth: 105, halign: "right" },
      7: { cellWidth: 72, halign: "center" },
    },
    orientation: "landscape",
    filename: `MR_BILAL_Expense_Report_${dateTag}.pdf`,
    options,
  });
}

export function exportExpenseReportToExcel(rows, summary = {}, filters = {}) {
  const data = rows.map((r) => ({
    "Expense Name": escapeSpreadsheetCell(r.expenseName || ""),
    "Category": escapeSpreadsheetCell(r.categoryName || "—"),
    "Description": escapeSpreadsheetCell(r.description || "—"),
    "Payment Method": escapeSpreadsheetCell(r.paymentMethodLabel || r.paymentMethod || "—"),
    "Date": escapeSpreadsheetCell(r.dateFormatted || "—"),
    "Amount (Rs)": Number(r.rawAmount ?? 0),
    "Status": escapeSpreadsheetCell(r.status || "Recorded"),
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 20 },
    { wch: 22 },
    { wch: 30 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
  ];

  const range = XLSX.utils.decode_range(worksheet["!ref"] || "A1");
  for (let R = range.s.r + 1; R <= range.e.r; R++) {
    const refAddr = XLSX.utils.encode_cell({ r: R, c: 0 });
    if (worksheet[refAddr]) {
      worksheet[refAddr].t = "s";
      worksheet[refAddr].v = String(worksheet[refAddr].v ?? "");
    }
    const amtAddr = XLSX.utils.encode_cell({ r: R, c: 5 });
    if (worksheet[amtAddr]) {
      worksheet[amtAddr].t = "n";
      worksheet[amtAddr].v = Number(worksheet[amtAddr].v ?? 0);
      worksheet[amtAddr].z = "#,##0.00";
    }
  }

  const summaryRows = [
    { Metric: "Date Filter", Value: escapeSpreadsheetCell(filters.dateLabel || "All Dates") },
    { Metric: "Category Filter", Value: escapeSpreadsheetCell(filters.categoryLabel || "All Categories") },
    { Metric: "Payment Method Filter", Value: escapeSpreadsheetCell(filters.paymentLabel || "All Payment Methods") },
    { Metric: "Status Filter", Value: escapeSpreadsheetCell(filters.statusLabel || "All Statuses") },
    { Metric: "Total Expenses (Rs)", Value: Number(summary.totalExpenses ?? 0) },
    { Metric: "Base Amount (Rs)", Value: Number(summary.baseAmount ?? 0) },
    { Metric: "Tax Amount (Rs)", Value: Number(summary.taxAmount ?? 0) },
    { Metric: "Expense Records", Value: Number(summary.expenseCount ?? rows.length) },
  ];
  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet["!cols"] = [{ wch: 26 }, { wch: 34 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Expense Report");
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `MR_BILAL_Expense_Report_${dateTag}.xlsx`);
}
