const MULTI_BRANCH_ROLES = new Set(["SUPER_ADMIN", "ADMIN"]);

export function getCurrentUserFromStorage() {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function isCentralInventoryUser(user) {
  if (!user || !user.role) return false;
  return (
    String(user.role).trim().toUpperCase() === "INVENTORY" &&
    String(user.branchScope || "").trim().toUpperCase() === "CENTRAL"
  );
}

export function isMultiBranchUser(user) {
  if (!user || !user.role) return true;
  if (MULTI_BRANCH_ROLES.has(String(user.role).toUpperCase())) return true;
  return isCentralInventoryUser(user);
}

export function formatStoreOptionLabel(store) {
  if (!store) return "";
  const name = store.name || store.id || "";
  return store.isActive === false ? `${name} (Inactive)` : name;
}

export function getAuthorizedStores(stores, user) {
  const list = Array.isArray(stores) ? stores : [];
  if (isMultiBranchUser(user)) {
    return list;
  }
  const assignedStoreId = user?.storeId ? String(user.storeId).trim() : "";
  if (!assignedStoreId) {
    return [];
  }
  return list.filter((s) => s.id === assignedStoreId);
}

export function getWarehousesForStore(warehouses, selectedStore, user) {
  const list = Array.isArray(warehouses) ? warehouses : [];
  let scoped = list;

  if (!isMultiBranchUser(user)) {
    const assignedStoreId = user?.storeId ? String(user.storeId).trim() : "";
    scoped = assignedStoreId ? list.filter((w) => w.storeId === assignedStoreId) : [];
  }

  if (selectedStore && selectedStore !== "ALL") {
    return scoped.filter((w) => w.storeId === selectedStore);
  }
  return scoped;
}

export function resolveWarehouseAfterStoreChange(warehouses, nextStoreId, currentWarehouseId) {
  if (!currentWarehouseId || currentWarehouseId === "ALL") {
    return "ALL";
  }
  if (!nextStoreId || nextStoreId === "ALL") {
    return currentWarehouseId;
  }
  const list = Array.isArray(warehouses) ? warehouses : [];
  const stillValid = list.some(
    (w) => w.id === currentWarehouseId && w.storeId === nextStoreId
  );
  return stillValid ? currentWarehouseId : "ALL";
}

export function deriveRowStoreDisplay(itemWarehouses) {
  const list = Array.isArray(itemWarehouses) ? itemWarehouses : [];
  const names = Array.from(
    new Set(
      list
        .map((w) => (typeof w.storeName === "string" ? w.storeName.trim() : ""))
        .filter(Boolean)
    )
  );
  if (names.length > 0) {
    return names.join(", ");
  }
  return list.length > 0 ? "Central / Unassigned" : "—";
}

export function filterManageStockRows(
  rows,
  { searchTerm = "", selectedStore = "ALL", selectedWarehouse = "ALL", selectedStatus = "ALL" } = {}
) {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(searchTerm || "").trim().toLowerCase();

  return list.filter((item) => {
    if (q) {
      const matchesSearch =
        (item.productName || "").toLowerCase().includes(q) ||
        (item.sku || "").toLowerCase().includes(q) ||
        (item.articleCode || "").toLowerCase().includes(q) ||
        (item.barcode || "").toLowerCase().includes(q) ||
        (item.warehouseDisplay || "").toLowerCase().includes(q) ||
        (item.storeDisplay || "").toLowerCase().includes(q);
      if (!matchesSearch) return false;
    }

    const itemWarehouses = Array.isArray(item.warehouses) ? item.warehouses : [];

    if (selectedStore && selectedStore !== "ALL") {
      if (itemWarehouses.length > 0) {
        if (!itemWarehouses.some((w) => w.storeId === selectedStore)) {
          return false;
        }
      } else if (!(Number(item.inTransitStock || 0) > 0 || Number(item.damagedStock || 0) > 0)) {
        return false;
      }
    }

    if (selectedWarehouse && selectedWarehouse !== "ALL") {
      if (itemWarehouses.length > 0) {
        if (!itemWarehouses.some((w) => w.warehouseId === selectedWarehouse)) {
          return false;
        }
      } else if (!(Number(item.inTransitStock || 0) > 0 || Number(item.damagedStock || 0) > 0)) {
        return false;
      }
    }

    if (selectedStatus && selectedStatus !== "ALL" && item.stockStatus !== selectedStatus) {
      return false;
    }

    return true;
  });
}
