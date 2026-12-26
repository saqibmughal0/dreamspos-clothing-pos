import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { state, mockPrisma } = vi.hoisted(() => {
  const whMain = { id: "wh-main", name: "Main Warehouse", storeId: null, store: null };
  const whAzam = { id: "wh-azam", name: "Azam Inventory", storeId: "st-azam", store: { id: "st-azam", name: "Azam Market", code: "ST-01" } };
  const whCanal = { id: "wh-canal", name: "Canal Inventory", storeId: "st-canal", store: { id: "st-canal", name: "Canal Point", code: "ST-02" } };

  const state: any = {
    transfers: [
      {
        id: "trf-draft-dec20",
        companyId: "co-1",
        transferNumber: "ST-20261220-0001",
        fromWarehouseId: "wh-main",
        toWarehouseId: "wh-azam",
        fromWarehouse: whMain,
        toWarehouse: whAzam,
        shippingCharge: 0,
        status: "DRAFT",
        notes: "Draft WH to Store",
        dispatchedAt: null,
        // Dec 20 10:00 PKT -> 05:00Z
        createdAt: new Date("2026-12-20T05:00:00.000Z"),
        items: [{ id: "i1", productId: "p1", quantity: 10, product: { name: "Kurta", sku: "SKU-1", articleCode: "ART-1" }, variant: null }],
      },
      {
        id: "trf-completed-dec24-late",
        companyId: "co-1",
        transferNumber: "ST-20261224-0002",
        fromWarehouseId: "wh-azam",
        toWarehouseId: "wh-canal",
        fromWarehouse: whAzam,
        toWarehouse: whCanal,
        shippingCharge: 0,
        status: "COMPLETED",
        notes: "Late night Store to Store",
        // Dispatched Dec 24 23:30 PKT -> 2026-12-24T18:30:00Z (created Dec 22!)
        dispatchedAt: new Date("2026-12-24T18:30:00.000Z"),
        createdAt: new Date("2026-12-22T08:00:00.000Z"),
        items: [{ id: "i2", productId: "p2", quantity: 25, product: { name: "Suit", sku: "SKU-2", articleCode: "ART-2" }, variant: null }],
      },
      {
        id: "trf-intransit-canal",
        companyId: "co-1",
        transferNumber: "ST-20261224-0003",
        fromWarehouseId: "wh-canal",
        toWarehouseId: "wh-main",
        fromWarehouse: whCanal,
        toWarehouse: whMain,
        shippingCharge: 0,
        status: "IN_TRANSIT",
        notes: "Store to WH",
        dispatchedAt: new Date("2026-12-24T06:00:00.000Z"),
        createdAt: new Date("2026-12-24T05:00:00.000Z"),
        items: [{ id: "i3", productId: "p3", quantity: 5, product: { name: "Shawl", sku: "SKU-3", articleCode: "ART-3" }, variant: null }],
      },
    ],
  };

  function matchBound(dt: Date | null, bound: any): boolean {
    if (!dt) return false;
    if (bound.gte && dt.getTime() < bound.gte.getTime()) return false;
    if (bound.lte && dt.getTime() > bound.lte.getTime()) return false;
    return true;
  }

  function matchClause(t: any, clause: any): boolean {
    if (clause.OR) return clause.OR.some((sub: any) => matchClause(t, sub));
    if (clause.status && typeof clause.status === "string" && t.status !== clause.status) return false;
    if (clause.status?.not && t.status === clause.status.not) return false;
    if (clause.dispatchedAt === null && t.dispatchedAt !== null) return false;
    if (clause.dispatchedAt && clause.dispatchedAt !== null && !matchBound(t.dispatchedAt, clause.dispatchedAt)) return false;
    if (clause.createdAt && !matchBound(t.createdAt, clause.createdAt)) return false;
    if (clause.fromWarehouse?.storeId && t.fromWarehouse?.storeId !== clause.fromWarehouse.storeId) return false;
    if (clause.toWarehouse?.storeId && t.toWarehouse?.storeId !== clause.toWarehouse.storeId) return false;
    if (clause.transferNumber?.contains && !t.transferNumber.toLowerCase().includes(clause.transferNumber.contains.toLowerCase())) return false;
    if (clause.notes?.contains && !(t.notes || "").toLowerCase().includes(clause.notes.contains.toLowerCase())) return false;
    if (clause.fromWarehouse?.name?.contains && !t.fromWarehouse.name.toLowerCase().includes(clause.fromWarehouse.name.contains.toLowerCase())) return false;
    if (clause.toWarehouse?.name?.contains && !t.toWarehouse.name.toLowerCase().includes(clause.toWarehouse.name.contains.toLowerCase())) return false;
    if (clause.items?.some) {
      const pFilter = clause.items.some.product;
      const hit = t.items.some((i: any) => {
        if (pFilter?.name?.contains) return i.product.name.toLowerCase().includes(pFilter.name.contains.toLowerCase());
        if (pFilter?.sku?.contains) return i.product.sku.toLowerCase().includes(pFilter.sku.contains.toLowerCase());
        if (pFilter?.articleCode?.contains) return (i.product.articleCode || "").toLowerCase().includes(pFilter.articleCode.contains.toLowerCase());
        return false;
      });
      if (!hit) return false;
    }
    return true;
  }

  function filterTransfers(where: any) {
    return state.transfers.filter((t: any) => {
      if (where.companyId && t.companyId !== where.companyId) return false;
      if (where.fromWarehouseId && t.fromWarehouseId !== where.fromWarehouseId) return false;
      if (where.toWarehouseId && t.toWarehouseId !== where.toWarehouseId) return false;
      if (where.AND && !where.AND.every((c: any) => matchClause(t, c))) return false;
      return true;
    });
  }

  const mockPrisma: any = {
    stockTransfer: {
      findMany: vi.fn(async ({ where, orderBy, skip = 0, take = 50 }: any) => {
        const list = filterTransfers(where).sort((a: any, b: any) =>
          orderBy?.createdAt === "asc"
            ? a.createdAt.getTime() - b.createdAt.getTime()
            : b.createdAt.getTime() - a.createdAt.getTime()
        );
        return list.slice(skip, skip + take);
      }),
      count: vi.fn(async ({ where }: any) => filterTransfers(where).length),
    },
    auditLog: {
      findMany: vi.fn(async () => []),
    },
  };

  return { state, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { inventoryService } from "../src/modules/inventory/inventory.service";

describe("Stock Transfer — Server-Side Asia/Karachi Date Range Filtering & Permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Filters by effective transfer timestamp (DRAFT=createdAt, Non-DRAFT=dispatchedAt) across single-day, late-night PKT, from-only, to-only, and rejects from > to", async () => {
    const centralAdmin = { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null };

    // Single-day Dec 24: matches trf-completed-dec24-late (dispatched 23:30 PKT even though created Dec 22!) and trf-intransit-canal; excludes Dec 20 DRAFT
    const dec24 = await inventoryService.listTransfers(
      "co-1",
      { fromDate: "2026-12-24", toDate: "2026-12-24" },
      centralAdmin
    );
    expect(dec24.items.map((i) => i.id).sort()).toEqual([
      "trf-completed-dec24-late",
      "trf-intransit-canal",
    ]);

    // To Date only (up to Dec 20): matches only the Dec 20 DRAFT
    const upTo20 = await inventoryService.listTransfers(
      "co-1",
      { toDate: "2026-12-20" },
      centralAdmin
    );
    expect(upTo20.items.map((i) => i.id)).toEqual(["trf-draft-dec20"]);

    // From Date only (Dec 20 onward): matches all 3
    const from20 = await inventoryService.listTransfers(
      "co-1",
      { fromDate: "2026-12-20" },
      centralAdmin
    );
    expect(from20.items.length).toBe(3);

    // Invalid date range: From > To throws 400
    await expect(
      inventoryService.listTransfers("co-1", { fromDate: "2026-12-25", toDate: "2026-12-24" }, centralAdmin)
    ).rejects.toThrow(/From Date cannot be later than To Date/i);
  });

  it("2. Combines date filter with search, location filters, exportAll, and enforces branch-specific vs central permissions", async () => {
    const centralInventory = {
      id: "u-inv-c",
      role: UserRole.INVENTORY,
      storeId: null,
      branchScope: "CENTRAL",
    };

    // Combined Date + Search (SKU-2)
    const combined = await inventoryService.listTransfers(
      "co-1",
      { fromDate: "2026-12-24", toDate: "2026-12-24", search: "SKU-2", exportAll: true },
      centralInventory
    );
    expect(combined.items.map((i) => i.id)).toEqual(["trf-completed-dec24-late"]);

    // Branch-assigned Azam Market user on Dec 24 sees ONLY transfers touching Azam Market (NOT Canal->Main)
    const azamUser = { id: "u-azam", role: UserRole.STORE_MANAGER, storeId: "st-azam" };
    const azamDec24 = await inventoryService.listTransfers(
      "co-1",
      { fromDate: "2026-12-24", toDate: "2026-12-24" },
      azamUser
    );
    expect(azamDec24.items.map((i) => i.id)).toEqual(["trf-completed-dec24-late"]);
  });
});
