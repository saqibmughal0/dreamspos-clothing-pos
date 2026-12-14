import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";

function runCatalogRouter(
  method: string,
  path: string,
  opts: { role?: UserRole; storeId?: string | null; body?: any } = {}
) {
  const token = jwt.sign(
    {
      id: "user-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : null,
      role: opts.role || UserRole.SUPER_ADMIN,
      email: "admin@test.local",
    },
    config.jwt.secret
  );
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: { authorization: `Bearer ${token}` },
      body: opts.body || {},
      query: {},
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
    catalogRouter.handle(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Automatic Store Inventory Configuration & Repair", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. POST /stores atomically creates the store and its dedicated zero-stock internal inventory location", async () => {
    const whCreateSpy = vi.fn().mockResolvedValue({
      id: "wh-int-1",
      companyId: "comp-1",
      storeId: "store-new-1",
      name: "Canal Point Store Inventory",
      code: "STR-INV-ST-02",
      isActive: true,
    });
    const tx: any = {
      store: {
        create: vi.fn().mockResolvedValue({
          id: "store-new-1",
          companyId: "comp-1",
          name: "Canal Point",
          code: "ST-02",
          address: "Canal Road",
          phone: "0300",
          isActive: true,
        }),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: whCreateSpy,
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runCatalogRouter("POST", "/stores", {
      body: { name: "Canal Point", code: "ST-02", address: "Canal Road", phone: "0300" },
    });

    expect(res.status).toBe(201);
    expect(whCreateSpy).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: "comp-1",
        storeId: "store-new-1",
        name: "Canal Point Store Inventory",
        code: "STR-INV-ST-02",
        isActive: true,
      }),
    });
    expect(res.body.data.totalStock).toBe(0);
    expect(res.body.data.linkedWarehouseCount).toBe(1);
    expect(res.body.data.inventoryLocation).toMatchObject({
      id: "wh-int-1",
      code: "STR-INV-ST-02",
      isInternalStoreLocation: true,
      totalStock: 0,
    });
  });

  it("2. POST /stores/:id/configure-inventory configures an unconfigured store and prevents duplicates on repeat calls", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({
      id: "store-azam",
      companyId: "comp-1",
      name: "Azam Market",
      code: "ST-01",
      isActive: true,
    } as any);

    // First call: no existing linked warehouse -> creates dedicated internal inventory location
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue(null);
    const createSpy = vi.spyOn(prisma.warehouse, "create").mockResolvedValueOnce({
      id: "wh-azam-int",
      companyId: "comp-1",
      storeId: "store-azam",
      name: "Azam Market Store Inventory",
      code: "STR-INV-ST-01",
      isActive: true,
    } as any);

    const firstRes = await runCatalogRouter("POST", "/stores/store-azam/configure-inventory");
    expect(firstRes.status).toBe(201);
    expect(firstRes.body.data.created).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Second call: already has active linked warehouse -> reuses without creating duplicate
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({
      id: "wh-azam-int",
      companyId: "comp-1",
      storeId: "store-azam",
      name: "Azam Market Store Inventory",
      code: "STR-INV-ST-01",
      isActive: true,
    } as any);

    const secondRes = await runCatalogRouter("POST", "/stores/store-azam/configure-inventory");
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.data.created).toBe(false);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it("3. Branch-restricted STORE_MANAGER cannot configure inventory for another branch (403)", async () => {
    const res = await runCatalogRouter("POST", "/stores/store-azam/configure-inventory", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
    });
    expect(res.status).toBe(403);
  });

  it("4. GET /warehouses clearly distinguishes independent warehouses from internal store inventory locations", async () => {
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      {
        id: "wh-main",
        companyId: "comp-1",
        name: "Main Warehouse",
        code: "WH-01",
        storeId: null,
        store: null,
        isActive: true,
      },
      {
        id: "wh-azam-int",
        companyId: "comp-1",
        name: "Azam Market Store Inventory",
        code: "STR-INV-ST-01",
        storeId: "store-azam",
        store: { id: "store-azam", name: "Azam Market", code: "ST-01", isActive: true },
        isActive: true,
      },
    ] as any);
    vi.spyOn(prisma.stockBalance, "groupBy").mockResolvedValueOnce([
      { warehouseId: "wh-main", _sum: { quantity: 700 } },
      { warehouseId: "wh-azam-int", _sum: { quantity: 300 } },
    ] as any);

    const res = await runCatalogRouter("GET", "/warehouses");
    expect(res.status).toBe(200);
    const [mainWh, azamInt] = res.body.data.items;
    expect(mainWh).toMatchObject({
      isInternalStoreLocation: false,
      locationKind: "WAREHOUSE",
      totalStock: 700,
    });
    expect(azamInt).toMatchObject({
      isInternalStoreLocation: true,
      locationKind: "STORE_INVENTORY",
      totalStock: 300,
    });
  });
});
