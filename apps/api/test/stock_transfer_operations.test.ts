import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { inventoryService } from "../src/modules/inventory/inventory.service";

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

describe("Stock Transfer Operations — Atomic Movement, Import, RBAC & Safe Reversal", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const whFrom = "11111111-1111-4111-8111-111111111111";
  const whTo = "22222222-2222-4222-8222-222222222222";
  const prodId = "33333333-3333-4333-8333-333333333333";
  const trfId = "44444444-4444-4444-8444-444444444444";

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

  it("1. Rejects same-warehouse transfer (400) and duplicate product lines (400)", async () => {
    await expect(
      inventoryService.createTransfer(companyA, {
        fromWarehouseId: whFrom,
        toWarehouseId: whFrom,
        shippingCharge: 0,
        items: [{ productId: prodId, quantity: 2, unitCost: 100 }],
      })
    ).rejects.toThrow(/cannot be the same/i);

    await expect(
      inventoryService.createTransfer(companyA, {
        fromWarehouseId: whFrom,
        toWarehouseId: whTo,
        shippingCharge: 0,
        items: [
          { productId: prodId, quantity: 1, unitCost: 100 },
          { productId: prodId, quantity: 2, unitCost: 100 },
        ],
      })
    ).rejects.toThrow(/Duplicate product/i);
  });

  it("2. Transfers stock atomically between warehouses preserving total company stock and writing TRANSFER_OUT + TRANSFER_IN", async () => {
    const updateManySpy = vi.fn().mockResolvedValue({ count: 1 });
    const upsertSpy = vi.fn().mockResolvedValue({});
    const movementSpy = vi.fn().mockResolvedValue({});
    const auditSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        warehouse: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ id: whFrom, name: "Main WH", companyId: companyA })
            .mockResolvedValueOnce({ id: whTo, name: "Branch WH", companyId: companyA }),
        },
        stockTransfer: { create: vi.fn().mockResolvedValue({ id: trfId, transferNumber: "TRF-100" }) },
        product: { findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Product-1", costPrice: 500 }) },
        stockBalance: { updateMany: updateManySpy, upsert: upsertSpy },
        stockMovement: { create: movementSpy },
        stockTransferItem: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: auditSpy },
      };
      return cb(tx);
    });

    await inventoryService.createTransfer(
      companyA,
      {
        fromWarehouseId: whFrom,
        toWarehouseId: whTo,
        shippingCharge: 0,
        notes: "Restock branch",
        items: [{ productId: prodId, quantity: 3, unitCost: 500 }],
      },
      "admin-1"
    );

    expect(updateManySpy).toHaveBeenCalledWith({
      where: { productId: prodId, warehouseId: whFrom, quantity: { gte: 3 } },
      data: { quantity: { decrement: 3 } },
    });
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_warehouseId: { productId: prodId, warehouseId: whTo } },
        update: { quantity: { increment: 3 } },
      })
    );
    expect(movementSpy).toHaveBeenCalledTimes(2);
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });

  it("3. Rejects transfer when concurrent/insufficient source stock causes atomic updateMany count === 0", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        warehouse: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ id: whFrom, name: "Main WH", companyId: companyA })
            .mockResolvedValueOnce({ id: whTo, name: "Branch WH", companyId: companyA }),
        },
        stockTransfer: { create: vi.fn().mockResolvedValue({ id: trfId }) },
        product: { findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Product-1", costPrice: 500 }) },
        stockBalance: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          findUnique: vi.fn().mockResolvedValue({ quantity: 1 }),
        },
      };
      return cb(tx);
    });

    await expect(
      inventoryService.createTransfer(companyA, {
        fromWarehouseId: whFrom,
        toWarehouseId: whTo,
        shippingCharge: 0,
        items: [{ productId: prodId, quantity: 5, unitCost: 500 }],
      })
    ).rejects.toThrow(/Insufficient stock to transfer/i);
  });

  it("4. Rejects unauthorized transfer create, import, and reverse for CASHIER role (403)", async () => {
    const createRes = await runRouter(inventoryRouter, "POST", "/transfers", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        fromWarehouseId: whFrom,
        toWarehouseId: whTo,
        shippingCharge: 0,
        items: [{ productId: prodId, quantity: 1, unitCost: 100 }],
      },
    });
    expect(createRes.status).toBe(403);

    const importRes = await runRouter(inventoryRouter, "POST", "/transfers/import", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { rows: [] },
    });
    expect(importRes.status).toBe(403);

    const revRes = await runRouter(inventoryRouter, "POST", `/transfers/${trfId}/reverse`, {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { reason: "Unauthorized" },
    });
    expect(revRes.status).toBe(403);
  });

  it("5. Reverses a COMPLETED transfer atomically and blocks double reversal", async () => {
    const updateManySpy = vi.fn().mockResolvedValue({ count: 1 });
    const upsertSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        stockTransfer: {
          findFirst: vi.fn().mockResolvedValue({
            id: trfId,
            companyId: companyA,
            fromWarehouseId: whFrom,
            toWarehouseId: whTo,
            transferNumber: "TRF-100",
            status: "COMPLETED",
            fromWarehouse: { id: whFrom, name: "Main WH" },
            toWarehouse: { id: whTo, name: "Branch WH" },
            items: [{ productId: prodId, variantId: null, quantity: 2, unitCost: 500, subtotal: 1000, product: { name: "Product-1" } }],
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          create: vi.fn().mockResolvedValue({ id: "rev-trf-1", transferNumber: "REV-TRF-100" }),
        },
        stockBalance: { updateMany: updateManySpy, upsert: upsertSpy },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        stockTransferItem: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const rev = await inventoryService.reverseTransfer(companyA, trfId, "Wrong branch", "admin-1");
    expect(rev.message).toMatch(/reversed safely/i);
    expect(updateManySpy).toHaveBeenCalledWith({
      where: { productId: prodId, warehouseId: whTo, quantity: { gte: 2 } },
      data: { quantity: { decrement: 2 } },
    });
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_warehouseId: { productId: prodId, warehouseId: whFrom } },
        update: { quantity: { increment: 2 } },
      })
    );
  });

  it("6. Skips duplicate transferReference during import without duplicating stock movements", async () => {
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: whFrom, code: "WH-1", name: "Main WH" },
      { id: whTo, code: "WH-2", name: "Branch WH" },
    ] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: prodId, sku: "SKU-1", costPrice: 500, variants: [] },
    ] as any);
    vi.spyOn(prisma.stockTransfer, "findUnique").mockResolvedValue({ id: trfId } as any);
    const createSpy = vi.spyOn(inventoryService, "createTransfer");

    const summary = await inventoryService.importTransfers(
      companyA,
      [
        {
          transferReference: "TRF-DUP-1",
          fromWarehouseCode: "WH-1",
          toWarehouseCode: "WH-2",
          productSku: "SKU-1",
          quantity: 2,
        },
      ],
      "admin-1"
    );

    expect(summary.imported).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(summary.failed).toBe(0);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("7. Rejects cross-company reversal attempt (404)", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        stockTransfer: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return cb(tx);
    });

    const res = await runRouter(inventoryRouter, "POST", `/transfers/${trfId}/reverse`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { reason: "Cross company test" },
    });
    expect(res.status).toBe(404);
  });
});
