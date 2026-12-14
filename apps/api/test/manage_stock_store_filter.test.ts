import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";

function runInventoryRouter(
  method: string,
  path: string,
  opts: { role?: UserRole; storeId?: string | null; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "user-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : "store-canal",
      role: opts.role || UserRole.ADMIN,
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
      body: {},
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

describe("Manage Stock — Store-Wise Stock Filter & Branch Authorization", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Admin with All Stores (no storeId) returns all authorized stock including unassigned central warehouse", async () => {
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValue([] as any);
    const whSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        id: "prod-1",
        companyId: "comp-1",
        name: "Lawn Suit 3Pc",
        sku: "LWN-001",
        articleCode: "ART-101",
        barcode: "BC-101",
        image: null,
        alertQuantity: 5,
        costPrice: 2000,
        sellingPrice: 3500,
        updatedAt: new Date(),
        category: { name: "Lawn" },
        unit: { shortName: "Pcs" },
        variants: [{ id: "v1", sku: "LWN-001", size: "Std", color: "Std", stockQty: 25, isActive: true }],
        stockBalances: [
          {
            warehouseId: "wh-central",
            quantity: 15,
            reservedQuantity: 0,
            warehouse: { id: "wh-central", name: "Main Warehouse", storeId: null, store: null },
          },
          {
            warehouseId: "wh-azam",
            quantity: 10,
            reservedQuantity: 2,
            warehouse: {
              id: "wh-azam",
              name: "Azam Market WH",
              storeId: "store-azam",
              store: { id: "store-azam", name: "Azam Market", isActive: true },
            },
          },
        ],
      },
    ] as any);

    const res = await runInventoryRouter("GET", "/valuation", { role: UserRole.SUPER_ADMIN });
    expect(res.status).toBe(200);
    expect(whSpy).not.toHaveBeenCalled();
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].physicalStock).toBe(25);
    expect(res.body.data.items[0].availableStock).toBe(23);
    expect(res.body.data.items[0].warehouses).toHaveLength(2);
    expect(res.body.data.items[0].warehouses[0].storeId).toBeNull();
    expect(res.body.data.items[0].warehouses[1].storeName).toBe("Azam Market");
  });

  it("2. Filtering by specific storeId scopes strictly to linked warehouses, excludes central/other stores, and does not leak variantStock", async () => {
    const whFindSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: "wh-azam-1" },
      { id: "wh-azam-2" },
    ] as any);
    const trSpy = vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValue([] as any);
    const dmgSpy = vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValue([] as any);
    const prodSpy = vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        id: "prod-1",
        companyId: "comp-1",
        name: "Silk Kurta",
        sku: "SLK-001",
        articleCode: "ART-201",
        barcode: "BC-201",
        image: null,
        alertQuantity: 5,
        costPrice: 1500,
        sellingPrice: 3000,
        updatedAt: new Date(),
        category: { name: "Silk" },
        unit: { shortName: "Pcs" },
        // Company-wide variant stock is 100, but Azam Market only holds 7 + 5 = 12
        variants: [{ id: "v1", sku: "SLK-001", size: "Std", color: "Std", stockQty: 100, isActive: true }],
        stockBalances: [
          {
            warehouseId: "wh-azam-1",
            quantity: 7,
            reservedQuantity: 1,
            warehouse: {
              id: "wh-azam-1",
              name: "Azam Floor 1",
              storeId: "store-azam",
              store: { id: "store-azam", name: "Azam Market", isActive: true },
            },
          },
          {
            warehouseId: "wh-azam-2",
            quantity: 5,
            reservedQuantity: 0,
            warehouse: {
              id: "wh-azam-2",
              name: "Azam Backroom",
              storeId: "store-azam",
              store: { id: "store-azam", name: "Azam Market", isActive: true },
            },
          },
        ],
      },
      {
        id: "prod-other-only",
        companyId: "comp-1",
        name: "Central Only Suit",
        sku: "CNT-001",
        articleCode: "ART-999",
        barcode: "",
        image: null,
        alertQuantity: 5,
        costPrice: 1000,
        sellingPrice: 2000,
        updatedAt: new Date(),
        category: { name: "Cotton" },
        unit: { shortName: "Pcs" },
        variants: [{ id: "v2", sku: "CNT-001", size: "Std", color: "Std", stockQty: 50, isActive: true }],
        stockBalances: [],
      },
    ] as any);

    const res = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.ADMIN,
      query: { storeId: "store-azam" },
    });

    expect(res.status).toBe(200);
    expect(whFindSpy).toHaveBeenCalledWith({
      where: { companyId: "comp-1", storeId: "store-azam" },
      select: { id: true },
    });
    expect(prodSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          stockBalances: expect.objectContaining({
            where: { warehouseId: { in: ["wh-azam-1", "wh-azam-2"] } },
          }),
        }),
      })
    );
    expect(trSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          toWarehouseId: { in: ["wh-azam-1", "wh-azam-2"] },
        }),
      })
    );
    expect(dmgSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          warehouseId: { in: ["wh-azam-1", "wh-azam-2"] },
        }),
      })
    );

    // Only prod-1 returned; prod-other-only excluded; qty is 12 (not 100 variantStock)
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].id).toBe("prod-1");
    expect(res.body.data.items[0].physicalStock).toBe(12);
    expect(res.body.data.items[0].reservedStock).toBe(1);
    expect(res.body.data.items[0].availableStock).toBe(11);
    expect(res.body.data.summary.totalProducts).toBe(1);
    expect(res.body.data.summary.totalQuantity).toBe(12);
  });

  it("3. Store with no linked warehouses returns clean empty result without querying products", async () => {
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([] as any);
    const prodSpy = vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);

    const res = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.ADMIN,
      query: { storeId: "store-empty" },
    });

    expect(res.status).toBe(200);
    expect(prodSpy).not.toHaveBeenCalled();
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.summary.totalProducts).toBe(0);
    expect(res.body.data.summary.totalQuantity).toBe(0);
  });

  it("4. Combined storeId + warehouseId filters strictly to that warehouse within that store", async () => {
    const whFindSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([{ id: "wh-azam-1" }] as any);
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);

    const res = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.ADMIN,
      query: { storeId: "store-azam", warehouseId: "wh-azam-1" },
    });

    expect(res.status).toBe(200);
    expect(whFindSpy).toHaveBeenCalledWith({
      where: { companyId: "comp-1", storeId: "store-azam", id: "wh-azam-1" },
      select: { id: true },
    });
  });

  it("5. Branch-restricted role auto-scopes to assigned store and rejects cross-branch storeId or unauthorized warehouseId with 403", async () => {
    // 5a. Cross-branch storeId rejected with 403
    const crossStoreRes = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
      query: { storeId: "store-azam" },
    });
    expect(crossStoreRes.status).toBe(403);

    // 5b. Unassigned central warehouse rejected with 403
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({
      id: "wh-central",
      storeId: null,
    } as any);
    const centralWhRes = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
      query: { warehouseId: "wh-central" },
    });
    expect(centralWhRes.status).toBe(403);

    // 5c. Own branch warehouse allowed
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({
      id: "wh-canal-1",
      storeId: "store-canal",
    } as any);
    const whFindSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([{ id: "wh-canal-1" }] as any);
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);

    const ownWhRes = await runInventoryRouter("GET", "/valuation", {
      role: UserRole.STORE_MANAGER,
      storeId: "store-canal",
      query: { warehouseId: "wh-canal-1" },
    });
    expect(ownWhRes.status).toBe(200);
    expect(whFindSpy).toHaveBeenCalledWith({
      where: { companyId: "comp-1", storeId: "store-canal", id: "wh-canal-1" },
      select: { id: true },
    });
  });
});
