import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { productRouter } from "../src/modules/products/product.routes";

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
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Product List Operations — Export, Import, Creator Attribution & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const prodId = "33333333-3333-4333-8333-333333333333";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierTokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: "store-a", role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Rejects unauthorized product deletion and import for CASHIER role (403)", async () => {
    const delRes = await runRouter(productRouter, "DELETE", `/${prodId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(delRes.status).toBe(403);

    const impRes = await runRouter(productRouter, "POST", "/import", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { items: [{ name: "Test", sku: "T-1", sellingPrice: 100 }] },
    });
    expect(impRes.status).toBe(403);
  });

  it("2. Safe delete archives products with transaction history and never hard-deletes them", async () => {
    const updateMock = vi.fn().mockResolvedValue({});
    const deleteMock = vi.fn();

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Product-1", isActive: true }),
          update: updateMock,
          delete: deleteMock,
        },
        productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        saleItem: { count: vi.fn().mockResolvedValue(2) },
        salesReturnItem: { count: vi.fn().mockResolvedValue(0) },
        purchaseItem: { count: vi.fn().mockResolvedValue(0) },
        purchaseReturnItem: { count: vi.fn().mockResolvedValue(0) },
        stockMovement: { count: vi.fn().mockResolvedValue(1) },
        stockAdjustmentItem: { count: vi.fn().mockResolvedValue(0) },
        stockTransferItem: { count: vi.fn().mockResolvedValue(0) },
      };
      return await fn(tx);
    });

    const res = await runRouter(productRouter, "DELETE", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.action).toBe("ARCHIVED");
    expect(updateMock).toHaveBeenCalledWith({ where: { id: prodId }, data: { isActive: false } });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("3. Safe delete permanently removes products with zero transaction history and blocks cross-company IDs", async () => {
    const deleteMock = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Unused Item", isActive: true }),
          delete: deleteMock,
        },
        stockBalance: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
        productVariant: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
        saleItem: { count: vi.fn().mockResolvedValue(0) },
        salesReturnItem: { count: vi.fn().mockResolvedValue(0) },
        purchaseItem: { count: vi.fn().mockResolvedValue(0) },
        purchaseReturnItem: { count: vi.fn().mockResolvedValue(0) },
        stockMovement: { count: vi.fn().mockResolvedValue(0) },
        stockAdjustmentItem: { count: vi.fn().mockResolvedValue(0) },
        stockTransferItem: { count: vi.fn().mockResolvedValue(0) },
      };
      return await fn(tx);
    });

    const delOk = await runRouter(productRouter, "DELETE", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(delOk.status).toBe(200);
    expect(delOk.body.data.action).toBe("DELETED");
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: prodId } });

    // Cross-company product -> 404
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return await fn(tx);
    });
    const crossCompany = await runRouter(productRouter, "DELETE", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(crossCompany.status).toBe(404);
  });

  it("4. Export applies company scoping and active search/category/brand filters", async () => {
    const findManySpy = vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        id: prodId,
        sku: "SKU-1",
        name: "Product-1",
        articleCode: "ART-1",
        barcode: "123",
        category: { name: "Clothing" },
        brand: { name: "MR Bilal" },
        unit: { shortName: "Pc" },
        costPrice: "4000",
        sellingPrice: "6000",
        taxRate: "10",
        taxType: "EXCLUSIVE",
        alertQuantity: 2,
        isActive: true,
        variants: [{ stockQty: "5" }],
        stockBalances: [],
      },
    ] as any);

    const res = await runRouter(productRouter, "GET", "/export", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Product", categoryId: "cat-1", brandId: "brand-1" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          isActive: true,
          categoryId: "cat-1",
          brandId: "brand-1",
        }),
      })
    );
    expect(res.body.data[0].totalStock).toBe(5);
    expect(res.body.data[0].status).toBe("Active");
  });

  it("5. List attaches real creator avatar from AuditLog without exposing sensitive user fields", async () => {
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        id: prodId,
        name: "Product-1",
        sku: "SKU-1",
        categoryId: "cat-1",
        category: { name: "Clothing" },
        brandId: null,
        brand: null,
        unit: { shortName: "Pc" },
        costPrice: "4000",
        sellingPrice: "6000",
        taxRate: "0",
        taxType: "EXCLUSIVE",
        alertQuantity: 5,
        image: null,
        images: null,
        variants: [{ id: "v1", size: "M", color: "Black", sku: "SKU-1-M", costPrice: "4000", priceDiff: "0", stockQty: "5" }],
        stockBalances: [],
        isActive: true,
        createdAt: new Date(),
      },
    ] as any);
    vi.spyOn(prisma.product, "count").mockResolvedValue(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([
      {
        entityId: prodId,
        user: {
          id: "u1",
          name: "Saqib Mughal",
          avatar: "https://res.cloudinary.com/demo/avatar.jpg",
          companyId: companyA,
        },
      },
    ] as any);

    const res = await runRouter(productRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items[0].createdBy).toEqual({
      id: "u1",
      name: "Saqib Mughal",
      avatar: "https://res.cloudinary.com/demo/avatar.jpg",
    });
  });

  it("6. Import skips duplicate SKUs and reports row-level validation errors without duplicating stock", async () => {
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({ id: "wh-1" } as any);
    vi.spyOn(prisma.product, "findFirst").mockResolvedValue({ id: "existing" } as any);

    const res = await runRouter(productRouter, "POST", "/import", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        items: [
          { name: "Existing Product", sku: "DUP-SKU", sellingPrice: 1000, stockQty: 5 },
          { name: "X", sku: "BAD-1", sellingPrice: -50 },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.imported).toBe(0);
    expect(res.body.data.skipped).toBe(1);
    expect(res.body.data.errors.length).toBe(1);
  });
});
