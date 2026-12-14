import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";

function runRouter(
  method: string,
  path: string,
  opts: { role?: UserRole; body?: any; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "user-1",
      companyId: "comp-1",
      storeId: "store-1",
      role: opts.role || UserRole.ADMIN,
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
    catalogRouter.handle(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Warehouse Management List — Stock Aggregation & Status", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. GET /warehouses aggregates physical sellable stock in a single grouped query (no N+1) and excludes reserved/in-transit/damaged double-counting", async () => {
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: "wh-1", companyId: "comp-1", name: "Main Warehouse", code: "WH-01", phone: "0300", address: "Lahore", isActive: true, createdAt: new Date() },
      { id: "wh-2", companyId: "comp-1", name: "Empty Warehouse", code: "WH-02", phone: null, address: "Karachi", isActive: false, createdAt: new Date() },
      { id: "wh-3", companyId: "comp-1", name: "Canal Road Stock", code: "WH-03", phone: null, address: "Canal Rd", isActive: true, createdAt: new Date() },
    ] as any);

    const groupBySpy = vi.spyOn(prisma.stockBalance, "groupBy").mockResolvedValue([
      { warehouseId: "wh-1", _sum: { quantity: 1500 } },
      { warehouseId: "wh-3", _sum: { quantity: 500 } },
    ] as any);

    const res = await runRouter("GET", "/warehouses", { role: UserRole.ADMIN });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Strictly 1 grouped query (zero N+1) and sums only physical `quantity` (never reservedQuantity/damaged/in-transit)
    expect(groupBySpy).toHaveBeenCalledTimes(1);
    expect(groupBySpy).toHaveBeenCalledWith({
      by: ["warehouseId"],
      where: {
        warehouseId: { in: ["wh-1", "wh-2", "wh-3"] },
        product: { companyId: "comp-1" },
      },
      _sum: { quantity: true },
    });

    const items = res.body.data.items;
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ id: "wh-1", totalStock: 1500, isActive: true });
    expect(items[1]).toMatchObject({ id: "wh-2", totalStock: 0, isActive: false });
    expect(items[2]).toMatchObject({ id: "wh-3", totalStock: 500, isActive: true });
  });

  it("2. POST /warehouses creates warehouse with Active default or explicit Inactive status and 0 initial stock", async () => {
    const createSpy = vi.spyOn(prisma.warehouse, "create").mockResolvedValue({
      id: "wh-new",
      companyId: "comp-1",
      name: "Azam Warehouse",
      code: "WH-AZ",
      phone: null,
      email: null,
      address: "Azam Market",
      isActive: false,
      createdAt: new Date(),
    } as any);

    const res = await runRouter("POST", "/warehouses", {
      role: UserRole.SUPER_ADMIN,
      body: {
        name: "Azam Warehouse",
        code: "wh-az",
        address: "Azam Market",
        isActive: false,
      },
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: "comp-1",
          name: "Azam Warehouse",
          code: "WH-AZ",
          isActive: false,
        }),
      })
    );
    expect(res.body.data).toMatchObject({ id: "wh-new", isActive: false, totalStock: 0 });
  });

  it("3. PUT /warehouses/:id updates status to Inactive without modifying or deleting stock balances", async () => {
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({
      id: "wh-1",
      companyId: "comp-1",
      name: "Main Warehouse",
      isActive: true,
    } as any);
    const updateSpy = vi.spyOn(prisma.warehouse, "update").mockResolvedValue({
      id: "wh-1",
      companyId: "comp-1",
      name: "Main Warehouse",
      isActive: false,
    } as any);
    const stockDeleteSpy = vi.spyOn(prisma.stockBalance, "deleteMany");
    const stockUpdateSpy = vi.spyOn(prisma.stockBalance, "updateMany");

    const res = await runRouter("PUT", "/warehouses/wh-1", {
      role: UserRole.ADMIN,
      body: {
        name: "Main Warehouse",
        isActive: false,
      },
    });

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith({
      where: { id: "wh-1" },
      data: expect.objectContaining({ isActive: false }),
    });
    expect(stockDeleteSpy).not.toHaveBeenCalled();
    expect(stockUpdateSpy).not.toHaveBeenCalled();
  });
});
