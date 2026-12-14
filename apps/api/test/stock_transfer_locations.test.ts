import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { stockNotificationsService } from "../src/modules/inventory/stockNotifications.service";

function runInventoryRouter(
  method: string,
  path: string,
  opts: {
    role?: UserRole;
    storeId?: string | null;
    companyId?: string;
    body?: any;
    query?: Record<string, string>;
  } = {}
) {
  const token = jwt.sign(
    {
      id: "user-1",
      companyId: opts.companyId || "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.SUPER_ADMIN,
      email: "user@test.local",
    },
    config.jwt.secret
  );
  const queryString = opts.query
    ? "?" + new URLSearchParams(opts.query).toString()
    : "";
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: `${path}${queryString}`,
      originalUrl: `${path}${queryString}`,
      path,
      headers: { authorization: `Bearer ${token}` },
      body: opts.body || {},
      query: opts.query || {},
      params: {},
    };
    const res: any = new EventEmitter();
    res.statusCode = 200;
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };
    inventoryRouter.handle(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Stock Transfer — Warehouse & Store Locations, Lifecycle & Security", () => {
  const mockProduct = {
    id: "prod-1",
    companyId: "comp-1",
    name: "Silk Kurta",
    sku: "SLK-001",
    articleCode: "ART-001",
    costPrice: 1200,
    unit: { shortName: "Pcs", allowDecimal: false },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Supports Warehouse -> Warehouse, Warehouse -> Store, Store -> Warehouse, and Store -> Store draft transfers", async () => {
    const whMain = { id: "wh-main", companyId: "comp-1", name: "Main Warehouse", code: "WH-01", isActive: true, storeId: null, store: null };
    const whAzam = { id: "wh-azam", companyId: "comp-1", name: "Azam WH", code: "WH-02", isActive: true, storeId: "store-azam", store: { id: "store-azam", name: "Azam Market", isActive: true } };
    const whCanal = { id: "wh-canal", companyId: "comp-1", name: "Canal WH", code: "WH-03", isActive: true, storeId: "store-canal", store: { id: "store-canal", name: "Canal Point", isActive: true } };
    const storeAzam = { id: "store-azam", name: "Azam Market", code: "STR-01", isActive: true };
    const storeCanal = { id: "store-canal", name: "Canal Point", code: "STR-02", isActive: true };

    vi.spyOn(prisma.product, "findMany").mockResolvedValue([mockProduct] as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({} as any);
    vi.spyOn(prisma.stockTransfer, "create").mockImplementation(async (args: any) => ({
      id: "trf-" + Math.random().toString(36).slice(2, 6),
      transferNumber: args.data.transferNumber,
      fromWarehouseId: args.data.fromWarehouseId,
      toWarehouseId: args.data.toWarehouseId,
      fromWarehouse: [whMain, whAzam, whCanal].find((w) => w.id === args.data.fromWarehouseId),
      toWarehouse: [whMain, whAzam, whCanal].find((w) => w.id === args.data.toWarehouseId),
      status: "DRAFT",
      shippingCharge: 0,
      notes: null,
      items: [{ id: "ti-1", productId: "prod-1", quantity: 5, dispatchedQty: 0, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
      createdAt: new Date(),
    }) as any);

    // 1a. Warehouse -> Warehouse
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce(whMain as any)
      .mockResolvedValueOnce(whAzam as any);
    const r1 = await runInventoryRouter("POST", "/transfers/draft", {
      body: { fromLocationType: "WAREHOUSE", fromWarehouseId: "wh-main", toLocationType: "WAREHOUSE", toWarehouseId: "wh-azam", items: [{ productId: "prod-1", quantity: 5 }] },
    });
    expect(r1.status).toBe(201);
    expect(r1.body.data.fromLocationLabel).toBe("Main Warehouse (Warehouse)");
    expect(r1.body.data.toLocationLabel).toBe("Azam WH (Warehouse)");

    // 1b. Warehouse -> Store (auto-resolves single linked warehouse)
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce(whMain as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce(storeAzam as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([whAzam] as any);
    const r2 = await runInventoryRouter("POST", "/transfers/draft", {
      body: { fromLocationType: "WAREHOUSE", fromWarehouseId: "wh-main", toLocationType: "STORE", toStoreId: "store-azam", items: [{ productId: "prod-1", quantity: 5 }] },
    });
    expect(r2.status).toBe(201);
    expect(r2.body.data.toWarehouseId).toBe("wh-azam");
    expect(r2.body.data.fromLocationLabel).toBe("Main Warehouse (Warehouse)");
    expect(r2.body.data.toLocationLabel).toBe("Azam Market (Store)");

    // 1c. Store -> Warehouse
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce(storeAzam as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([whAzam] as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce(whMain as any);
    const r3 = await runInventoryRouter("POST", "/transfers/draft", {
      body: { fromLocationType: "STORE", fromStoreId: "store-azam", toLocationType: "WAREHOUSE", toWarehouseId: "wh-main", items: [{ productId: "prod-1", quantity: 5 }] },
    });
    expect(r3.status).toBe(201);
    expect(r3.body.data.fromWarehouseId).toBe("wh-azam");
    expect(r3.body.data.fromLocationLabel).toBe("Azam Market (Store)");
    expect(r3.body.data.toLocationLabel).toBe("Main Warehouse (Warehouse)");

    // 1d. Store -> Store
    vi.spyOn(prisma.store, "findFirst")
      .mockResolvedValueOnce(storeAzam as any)
      .mockResolvedValueOnce(storeCanal as any);
    vi.spyOn(prisma.warehouse, "findMany")
      .mockResolvedValueOnce([whAzam] as any)
      .mockResolvedValueOnce([whCanal] as any);
    const r4 = await runInventoryRouter("POST", "/transfers/draft", {
      body: { fromLocationType: "STORE", fromStoreId: "store-azam", toLocationType: "STORE", toStoreId: "store-canal", items: [{ productId: "prod-1", quantity: 5 }] },
    });
    expect(r4.status).toBe(201);
    expect(r4.body.data.fromWarehouseId).toBe("wh-azam");
    expect(r4.body.data.toWarehouseId).toBe("wh-canal");
    expect(r4.body.data.fromLocationLabel).toBe("Azam Market (Store)");
    expect(r4.body.data.toLocationLabel).toBe("Canal Point (Store)");
  });

  it("2. Blocks transfer when Warehouse and Store resolve to the same underlying warehouse", async () => {
    const whAzam = { id: "wh-azam", companyId: "comp-1", name: "Azam WH", isActive: true, storeId: "store-azam", store: { id: "store-azam", name: "Azam Market", isActive: true } };
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce(whAzam as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "store-azam", name: "Azam Market", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([whAzam] as any);

    const res = await runInventoryRouter("POST", "/transfers/draft", {
      body: {
        fromLocationType: "WAREHOUSE",
        fromWarehouseId: "wh-azam",
        toLocationType: "STORE",
        toStoreId: "store-azam",
        items: [{ productId: "prod-1", quantity: 3 }],
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/same underlying inventory warehouse/i);
  });

  it("3. Returns clear configuration error when Store has no linked warehouse, and requires explicit selection when Store has multiple warehouses", async () => {
    // 3a. Store with no linked warehouse
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-main", name: "Main WH", isActive: true, store: null } as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "store-unlinked", name: "New Mall Store", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([] as any);

    const noWhRes = await runInventoryRouter("POST", "/transfers/draft", {
      body: {
        fromLocationType: "WAREHOUSE",
        fromWarehouseId: "wh-main",
        toLocationType: "STORE",
        toStoreId: "store-unlinked",
        items: [{ productId: "prod-1", quantity: 2 }],
      },
    });
    expect(noWhRes.status).toBe(400);
    expect(noWhRes.body.message).toMatch(/no active linked inventory warehouse/i);

    // 3b. Store with multiple warehouses without explicit warehouseId
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-main", name: "Main WH", isActive: true, store: null } as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "store-multi", name: "Flagship", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      { id: "wh-f1", name: "Floor 1", storeId: "store-multi", isActive: true },
      { id: "wh-f2", name: "Floor 2", storeId: "store-multi", isActive: true },
    ] as any);

    const multiRes = await runInventoryRouter("POST", "/transfers/draft", {
      body: {
        fromLocationType: "WAREHOUSE",
        fromWarehouseId: "wh-main",
        toLocationType: "STORE",
        toStoreId: "store-multi",
        items: [{ productId: "prod-1", quantity: 2 }],
      },
    });
    expect(multiRes.status).toBe(400);
    expect(multiRes.body.message).toMatch(/multiple linked warehouses/i);
  });

  it("4. Blocks reserved stock transfer & concurrent oversell at dispatch, and rejects duplicate dispatch with 409", async () => {
    vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValue();

    // 4a. Reserved stock / concurrent oversell: physical=10, reserved=8 -> available=2, requested=5 -> rejected!
    const txOversell: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: "trf-1",
          transferNumber: "ST-20261213-1001",
          fromWarehouseId: "wh-main",
          toWarehouseId: "wh-azam",
          fromWarehouse: { id: "wh-main", name: "Main WH", isActive: true, storeId: null, store: null },
          toWarehouse: { id: "wh-azam", name: "Azam WH", isActive: true, storeId: "store-azam", store: { isActive: true } },
          status: "DRAFT",
          items: [{ id: "ti-1", productId: "prod-1", quantity: 5, product: mockProduct }],
        }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 10, reservedQuantity: 8 }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txOversell));

    const oversellRes = await runInventoryRouter("POST", "/transfers/trf-1/dispatch");
    expect(oversellRes.status).toBe(400);
    expect(oversellRes.body.message).toMatch(/Insufficient available sellable stock/i);

    // 4b. Duplicate dispatch on already IN_TRANSIT transfer -> 409 Conflict
    const txDup: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: "trf-1",
          transferNumber: "ST-20261213-1001",
          fromWarehouseId: "wh-main",
          toWarehouseId: "wh-azam",
          fromWarehouse: { id: "wh-main", name: "Main WH", isActive: true, storeId: null, store: null },
          toWarehouse: { id: "wh-azam", name: "Azam WH", isActive: true, storeId: "store-azam", store: { isActive: true } },
          status: "IN_TRANSIT",
          items: [],
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txDup));

    const dupRes = await runInventoryRouter("POST", "/transfers/trf-1/dispatch");
    expect(dupRes.status).toBe(409);
  });

  it("5. Enforces branch-level RBAC on transfer creation, receiving, and listing; preserves historical warehouse-only labels", async () => {
    // 5a. Branch manager of store-canal cannot initiate transfer from store-azam (403)
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "store-azam", name: "Azam Market", isActive: true } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([{ id: "wh-azam", name: "Azam WH", storeId: "store-azam", isActive: true }] as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-canal", name: "Canal WH", storeId: "store-canal", isActive: true, store: { isActive: true } } as any);

    const crossInitRes = await runInventoryRouter("POST", "/transfers/draft", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
      body: {
        fromLocationType: "STORE",
        fromStoreId: "store-azam",
        toLocationType: "WAREHOUSE",
        toWarehouseId: "wh-canal",
        items: [{ productId: "prod-1", quantity: 2 }],
      },
    });
    expect(crossInitRes.status).toBe(403);

    // 5b. Branch manager of store-canal cannot receive shipment destined for store-azam (403)
    const txCrossRcv: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: "trf-2",
          transferNumber: "ST-20261213-2002",
          fromWarehouseId: "wh-main",
          toWarehouseId: "wh-azam",
          fromWarehouse: { id: "wh-main", name: "Main WH", storeId: null },
          toWarehouse: { id: "wh-azam", name: "Azam WH", storeId: "store-azam" },
          status: "IN_TRANSIT",
          items: [{ id: "ti-1", productId: "prod-1", quantity: 5, dispatchedQty: 5, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txCrossRcv));

    const crossRcvRes = await runInventoryRouter("POST", "/transfers/trf-2/receive", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
      body: { items: [{ transferItemId: "ti-1", actualReceivedQty: 5 }] },
    });
    expect(crossRcvRes.status).toBe(403);

    // 5c. Historical transfer without audit metadata defaults cleanly to Warehouse labels
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValueOnce([
      {
        id: "trf-legacy",
        transferNumber: "TRF-2026-0001",
        fromWarehouseId: "wh-main",
        toWarehouseId: "wh-azam",
        fromWarehouse: { id: "wh-main", name: "Main Warehouse", storeId: null, store: null },
        toWarehouse: { id: "wh-azam", name: "Azam Warehouse", storeId: "store-azam", store: { id: "store-azam", name: "Azam Market" } },
        shippingCharge: 0,
        status: "COMPLETED",
        notes: "Legacy record",
        items: [{ id: "i1", productId: "prod-1", product: mockProduct, variant: null, quantity: 10, unitCost: 1200, subtotal: 12000 }],
        createdAt: new Date("2026-10-01T10:00:00Z"),
      },
    ] as any);
    vi.spyOn(prisma.stockTransfer, "count").mockResolvedValueOnce(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([] as any);

    const listRes = await runInventoryRouter("GET", "/transfers", { role: UserRole.SUPER_ADMIN });
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items[0].fromLocationLabel).toBe("Main Warehouse (Warehouse)");
    expect(listRes.body.data.items[0].toLocationLabel).toBe("Azam Warehouse (Warehouse)");
  });
});
