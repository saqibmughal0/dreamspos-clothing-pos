import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { productRouter } from "../src/modules/products/product.routes";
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
          resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
        });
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

  it("7. Create Product without variants persists Opening Stock 0 (zero movements) and Opening Stock 25 (single OPENING_STOCK movement, zero dummy variants)", async () => {
    const catId = "11111111-1111-4111-8111-111111111111";
    const unitId = "22222222-2222-4222-8222-222222222222";

    const buildTx = (createdId: string) => {
      const tx: any = {
        product: {
          create: vi.fn().mockImplementation(async ({ data }: any) => ({ id: createdId, ...data })),
        },
        productVariant: {
          create: vi.fn(),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: "wh-primary" }),
        },
        stockBalance: {
          upsert: vi.fn().mockResolvedValue({ id: "sb-1" }),
        },
        stockMovement: {
          create: vi.fn().mockResolvedValue({ id: "sm-1" }),
        },
        auditLog: {
          create: vi.fn().mockResolvedValue({ id: "al-1" }),
        },
      };
      vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
      return tx;
    };

    // Case A: Opening Stock = 0 -> StockBalance = 0, no StockMovement, no dummy ProductVariant
    const tx0 = buildTx("prod-zero");
    const res0 = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Lawn Suit Zero",
        sku: "LAWN-000",
        categoryId: catId,
        unitId,
        gender: "Women",
        costPrice: 1500,
        sellingPrice: 2500,
        alertQuantity: 5,
        openingStock: 0,
      },
    });
    expect(res0.status).toBe(201);
    expect(tx0.productVariant.create).not.toHaveBeenCalled();
    expect(tx0.stockBalance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ productId: "prod-zero", warehouseId: "wh-primary", quantity: 0 }),
      })
    );
    expect(tx0.stockMovement.create).not.toHaveBeenCalled();

    // Case B: Opening Stock = 25 -> StockBalance = 25, exactly 1 OPENING_STOCK movement, no dummy ProductVariant
    const tx25 = buildTx("prod-25");
    const res25 = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Lawn Suit 25",
        sku: "LAWN-025",
        categoryId: catId,
        unitId,
        gender: "Women",
        costPrice: 1500,
        sellingPrice: 2500,
        alertQuantity: 5,
        openingStock: 25,
      },
    });
    expect(res25.status).toBe(201);
    expect(tx25.productVariant.create).not.toHaveBeenCalled();
    expect(tx25.stockBalance.upsert).toHaveBeenCalledTimes(1);
    expect(tx25.stockBalance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ productId: "prod-25", warehouseId: "wh-primary", quantity: 25 }),
      })
    );
    expect(tx25.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(tx25.stockMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: "prod-25",
          warehouseId: "wh-primary",
          type: "ADJUSTMENT_ADD",
          quantity: 25,
          referenceType: "OPENING_STOCK",
        }),
      })
    );
  });

  it("8. Rejects negative and decimal openingStock values with 400 validation error", async () => {
    const catId = "11111111-1111-4111-8111-111111111111";
    const unitId = "22222222-2222-4222-8222-222222222222";

    const resNeg = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Negative Stock Item",
        sku: "NEG-1",
        categoryId: catId,
        unitId,
        costPrice: 100,
        sellingPrice: 200,
        openingStock: -5,
      },
    });
    expect(resNeg.status).toBe(400);

    const resDec = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Decimal Stock Item",
        sku: "DEC-1",
        categoryId: catId,
        unitId,
        costPrice: 100,
        sellingPrice: 200,
        openingStock: 2.5,
      },
    });
    expect(resDec.status).toBe(400);
  });

  it("9. Editing a simplified non-variant product updates fields without overwriting or duplicating stock", async () => {
    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "LAWN-025", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId, name: "Lawn Suit Updated", sellingPrice: 2700 }),
      },
      productVariant: { create: vi.fn(), update: vi.fn() },
      stockBalance: { upsert: vi.fn() },
      stockMovement: { create: vi.fn() },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Lawn Suit Updated",
        sellingPrice: 2700,
      },
    });

    expect(res.status).toBe(200);
    expect(tx.product.update).toHaveBeenCalledTimes(1);
    expect(tx.stockBalance.upsert).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.productVariant.create).not.toHaveBeenCalled();
  });
});
