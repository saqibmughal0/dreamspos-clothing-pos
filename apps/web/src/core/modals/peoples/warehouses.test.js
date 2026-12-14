import { describe, it, expect } from "vitest";
import { formatWarehouseStock, mapWarehouseRow } from "./warehouses";

describe("Warehouse List Row Mapping & Stock Formatting", () => {
  it("formats physical sellable stock quantities in Pcs with thousand separators", () => {
    expect(formatWarehouseStock(0)).toBe("0 Pcs");
    expect(formatWarehouseStock(null)).toBe("0 Pcs");
    expect(formatWarehouseStock(undefined)).toBe("0 Pcs");
    expect(formatWarehouseStock(500)).toBe("500 Pcs");
    expect(formatWarehouseStock(1500)).toBe("1,500 Pcs");
  });

  it("maps warehouse API payload with Stock and Active/Inactive Status accurately", () => {
    const activeRow = mapWarehouseRow({
      id: "wh-1",
      name: "Main Warehouse",
      code: "WH-01",
      phone: "03001234567",
      address: "Canal Road",
      totalStock: 1500,
      isActive: true,
      createdAt: "2026-12-13T09:00:00.000Z",
    });
    expect(activeRow.totalStock).toBe(1500);
    expect(activeRow.stockDisplay).toBe("1,500 Pcs");
    expect(activeRow.isActive).toBe(true);
    expect(activeRow.status).toBe("Active");

    const inactiveEmptyRow = mapWarehouseRow({
      id: "wh-2",
      name: "Archive Stockroom",
      code: "WH-02",
      totalStock: 0,
      isActive: false,
      createdAt: "2026-12-13T09:00:00.000Z",
    });
    expect(inactiveEmptyRow.totalStock).toBe(0);
    expect(inactiveEmptyRow.stockDisplay).toBe("0 Pcs");
    expect(inactiveEmptyRow.isActive).toBe(false);
    expect(inactiveEmptyRow.status).toBe("Inactive");
  });
});
