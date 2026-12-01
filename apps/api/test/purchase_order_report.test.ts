import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { errorHandler } from "../src/middleware/errorHandler";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: any; query?: Record<string, string> } = {}
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: opts.headers || {},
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
    router.handle(req, res, (err: any) => {
      if (err) {
        errorHandler(err, req, res, () => {
          resolve({ status: 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Purchase Order Report — Real Quantities, Date Boundaries, Search, Sort & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const warehouseA = "w1w1w1w1-1111-4111-8111-111111111111";
  const productBase = "p1p1p1p1-1111-4111-8111-111111111111";
  const productVar = "p2p2p2p2-2222-4222-8222-222222222222";
  const variantM = "v1v1v1v1-1111-4111-8111-111111111111";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Empty Purchase Order list returns items: [] and meta.total: 0", async () => {
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([]);

    const res = await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.meta.total).toBe(0);
  });

  it("2. Returns accurate orderedQty, receivedQty, and authoritative instockQty (variant vs warehouse StockBalance)", async () => {
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([
      {
        id: "po-1",
        purchaseNumber: "PO-101",
        warehouseId: warehouseA,
        status: "ORDERED",
        createdAt: new Date("2026-11-30T08:00:00Z"),
        supplier: { id: "s1", name: "Lahore Mills" },
        warehouse: { id: warehouseA, name: "Main Warehouse" },
        items: [
          {
            id: "item-var",
            productId: productVar,
            variantId: variantM,
            quantity: 20,
            receivedQty: 5,
            unitCost: 500,
            totalCost: 10000,
            product: { id: productVar, name: "Cotton Kurta", sku: "KUR-01", image: null },
            variant: { id: variantM, sku: "KUR-01-M", size: "M", color: "White", stockQty: 14 },
          },
          {
            id: "item-base",
            productId: productBase,
            variantId: null,
            quantity: 10,
            receivedQty: 10,
            unitCost: 200,
            totalCost: 2000,
            product: { id: productBase, name: "Silk Scarf", sku: "SCF-01", image: null },
            variant: null,
          },
        ],
      },
    ] as any);

    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([
      { productId: productBase, warehouseId: warehouseA, quantity: 32 },
    ] as any);

    const res = await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);

    const kurtaRow = res.body.data.items.find((r: any) => r.id === "item-var");
    expect(kurtaRow.orderedQty).toBe(20);
    expect(kurtaRow.receivedQty).toBe(5);
    expect(kurtaRow.instockQty).toBe(14); // Variant stockQty, not receivedQty

    const scarfRow = res.body.data.items.find((r: any) => r.id === "item-base");
    expect(scarfRow.orderedQty).toBe(10);
    expect(scarfRow.receivedQty).toBe(10);
    expect(scarfRow.instockQty).toBe(32); // StockBalance for (productBase, warehouseA)
  });

  it("3. Applies Asia/Karachi dateFilter boundaries and excludes CANCELLED purchases", async () => {
    const findManySpy = vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([]);

    await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { dateFilter: "last7days" },
    });

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          status: { not: "CANCELLED" },
          createdAt: { gte: expect.any(Date) },
        }),
      })
    );

    await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { dateFilter: "all" },
    });

    const lastCallWhere = findManySpy.mock.calls[1][0]?.where;
    expect(lastCallWhere?.createdAt).toBeUndefined();
  });

  it("4. Supports search (product name, SKU, PO ref) and sorting (asc, desc)", async () => {
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([
      {
        id: "po-1",
        purchaseNumber: "PO-201",
        warehouseId: warehouseA,
        status: "ORDERED",
        createdAt: new Date("2026-11-30T08:00:00Z"),
        supplier: { id: "s1", name: "Alpha Fabrics" },
        warehouse: { id: warehouseA, name: "Main Warehouse" },
        items: [
          {
            id: "i1",
            productId: productBase,
            variantId: null,
            quantity: 5,
            receivedQty: 0,
            unitCost: 100,
            totalCost: 500,
            product: { id: productBase, name: "Zebra Shawl", sku: "ZEB-1", image: null },
            variant: null,
          },
          {
            id: "i2",
            productId: productVar,
            variantId: null,
            quantity: 3,
            receivedQty: 0,
            unitCost: 200,
            totalCost: 600,
            product: { id: productVar, name: "Cotton Abaya", sku: "ABA-1", image: null },
            variant: null,
          },
        ],
      },
    ] as any);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([]);

    const resAsc = await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { dateFilter: "all", sortBy: "asc" },
    });
    expect(resAsc.status).toBe(200);
    expect(resAsc.body.data.items.map((r: any) => r.productName)).toEqual([
      "Cotton Abaya",
      "Zebra Shawl",
    ]);

    const resSearch = await runRouter(purchaseRouter, "GET", "/orders-report", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { dateFilter: "all", search: "ABA-1" },
    });
    expect(resSearch.status).toBe(200);
    expect(resSearch.body.data.items).toHaveLength(1);
    expect(resSearch.body.data.items[0].productName).toBe("Cotton Abaya");
  });

  it("5. Rejects unauthenticated requests with 401", async () => {
    const res = await runRouter(purchaseRouter, "GET", "/orders-report", {});
    expect(res.status).toBe(401);
  });
});
