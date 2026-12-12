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

describe("Purchase Return Operations — Eligible Lookup, Create, Stock Integrity, Filters, Safe Cancel & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const supplierId = "11111111-1111-4111-8111-111111111111";
  const warehouseId = "22222222-2222-4222-8222-222222222222";
  const productId = "33333333-3333-4333-8333-333333333333";
  const variantId = "44444444-4444-4444-8444-444444444444";
  const purchaseId = "55555555-5555-4555-8555-555555555555";
  const purchaseItemId = "66666666-6666-4666-8666-666666666666";
  const returnId = "77777777-7777-4777-8777-777777777777";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const managerTokenA = jwt.sign(
    { id: "mgr-a", companyId: companyA, storeId: "store-a", role: UserRole.STORE_MANAGER, email: "mgr@a.local" },
    config.jwt.secret
  );
  const cashierTokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: "store-a", role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );
  const adminTokenB = jwt.sign(
    { id: "admin-b", companyId: companyB, storeId: "store-b", role: UserRole.ADMIN, email: "admin@b.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Empty Purchase Return list returns items: [] and meta.total: 0", async () => {
    vi.spyOn(prisma.purchaseReturn, "findMany").mockResolvedValue([]);

    const res = await runRouter(purchaseRouter, "GET", "/returns", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.meta.total).toBe(0);
  });

  it("2. Eligible purchases lookup computes alreadyReturnedQty and remainingReturnableQty", async () => {
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([
      {
        id: purchaseId,
        purchaseNumber: "PO-500",
        supplierId,
        warehouseId,
        status: "RECEIVED",
        createdAt: new Date("2026-11-29T00:00:00Z"),
        supplier: { id: supplierId, name: "Karachi Mills" },
        warehouse: { id: warehouseId, name: "Main Warehouse" },
        items: [
          {
            id: purchaseItemId,
            productId,
            variantId,
            quantity: 10,
            receivedQty: 10,
            unitCost: 400,
            product: { id: productId, name: "Kurta", sku: "KUR-1", image: null },
            variant: { id: variantId, sku: "KUR-1-M", size: "M", color: "Blue", stockQty: 7 },
            returnItems: [
              { quantity: 3, purchaseReturn: { status: "COMPLETED" } },
              { quantity: 2, purchaseReturn: { status: "CANCELLED" } },
            ],
          },
        ],
      },
    ] as any);

    const res = await runRouter(purchaseRouter, "GET", "/returns/eligible-purchases", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].items[0].alreadyReturnedQty).toBe(3);
    expect(res.body.data.items[0].items[0].remainingReturnableQty).toBe(7);
  });

  it("3. Creates Purchase Return: deducts StockBalance & ProductVariant once, logs StockMovement, credits supplier", async () => {
    const stockBalanceUpdateSpy = vi.fn().mockResolvedValue({});
    const variantUpdateSpy = vi.fn().mockResolvedValue({});
    const stockMoveSpy = vi.fn().mockResolvedValue({});
    const supplierUpdateSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) =>
      fn({
        supplier: {
          findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }),
          update: supplierUpdateSpy,
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: warehouseId, companyId: companyA }),
        },
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            warehouseId,
            status: "RECEIVED",
            items: [
              {
                id: purchaseItemId,
                productId,
                variantId,
                quantity: 10,
                receivedQty: 10,
                returnItems: [{ quantity: 2, purchaseReturn: { status: "COMPLETED" } }],
              },
            ],
          }),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: 8, reserved_quantity: 0 }]),
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 8 }),
          update: stockBalanceUpdateSpy,
        },
        productVariant: {
          findFirst: vi.fn().mockResolvedValue({ id: variantId, productId, stockQty: 8 }),
          update: variantUpdateSpy,
        },
        purchaseReturn: {
          create: vi.fn().mockResolvedValue({
            id: returnId,
            returnNumber: "PR-1001",
            refundAmount: 1200,
            status: "COMPLETED",
          }),
        },
        purchaseReturnItem: { create: vi.fn().mockResolvedValue({}) },
        stockMovement: { create: stockMoveSpy },
      })
    );

    const res = await runRouter(purchaseRouter, "POST", "/returns", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        warehouseId,
        supplierId,
        purchaseId,
        reason: "Defective batch",
        items: [{ purchaseItemId, productId, variantId, quantity: 3, unitCost: 400 }],
      },
    });

    expect(res.status).toBe(201);
    expect(stockBalanceUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { quantity: { decrement: 3 } } })
    );
    expect(variantUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { stockQty: { decrement: 3 } } })
    );
    expect(stockMoveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: "PURCHASE_RETURN", quantity: -3 }) })
    );
    expect(supplierUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { decrement: 1200 } } })
    );
  });

  it("4. Rejects excess return quantity (> remainingReturnableQty) and insufficient stock", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        supplier: { findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: warehouseId, companyId: companyA }) },
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            warehouseId,
            status: "RECEIVED",
            items: [
              {
                id: purchaseItemId,
                productId,
                variantId,
                receivedQty: 5,
                returnItems: [{ quantity: 3, purchaseReturn: { status: "COMPLETED" } }],
              },
            ],
          }),
        },
      })
    );

    const resExcess = await runRouter(purchaseRouter, "POST", "/returns", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        warehouseId,
        supplierId,
        purchaseId,
        items: [{ purchaseItemId, productId, variantId, quantity: 4, unitCost: 400 }],
      },
    });
    expect(resExcess.status).toBe(400);
    expect(resExcess.body.message).toMatch(/exceeds remaining returnable/i);

    // Insufficient warehouse stock
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        supplier: { findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: warehouseId, companyId: companyA }) },
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            warehouseId,
            status: "RECEIVED",
            items: [{ id: purchaseItemId, productId, variantId, receivedQty: 10, returnItems: [] }],
          }),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: 1, reserved_quantity: 0 }]),
        stockBalance: { findUnique: vi.fn().mockResolvedValue({ quantity: 1 }) },
        product: { findUnique: vi.fn().mockResolvedValue({ name: "Kurta" }) },
      })
    );

    const resLowStock = await runRouter(purchaseRouter, "POST", "/returns", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        warehouseId,
        supplierId,
        purchaseId,
        items: [{ purchaseItemId, productId, variantId, quantity: 5, unitCost: 400 }],
      },
    });
    expect(resLowStock.status).toBe(400);
    expect(resLowStock.body.message).toMatch(/Available warehouse stock is 1/i);
  });

  it("5. Filters Purchase Returns by status, Asia/Karachi dateFilter, and search", async () => {
    const findManySpy = vi.spyOn(prisma.purchaseReturn, "findMany").mockResolvedValue([
      {
        id: returnId,
        returnNumber: "PR-700",
        purchaseId,
        purchase: { id: purchaseId, purchaseNumber: "PO-700" },
        supplierId,
        supplier: { id: supplierId, name: "Karachi Mills" },
        warehouseId,
        warehouse: { id: warehouseId, name: "Main Warehouse" },
        refundAmount: 800,
        reason: "Damaged",
        status: "COMPLETED",
        createdAt: new Date("2026-11-30T08:00:00Z"),
        items: [
          {
            id: "pri-1",
            productId,
            variantId: null,
            quantity: 2,
            unitCost: 400,
            totalAmount: 800,
            product: { id: productId, name: "Silk Scarf", sku: "SCF-1", image: null },
            variant: null,
          },
        ],
      },
    ] as any);

    const res = await runRouter(purchaseRouter, "GET", "/returns", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "COMPLETED", dateFilter: "last7days", search: "PO-700" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          status: "COMPLETED",
          createdAt: { gte: expect.any(Date) },
        }),
      })
    );
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].purchaseNumber).toBe("PO-700");
    expect(res.body.data.items[0].paymentStatus).toBe("Credited");
  });

  it("6. Safe Cancel marks completed return CANCELLED without hard-deleting and rejects duplicate cancel", async () => {
    const updateSpy = vi.fn().mockResolvedValue({ id: returnId, status: "CANCELLED" });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        purchaseReturn: {
          findFirst: vi.fn().mockResolvedValue({
            id: returnId,
            companyId: companyA,
            returnNumber: "PR-1001",
            refundAmount: 1200,
            status: "COMPLETED",
            reason: "Defective",
            items: [{ id: "pri-1" }],
          }),
          update: updateSpy,
        },
      })
    );

    const res = await runRouter(purchaseRouter, "DELETE", `/returns/${returnId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { reason: "Created in error" },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.cancelled).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "CANCELLED" }) })
    );

    // Duplicate cancel -> 400
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        purchaseReturn: {
          findFirst: vi.fn().mockResolvedValue({
            id: returnId,
            companyId: companyA,
            status: "CANCELLED",
            items: [{ id: "pri-1" }],
          }),
        },
      })
    );

    const resDup = await runRouter(purchaseRouter, "DELETE", `/returns/${returnId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDup.status).toBe(400);
  });

  it("7. Enforces 401 Auth, 403 RBAC (Cashier & non-Admin cancel), and 404 cross-company isolation", async () => {
    const resUnauth = await runRouter(purchaseRouter, "GET", "/returns", {});
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(purchaseRouter, "POST", "/returns", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { warehouseId, supplierId, items: [{ productId, quantity: 1, unitCost: 10 }] },
    });
    expect(resCashier.status).toBe(403);

    const resMgrCancel = await runRouter(purchaseRouter, "DELETE", `/returns/${returnId}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrCancel.status).toBe(403);

    vi.spyOn(prisma.purchaseReturn, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(purchaseRouter, "GET", `/returns/${returnId}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });
});
