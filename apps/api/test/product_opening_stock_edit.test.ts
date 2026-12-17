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

describe("Edit Product — Authoritative Opening Stock Retrieval & Difference-Based Update", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const prodId = "33333333-3333-4333-8333-333333333333";
  const whMain = "wh-main-1111";
  const whBranch = "wh-branch-2222";

  const adminToken = jwt.sign(
    { id: "admin-1", companyId: companyA, storeId: "store-1", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierToken = jwt.sign(
    { id: "cashier-1", companyId: companyA, storeId: "store-1", role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. GET /products/:id returns authoritative openingStock (100) separately from currentStock (130) after sales & purchases", async () => {
    vi.spyOn(prisma.product, "findFirst").mockResolvedValue({
      id: prodId,
      companyId: companyA,
      name: "Embroidered Lawn Suit",
      sku: "SUIT-100",
      costPrice: 1500,
      sellingPrice: 2500,
      taxRate: 0,
      alertQuantity: 5,
      isActive: true,
      variants: [],
      stockBalances: [{ warehouseId: whMain, quantity: 130 }],
    } as any);

    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([
      { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
      { warehouseId: whMain, quantity: -20, referenceType: "SALE" },
      { warehouseId: whMain, quantity: 50, referenceType: "PURCHASE" },
    ] as any);

    const res = await runRouter(productRouter, "GET", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.openingStock).toBe(100);
    expect(res.body.data.currentStock).toBe(130);
    expect(res.body.data.openingStockEditable).toBe(true);
    expect(res.body.data.openingStockReason).toBeNull();
  });

  it("2. GET /products/:id identifies openingStock=0 reliably when created with zero opening stock", async () => {
    vi.spyOn(prisma.product, "findFirst").mockResolvedValue({
      id: prodId,
      companyId: companyA,
      name: "Zero Opening Suit",
      sku: "SUIT-000",
      costPrice: 1000,
      sellingPrice: 1800,
      taxRate: 0,
      alertQuantity: 5,
      isActive: true,
      variants: [],
      stockBalances: [{ warehouseId: whMain, quantity: 40 }],
    } as any);

    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([
      { warehouseId: whMain, quantity: 40, referenceType: "PURCHASE" },
    ] as any);

    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({ id: whMain } as any);

    const res = await runRouter(productRouter, "GET", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.openingStock).toBe(0);
    expect(res.body.data.currentStock).toBe(40);
    expect(res.body.data.openingStockEditable).toBe(true);
  });

  it("3. GET /products/:id does NOT invent openingStock or substitute currentStock for legacy untracked products", async () => {
    vi.spyOn(prisma.product, "findFirst").mockResolvedValue({
      id: prodId,
      companyId: companyA,
      name: "Legacy Suit",
      sku: "LEGACY-01",
      costPrice: 1200,
      sellingPrice: 2200,
      taxRate: 0,
      alertQuantity: 5,
      isActive: true,
      variants: [],
      stockBalances: [{ warehouseId: whMain, quantity: 50 }],
    } as any);

    // No stock movements recorded, yet warehouse stock is 50 -> untracked legacy opening stock
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([] as any);

    const res = await runRouter(productRouter, "GET", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.openingStock).toBeNull();
    expect(res.body.data.currentStock).toBe(50);
    expect(res.body.data.openingStockEditable).toBe(false);
    expect(res.body.data.openingStockReason).toContain("unavailable");
  });

  it("4. PUT /products/:id increasing Opening Stock (100 -> 150) applies +50 difference atomically while preserving sales & purchases", async () => {
    const upsertSpy = vi.fn().mockResolvedValue({});
    const movementCreateSpy = vi.fn().mockResolvedValue({});
    const auditCreateSpy = vi.fn().mockResolvedValue({});

    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId, name: "Embroidered Lawn Suit" }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 130 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
          { warehouseId: whMain, quantity: -20, referenceType: "SALE" },
          { warehouseId: whMain, quantity: 50, referenceType: "PURCHASE" },
        ]),
        create: movementCreateSpy,
      },
      auditLog: { create: auditCreateSpy },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { name: "Embroidered Lawn Suit", openingStock: 150 },
    });

    expect(res.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_warehouseId: { productId: prodId, warehouseId: whMain } },
        update: { quantity: { increment: 50 } },
      })
    );
    expect(movementCreateSpy).toHaveBeenCalledTimes(1);
    expect(movementCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: prodId,
          warehouseId: whMain,
          type: "ADJUSTMENT_ADD",
          quantity: 50,
          referenceType: "OPENING_STOCK_CORRECTION",
          referenceId: prodId,
        }),
      })
    );
    expect(auditCreateSpy).toHaveBeenCalledTimes(1);
  });

  it("5. PUT /products/:id decreasing Opening Stock (100 -> 80) applies -20 difference atomically", async () => {
    const upsertSpy = vi.fn().mockResolvedValue({});
    const movementCreateSpy = vi.fn().mockResolvedValue({});

    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId, name: "Embroidered Lawn Suit" }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 130 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
          { warehouseId: whMain, quantity: -20, referenceType: "SALE" },
          { warehouseId: whMain, quantity: 50, referenceType: "PURCHASE" },
        ]),
        create: movementCreateSpy,
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 80 },
    });

    expect(res.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { decrement: 20 } },
      })
    );
    expect(movementCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "ADJUSTMENT_SUB",
          quantity: -20,
          referenceType: "OPENING_STOCK_CORRECTION",
        }),
      })
    );
  });

  it("6. PUT /products/:id with unchanged Opening Stock (100 -> 100) creates ZERO stock movements (idempotent)", async () => {
    const upsertSpy = vi.fn();
    const movementCreateSpy = vi.fn();

    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId, sellingPrice: 2800 }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 130 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
        ]),
        create: movementCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { sellingPrice: 2800, openingStock: 100 },
    });

    expect(res.status).toBe(200);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(movementCreateSpy).not.toHaveBeenCalled();
  });

  it("7. Repeated save after prior correction (100 + 50 = 150, then saving 150 again) creates ZERO duplicate movements", async () => {
    const upsertSpy = vi.fn();
    const movementCreateSpy = vi.fn();

    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 180 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
          { warehouseId: whMain, quantity: 50, referenceType: "OPENING_STOCK_CORRECTION" },
        ]),
        create: movementCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 150 },
    });

    expect(res.status).toBe(200);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(movementCreateSpy).not.toHaveBeenCalled();
  });

  it("8. PUT /products/:id blocks Opening Stock decrease that would result in negative warehouse inventory (400)", async () => {
    const upsertSpy = vi.fn();
    const movementCreateSpy = vi.fn();

    const tx: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
        update: vi.fn().mockResolvedValue({ id: prodId }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 10 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
          { warehouseId: whMain, quantity: -90, referenceType: "SALE" },
        ]),
        create: movementCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 50 },
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("negative inventory");
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(movementCreateSpy).not.toHaveBeenCalled();
  });

  it("9. PUT /products/:id rejects negative, decimal, empty, and null openingStock values (400)", async () => {
    for (const invalidVal of [-1, 12.5, "", null, "abc"]) {
      const tx: any = {
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "SUIT-100", costPrice: 1500, sellingPrice: 2500 }),
          update: vi.fn().mockResolvedValue({ id: prodId }),
        },
      };
      vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

      const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { openingStock: invalidVal },
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("non-negative whole number");
    }
  });

  it("10. PUT /products/:id blocks openingStock edit on legacy untracked or multi-warehouse products (400)", async () => {
    // Legacy untracked product
    const txLegacy: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "LEGACY-01" }),
        update: vi.fn().mockResolvedValue({ id: prodId }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 50 }]),
        upsert: vi.fn(),
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txLegacy));

    const resLegacy = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 60 },
    });
    expect(resLegacy.status).toBe(400);
    expect(resLegacy.body.message).toContain("unavailable");

    // Multi-warehouse opening stock product
    const txMulti: any = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: prodId, companyId: companyA, sku: "MULTI-01" }),
        update: vi.fn().mockResolvedValue({ id: prodId }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 50 },
          { warehouseId: whBranch, quantity: 30 },
        ]),
        upsert: vi.fn(),
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 50, referenceType: "OPENING_STOCK" },
          { warehouseId: whBranch, quantity: 30, referenceType: "OPENING_STOCK" },
        ]),
        create: vi.fn(),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txMulti));

    const resMulti = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 90 },
    });
    expect(resMulti.status).toBe(400);
    expect(resMulti.body.message).toContain("multiple warehouses");
  });

  it("11. PUT /products/:id blocks unauthorized CASHIER role (403)", async () => {
    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { openingStock: 150 },
    });
    expect(res.status).toBe(403);
  });

  it("12. PUT /products/:id acquires product & stock_balances FOR UPDATE locks before reads and uses locked balance quantity", async () => {
    const callOrder: string[] = [];
    const queryRawSpy = vi.fn().mockImplementation((strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes("FROM products")) {
        callOrder.push("LOCK_PRODUCT");
        return Promise.resolve([{ id: prodId }]);
      }
      if (sql.includes("FROM stock_balances")) {
        callOrder.push("LOCK_STOCK_BALANCE");
        // Simulate a concurrent POS sale having just reduced stock from 130 to 15 before lock acquisition
        return Promise.resolve([{ quantity: 15 }]);
      }
      return Promise.resolve([]);
    });

    const upsertSpy = vi.fn().mockResolvedValue({});
    const movementCreateSpy = vi.fn().mockResolvedValue({});

    const tx: any = {
      $queryRaw: queryRawSpy,
      product: {
        findFirst: vi.fn().mockImplementation(async () => {
          callOrder.push("READ_PRODUCT");
          return { id: prodId, companyId: companyA, sku: "SUIT-100" };
        }),
        update: vi.fn().mockResolvedValue({ id: prodId }),
      },
      productVariant: { count: vi.fn().mockResolvedValue(0) },
      stockBalance: {
        findMany: vi.fn().mockResolvedValue([{ warehouseId: whMain, quantity: 130 }]),
        upsert: upsertSpy,
      },
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([
          { warehouseId: whMain, quantity: 100, referenceType: "OPENING_STOCK" },
        ]),
        create: movementCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    // Reducing opening stock 100 -> 80 (-20) must be blocked because locked stock_balances qty is 15 (15 - 20 = -5)
    const res = await runRouter(productRouter, "PUT", `/${prodId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { openingStock: 80 },
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("negative inventory");
    expect(callOrder).toEqual(["LOCK_PRODUCT", "READ_PRODUCT", "LOCK_STOCK_BALANCE"]);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(movementCreateSpy).not.toHaveBeenCalled();
  });
});
