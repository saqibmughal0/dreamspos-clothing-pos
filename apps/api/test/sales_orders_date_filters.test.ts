import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { state, mockPrisma } = vi.hoisted(() => {
  const state: any = {
    orders: [
      {
        id: "so-dec20-partial",
        companyId: "co-1",
        storeId: "st-azam",
        warehouseId: "wh-azam",
        customerId: "cust-1",
        orderNumber: "SO-20261220-1001",
        status: "PARTIALLY_FULFILLED",
        // Actual orderDate is Dec 20 11:00 PKT, even though fulfilled/updated later on Dec 24!
        orderDate: new Date("2026-12-20T06:00:00.000Z"),
        expectedDeliveryDate: new Date("2026-12-25T06:00:00.000Z"),
        updatedAt: new Date("2026-12-24T10:00:00.000Z"),
        createdAt: new Date("2026-12-20T06:00:00.000Z"),
        totalAmount: 4000,
        advanceReceived: 1000,
        invoicedAmount: 2000,
        customerReference: "PO-1",
        store: { id: "st-azam", name: "Azam Market" },
        warehouse: { id: "wh-azam", name: "Azam Inv" },
        customer: { id: "cust-1", name: "Tariq Fabrics", phone: "03001111111" },
        items: [],
        fulfillments: [],
      },
      {
        id: "so-dec24-late-fulfilled",
        companyId: "co-1",
        storeId: "st-canal",
        warehouseId: "wh-canal",
        customerId: "cust-2",
        orderNumber: "SO-20261224-1002",
        status: "FULFILLED",
        // Late-night Dec 24 23:40 PKT -> 2026-12-24T18:40:00Z
        orderDate: new Date("2026-12-24T18:40:00.000Z"),
        expectedDeliveryDate: null,
        updatedAt: new Date("2026-12-24T18:45:00.000Z"),
        createdAt: new Date("2026-12-24T18:40:00.000Z"),
        totalAmount: 8500,
        advanceReceived: 2000,
        invoicedAmount: 8500,
        customerReference: null,
        store: { id: "st-canal", name: "Canal Point" },
        warehouse: { id: "wh-canal", name: "Canal Inv" },
        customer: { id: "cust-2", name: "Sana Boutique", phone: "03002222222" },
        items: [],
        fulfillments: [],
      },
    ],
  };

  function filterOrders(where: any) {
    return state.orders.filter((o: any) => {
      if (where.companyId && o.companyId !== where.companyId) return false;
      if (where.storeId && o.storeId !== where.storeId) return false;
      if (where.status && o.status !== where.status) return false;
      if (where.orderDate?.gte && o.orderDate.getTime() < where.orderDate.gte.getTime()) return false;
      if (where.orderDate?.lte && o.orderDate.getTime() > where.orderDate.lte.getTime()) return false;
      if (where.OR) {
        const hit = where.OR.some((c: any) => {
          if (c.orderNumber?.contains) return o.orderNumber.toLowerCase().includes(c.orderNumber.contains.toLowerCase());
          if (c.customer?.name?.contains) return (o.customer?.name || "").toLowerCase().includes(c.customer.name.contains.toLowerCase());
          return false;
        });
        if (!hit) return false;
      }
      return true;
    });
  }

  const mockPrisma: any = {
    salesOrder: {
      findMany: vi.fn(async ({ where, skip = 0, take = 150 }: any) =>
        filterOrders(where)
          .sort((a: any, b: any) => b.orderDate.getTime() - a.orderDate.getTime())
          .slice(skip, skip + take)
      ),
      count: vi.fn(async ({ where }: any) => filterOrders(where).length),
    },
  };

  return { state, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { salesOrderService } from "../src/modules/sales/salesOrder.service";

describe("Sales Orders — Server-Side Asia/Karachi Date Range Filtering & Permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Filters by actual orderDate (not updatedAt), includes late-night To Date, supports from/to/single-day, and rejects from > to", async () => {
    const admin = { role: UserRole.SUPER_ADMIN, userStoreId: null };

    // Dec 24 single day: includes so-dec24-late-fulfilled (23:40 PKT), excludes so-dec20-partial (orderDate Dec 20 even though updatedAt Dec 24!)
    const dec24 = await salesOrderService.listOrders("co-1", admin, {
      fromDate: "2026-12-24",
      toDate: "2026-12-24",
    });
    expect(dec24.items.map((i) => i.id)).toEqual(["so-dec24-late-fulfilled"]);
    expect(dec24.meta.total).toBe(1);

    // To Date only (up to Dec 20)
    const upTo20 = await salesOrderService.listOrders("co-1", admin, { toDate: "2026-12-20" });
    expect(upTo20.items.map((i) => i.id)).toEqual(["so-dec20-partial"]);

    // Combined Date + Status + Search
    const combined = await salesOrderService.listOrders("co-1", admin, {
      fromDate: "2026-12-01",
      toDate: "2026-12-31",
      status: "PARTIALLY_FULFILLED",
      search: "Tariq",
    });
    expect(combined.items.map((i) => i.id)).toEqual(["so-dec20-partial"]);

    // Invalid range: From > To throws 400
    await expect(
      salesOrderService.listOrders("co-1", admin, { fromDate: "2026-12-26", toDate: "2026-12-24" })
    ).rejects.toThrow(/From Date cannot be later than To Date/i);
  });

  it("2. Enforces branch-assigned isolation while preserving central admin multi-branch scope", async () => {
    const azamManager = { role: UserRole.STORE_MANAGER, userStoreId: "st-azam" };
    const azamOnly = await salesOrderService.listOrders("co-1", azamManager, {
      fromDate: "2026-12-01",
      toDate: "2026-12-31",
    });
    expect(azamOnly.items.map((i) => i.id)).toEqual(["so-dec20-partial"]);

    await expect(
      salesOrderService.listOrders("co-1", azamManager, { storeId: "st-canal" })
    ).rejects.toThrow(/not authorized/i);
  });
});
