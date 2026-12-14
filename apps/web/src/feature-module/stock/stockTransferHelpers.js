import { getCurrentUserFromStorage, isMultiBranchUser } from "./manageStockFilters";

export { getCurrentUserFromStorage, isMultiBranchUser };

export function isInternalStoreLocation(warehouse) {
  if (!warehouse) return false;
  if (warehouse.isInternalStoreLocation === true) return true;
  return Boolean(
    warehouse.storeId &&
      String(warehouse.code || "")
        .trim()
        .toUpperCase()
        .startsWith("STR-INV-")
  );
}

export function getActiveWarehouses(warehouses) {
  return (Array.isArray(warehouses) ? warehouses : []).filter((w) => w && w.isActive !== false);
}

export function getIndependentWarehouses(warehouses) {
  return getActiveWarehouses(warehouses).filter((w) => !isInternalStoreLocation(w));
}

export function getActiveStores(stores) {
  return (Array.isArray(stores) ? stores : []).filter((s) => s && s.isActive !== false);
}

export function getEligibleSourceWarehouses(warehouses, user) {
  const active = getActiveWarehouses(warehouses);
  if (isMultiBranchUser(user)) return active;
  const assignedStoreId = user?.storeId ? String(user.storeId).trim() : "";
  if (!assignedStoreId) return [];
  return active.filter((w) => w.storeId === assignedStoreId);
}

export function getEligibleSourceStores(stores, user) {
  const active = getActiveStores(stores);
  if (isMultiBranchUser(user)) return active;
  const assignedStoreId = user?.storeId ? String(user.storeId).trim() : "";
  if (!assignedStoreId) return [];
  return active.filter((s) => s.id === assignedStoreId);
}

/**
 * Resolves a UI transfer endpoint (Warehouse or Store) to its underlying active warehouse.
 * - Never matches by store name; uses persisted warehouse.storeId exclusively.
 * - Returns status: "RESOLVED" | "NEEDS_SELECTION" | "NEEDS_WAREHOUSE_PICK" | "NO_LINKED_WAREHOUSE"
 */
export function resolveEndpointWarehouse({
  locationType,
  warehouseId,
  storeId,
  warehouses,
  stores,
}) {
  const activeWarehouses = getActiveWarehouses(warehouses);
  const activeStores = getActiveStores(stores);

  if (locationType === "STORE") {
    if (!storeId) {
      return {
        status: "NEEDS_SELECTION",
        warehouseId: "",
        warehouse: null,
        store: null,
        linkedWarehouses: [],
        error: "",
      };
    }
    const store = activeStores.find((s) => s.id === storeId) || null;
    if (!store) {
      return {
        status: "NO_LINKED_WAREHOUSE",
        warehouseId: "",
        warehouse: null,
        store: null,
        linkedWarehouses: [],
        error: "Selected store is inactive or unavailable.",
      };
    }

    const linkedWarehouses = activeWarehouses.filter((w) => w.storeId === store.id);
    if (linkedWarehouses.length === 0) {
      return {
        status: "NO_LINKED_WAREHOUSE",
        warehouseId: "",
        warehouse: null,
        store,
        linkedWarehouses: [],
        error: `Store "${store.name}" has no active linked inventory warehouse configured. Link an active warehouse in Warehouse Management before transferring stock.`,
      };
    }

    if (linkedWarehouses.length === 1) {
      return {
        status: "RESOLVED",
        warehouseId: linkedWarehouses[0].id,
        warehouse: linkedWarehouses[0],
        store,
        linkedWarehouses,
        error: "",
      };
    }

    // Multiple linked warehouses -> explicit warehouse selection required
    const picked = linkedWarehouses.find((w) => w.id === warehouseId) || null;
    if (!picked) {
      return {
        status: "NEEDS_WAREHOUSE_PICK",
        warehouseId: "",
        warehouse: null,
        store,
        linkedWarehouses,
        error: `Store "${store.name}" has ${linkedWarehouses.length} linked warehouses. Select the specific warehouse to use.`,
      };
    }

    return {
      status: "RESOLVED",
      warehouseId: picked.id,
      warehouse: picked,
      store,
      linkedWarehouses,
      error: "",
    };
  }

  // WAREHOUSE mode
  if (!warehouseId) {
    return {
      status: "NEEDS_SELECTION",
      warehouseId: "",
      warehouse: null,
      store: null,
      linkedWarehouses: [],
      error: "",
    };
  }
  const wh = activeWarehouses.find((w) => w.id === warehouseId) || null;
  if (!wh) {
    return {
      status: "NEEDS_SELECTION",
      warehouseId: "",
      warehouse: null,
      store: null,
      linkedWarehouses: [],
      error: "Selected warehouse is inactive or unavailable.",
    };
  }
  return {
    status: "RESOLVED",
    warehouseId: wh.id,
    warehouse: wh,
    store: null,
    linkedWarehouses: [wh],
    error: "",
  };
}

export function validateTransferEndpoints(fromResolved, toResolved, activeWarehouses) {
  const activeCount = getActiveWarehouses(activeWarehouses).length;
  if (activeCount < 2) {
    return {
      valid: false,
      error:
        "At least two distinct active inventory locations are required to perform a stock transfer.",
    };
  }
  if (fromResolved.status === "NO_LINKED_WAREHOUSE") {
    return { valid: false, error: fromResolved.error };
  }
  if (toResolved.status === "NO_LINKED_WAREHOUSE") {
    return { valid: false, error: toResolved.error };
  }
  if (fromResolved.status === "NEEDS_WAREHOUSE_PICK") {
    return { valid: false, error: fromResolved.error };
  }
  if (toResolved.status === "NEEDS_WAREHOUSE_PICK") {
    return { valid: false, error: toResolved.error };
  }
  if (!fromResolved.warehouseId || !toResolved.warehouseId) {
    return { valid: false, error: "Please select both source and destination locations." };
  }
  if (fromResolved.warehouseId === toResolved.warehouseId) {
    return {
      valid: false,
      error:
        "Source and destination resolve to the same underlying inventory warehouse. Please choose two distinct locations.",
    };
  }
  return { valid: true, error: "" };
}

