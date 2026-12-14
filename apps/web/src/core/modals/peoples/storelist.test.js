import { describe, it, expect } from "vitest";
import { formatStoreStock, mapStoreRow } from "./storelist";

describe("Stores List Row Mapping & Stock Formatting", () => {
  it("formats store stock quantities in Pcs with thousand separators", () => {
    expect(formatStoreStock(0)).toBe("0 Pcs");
    expect(formatStoreStock(450)).toBe("450 Pcs");
    expect(formatStoreStock(1500)).toBe("1,500 Pcs");
  });

  it("maps store API payload with live Stock and Active/Inactive Status", () => {
    const active = mapStoreRow({
      id: "store-1",
      name: "Canal Road",
      code: "STR-CR",
      phone: "03001112222",
      address: "Canal Road Lahore",
      totalStock: 450,
      isActive: true,
    });
    expect(active.totalStock).toBe(450);
    expect(active.stockDisplay).toBe("450 Pcs");
    expect(active.isActive).toBe(true);
    expect(active.status).toBe("Active");

    const inactive = mapStoreRow({
      id: "store-2",
      name: "Old Outlet",
      code: "STR-OLD",
      totalStock: 0,
      isActive: false,
    });
    expect(inactive.totalStock).toBe(0);
    expect(inactive.stockDisplay).toBe("0 Pcs");
    expect(inactive.isActive).toBe(false);
    expect(inactive.status).toBe("Inactive");
  });
});
