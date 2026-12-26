import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Edit, Eye, Printer, Trash2 } from "react-feather";
import Table from "../../core/pagination/datatable";
import TooltipIcons from "../../core/common/tooltip-content/tooltipIcons";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { CheckoutModal } from "../../core/modals/pos-modal/CheckoutModal";
import { ThermalReceiptModal } from "../../core/modals/pos-modal/ThermalReceiptModal";
import { apiClient } from "../../core/apiClient";
import { canDeleteOperationalRecords, canEditOperationalRecords } from "../../core/utils/rbac";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { resolveReceiptBranding, safeTrim } from "../../core/utils/receiptHelpers";
import {
  round2,
  hydrateQuotationItemForEditor,
  calculateQuotationLine,
  calculateQuotationSummary,
  validateQuotationItems,
  buildQuotationItemsPayload,
  formatPerUnitDiscountDisplay,
} from "../../core/utils/quotationHelpers";
import {
  exportQuotationsToPdf,
  exportQuotationsToExcel,
  exportSingleQuotationPdf,
} from "../../core/utils/productExport";

const fmtPkr = (v) =>
  `Rs ${Number(v || 0).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const CUSTOMER_TYPE_OPTIONS = [
  { value: "WALK_IN", label: "Walk-in / Retail" },
  { value: "WHOLESALE", label: "Wholesale" },
  { value: "SUPER_WHOLESALE", label: "Super Wholesale" },
];

const CUSTOMER_TYPE_LABELS = {
  WALK_IN: "Walk-in / Retail",
  WHOLESALE: "Wholesale",
  SUPER_WHOLESALE: "Super Wholesale",
};

const mapQuotationRow = (q) => ({
  id: q.id,
  key: q.id,
  raw: q,
  quotationNumber: q.quotationNumber,
  Product_Name: q.productName,
  itemCount: q.itemCount ?? (Array.isArray(q.items) ? q.items.length : 0),
  totalQuantity: q.totalQuantity ?? 0,
  Custmer_Name: q.customerName || "Walk-in Customer",
  customerPhone: q.customerPhone || "",
  customerType: q.customerType || null,
  totalAmountNum: Number(q.totalAmount || 0),
  Total: fmtPkr(q.totalAmount || 0),
  Status: q.status || "PENDING",
  createdAtMs: q.createdAt ? new Date(q.createdAt).getTime() : 0,
  Date: q.createdAt ? new Date(q.createdAt).toLocaleDateString("en-PK") : "—",
  validUntilLabel: q.validUntil ? new Date(q.validUntil).toLocaleDateString("en-PK") : "—",
});

const emptyQuotationForm = () => ({
  id: null,
  quotationNumber: null,
  duplicatedFrom: null,
  customerId: "",
  validUntil: "",
  discountAmount: "0",
  taxAmount: "0",
  notes: "",
  items: [],
});

const emptyCustomerForm = () => ({
  name: "",
  customerType: "WALK_IN",
  phone: "",
  address: "",
});

const QuotationList = () => {
  const [dataSource, setDataSource] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");

  // Create / Edit Quotation Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuotationId, setEditingQuotationId] = useState(null);
  const [form, setForm] = useState(emptyQuotationForm);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [formNotice, setFormNotice] = useState(null);

  // In-app Delete Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  // Current user role for RBAC-aware Delete UX (matches backend quotationDeleteRoles)
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const syncUser = () => {
      try {
        setCurrentUser(JSON.parse(localStorage.getItem("user") || "null"));
      } catch {
        setCurrentUser(null);
      }
    };
    window.addEventListener("user-updated", syncUser);
    window.addEventListener("storage", syncUser);
    return () => {
      window.removeEventListener("user-updated", syncUser);
      window.removeEventListener("storage", syncUser);
    };
  }, []);
  const effectiveRole =
    (currentUser?.email || "").trim().toLowerCase() === "hmsaqibmughal@gmail.com"
      ? "SUPER_ADMIN"
      : currentUser?.role;
  const canDeleteQuotation =
    !effectiveRole ||
    effectiveRole === "SUPER_ADMIN" ||
    effectiveRole === "ADMIN" ||
    effectiveRole === "STORE_MANAGER";

  // Article search inside Quotation Maker
  const [articleQuery, setArticleQuery] = useState("");
  const [articleResults, setArticleResults] = useState([]);
  const [searchingArticles, setSearchingArticles] = useState(false);
  const [selectedArticleId, setSelectedArticleId] = useState("");

  // Inline Add Customer inside Quotation Maker
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [customerForm, setCustomerForm] = useState(emptyCustomerForm);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [customerFormError, setCustomerFormError] = useState(null);

  // View / Print Quotation Modal state
  const [previewQuotation, setPreviewQuotation] = useState(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState(null);
  const [printingQuotationId, setPrintingQuotationId] = useState(null);
  const [autoPrintQuotationId, setAutoPrintQuotationId] = useState(null);

  // Place Order & Payment Modal + Post-Order Sale Invoice Preview
  const [placeOrderQuotation, setPlaceOrderQuotation] = useState(null);
  const [loadingPlaceOrderId, setLoadingPlaceOrderId] = useState(null);
  const [completedSaleInvoice, setCompletedSaleInvoice] = useState(null);

  const isFetchingRef = useRef(false);

  const fetchData = useCallback(async ({ isRefresh = false } = {}) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [qtRes, custRes, prodRes, settingsRes] = await Promise.all([
        apiClient.get("/sales/quotations"),
        apiClient.get("/customers", { params: { limit: 100 } }),
        apiClient.get("/products", { params: { limit: 100 } }),
        apiClient.get("/settings").catch(() => ({ data: { data: {} } })),
      ]);
      const items = qtRes.data?.data?.items || [];
      setCustomers(custRes.data?.data?.items || []);
      const prods = prodRes.data?.data?.items || [];
      setProducts(prods);
      setArticleResults(prods);
      setSettings(settingsRes.data?.data || {});
      setDataSource(items.map(mapQuotationRow));
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load quotations");
    } finally {
      setLoading(false);
      setRefreshing(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Live backend + local search by Article Code, SKU, Barcode, or Product Name
  useEffect(() => {
    if (!editorOpen) return;
    const q = articleQuery.trim();
    if (!q) {
      setArticleResults(products);
      setSearchingArticles(false);
      return;
    }
    let cancelled = false;
    setSearchingArticles(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.get("/products", {
          params: { search: q, limit: 30 },
        });
        if (!cancelled) {
          setArticleResults(res.data?.data?.items || []);
        }
      } catch {
        if (!cancelled) {
          const lower = q.toLowerCase();
          setArticleResults(
            products.filter(
              (p) =>
                String(p.name || "").toLowerCase().includes(lower) ||
                String(p.articleCode || "").toLowerCase().includes(lower) ||
                String(p.sku || "").toLowerCase().includes(lower) ||
                String(p.barcode || "").toLowerCase().includes(lower)
            )
          );
        }
      } finally {
        if (!cancelled) setSearchingArticles(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [articleQuery, editorOpen, products]);

  const handleRefresh = () => {
    setNotice(null);
    fetchData({ isRefresh: true });
  };

  // Calculations matching backend exact 2-decimal rounding (per-unit item discount, zero double discounting)
  const formTotals = useMemo(
    () => calculateQuotationSummary(form.items, form.discountAmount, form.taxAmount),
    [form.items, form.discountAmount, form.taxAmount]
  );

  const selectedCustomerObj = useMemo(
    () => customers.find((c) => c.id === form.customerId) || null,
    [customers, form.customerId]
  );

  const openCreateModal = () => {
    setForm(emptyQuotationForm());
    setFormError(null);
    setFormNotice(null);
    setArticleQuery("");
    setSelectedArticleId("");
    setArticleResults(products);
    setShowAddCustomer(false);
    setCustomerForm(emptyCustomerForm());
    setCustomerFormError(null);
    setEditorOpen(true);
  };

  const openEditModal = async (quotationRecord) => {
    const raw = quotationRecord?.raw || quotationRecord;
    if (!raw || editingQuotationId) return;
    if (raw.status === "CONVERTED") {
      setError("Converted quotations cannot be edited because they are linked to a completed sale.");
      return;
    }

    setEditingQuotationId(raw.id);
    setError(null);
    setFormError(null);
    setFormNotice(null);
    setArticleQuery("");
    setSelectedArticleId("");
    setArticleResults(products);
    setShowAddCustomer(false);
    setCustomerForm(emptyCustomerForm());
    setCustomerFormError(null);

    try {
      let full = raw;
      try {
        const res = await apiClient.get(`/sales/quotations/${raw.id}`);
        if (res.data?.data) full = res.data.data;
      } catch {
        // Fallback to hydrated list record if detail fetch is unavailable
      }

      if (full.status === "CONVERTED") {
        setError("Converted quotations cannot be edited because they are linked to a completed sale.");
        return;
      }

      setForm({
        id: full.id,
        quotationNumber: full.quotationNumber,
        duplicatedFrom: null,
        customerId: full.customerId || "",
        validUntil: full.validUntil ? String(full.validUntil).slice(0, 10) : "",
        discountAmount: String(Number(full.discountAmount || 0)),
        taxAmount: String(Number(full.taxAmount || 0)),
        notes: full.notes || "",
        items: (full.items || []).map((it) => hydrateQuotationItemForEditor(it)),
      });
      setEditorOpen(true);
    } finally {
      setEditingQuotationId(null);
    }
  };

  const openDuplicateDraftModal = async (sourceRecord) => {
    const raw = sourceRecord?.raw || sourceRecord;
    if (!raw) return;

    setFormError(null);
    setArticleQuery("");
    setSelectedArticleId("");
    setArticleResults(products);
    setShowAddCustomer(false);
    setCustomerForm(emptyCustomerForm());
    setCustomerFormError(null);

    let full = raw;
    try {
      const res = await apiClient.get(`/sales/quotations/${raw.id}`);
      if (res.data?.data) full = res.data.data;
    } catch {
      // Fallback to preview data
    }

    // Revalidate customer & products against loaded company catalog
    const warnings = [];
    let nextCustomerId = full.customerId || "";
    if (nextCustomerId && customers.length > 0 && !customers.some((c) => c.id === nextCustomerId)) {
      warnings.push("Original customer is no longer active; defaulted to Walk-in Customer.");
      nextCustomerId = "";
    }

    const activeProductMap = new Map(products.map((p) => [p.id, p]));
    const copiedItems = (full.items || []).map((it) => {
      const catalogProd = activeProductMap.get(it.productId);
      return hydrateQuotationItemForEditor(it, catalogProd);
    });

    const sourceNo = full.quotationNumber || "converted quotation";
    setForm({
      id: null, // Always a brand-new draft — never overwrites source or copies convertedSaleId
      quotationNumber: null,
      duplicatedFrom: sourceNo,
      customerId: nextCustomerId,
      validUntil: full.validUntil ? String(full.validUntil).slice(0, 10) : "",
      discountAmount: String(Number(full.discountAmount || 0)),
      taxAmount: String(Number(full.taxAmount || 0)),
      notes: full.notes || "",
      items: copiedItems,
    });
    setFormNotice(
      `New Draft duplicated from ${sourceNo}. Review articles and pricing, then click Save Quotation to generate a new quotation number.${
        warnings.length ? ` (${warnings.join(" ")})` : ""
      }`
    );
    setPreviewQuotation(null);
    setEditorOpen(true);
  };

  const addArticleToForm = (product) => {
    if (!product) return;
    setFormError(null);
    setForm((prev) => {
      const existingIdx = prev.items.findIndex((row) => row.productId === product.id);
      if (existingIdx >= 0) {
        const nextItems = prev.items.map((row, idx) =>
          idx === existingIdx
            ? {
                ...row,
                quantity: String(round2(Number(row.quantity || 0) + 1)),
                preserveStoredLineDiscount: null,
              }
            : row
        );
        const code = product.articleCode || product.sku || product.name;
        setFormNotice(`"${code}" is already in the quotation — quantity incremented by 1.`);
        return { ...prev, items: nextItems };
      }
      setFormNotice(null);
      return {
        ...prev,
        items: [
          ...prev.items,
          {
            productId: product.id,
            variantId: null,
            articleCode: product.articleCode || product.sku || "—",
            sku: product.sku || "",
            productName: product.name || "Article",
            quantity: "1",
            unitPrice: String(Number(product.sellingPrice || 0)),
            unitDiscount: "0",
            preserveStoredLineDiscount: null,
          },
        ],
      };
    });
    setArticleQuery("");
    setSelectedArticleId("");
  };

  const handleAddSelectedArticle = () => {
    const target =
      articleResults.find((p) => p.id === selectedArticleId) ||
      (articleQuery.trim() ? articleResults[0] : null);
    if (!target) {
      setFormError("Search or select an article first, then click Add Article.");
      return;
    }
    addArticleToForm(target);
  };

  const updateItemField = (index, field, value) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row, idx) =>
        idx === index
          ? {
              ...row,
              [field]: value,
              ...(field === "quantity" || field === "unitPrice" || field === "unitDiscount"
                ? { preserveStoredLineDiscount: null }
                : {}),
            }
          : row
      ),
    }));
  };

  const removeItemRow = (index) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.filter((_, idx) => idx !== index),
    }));
  };

  const handleCreateInlineCustomer = async (e) => {
    e.preventDefault();
    const trimmedName = customerForm.name.trim();
    const trimmedPhone = customerForm.phone.trim();
    if (!trimmedName) {
      setCustomerFormError("Customer name is required.");
      return;
    }
    if (!trimmedPhone) {
      setCustomerFormError("Phone number is required.");
      return;
    }
    setCreatingCustomer(true);
    setCustomerFormError(null);
    try {
      const res = await apiClient.post("/customers", {
        name: trimmedName,
        customerType: customerForm.customerType,
        phone: trimmedPhone,
        address: customerForm.address.trim() || undefined,
      });
      const created = res.data?.data;
      if (created?.id) {
        setCustomers((prev) => [created, ...prev]);
        setForm((prev) => ({ ...prev, customerId: created.id }));
        setShowAddCustomer(false);
        setCustomerForm(emptyCustomerForm());
        setFormNotice(`Customer "${created.name}" created and selected.`);
      }
    } catch (err) {
      setCustomerFormError(
        err?.response?.data?.message || err?.message || "Failed to create customer"
      );
    } finally {
      setCreatingCustomer(false);
    }
  };

  const handleSaveQuotation = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validateQuotationItems(form.items);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customerId: form.customerId || null,
        validUntil: form.validUntil || null,
        discountAmount: Math.max(0, Number(form.discountAmount || 0)),
        taxAmount: Math.max(0, Number(form.taxAmount || 0)),
        notes: form.notes.trim() || null,
        items: buildQuotationItemsPayload(form.items),
      };

      if (form.id) {
        await apiClient.put(`/sales/quotations/${form.id}`, payload);
        setNotice(`Quotation ${form.quotationNumber || ""} updated successfully.`);
      } else {
        const res = await apiClient.post("/sales/quotations", payload);
        const createdNo = res.data?.data?.quotationNumber || "";
        setNotice(`Quotation ${createdNo} created successfully (no stock deducted).`);
      }

      setEditorOpen(false);
      await fetchData({ isRefresh: true });
    } catch (err) {
      setFormError(
        err?.response?.data?.message || err?.message || "Failed to save quotation"
      );
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!autoPrintQuotationId || previewQuotation?.id !== autoPrintQuotationId) return;
    let rafId = null;
    let timerId = null;
    rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        setAutoPrintQuotationId(null);
        window.print();
      }, 180);
    });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [autoPrintQuotationId, previewQuotation]);

  const handleOpenPreview = async (record) => {
    const raw = record?.raw || record;
    setAutoPrintQuotationId(null);
    setPreviewQuotation(raw);
    try {
      const res = await apiClient.get(`/sales/quotations/${raw.id}`);
      if (res.data?.data) {
        setPreviewQuotation(res.data.data);
      }
    } catch {
      // Keep list data if detail refresh fails
    }
  };

  const handlePrintQuotation = async (record) => {
    const raw = record?.raw || record;
    if (!raw || printingQuotationId) return;
    setPrintingQuotationId(raw.id);
    setError(null);
    try {
      let full = raw;
      try {
        const res = await apiClient.get(`/sales/quotations/${raw.id}`);
        if (res.data?.data) full = res.data.data;
      } catch {
        // Fallback to list data if detail fetch fails
      }
      setPreviewQuotation(full);
      setAutoPrintQuotationId(full.id);
    } finally {
      setPrintingQuotationId(null);
    }
  };

  const handleDownloadSinglePdf = async (record) => {
    const raw = record?.raw || record;
    if (!raw || downloadingPdfId) return;
    setDownloadingPdfId(raw.id);
    setError(null);
    try {
      let full = raw;
      try {
        const res = await apiClient.get(`/sales/quotations/${raw.id}`);
        if (res.data?.data) full = res.data.data;
      } catch {
        // Fallback to list data
      }
      await exportSingleQuotationPdf(full, settings);
    } catch (err) {
      setError(err?.message || "Failed to download quotation PDF");
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const handleOpenPlaceOrder = async (quotationRecord) => {
    const raw = quotationRecord?.raw || quotationRecord;
    if (!raw || raw.status === "CONVERTED" || raw.convertedSaleId || loadingPlaceOrderId) return;
    setError(null);
    setLoadingPlaceOrderId(raw.id);
    try {
      let full = raw;
      try {
        const res = await apiClient.get(`/sales/quotations/${raw.id}`);
        if (res.data?.data) full = res.data.data;
      } catch {
        // Fallback to list/preview quotation data
      }
      if (full.status === "CONVERTED" || full.convertedSaleId) {
        setError("This quotation has already been converted to a sale.");
        await fetchData({ isRefresh: true });
        return;
      }
      setPreviewQuotation(null);
      setPlaceOrderQuotation(full);
    } finally {
      setLoadingPlaceOrderId(null);
    }
  };

  const handlePlaceOrderSuccess = async (saleInvoiceData) => {
    setPlaceOrderQuotation(null);
    setNotice(
      saleInvoiceData?.invoiceNumber
        ? `Order placed successfully. Invoice ${saleInvoiceData.invoiceNumber} created.`
        : "Order placed and converted to sale successfully."
    );
    setCompletedSaleInvoice(saleInvoiceData);
    await fetchData({ isRefresh: true });
  };

  const openDeleteModal = (record) => {
    if (!record || record.Status === "CONVERTED" || !canDeleteQuotation) return;
    setDeleteError(null);
    setDeleteTarget({
      id: record.id,
      quotationNumber: record.quotationNumber,
      customerName: record.Custmer_Name || "Walk-in Customer",
      total: record.Total,
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    setError(null);
    try {
      await apiClient.delete(`/sales/quotations/${deleteTarget.id}`);
      const deletedNo = deleteTarget.quotationNumber || "";
      setDeleteTarget(null);
      setNotice(`Quotation ${deletedNo} deleted successfully.`);
      await fetchData({ isRefresh: true });
    } catch (err) {
      setDeleteError(
        err?.response?.data?.message || err?.message || "Failed to delete quotation"
      );
    } finally {
      setDeleting(false);
    }
  };

  const fetchMatchingForExport = async () => {
    const params = searchTerm.trim() ? { search: searchTerm.trim() } : {};
    const res = await apiClient.get("/sales/quotations", { params });
    const items = res.data?.data?.items || [];
    return items.map(mapQuotationRow);
  };

  const handlePdfExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchMatchingForExport();
      if (rows.length === 0) {
        setNotice("No matching quotations found to export.");
        return;
      }
      exportQuotationsToPdf(rows, { search: searchTerm.trim() });
    } catch (err) {
      setError(
        err?.response?.data?.message || err?.message || "Failed to export quotations to PDF"
      );
    } finally {
      setExporting(false);
    }
  };

  const handleExcelExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const rows = await fetchMatchingForExport();
      if (rows.length === 0) {
        setNotice("No matching quotations found to export.");
        return;
      }
      exportQuotationsToExcel(rows);
    } catch (err) {
      setError(
        err?.response?.data?.message || err?.message || "Failed to export quotations to Excel"
      );
    } finally {
      setExporting(false);
    }
  };

  const filtered = dataSource.filter((q) => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return true;
    return (
      q.quotationNumber.toLowerCase().includes(term) ||
      q.Product_Name.toLowerCase().includes(term) ||
      q.Custmer_Name.toLowerCase().includes(term) ||
      q.customerPhone.toLowerCase().includes(term) ||
      (q.raw?.items || []).some(
        (it) =>
          String(it.articleCode || "").toLowerCase().includes(term) ||
          String(it.sku || "").toLowerCase().includes(term)
      )
    );
  });

  const receiptBranding = resolveReceiptBranding(settings);
  const logoSrc = settings?.logo ? resolveMediaUrl(settings.logo) : "/assets/img/logo.png";

  const columns = [
    {
      title: "Quotation #",
      dataIndex: "quotationNumber",
      sorter: (a, b) => a.quotationNumber.localeCompare(b.quotationNumber),
      render: (text, record) => (
        <button
          type="button"
          className="btn btn-link p-0 fw-semibold text-primary text-decoration-none"
          onClick={() => handleOpenPreview(record)}
        >
          {text}
        </button>
      ),
    },
    {
      title: "Articles",
      dataIndex: "Product_Name",
      sorter: (a, b) => a.Product_Name.localeCompare(b.Product_Name),
      render: (text, record) => (
        <div>
          <span className="badge bg-light text-dark border me-2">
            {record.itemCount} {record.itemCount === 1 ? "article" : "articles"}
          </span>
          <span className="text-truncate d-inline-block" style={{ maxWidth: 220, verticalAlign: "middle" }}>
            {text}
          </span>
        </div>
      ),
    },
    {
      title: "Customer",
      dataIndex: "Custmer_Name",
      sorter: (a, b) => a.Custmer_Name.localeCompare(b.Custmer_Name),
      render: (text, record) => (
        <div>
          <div className="fw-medium">{text}</div>
          {(record.customerPhone || record.customerType) && (
            <div className="text-muted small">
              {record.customerType ? CUSTOMER_TYPE_LABELS[record.customerType] || record.customerType : ""}
              {record.customerType && record.customerPhone ? " • " : ""}
              {record.customerPhone}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "Total",
      dataIndex: "Total",
      sorter: (a, b) => a.totalAmountNum - b.totalAmountNum,
      render: (text) => <span className="fw-semibold">{text}</span>,
    },
    {
      title: "Date / Valid Until",
      dataIndex: "Date",
      sorter: (a, b) => a.createdAtMs - b.createdAtMs,
      render: (text, record) => (
        <div>
          <div>{text}</div>
          {record.validUntilLabel !== "—" && (
            <div className="text-muted small">Valid: {record.validUntilLabel}</div>
          )}
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "Status",
      sorter: (a, b) => a.Status.localeCompare(b.Status),
      render: (text) => (
        <span className={`badge ${text === "CONVERTED" ? "bg-success" : "bg-warning text-dark"} badge-xs`}>
          {text}
        </span>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      className: "action-table-data",
      render: (_, record) => {
        const isConverted = record.Status === "CONVERTED";
        const isPrinting = printingQuotationId === record.id;
        const isEditingLoading = editingQuotationId === record.id;
        const editDisabled = isConverted || isEditingLoading;
        const deleteDisabled = isConverted || !canDeleteQuotation;
        const editTooltip = isConverted
          ? "Converted quotations cannot be edited because they are linked to a completed sale"
          : "Edit Quotation";
        const deleteTooltip = isConverted
          ? "Converted quotations cannot be deleted because they are linked to a completed sale"
          : !canDeleteQuotation
            ? "Only Admin or Store Manager can delete quotations"
            : "Delete Quotation";

        return (
          <div className="action-table-data">
            <div className="edit-delete-action quotation-actions-row">
              {!isConverted && (
                <button
                  type="button"
                  className="quotation-action-icon-btn text-success"
                  title="Place Order"
                  aria-label="Place Order"
                  disabled={loadingPlaceOrderId === record.id}
                  onClick={() => handleOpenPlaceOrder(record)}
                >
                  {loadingPlaceOrderId === record.id ? (
                    <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                  ) : (
                    <i className="ti ti-shopping-cart-check" aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="button"
                className="quotation-action-icon-btn"
                title="View Quotation"
                aria-label="View Quotation"
                onClick={() => handleOpenPreview(record)}
              >
                <Eye size={14} className="feather-view" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="quotation-action-icon-btn"
                title="Print Quotation"
                aria-label="Print Quotation"
                disabled={isPrinting}
                onClick={() => handlePrintQuotation(record)}
              >
                {isPrinting ? (
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                ) : (
                  <Printer size={14} className="feather-printer" aria-hidden="true" />
                )}
              </button>
              {canEditOperationalRecords() && (
                <span
                  className="d-inline-flex"
                  title={editTooltip}
                  style={{ cursor: editDisabled ? "not-allowed" : "pointer" }}
                >
                  <button
                    type="button"
                    className="quotation-action-icon-btn"
                    style={{ pointerEvents: editDisabled ? "none" : "auto" }}
                    title={editTooltip}
                    aria-label={editTooltip}
                    disabled={editDisabled}
                    onClick={() => openEditModal(record)}
                  >
                    {isEditingLoading ? (
                      <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                    ) : (
                      <Edit size={14} className="feather-edit" aria-hidden="true" />
                    )}
                  </button>
                </span>
              )}
              {canDeleteOperationalRecords() && (
                <span
                  className="d-inline-flex"
                  title={deleteTooltip}
                  style={{ cursor: deleteDisabled ? "not-allowed" : "pointer" }}
                >
                  <button
                    type="button"
                    className="quotation-action-icon-btn confirm-text"
                    style={{ pointerEvents: deleteDisabled ? "none" : "auto" }}
                    title={deleteTooltip}
                    aria-label={deleteTooltip}
                    disabled={deleteDisabled}
                    onClick={() => openDeleteModal(record)}
                  >
                    <Trash2 size={14} className="feather-trash-2" aria-hidden="true" />
                  </button>
                </span>
              )}
            </div>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      {/* Dedicated Print CSS & Product List-matched Action Icon Styling */}
      <style>{`
        .quotation-actions-row {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: nowrap;
          gap: 8px;
        }
        .quotation-action-icon-btn {
          width: 30px;
          height: 30px;
          padding: 8px;
          border: 1px solid #e6eaed;
          background-color: #ffffff;
          border-radius: 5px;
          color: #092c4c;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          line-height: 1;
          transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
          cursor: pointer;
        }
        .quotation-action-icon-btn svg {
          width: 14px;
          height: 14px;
          color: #092c4c;
        }
        .quotation-action-icon-btn:hover:not(:disabled) {
          background-color: #e6eaed;
          border-color: #d6dde2;
          color: #092c4c;
        }
        .quotation-action-icon-btn:focus-visible {
          outline: 2px solid #0d6efd;
          outline-offset: 2px;
        }
        .quotation-action-icon-btn:disabled {
          opacity: 0.45;
          background-color: #f8f9fa;
          border-color: #e6eaed;
          cursor: not-allowed;
        }
        .quotation-editor-modal-root {
          background-color: rgba(0, 0, 0, 0.55);
          overflow: hidden !important;
          display: flex !important;
          align-items: center;
          justify-content: center;
          padding: 16px;
        }
        .quotation-editor-modal-root .modal-dialog {
          width: 100%;
          max-width: 1140px;
          margin: 0 auto;
          max-height: 90vh;
          max-height: 90dvh;
          display: flex;
          flex-direction: column;
        }
        .quotation-editor-modal-root .modal-content {
          display: flex;
          flex-direction: column;
          max-height: 90vh;
          max-height: 90dvh;
          overflow: hidden;
        }
        .quotation-editor-modal-root .quotation-editor-form {
          display: flex;
          flex-direction: column;
          flex: 1 1 auto;
          min-height: 0;
          overflow: hidden;
        }
        .quotation-editor-modal-root .modal-header {
          flex: 0 0 auto;
          background-color: #ffffff;
          border-bottom: 1px solid #e6eaed;
          z-index: 2;
        }
        .quotation-editor-modal-root .modal-body {
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
        }
        .quotation-editor-modal-root .modal-footer {
          flex: 0 0 auto;
          background-color: #ffffff;
          border-top: 1px solid #e6eaed;
          z-index: 2;
        }
        @media (max-width: 576px) {
          .quotation-editor-modal-root {
            padding: 8px;
          }
          .quotation-editor-modal-root .modal-dialog,
          .quotation-editor-modal-root .modal-content {
            max-height: 94vh;
            max-height: 94dvh;
          }
        }
        @page {
          size: A4 portrait;
          margin: 0;
        }
        @media print {
          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            overflow: visible !important;
            background: #fff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body * {
            visibility: hidden !important;
          }
          .header,
          .sidebar,
          .two-col-bar,
          .footer,
          .page-header,
          .no-print {
            display: none !important;
          }
          .quotation-print-modal-root {
            position: static !important;
            background: #fff !important;
            overflow: visible !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .quotation-print-modal-root .modal-dialog,
          .quotation-print-modal-root .modal-content,
          .quotation-print-modal-root .modal-body {
            max-width: none !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: #fff !important;
          }
          #quotation-details-printable,
          #quotation-details-printable * {
            visibility: visible !important;
          }
          #quotation-details-printable {
            position: static !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 12mm 14mm !important;
            border: none !important;
            box-shadow: none !important;
            background: #fff !important;
            box-sizing: border-box !important;
          }
          #quotation-details-printable table {
            page-break-inside: auto !important;
          }
          #quotation-details-printable tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          #quotation-details-printable thead {
            display: table-header-group !important;
          }
        }
      `}</style>

      <div className="page-wrapper no-print">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Quotation Maker</h4>
                <h6>Create multi-article M. Bilal Collection quotations, print, export PDF, or convert to sale</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <TooltipIcons onPdf={handlePdfExport} onExcel={handleExcelExport} />
              <RefreshIcon onClick={handleRefresh} loading={refreshing} />
              <CollapesIcon />
            </ul>
            <div className="page-btn">
              <button type="button" className="btn btn-primary" onClick={openCreateModal}>
                <i className="ti ti-circle-plus me-1"></i> Create Quotation
              </button>
            </div>
          </div>

          <div className="card table-list-card">
            <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-2">
              <div className="search-set">
                <div className="search-input">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Search by Quotation #, Article Code, SKU, Customer..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
              </div>
              {(refreshing || exporting) && (
                <div className="text-muted small d-flex align-items-center gap-2">
                  <span className="spinner-border spinner-border-sm text-primary" role="status" />
                  <span>{exporting ? "Exporting..." : "Refreshing..."}</span>
                </div>
              )}
            </div>
            <div className="card-body">
              {error && <div className="alert alert-danger">{error}</div>}
              {notice && <div className="alert alert-success">{notice}</div>}
              <div className="table-responsive">
                {loading && (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" />
                  </div>
                )}
                {!loading && !error && filtered.length === 0 && (
                  <div className="text-center py-5 text-muted">
                    No quotations found. Click <strong>Create Quotation</strong> to build a multi-article quotation.
                  </div>
                )}
                {!loading && filtered.length > 0 && (
                  <Table columns={columns} dataSource={filtered} hideSearch />
                )}
              </div>
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {/* CREATE / EDIT / DUPLICATE MULTI-ARTICLE QUOTATION MODAL */}
      {editorOpen && (
        <div
          className="modal fade show d-block no-print quotation-editor-modal-root"
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-dialog modal-xl">
            <div className="modal-content">
              <div className="modal-header">
                <div>
                  <h4 className="modal-title mb-0">
                    {form.id
                      ? `Edit Quotation — ${form.quotationNumber || ""}`
                      : form.duplicatedFrom
                        ? `New Draft Quotation (from ${form.duplicatedFrom})`
                        : "Create Multi-Article Quotation"}
                  </h4>
                  <small className="text-muted">
                    M. Bilal Collection • Creating or editing a quotation does not deduct stock or create a sale.
                  </small>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  onClick={() => setEditorOpen(false)}
                />
              </div>

              <form className="quotation-editor-form" onSubmit={handleSaveQuotation}>
                <div className="modal-body">
                  {formError && <div className="alert alert-danger py-2">{formError}</div>}
                  {formNotice && <div className="alert alert-info py-2">{formNotice}</div>}

                  {/* Customer & Validity Row */}
                  <div className="row g-3 mb-3">
                    <div className="col-lg-6 col-md-12">
                      <label className="form-label fw-semibold">Customer</label>
                      <div className="d-flex gap-2">
                        <select
                          className="form-select"
                          value={form.customerId}
                          onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                        >
                          <option value="">Walk-in Customer</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.customerType ? ` (${CUSTOMER_TYPE_LABELS[c.customerType] || c.customerType})` : ""}
                              {c.phone ? ` — ${c.phone}` : ""}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-outline-primary text-nowrap"
                          onClick={() => {
                            setShowAddCustomer((v) => !v);
                            setCustomerFormError(null);
                          }}
                        >
                          <i className="ti ti-user-plus me-1" />
                          {showAddCustomer ? "Close" : "Add Customer"}
                        </button>
                      </div>
                      {selectedCustomerObj && (
                        <div className="small text-muted mt-1">
                          {selectedCustomerObj.customerType && (
                            <span className="badge bg-light text-dark border me-2">
                              {CUSTOMER_TYPE_LABELS[selectedCustomerObj.customerType] || selectedCustomerObj.customerType}
                            </span>
                          )}
                          {selectedCustomerObj.phone && <span className="me-2">Phone: {selectedCustomerObj.phone}</span>}
                          {selectedCustomerObj.address && <span>Address: {selectedCustomerObj.address}</span>}
                        </div>
                      )}
                    </div>

                    <div className="col-lg-3 col-md-6">
                      <label className="form-label fw-semibold">Valid Until (Optional)</label>
                      <input
                        type="date"
                        className="form-control"
                        value={form.validUntil}
                        onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                      />
                    </div>

                    <div className="col-lg-3 col-md-6">
                      <label className="form-label fw-semibold">Quotation #</label>
                      <input
                        type="text"
                        className="form-control bg-light"
                        value={form.quotationNumber || "Auto-generated (QT-YYYYMMDD-NNNN)"}
                        readOnly
                      />
                    </div>
                  </div>

                  {/* Inline Add Customer Panel */}
                  {showAddCustomer && (
                    <div className="card border-primary mb-3 bg-light">
                      <div className="card-body py-3">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <h6 className="mb-0 fw-bold">Quick Add Customer</h6>
                          <small className="text-muted">Saves to customer database &amp; auto-selects</small>
                        </div>
                        {customerFormError && (
                          <div className="alert alert-danger py-1 mb-2 small">{customerFormError}</div>
                        )}
                        <div className="row g-2">
                          <div className="col-md-3">
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Customer Name *"
                              value={customerForm.name}
                              onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })}
                            />
                          </div>
                          <div className="col-md-3">
                            <select
                              className="form-select form-select-sm"
                              value={customerForm.customerType}
                              onChange={(e) =>
                                setCustomerForm({ ...customerForm, customerType: e.target.value })
                              }
                            >
                              {CUSTOMER_TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-md-2">
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Phone *"
                              value={customerForm.phone}
                              onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })}
                            />
                          </div>
                          <div className="col-md-2">
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Address (optional)"
                              value={customerForm.address}
                              onChange={(e) =>
                                setCustomerForm({ ...customerForm, address: e.target.value })
                              }
                            />
                          </div>
                          <div className="col-md-2 d-grid">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={creatingCustomer}
                              onClick={handleCreateInlineCustomer}
                            >
                              {creatingCustomer ? "Saving..." : "Save Customer"}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Search & Add Article Bar */}
                  <div className="card border mb-3">
                    <div className="card-body py-3">
                      <label className="form-label fw-semibold mb-2">
                        Add Articles / Products <span className="text-danger">*</span>
                      </label>
                      <div className="row g-2 align-items-center">
                        <div className="col-lg-5 col-md-6">
                          <input
                            type="text"
                            className="form-control"
                            placeholder="Search by Article Code, SKU, Barcode, or Product Name..."
                            value={articleQuery}
                            onChange={(e) => setArticleQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddSelectedArticle();
                              }
                            }}
                          />
                        </div>
                        <div className="col-lg-5 col-md-6">
                          <select
                            className="form-select"
                            value={selectedArticleId}
                            onChange={(e) => setSelectedArticleId(e.target.value)}
                          >
                            <option value="">
                              {searchingArticles
                                ? "Searching articles..."
                                : `Select from ${articleResults.length} matching article(s)...`}
                            </option>
                            {articleResults.map((p) => (
                              <option key={p.id} value={p.id}>
                                [{p.articleCode || p.sku || "NO-CODE"}] {p.name} — Rs{" "}
                                {Number(p.sellingPrice || 0).toLocaleString("en-PK")}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-lg-2 col-md-12 d-grid">
                          <button
                            type="button"
                            className="btn btn-dark"
                            onClick={handleAddSelectedArticle}
                          >
                            <i className="ti ti-plus me-1" />
                            Add Article
                          </button>
                        </div>
                      </div>

                      {/* Quick click suggestions when typing */}
                      {articleQuery.trim() && articleResults.length > 0 && (
                        <div className="mt-2 d-flex flex-wrap gap-1">
                          {articleResults.slice(0, 6).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              onClick={() => addArticleToForm(p)}
                            >
                              + <strong>{p.articleCode || p.sku || "ITEM"}</strong> — {p.name} (Rs{" "}
                              {Number(p.sellingPrice || 0).toLocaleString("en-PK")})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Multi-Article Line Items Table */}
                  <div className="table-responsive mb-3">
                    <table className="table table-bordered align-middle mb-0">
                      <thead className="table-light">
                        <tr>
                          <th style={{ width: 56 }} className="text-center">Sr #</th>
                          <th>Article Code</th>
                          <th style={{ width: 110 }} className="text-center">Qty</th>
                          <th style={{ width: 145 }} className="text-end">Rate (Rs)</th>
                          <th
                            style={{ width: 165 }}
                            className="text-end"
                            title="Discount amount applied to each individual unit. Total discount is calculated by multiplying quantity by this amount."
                          >
                            Item Disc / Pcs (Rs){" "}
                            <i
                              className="ti ti-info-circle text-muted"
                              style={{ cursor: "help" }}
                              title="Discount amount applied to each individual unit. Total discount is calculated by multiplying quantity by this amount."
                            />
                          </th>
                          <th style={{ width: 150 }} className="text-end">Line Total</th>
                          <th style={{ width: 76 }} className="text-center">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {form.items.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="text-center text-muted py-4">
                              No articles added yet. Search above and click <strong>Add Article</strong> to add multiple products.
                            </td>
                          </tr>
                        ) : (
                          form.items.map((row, idx) => {
                            const line = calculateQuotationLine(row);
                            const exceedsRate = Number(row.unitDiscount || 0) > Number(row.unitPrice || 0);
                            return (
                              <tr key={`${row.productId}-${idx}`}>
                                <td className="text-center fw-semibold">{idx + 1}</td>
                                <td>
                                  <span className="badge bg-light text-dark border fw-semibold">
                                    {row.articleCode || row.sku || "—"}
                                  </span>
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    className="form-control form-control-sm text-center"
                                    value={row.quantity}
                                    onChange={(e) => updateItemField(idx, "quantity", e.target.value)}
                                    required
                                  />
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    className="form-control form-control-sm text-end"
                                    value={row.unitPrice}
                                    onChange={(e) => updateItemField(idx, "unitPrice", e.target.value)}
                                    required
                                  />
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    max={Number(row.unitPrice || 0)}
                                    step="0.01"
                                    className={`form-control form-control-sm text-end ${exceedsRate ? "is-invalid" : ""}`}
                                    value={row.unitDiscount ?? "0"}
                                    title="Discount amount applied to each individual unit. Total discount is calculated by multiplying quantity by this amount."
                                    onChange={(e) => updateItemField(idx, "unitDiscount", e.target.value)}
                                  />
                                  {line.totalDiscount > 0 && (
                                    <div
                                      className="text-end text-muted mt-1"
                                      style={{ fontSize: "11px", lineHeight: 1.1 }}
                                      title={`Total Item Discount: ${line.quantity} × Rs ${line.unitDiscount} = ${fmtPkr(line.totalDiscount)}`}
                                    >
                                      Total Disc: -{fmtPkr(line.totalDiscount)}
                                    </div>
                                  )}
                                </td>
                                <td className="text-end fw-bold">{fmtPkr(line.lineTotal)}</td>
                                <td className="text-center">
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    title="Remove article"
                                    onClick={() => removeItemRow(idx)}
                                  >
                                    <i className="ti ti-trash" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                      {form.items.length > 0 && (
                        <tfoot className="table-light">
                          <tr>
                            <th colSpan={2} className="text-end">
                              Total ({form.items.length} {form.items.length === 1 ? "article" : "articles"})
                            </th>
                            <th className="text-center">{formTotals.totalQuantity}</th>
                            <th className="text-end">
                              {formTotals.totalItemDiscount > 0 ? (
                                <span className="text-danger small fw-semibold">
                                  Item Disc: -{fmtPkr(formTotals.totalItemDiscount)}
                                </span>
                              ) : (
                                ""
                              )}
                            </th>
                            <th className="text-end">Subtotal</th>
                            <th className="text-end">{fmtPkr(formTotals.subtotal)}</th>
                            <th />
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>

                  {/* Notes & Overall Totals */}
                  <div className="row g-3">
                    <div className="col-lg-7">
                      <label className="form-label fw-semibold">Notes / Terms (Optional)</label>
                      <textarea
                        className="form-control"
                        rows={4}
                        placeholder="Delivery timeline, payment terms, validity conditions..."
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      />
                    </div>
                    <div className="col-lg-5">
                      <div className="card border mb-0">
                        <div className="card-body py-3">
                          <div className="row g-2 mb-2 align-items-center">
                            <div className="col-6">
                              <label className="form-label mb-0 small fw-semibold">Overall Discount (Rs)</label>
                            </div>
                            <div className="col-6">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control form-control-sm text-end"
                                value={form.discountAmount}
                                onChange={(e) => setForm({ ...form, discountAmount: e.target.value })}
                              />
                            </div>
                          </div>
                          <div className="row g-2 mb-3 align-items-center">
                            <div className="col-6">
                              <label className="form-label mb-0 small fw-semibold">Sales Tax (Rs)</label>
                            </div>
                            <div className="col-6">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="form-control form-control-sm text-end"
                                value={form.taxAmount}
                                onChange={(e) => setForm({ ...form, taxAmount: e.target.value })}
                              />
                            </div>
                          </div>
                          <hr className="my-2" />
                          <div className="d-flex justify-content-between small mb-1">
                            <span>Subtotal:</span>
                            <span className="fw-semibold">{fmtPkr(formTotals.subtotal)}</span>
                          </div>
                          {formTotals.overallDiscount > 0 && (
                            <div className="d-flex justify-content-between small text-danger mb-1">
                              <span>Overall Discount:</span>
                              <span>-{fmtPkr(formTotals.overallDiscount)}</span>
                            </div>
                          )}
                          {formTotals.taxAmount > 0 && (
                            <div className="d-flex justify-content-between small mb-1">
                              <span>Sales Tax:</span>
                              <span>{fmtPkr(formTotals.taxAmount)}</span>
                            </div>
                          )}
                          <div className="d-flex justify-content-between fs-16 fw-bold border-top pt-2 mt-1">
                            <span>Grand Total:</span>
                            <span className="text-primary">{fmtPkr(formTotals.grandTotal)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setEditorOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting
                      ? "Saving..."
                      : form.id
                        ? "Save Changes"
                        : "Save Quotation"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* VIEW & PRINT BRANDED A4 QUOTATION MODAL */}
      {previewQuotation && (
        <div
          className="modal fade show d-block quotation-print-modal-root"
          style={{ backgroundColor: "rgba(0,0,0,0.6)", overflowY: "auto" }}
          tabIndex={-1}
        >
          <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header no-print">
                <h5 className="modal-title fw-bold">
                  Quotation Preview — {previewQuotation.quotationNumber}
                </h5>
                <div className="d-flex gap-2 align-items-center">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    onClick={() => handleDownloadSinglePdf(previewQuotation)}
                  >
                    <i className="ti ti-download me-1" />
                    Download PDF
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => window.print()}
                  >
                    <i className="ti ti-printer me-1" />
                    Print Quotation
                  </button>
                  {previewQuotation.status === "CONVERTED" ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-dark"
                      title="Create a new editable draft quotation from this converted quotation"
                      onClick={() => openDuplicateDraftModal(previewQuotation)}
                    >
                      <i className="ti ti-copy me-1" />
                      Duplicate as New Draft
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-info"
                        onClick={() => {
                          const target = previewQuotation;
                          setPreviewQuotation(null);
                          openEditModal(target);
                        }}
                      >
                        <i className="ti ti-edit me-1" />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-success"
                        disabled={loadingPlaceOrderId === previewQuotation.id}
                        onClick={() => handleOpenPlaceOrder(previewQuotation)}
                      >
                        <i className="ti ti-shopping-cart-check me-1" />
                        {loadingPlaceOrderId === previewQuotation.id ? "Loading..." : "Place Order"}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn-close"
                    aria-label="Close"
                    onClick={() => setPreviewQuotation(null)}
                  />
                </div>
              </div>

              <div className="modal-body">
                {previewQuotation.status === "CONVERTED" && (
                  <div className="alert alert-info d-flex align-items-center justify-content-between flex-wrap gap-2 py-2 mb-3 no-print">
                    <div className="small">
                      <strong>Read-Only Converted Quotation:</strong> This quotation is linked to a completed sale and cannot be edited or deleted. Use <strong>Duplicate as New Draft</strong> to create a new editable quotation.
                    </div>
                  </div>
                )}
                <div
                  id="quotation-details-printable"
                  style={{
                    fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif",
                    fontSize: "13px",
                    color: "#111",
                    backgroundColor: "#fff",
                    width: "100%",
                    maxWidth: "820px",
                    margin: "0 auto",
                    lineHeight: 1.45,
                    padding: "18px 22px",
                    border: "1px solid #222",
                  }}
                >
                  {/* HEADER: Official M. BILAL Logo + M. Bilal Collection + Single-line QUOTATION Badge */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      borderBottom: "2px solid #111",
                      paddingBottom: "10px",
                      marginBottom: "12px",
                      gap: "12px",
                    }}
                  >
                    <div style={{ flex: "0 0 110px", textAlign: "left" }}>
                      <img
                        src={logoSrc}
                        alt="M. BILAL Logo"
                        style={{
                          maxHeight: "64px",
                          maxWidth: "120px",
                          objectFit: "contain",
                        }}
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </div>

                    <div style={{ flex: 1, textAlign: "center" }}>
                      <h2
                        style={{
                          margin: 0,
                          fontWeight: 900,
                          fontSize: "26px",
                          letterSpacing: "1.2px",
                          color: "#000",
                          lineHeight: 1.15,
                        }}
                      >
                        {receiptBranding.heading}
                      </h2>
                      {receiptBranding.address && (
                        <div style={{ fontSize: "12px", marginTop: "2px" }}>
                          {receiptBranding.address}
                        </div>
                      )}
                      {(receiptBranding.whatsapp || receiptBranding.email) && (
                        <div style={{ fontSize: "12px", marginTop: "2px" }}>
                          {receiptBranding.whatsapp && <span>WhatsApp: {receiptBranding.whatsapp}</span>}
                          {receiptBranding.whatsapp && receiptBranding.email && <span> &nbsp;|&nbsp; </span>}
                          {receiptBranding.email && <span>{receiptBranding.email}</span>}
                        </div>
                      )}
                      {receiptBranding.website && (
                        <div style={{ fontSize: "11px", color: "#333", marginTop: "2px" }}>
                          {receiptBranding.website}
                        </div>
                      )}
                    </div>

                    <div style={{ flex: "0 0 auto", textAlign: "right" }}>
                      <span
                        style={{
                          display: "inline-block",
                          border: "1.5px solid #111",
                          padding: "4px 12px",
                          fontWeight: 700,
                          fontSize: "12px",
                          letterSpacing: "1px",
                          textTransform: "uppercase",
                          whiteSpace: "nowrap",
                        }}
                      >
                        QUOTATION
                      </span>
                    </div>
                  </div>

                  {/* CUSTOMER & QUOTATION METADATA */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "16px",
                      border: "1px solid #333",
                      padding: "8px 12px",
                      marginBottom: "12px",
                      fontSize: "12.5px",
                    }}
                  >
                    <div>
                      <div>
                        <strong>Customer:</strong>{" "}
                        {previewQuotation.customer?.name ||
                          previewQuotation.customerName ||
                          "Walk-in Customer"}
                      </div>
                      {(previewQuotation.customer?.customerType || previewQuotation.customerType) && (
                        <div>
                          <strong>Type:</strong>{" "}
                          {CUSTOMER_TYPE_LABELS[
                            previewQuotation.customer?.customerType || previewQuotation.customerType
                          ] ||
                            previewQuotation.customer?.customerType ||
                            previewQuotation.customerType}
                        </div>
                      )}
                      {(previewQuotation.customer?.phone || previewQuotation.customerPhone) && (
                        <div>
                          <strong>Phone:</strong>{" "}
                          {previewQuotation.customer?.phone || previewQuotation.customerPhone}
                        </div>
                      )}
                      {(previewQuotation.customer?.address || previewQuotation.customerAddress) && (
                        <div>
                          <strong>Address:</strong>{" "}
                          {previewQuotation.customer?.address || previewQuotation.customerAddress}
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div>
                        <strong>Quotation No:</strong> {previewQuotation.quotationNumber}
                      </div>
                      <div>
                        <strong>Date:</strong>{" "}
                        {previewQuotation.createdAt
                          ? new Date(previewQuotation.createdAt).toLocaleDateString("en-PK", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })
                          : "—"}
                      </div>
                      {previewQuotation.validUntil && (
                        <div>
                          <strong>Valid Until:</strong>{" "}
                          {new Date(previewQuotation.validUntil).toLocaleDateString("en-PK", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </div>
                      )}
                      <div>
                        <strong>Status:</strong> {previewQuotation.status || "PENDING"}
                      </div>
                    </div>
                  </div>

                  {/* ARTICLE-WISE TABLE */}
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      marginBottom: "12px",
                      fontSize: "12.5px",
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: "#f2f2f2" }}>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "center", width: "48px", whiteSpace: "nowrap" }}>
                          Sr #
                        </th>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "left", whiteSpace: "nowrap" }}>
                          Article Code
                        </th>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "center", width: "64px", whiteSpace: "nowrap" }}>
                          Qty
                        </th>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "right", width: "105px", whiteSpace: "nowrap" }}>
                          Rate
                        </th>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "right", width: "120px", whiteSpace: "nowrap" }}>
                          Item Disc / Pcs
                        </th>
                        <th style={{ border: "1px solid #333", padding: "6px 8px", textAlign: "right", width: "115px", whiteSpace: "nowrap" }}>
                          Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(previewQuotation.items || []).map((it, idx) => (
                        <tr key={it.id || idx}>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "center" }}>
                            {idx + 1}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", fontWeight: 600 }}>
                            {safeTrim(it.articleCode) || safeTrim(it.sku) || "—"}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "center" }}>
                            {Number(it.quantity || 0)}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right" }}>
                            {fmtPkr(it.unitPrice || 0)}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right" }}>
                            {formatPerUnitDiscountDisplay(it.discountAmount, it.quantity, fmtPkr)}
                          </td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                            {fmtPkr(it.totalPrice || 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* SUMMARY & TOTALS */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 270px",
                      gap: "16px",
                      alignItems: "start",
                      pageBreakInside: "avoid",
                      breakInside: "avoid",
                    }}
                  >
                    <div style={{ border: "1px solid #333", padding: "8px 10px", fontSize: "12px" }}>
                      <div style={{ fontWeight: 700, borderBottom: "1px solid #ccc", paddingBottom: "4px", marginBottom: "6px" }}>
                        Quotation Summary
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span>Total Articles:</span>
                        <strong>{(previewQuotation.items || []).length}</strong>
                      </div>
                      <div className="d-flex justify-content-between mb-1">
                        <span>Total Quantity:</span>
                        <strong>
                          {(previewQuotation.items || []).reduce(
                            (sum, it) => sum + Number(it.quantity || 0),
                            0
                          )}
                        </strong>
                      </div>
                      {safeTrim(previewQuotation.notes) && (
                        <div style={{ marginTop: "8px", paddingTop: "6px", borderTop: "1px dashed #ccc", whiteSpace: "pre-line" }}>
                          <strong>Notes / Terms:</strong> {previewQuotation.notes}
                        </div>
                      )}
                    </div>

                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                      <tbody>
                        <tr>
                          <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Subtotal</td>
                          <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                            {fmtPkr(previewQuotation.subtotal || 0)}
                          </td>
                        </tr>
                        {Number(previewQuotation.discountAmount || 0) > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Overall Discount</td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                              -{fmtPkr(previewQuotation.discountAmount)}
                            </td>
                          </tr>
                        )}
                        {Number(previewQuotation.taxAmount || 0) > 0 && (
                          <tr>
                            <td style={{ border: "1px solid #333", padding: "5px 8px" }}>Sales Tax</td>
                            <td style={{ border: "1px solid #333", padding: "5px 8px", textAlign: "right", fontWeight: 600 }}>
                              {fmtPkr(previewQuotation.taxAmount)}
                            </td>
                          </tr>
                        )}
                        <tr style={{ backgroundColor: "#f2f2f2" }}>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", fontWeight: 800, fontSize: "14px" }}>
                            Grand Total
                          </td>
                          <td style={{ border: "1.5px solid #111", padding: "6px 8px", textAlign: "right", fontWeight: 800, fontSize: "14px" }}>
                            {fmtPkr(previewQuotation.totalAmount || 0)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* CLEAN QUOTATION FOOTER */}
                  <div
                    style={{
                      marginTop: "14px",
                      paddingTop: "8px",
                      borderTop: "1.5px solid #111",
                      textAlign: "center",
                      fontSize: "11px",
                      color: "#333",
                      pageBreakInside: "avoid",
                      breakInside: "avoid",
                    }}
                  >
                    This is a price quotation prepared by M. Bilal Collection and does not constitute a tax invoice or stock reservation.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PLACE ORDER & PAYMENT MODAL (Reuses POS Checkout & Credit Payment UI + Logic) */}
      <CheckoutModal
        isOpen={Boolean(placeOrderQuotation)}
        quotationOrder={placeOrderQuotation}
        onClose={() => setPlaceOrderQuotation(null)}
        onSuccess={handlePlaceOrderSuccess}
      />

      {/* SALE INVOICE PREVIEW & PRINT MODAL AFTER ORDER CONFIRMATION */}
      <ThermalReceiptModal
        isOpen={Boolean(completedSaleInvoice)}
        saleData={completedSaleInvoice}
        onClose={() => setCompletedSaleInvoice(null)}
      />

      {/* IN-APP DELETE QUOTATION CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="modal fade show d-block no-print"
          style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-quotation-modal-title"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 id="delete-quotation-modal-title" className="modal-title fw-bold text-danger">
                  <i className="ti ti-alert-triangle me-2" />
                  Delete Quotation
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Close"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                  }}
                />
              </div>
              <div className="modal-body">
                {deleteError && <div className="alert alert-danger py-2">{deleteError}</div>}
                <p className="mb-3">
                  Are you sure you want to permanently delete this pending quotation? This action cannot be undone.
                </p>
                <div className="border rounded p-3 bg-light small">
                  <div className="d-flex justify-content-between mb-1">
                    <span className="text-muted">Quotation #:</span>
                    <strong>{deleteTarget.quotationNumber}</strong>
                  </div>
                  <div className="d-flex justify-content-between mb-1">
                    <span className="text-muted">Customer:</span>
                    <strong>{deleteTarget.customerName}</strong>
                  </div>
                  <div className="d-flex justify-content-between">
                    <span className="text-muted">Total Amount:</span>
                    <strong className="text-primary">{deleteTarget.total}</strong>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                >
                  {deleting ? (
                    <>
                      <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
                      Deleting...
                    </>
                  ) : (
                    <>
                      <i className="ti ti-trash me-1" />
                      Confirm Delete
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default QuotationList;
