import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";
import { posRouter } from "../src/modules/pos/pos.routes";
import { productService } from "../src/modules/products/product.service";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: any } = {}
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: opts.headers || {},
      body: opts.body || {},
      query: {},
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

describe("POS Inventory Stock Consistency & Concurrency Safety", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const storeA = "11111111-1111-4111-8111-111111111111";
  const productA = "33333333-3333-4333-8333-333333333333";
  const variantA = "44444444-4444-4444-8444-444444444444";

  const tokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: storeA, role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Variant checkout succeeds when ProductVariant.stockQty >= qty even if legacy StockBalance row is absent", async () => {
    const variantUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const stockBalanceUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    const saleCreate = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-var-1",
      invoiceNumber: data.invoiceNumber,
      subtotal: data.subtotal,
      discountAmount: data.discountAmount,
      taxAmount: data.taxAmount,
      totalAmount: data.totalAmount,
      paidAmount: data.paidAmount,
      dueAmount: data.dueAmount,
      status: data.status,
      paymentStatus: data.paymentStatus,
      createdAt: new Date(),
      items: [{ product: { name: "Product-1" }, size: "M", color: "Black", quantity: 1, unitPrice: 6000, totalPrice: 6000 }],
      payments: data.payments.create,
      customer: null,
    }));

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: { findFirst: vi.fn().mockResolvedValue({ id: "sess-1", register: { storeId: storeA } }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: { findFirst: vi.fn().mockResolvedValue({ id: productA, name: "Product-1", sellingPrice: 6000, costPrice: 4000 }) },
        productVariant: { updateMany: variantUpdateMany },
        stockBalance: { updateMany: stockBalanceUpdateMany },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        setting: { findMany: vi.fn().mockResolvedValue([]) },
        sale: { count: vi.fn().mockResolvedValue(0), create: saleCreate },
      };
      return await fn(tx);
    });

    const res = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: {
        storeId: storeA,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId: productA, variantId: variantA, size: "M", color: "Black", quantity: 1, unitPrice: 6000, discountAmount: 0, taxAmount: 600 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 6600 }],
      },
    });

    expect(res.status).toBe(201);
    expect(variantUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: variantA, productId: productA, stockQty: { gte: 1 } }),
        data: { stockQty: { decrement: 1 } },
      })
    );
    expect(saleCreate).toHaveBeenCalledTimes(1);
  });

  it("2. Rejects zero-stock or oversell variant checkout atomically without creating a sale", async () => {
    const saleCreate = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: { findFirst: vi.fn().mockResolvedValue({ id: "sess-1", register: { storeId: storeA } }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: { findFirst: vi.fn().mockResolvedValue({ id: productA, name: "Product-1", sellingPrice: 6000, costPrice: 4000 }) },
        productVariant: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          findFirst: vi.fn().mockResolvedValue({ stockQty: 0, color: "Black", size: "M" }),
        },
        sale: { create: saleCreate },
      };
      return await fn(tx);
    });

    const res = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: {
        storeId: storeA,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId: productA, variantId: variantA, size: "M", color: "Black", quantity: 1, unitPrice: 6000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 6000 }],
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Available: 0, Requested: 1/i);
    expect(saleCreate).not.toHaveBeenCalled();
  });

  it("3. Rejects cross-company product injection during checkout", async () => {
    const saleCreate = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: { findFirst: vi.fn().mockResolvedValue({ id: "sess-1", register: { storeId: storeA } }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: { findFirst: vi.fn().mockResolvedValue(null) },
        sale: { create: saleCreate },
      };
      return await fn(tx);
    });

    const res = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: {
        storeId: storeA,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId: productA, variantId: variantA, quantity: 1, unitPrice: 6000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 6000 }],
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/unavailable for your company/i);
    expect(saleCreate).not.toHaveBeenCalled();
  });

  it("4. productService.create persists StockBalance and OPENING_STOCK movement alongside variants", async () => {
    const upsertMock = vi.fn().mockResolvedValue({});
    const movementMock = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: { create: vi.fn().mockResolvedValue({ id: productA, name: "Product-1" }) },
        productVariant: { create: vi.fn().mockResolvedValue({ id: variantA }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        stockBalance: { upsert: upsertMock },
        stockMovement: { create: movementMock },
      };
      return await fn(tx);
    });

    await productService.create(companyA, {
      name: "Product-1",
      sku: "SKU-1",
      categoryId: "11111111-1111-4111-8111-111111111111",
      unitId: "22222222-2222-4222-8222-222222222222",
      costPrice: 4000,
      sellingPrice: 6000,
      taxRate: 10,
      taxType: "EXCLUSIVE" as any,
      alertQuantity: 5,
      variants: [
        { size: "M", color: "Black", sku: "SKU-1-M-BLA", costPrice: 4000, priceDiff: 0, stockQty: 5 },
      ],
    });

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { productId: productA, warehouseId: "wh-1", quantity: 5 },
        update: { quantity: 5 },
      })
    );
    expect(movementMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: productA,
          warehouseId: "wh-1",
          quantity: 5,
          referenceType: "OPENING_STOCK",
        }),
      })
    );
  });
});
