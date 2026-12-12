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

describe("Stock Adjustment Operations — Real Data, Atomic Stock, RBAC & Safe Reversal", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const whId = "11111111-1111-4111-8111-111111111111";
  const prodId = "22222222-2222-4222-8222-222222222222";
  const varId = "33333333-3333-4333-8333-333333333333";
  const adjId = "44444444-4444-4444-8444-444444444444";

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

  it("1. Lists company-scoped stock adjustments with real creator from AuditLog (never fabricated)", async () => {
    vi.spyOn(prisma.stockAdjustment, "findMany").mockResolvedValue([
      {
        id: adjId,
        companyId: companyA,
        warehouseId: whId,
        adjustmentNumber: "ADJ-1001",
        referenceNo: "REF-1",
        type: "ADDITION",
        reason: "Restock count",
        totalAmount: 3000,
        status: "COMPLETED",
        createdAt: new Date("2026-11-28T10:00:00Z"),
        warehouse: { id: whId, name: "Main Warehouse" },
        items: [
          {
            id: "item-1",
            productId: prodId,
            variantId: varId,
            type: "ADD",
            quantity: 2,
            unitCost: 1500,
            subtotal: 3000,
            product: { id: prodId, name: "Product-1", sku: "SKU-1", image: null },
            variant: { id: varId, sku: "SKU-1-BLK-M", size: "M", color: "Black" },
          },
        ],
      },
    ] as any);
    vi.spyOn(prisma.stockAdjustment, "count").mockResolvedValue(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([
      {
        entityId: adjId,
        user: { id: "admin-1", name: "Bilal Khan", email: "bilal@shop.pk", avatar: null },
      },
    ] as any);

    const res = await inventoryService.listAdjustments(companyA, { page: 1, limit: 20 });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].createdBy?.name).toBe("Bilal Khan");
    expect(res.items[0].items[0].productSku).toBe("SKU-1");
  });

  it("2. Rejects unauthorized stock adjustment creation and reversal for CASHIER role (403)", async () => {
    const createRes = await runRouter(inventoryRouter, "POST", "/adjustments", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        warehouseId: whId,
        type: "ADDITION",
        reason: "Unauthorized",
        items: [{ productId: prodId, type: "ADD", quantity: 1 }],
      },
    });
    expect(createRes.status).toBe(403);

    const revRes = await runRouter(inventoryRouter, "POST", `/adjustments/${adjId}/reverse`, {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { reason: "Unauthorized reversal" },
    });
    expect(revRes.status).toBe(403);
  });

  it("3. Creates an ADD stock adjustment atomically updating both StockBalance and ProductVariant + AuditLog", async () => {
    const balanceUpsert = vi.fn().mockResolvedValue({});
    const variantUpdate = vi.fn().mockResolvedValue({});
    const movementCreate = vi.fn().mockResolvedValue({});
    const auditCreate = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: 1, reserved_quantity: 0 }]),
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: whId, companyId: companyA }) },
        stockAdjustment: {
          create: vi.fn().mockResolvedValue({ id: adjId }),
          update: vi.fn().mockResolvedValue({ id: adjId, totalAmount: 2000 }),
        },
        product: { findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Product-1", costPrice: 1000 }) },
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 5 }),
          upsert: balanceUpsert,
        },
        productVariant: {
          findFirst: vi.fn().mockResolvedValue({ id: varId, stockQty: 5, sku: "SKU-1-BLK-M" }),
          update: variantUpdate,
        },
        stockMovement: { create: movementCreate },
        stockAdjustmentItem: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: auditCreate },
      };
      return cb(tx);
    });

    await inventoryService.createAdjustment(
      companyA,
      {
        warehouseId: whId,
        type: "ADDITION",
        reason: "New shipment",
        items: [{ productId: prodId, variantId: varId, type: "ADD", quantity: 2, unitCost: 1000 }],
      },
      "admin-1"
    );

    expect(balanceUpsert).toHaveBeenCalledTimes(1);
    expect(variantUpdate).toHaveBeenCalledWith({
      where: { id: varId },
      data: { stockQty: { increment: 2 } },
    });
    expect(movementCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it("4. Blocks SUBTRACT stock adjustment when stock is insufficient (prevents negative stock)", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: 1, reserved_quantity: 0 }]),
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: whId, companyId: companyA }) },
        stockAdjustment: { create: vi.fn().mockResolvedValue({ id: adjId }) },
        product: { findFirst: vi.fn().mockResolvedValue({ id: prodId, name: "Product-1", costPrice: 1000 }) },
        stockBalance: { findUnique: vi.fn().mockResolvedValue({ quantity: 1 }) },
      };
      return cb(tx);
    });

    await expect(
      inventoryService.createAdjustment(companyA, {
        warehouseId: whId,
        type: "SUBTRACTION",
        reason: "Damaged",
        items: [{ productId: prodId, type: "SUBTRACT", quantity: 5, unitCost: 1000 }],
      })
    ).rejects.toThrow(/Insufficient stock/i);
  });

  it("5. Reverses a completed adjustment safely with compensating stock movement and prevents double reversal", async () => {
    const balanceUpdate = vi.fn().mockResolvedValue({});
    const variantUpdate = vi.fn().mockResolvedValue({});
    const movementCreate = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        stockAdjustment: {
          findFirst: vi.fn().mockResolvedValue({
            id: adjId,
            companyId: companyA,
            warehouseId: whId,
            adjustmentNumber: "ADJ-1001",
            type: "ADDITION",
            status: "COMPLETED",
            totalAmount: 1000,
            warehouse: { id: whId, name: "Main Warehouse" },
            items: [
              {
                productId: prodId,
                variantId: varId,
                type: "ADD",
                quantity: 2,
                unitCost: 500,
                subtotal: 1000,
                product: { name: "Product-1" },
                variant: { id: varId, sku: "SKU-1-BLK-M" },
              },
            ],
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          create: vi.fn().mockResolvedValue({ id: "rev-1", adjustmentNumber: "REV-1001" }),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ quantity: 5, reserved_quantity: 0 }]),
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 5 }),
          update: balanceUpdate,
        },
        productVariant: {
          findUnique: vi.fn().mockResolvedValue({ id: varId, sku: "SKU-1-BLK-M", stockQty: 5 }),
          update: variantUpdate,
        },
        stockMovement: { create: movementCreate },
        stockAdjustmentItem: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const reversal = await inventoryService.reverseAdjustment(companyA, adjId, "Entered wrong qty", "admin-1");
    expect(reversal.id).toBe("rev-1");
    expect(balanceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { quantity: { decrement: 2 } } })
    );
    expect(variantUpdate).toHaveBeenCalledWith({
      where: { id: varId },
      data: { stockQty: { decrement: 2 } },
    });
    expect(movementCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: "ADJUSTMENT_REVERSAL", quantity: -2 }),
      })
    );

    // Double reversal must be rejected with 409
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        stockAdjustment: {
          findFirst: vi.fn().mockResolvedValue({
            id: adjId,
            companyId: companyA,
            status: "REVERSED",
            type: "ADDITION",
            items: [],
          }),
        },
      };
      return cb(tx);
    });

    await expect(
      inventoryService.reverseAdjustment(companyA, adjId, "Duplicate attempt", "admin-1")
    ).rejects.toThrow(/already been reversed/i);
  });

  it("6. Rejects cross-company reversal attempt (404)", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        stockAdjustment: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return cb(tx);
    });

    const res = await runRouter(inventoryRouter, "POST", `/adjustments/${adjId}/reverse`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { reason: "Cross company attempt" },
    });

    expect(res.status).toBe(404);
  });
});
