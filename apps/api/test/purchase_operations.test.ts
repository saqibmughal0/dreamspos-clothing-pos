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

describe("Purchases Module Operations — List, Add, Import, Receive, Payments, Cancel/Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const supplierId = "11111111-1111-4111-8111-111111111111";
  const warehouseId = "22222222-2222-4222-8222-222222222222";
  const productId = "33333333-3333-4333-8333-333333333333";
  const variantId = "44444444-4444-4444-8444-444444444444";
  const purchaseId = "55555555-5555-4555-8555-555555555555";
  const purchaseItemId = "66666666-6666-4666-8666-666666666666";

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

  it("1. Empty Purchase List returns clean empty items with zero total", async () => {
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.purchase, "count").mockResolvedValue(0);

    const res = await runRouter(purchaseRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.meta.total).toBe(0);
  });

  it("2. Filters purchases by paymentStatus and search query within companyId", async () => {
    const findManySpy = vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([
      {
        id: purchaseId,
        companyId: companyA,
        warehouseId,
        supplierId,
        purchaseNumber: "PO-1001",
        subtotal: 1000,
        taxAmount: 0,
        totalAmount: 1000,
        paidAmount: 400,
        status: "RECEIVED",
        paymentStatus: "PARTIAL",
        notes: null,
        createdAt: new Date("2026-11-30T00:00:00Z"),
        supplier: { id: supplierId, name: "Karachi Textiles" },
        warehouse: { id: warehouseId, name: "Main Warehouse" },
        items: [],
        payments: [],
      },
    ] as any);
    vi.spyOn(prisma.purchase, "count").mockResolvedValue(1);

    const res = await runRouter(purchaseRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { paymentStatus: "PARTIAL", search: "Karachi" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          paymentStatus: "PARTIAL",
          OR: expect.any(Array),
        }),
      })
    );
    expect(res.body.data.items[0].dueAmount).toBe(600);
    expect(res.body.data.items[0].paymentStatus).toBe("PARTIAL");
  });

  it("3. Creates ORDERED purchase without incrementing stock and updates supplier balance", async () => {
    const stockUpsertSpy = vi.fn();
    const supplierUpdateSpy = vi.fn().mockResolvedValue({});
    const purchaseCreateSpy = vi.fn().mockResolvedValue({
      id: purchaseId,
      purchaseNumber: "PO-2001",
      totalAmount: 2000,
      paidAmount: 0,
      status: "ORDERED",
      paymentStatus: "DUE",
    });

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) =>
      fn({
        supplier: {
          findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }),
          update: supplierUpdateSpy,
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: warehouseId, companyId: companyA }),
        },
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: productId, companyId: companyA }),
        },
        productVariant: {
          findFirst: vi.fn().mockResolvedValue({ id: variantId, productId }),
        },
        purchase: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: purchaseCreateSpy,
        },
        purchaseItem: { create: vi.fn().mockResolvedValue({}) },
        stockBalance: { upsert: stockUpsertSpy },
        stockMovement: { create: vi.fn() },
        supplierPayment: { create: vi.fn() },
      })
    );

    const res = await runRouter(purchaseRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        supplierId,
        warehouseId,
        status: "ORDERED",
        items: [{ productId, variantId, quantity: 4, unitCost: 500, taxAmount: 0 }],
      },
    });

    expect(res.status).toBe(201);
    expect(stockUpsertSpy).not.toHaveBeenCalled();
    expect(supplierUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: 2000 } } })
    );
  });

  it("4. Creates RECEIVED purchase with initial payment: receives stock once and records SupplierPayment", async () => {
    const stockUpsertSpy = vi.fn().mockResolvedValue({});
    const stockMoveSpy = vi.fn().mockResolvedValue({});
    const paymentCreateSpy = vi.fn().mockResolvedValue({});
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
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: productId, companyId: companyA }),
          update: vi.fn().mockResolvedValue({}),
        },
        productVariant: {
          findFirst: vi.fn().mockResolvedValue({ id: variantId, productId }),
          update: vi.fn().mockResolvedValue({}),
        },
        purchase: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({
            id: purchaseId,
            purchaseNumber: "PO-3001",
            totalAmount: 1100,
            paidAmount: 1100,
            status: "RECEIVED",
            paymentStatus: "PAID",
          }),
        },
        purchaseItem: { create: vi.fn().mockResolvedValue({}) },
        stockBalance: { upsert: stockUpsertSpy },
        stockMovement: { create: stockMoveSpy },
        supplierPayment: { create: paymentCreateSpy },
      })
    );

    const res = await runRouter(purchaseRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        supplierId,
        warehouseId,
        status: "RECEIVED",
        paidAmount: 1100,
        paymentMethod: "CASH",
        items: [{ productId, variantId, quantity: 2, unitCost: 500, taxAmount: 100 }],
      },
    });

    expect(res.status).toBe(201);
    expect(stockUpsertSpy).toHaveBeenCalledTimes(1);
    expect(stockMoveSpy).toHaveBeenCalledTimes(1);
    expect(paymentCreateSpy).toHaveBeenCalledTimes(1);
    expect(supplierUpdateSpy).not.toHaveBeenCalled(); // Paid in full -> 0 unpaid delta
  });

  it("5. receivePurchase prevents double-receiving above ordered quantity", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) =>
      fn({
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            warehouseId,
            purchaseNumber: "PO-1",
            status: "RECEIVED",
            items: [{ id: purchaseItemId, productId, variantId, quantity: 5, receivedQty: 5, unitCost: 100 }],
          }),
        },
      })
    );

    const res = await runRouter(purchaseRouter, "POST", `/${purchaseId}/receive`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { items: [{ purchaseItemId, receivedQty: 1 }] },
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Cannot receive/i);
  });

  it("6. recordSupplierPayment rejects overpayment and updates due/paymentStatus without touching stock", async () => {
    // Overpayment -> 400
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        supplier: { findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }) },
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            status: "RECEIVED",
            totalAmount: 1000,
            paidAmount: 600,
          }),
        },
      })
    );

    const resOver = await runRouter(purchaseRouter, "POST", "/payments", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { supplierId, purchaseId, amount: 500, paymentMethod: "CASH" },
    });
    expect(resOver.status).toBe(400);
    expect(resOver.body.message).toMatch(/exceeds outstanding due/i);

    // Valid partial/final payment -> 201
    const purchaseUpdateSpy = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        supplier: {
          findFirst: vi.fn().mockResolvedValue({ id: supplierId, companyId: companyA }),
          update: vi.fn().mockResolvedValue({}),
        },
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            status: "RECEIVED",
            totalAmount: 1000,
            paidAmount: 600,
          }),
          update: purchaseUpdateSpy,
        },
        supplierPayment: { create: vi.fn().mockResolvedValue({ id: "pay-1", amount: 400 }) },
      })
    );

    const resOk = await runRouter(purchaseRouter, "POST", "/payments", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { supplierId, purchaseId, amount: 400, paymentMethod: "BANK_TRANSFER" },
    });
    expect(resOk.status).toBe(201);
    expect(purchaseUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paidAmount: 1000, paymentStatus: "PAID" } })
    );
  });

  it("7. importPurchases validates rows and skips duplicate purchase references", async () => {
    vi.spyOn(prisma.supplier, "findMany").mockResolvedValue([
      { id: supplierId, name: "Karachi Textiles" },
    ] as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: warehouseId, name: "Main Warehouse" },
    ] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: productId, sku: "SKU-1", barcode: null, variants: [] },
    ] as any);
    vi.spyOn(prisma.purchase, "findFirst").mockResolvedValue({ id: purchaseId, purchaseNumber: "PO-DUP" } as any);

    const res = await runRouter(purchaseRouter, "POST", "/import", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        rows: [
          {
            rowNumber: 2,
            purchaseNumber: "PO-DUP",
            supplierName: "Karachi Textiles",
            warehouseName: "Main Warehouse",
            sku: "SKU-1",
            quantity: 5,
            unitCost: 100,
          },
          {
            rowNumber: 3,
            purchaseNumber: "PO-BAD",
            supplierName: "Missing Supplier",
            warehouseName: "Main Warehouse",
            sku: "SKU-1",
            quantity: 5,
            unitCost: 100,
          },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.importedCount).toBe(0);
    expect(res.body.data.skippedCount).toBe(1);
    expect(res.body.data.failedCount).toBe(1);
  });

  it("8. Safe Cancel/Delete: hard-deletes unused ORDERED draft, cancels finalized purchase without reversing stock", async () => {
    // Unused draft -> deleted
    const deleteSpy = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            purchaseNumber: "PO-DRAFT",
            totalAmount: 500,
            paidAmount: 0,
            status: "ORDERED",
            items: [{ receivedQty: 0 }],
            payments: [],
            returns: [],
          }),
          delete: deleteSpy,
        },
        supplier: { update: vi.fn().mockResolvedValue({}) },
      })
    );

    const resDraft = await runRouter(purchaseRouter, "DELETE", `/${purchaseId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDraft.status).toBe(200);
    expect(resDraft.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();

    // Finalized purchase -> safely CANCELLED
    const updateSpy = vi.fn().mockResolvedValue({ id: purchaseId, status: "CANCELLED" });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        purchase: {
          findFirst: vi.fn().mockResolvedValue({
            id: purchaseId,
            companyId: companyA,
            supplierId,
            purchaseNumber: "PO-FINAL",
            totalAmount: 1000,
            paidAmount: 500,
            status: "RECEIVED",
            notes: null,
            items: [{ receivedQty: 2 }],
            payments: [{ id: "pay-1" }],
            returns: [],
          }),
          update: updateSpy,
        },
      })
    );

    const resFinal = await runRouter(purchaseRouter, "DELETE", `/${purchaseId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { reason: "Duplicate entry" },
    });
    expect(resFinal.status).toBe(200);
    expect(resFinal.body.data.cancelled).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "CANCELLED" }) })
    );
  });

  it("9. Enforces 401 Auth, 403 RBAC (Cashier & non-Admin delete), and 404 cross-company isolation", async () => {
    const resUnauth = await runRouter(purchaseRouter, "GET", "/", {});
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(purchaseRouter, "POST", "/", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { supplierId, warehouseId, items: [{ productId, quantity: 1, unitCost: 10 }] },
    });
    expect(resCashier.status).toBe(403);

    const resMgrDelete = await runRouter(purchaseRouter, "DELETE", `/${purchaseId}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);

    vi.spyOn(prisma.purchase, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(purchaseRouter, "GET", `/${purchaseId}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });
});