/**
 * Returns strictly available sellable stock (physical - reserved) at a given warehouse.
 * Excludes reserved, damaged, and in-transit stock.
 */
export function getAvailableSellableStockAtWarehouse(product, warehouseId) {
  if (!product || !warehouseId) return 0;
  const match = (product.warehouses || []).find((w) => w.warehouseId === warehouseId);
  if (!match) return 0;
  if (match.availableQuantity !== undefined && match.availableQuantity !== null) {
    return Math.max(0, Number(match.availableQuantity) || 0);
  }
  const physical = Number(match.quantity ?? 0);
  const reserved = Number(match.reservedQuantity ?? 0);
  return Math.max(0, Math.round((physical - reserved + Number.EPSILON) * 10000) / 10000);
}

/**
 * Filters products to ONLY those with available sellable stock > 0 at the resolved source warehouse,
 * matching Product Name, SKU, Article Code, or Barcode.
 */
export function getTransferableProducts(products, sourceWarehouseId, query = "") {
  if (!sourceWarehouseId) return [];
  const q = String(query || "").trim().toLowerCase();
  return (Array.isArray(products) ? products : []).filter((p) => {
    const avail = getAvailableSellableStockAtWarehouse(p, sourceWarehouseId);
    if (avail <= 0) return false;
    if (!q) return true;
    return (
      (p.name || "").toLowerCase().includes(q) ||
      (p.sku || "").toLowerCase().includes(q) ||
      (p.articleCode || "").toLowerCase().includes(q) ||
      (p.barcode || "").toLowerCase().includes(q)
    );
  });
}

export function formatTransferLocationLabel(name, type = "WAREHOUSE") {
  const cleanName = name || "—";
  return String(type || "WAREHOUSE").toUpperCase() === "STORE"
    ? `${cleanName} (Store)`
    : `${cleanName} (Warehouse)`;
}

export function matchesLocationFilter(transfer, filterValue, side = "from") {
  if (!filterValue || filterValue === "ALL") return true;
  const whId = side === "from" ? transfer.fromWarehouseId : transfer.toWarehouseId;
  const storeId = side === "from" ? transfer.fromStoreId : transfer.toStoreId;

  if (filterValue.startsWith("ST:")) {
    const targetStoreId = filterValue.slice(3);
    return storeId === targetStoreId;
  }
  if (filterValue.startsWith("WH:")) {
    const targetWhId = filterValue.slice(3);
    return whId === targetWhId;
  }
  return whId === filterValue || storeId === filterValue;
}

/**
 * Formats an ISO timestamp strictly in Asia/Karachi (UTC+5):
 * - date: DD/MM/YYYY
 * - time: HH:mm:ss AM/PM
 * - combined: DD/MM/YYYY — HH:mm:ss AM/PM
 * Never falls back to current system time.
 */
export function formatKarachiDateTime(isoValue) {
  if (!isoValue) {
    return { date: "—", time: "", combined: "—", sortMs: 0 };
  }
  const dt = new Date(isoValue);
  if (Number.isNaN(dt.getTime())) {
    return { date: "—", time: "", combined: "—", sortMs: 0 };
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).formatToParts(dt);

  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  const day = get("day");
  const month = get("month");
  const year = get("year");
  const hour = get("hour").padStart(2, "0");
  const minute = get("minute").padStart(2, "0");
  const second = get("second").padStart(2, "0");
  const dayPeriod = get("dayPeriod").toUpperCase();

  const date = `${day}/${month}/${year}`;
  const time = `${hour}:${minute}:${second} ${dayPeriod}`.trim();
  const combined = `${date} — ${time}`;
  return { date, time, combined, sortMs: dt.getTime() };
}

/**
 * Resolves the authoritative transfer timestamp:
 * - DRAFT -> createdAt with label "Draft Created"
 * - Dispatched / In-Transit / Completed / etc. with dispatchedAt -> dispatchedAt (no fallback label)
 * - Historical records without dispatchedAt -> createdAt with label "Created"
 */
export function resolveTransferTimestamp(transfer) {
  const status = String(transfer?.status || "").toUpperCase();
  if (status === "DRAFT") {
    const fmt = formatKarachiDateTime(transfer?.createdAt);
    const label = "Draft Created";
    return {
      ...fmt,
      iso: transfer?.createdAt || null,
      label,
      displayWithLabel: fmt.combined === "—" ? "—" : `${fmt.combined} (${label})`,
    };
  }

  if (transfer?.dispatchedAt) {
    const fmt = formatKarachiDateTime(transfer.dispatchedAt);
    return {
      ...fmt,
      iso: transfer.dispatchedAt,
      label: "",
      displayWithLabel: fmt.combined,
    };
  }

  const fmt = formatKarachiDateTime(transfer?.createdAt);
  const label = fmt.combined === "—" ? "" : "Created";
  return {
    ...fmt,
    iso: transfer?.createdAt || null,
    label,
    displayWithLabel: label ? `${fmt.combined} (${label})` : fmt.combined,
  };
}
