import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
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
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Sales Module Operations — Channel Separation, Online Checkout & Safe Void", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const storeA = "bbbb1111-1111-4111-8111-111111111111";
  const prodId = "11111111-1111-4111-8111-111111111111";
  const varId = "22222222-2222-4222-8222-222222222222";
  const saleId = "33333333-3333-4333-8333-333333333333";

  const adminToken = jwt.sign(
    { id: "admin-1", companyId: companyA, storeId: storeA, role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierToken = jwt.sign(
    { id: "cashier-1", companyId: companyA, storeId: storeA, role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Separates ONLINE and POS channels strictly and applies company + filter scoping", async () => {
    const findManySpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.sale, "count").mockResolvedValue(0);

    const res = await runRouter(saleRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      query: { channel: "ONLINE", status: "COMPLETED", paymentStatus: "PAID" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          channel: "ONLINE",
          status: "COMPLETED",
          paymentStatus: "PAID",
        }),
      })
    );
    expect(res.body.data).toEqual([]);
  });

  it("2. Creates an ONLINE sale with Walk-in Customer (null customerId) and split payment atomically", async () => {
    const decVarSpy = vi.fn().mockResolvedValue({ count: 1 });
    const decBalSpy = vi.fn().mockResolvedValue({ count: 1 });
    const saleCreateSpy = vi.fn().mockResolvedValue({
      id: saleId,
      invoiceNumber: "ONL-20261129-1001",
      channel: "ONLINE",
      totalAmount: 6600,
      paidAmount: 6600,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [],
      payments: [],
    });

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Product-1",
            costPrice: 100,
            sellingPrice: 6000,
            taxRate: 10,
            variants: [{ id: varId, color: "Black", size: "M", priceDiff: 0, stockQty: 5 }],
          }),
        },
        productVariant: { updateMany: decVarSpy },
        stockBalance: { updateMany: decBalSpy },
        sale: { create: saleCreateSpy },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const result = await saleService.createOnlineSale(companyA, storeA, "admin-1", {
      storeId: storeA,
      channel: "ONLINE" as any,
      items: [{ productId: prodId, variantId: varId, quantity: 1, unitPrice: 6000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [
        { method: "CASH" as any, amount: 3000 },
        { method: "CARD" as any, amount: 3600 },
      ],
    });

    expect(result.channel).toBe("ONLINE");
    expect(decVarSpy).toHaveBeenCalledTimes(1);
    expect(decBalSpy).toHaveBeenCalledTimes(1);
    expect(saleCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: companyA,
          customerId: null,
          channel: "ONLINE",
          totalAmount: 6600,
          paymentStatus: "PAID",
        }),
      })
    );
  });

  it("3. Rejects online sale when stock is insufficient (400)", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Product-1",
            costPrice: 100,
            sellingPrice: 6000,
            taxRate: 0,
            variants: [{ id: varId, color: "Black", size: "M", priceDiff: 0, stockQty: 0 }],
          }),
        },
        productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      };
      return cb(tx);
    });

    await expect(
      saleService.createOnlineSale(companyA, storeA, "admin-1", {
        storeId: storeA,
        channel: "ONLINE" as any,
        items: [{ productId: prodId, variantId: varId, quantity: 1, unitPrice: 6000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: "CASH" as any, amount: 6000 }],
      })
    ).rejects.toThrow(/Only 0 pcs/i);
  });

  it("4. Rejects unauthorized sale void for CASHIER role (403)", async () => {
    const res = await runRouter(saleRouter, "POST", `/${saleId}/void`, {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { reason: "Cashier trying to void" },
    });
    expect(res.status).toBe(403);
  });

  it("5. Blocks voiding a sale linked to a CLOSED cash register shift (409) or existing returns (409)", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: saleId,
            companyId: companyA,
            invoiceNumber: "INV-100",
            status: "COMPLETED",
            returns: [],
            registerSession: { id: "sess-1", status: "CLOSED" },
            items: [],
            payments: [],
          }),
        },
      };
      return cb(tx);
    });

    await expect(
      saleService.voidSale(companyA, saleId, "Mistake", "admin-1")
    ).rejects.toThrow(/cash register shift is already closed/i);

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: saleId,
            companyId: companyA,
            invoiceNumber: "INV-101",
            status: "COMPLETED",
            returns: [{ id: "ret-1" }],
            registerSession: null,
            items: [],
            payments: [],
          }),
        },
      };
      return cb(tx);
    });

    await expect(
      saleService.voidSale(companyA, saleId, "Mistake", "admin-1")
    ).rejects.toThrow(/linked sales return/i);
  });

  it("6. Voids an eligible sale atomically preserving invoice, restoring stock, and blocking cross-company void (404)", async () => {
    const varIncSpy = vi.fn().mockResolvedValue({});
    const balUpsertSpy = vi.fn().mockResolvedValue({});
    const movSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: saleId,
            companyId: companyA,
            invoiceNumber: "ONL-100",
            status: "COMPLETED",
            totalAmount: 6000,
            notes: null,
            returns: [],
            registerSession: null,
            items: [{ productId: prodId, variantId: varId, quantity: 1 }],
            payments: [{ id: "pay-1", method: "CASH", amount: 6000 }],
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        productVariant: { update: varIncSpy },
        stockBalance: { upsert: balUpsertSpy },
        stockMovement: { create: movSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const result = await saleService.voidSale(companyA, saleId, "Duplicate online entry", "admin-1");
    expect(result.sale.status).toBe("VOIDED");
    expect(varIncSpy).toHaveBeenCalledWith({ where: { id: varId }, data: { stockQty: { increment: 1 } } });
    expect(balUpsertSpy).toHaveBeenCalledTimes(1);
    expect(movSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: "SALE_VOID", quantity: 1 }) })
    );

    // Cross-company void returns 404
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = { sale: { findFirst: vi.fn().mockResolvedValue(null) } };
      return cb(tx);
    });
    const crossRes = await runRouter(saleRouter, "POST", `/${saleId}/void`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { reason: "Cross company attempt" },
    });
    expect(crossRes.status).toBe(404);
  });

  it("7. Persists exact Prisma SaleItem (totalPrice, discountAmount) and Payment (referenceNumber) fields with Cotton 500 - 20 + 10 = 490 & change 510", async () => {
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: saleId,
      ...data,
      items: data.items.create,
      payments: data.payments.create,
    }));

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Cotton",
            costPrice: 100,
            sellingPrice: 500,
            taxRate: 0,
            taxType: "EXCLUSIVE",
            variants: [],
          }),
        },
        stockBalance: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        sale: { create: saleCreateSpy },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const result: any = await saleService.createOnlineSale(companyA, storeA, "admin-1", {
      storeId: storeA,
      channel: "ONLINE" as any,
      items: [{ productId: prodId, quantity: 1, unitPrice: 500, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 20,
      shippingFee: 10,
      payments: [{ method: "CASH" as any, amount: 1000, referenceNumber: "CASH-REF-1" }],
    });

    expect(result.totalAmount).toBe(490);
    expect(result.paidAmount).toBe(490);
    expect(result.dueAmount).toBe(0);
    expect(result.changeAmount).toBe(510);

    const passedData = saleCreateSpy.mock.calls[0][0].data;
    const item0 = passedData.items.create[0];
    expect(item0.totalPrice).toBe(500);
    expect(item0.discountAmount).toBe(0);
    expect(item0.taxAmount).toBe(0);
    expect(item0).not.toHaveProperty("subtotal");
    expect(item0).not.toHaveProperty("discount");

    const pay0 = passedData.payments.create[0];
    expect(pay0.referenceNumber).toBe("CASH-REF-1");
    expect(pay0).not.toHaveProperty("referenceNo");
  });

  it("8. Sanitizes raw Prisma validation errors in errorHandler so no Prisma queries or file paths leak to UI", () => {
    const prismaErr = new Error(
      "Invalid `tx.sale.create()` invocation in D:\\Dreams POS\\apps\\api\\src\\modules\\sales\\sale.service.ts:138:34 — Argument `totalPrice` is missing."
    );
    prismaErr.name = "PrismaClientValidationError";

    let capturedStatus = 0;
    let capturedBody: any = null;
    const res: any = {
      status(code: number) {
        capturedStatus = code;
        return this;
      },
      json(body: any) {
        capturedBody = body;
        return this;
      },
    };
    const req: any = { method: "POST", originalUrl: "/api/sales" };

    errorHandler(prismaErr, req, res, vi.fn());

    expect(capturedStatus).toBe(400);
    expect(capturedBody.success).toBe(false);
    expect(capturedBody.message).not.toMatch(/Prisma|tx\.sale\.create|Dreams POS|totalPrice/i);
  });

  it("9. Rejects 100 qty with user-friendly message when variant has 100 but warehouse StockBalance has 99, and computes partial payment 50,000 / 1,000 paid = 49,000 due", async () => {
    // 9a: Warehouse has 99, variant has 100 -> requesting 100 must fail with user-friendly message
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1", name: "Main Warehouse" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Cotton",
            costPrice: 100,
            sellingPrice: 500,
            taxRate: 0,
            taxType: "EXCLUSIVE",
            variants: [{ id: varId, color: "Black", size: "M", priceDiff: 0, stockQty: 100 }],
          }),
        },
        productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        stockBalance: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          findUnique: vi.fn().mockResolvedValue({ quantity: 99 }),
        },
      };
      return cb(tx);
    });

    await expect(
      saleService.createOnlineSale(
        companyA,
        storeA,
        "admin-1",
        {
          storeId: storeA,
          channel: "ONLINE" as any,
          items: [{ productId: prodId, variantId: varId, quantity: 100, unitPrice: 500, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 10,
          shippingFee: 10,
          payments: [{ method: "CASH" as any, amount: 1000 }],
        },
        "wh-1"
      )
    ).rejects.toThrow(/Only 99 pcs of "Cotton" are available in Main Warehouse/i);

    // 9b: Selling exact available 99 (or 100 when available) with Rs 1,000 paid records PARTIAL with accurate due & zero change
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: saleId,
      ...data,
    }));
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1", name: "Main Warehouse" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Cotton",
            costPrice: 100,
            sellingPrice: 500,
            taxRate: 0,
            taxType: "EXCLUSIVE",
            variants: [{ id: varId, color: "Black", size: "M", priceDiff: 0, stockQty: 99 }],
          }),
        },
        productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        stockBalance: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        sale: { create: saleCreateSpy },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const partialResult: any = await saleService.createOnlineSale(
      companyA,
      storeA,
      "admin-1",
      {
        storeId: storeA,
        channel: "ONLINE" as any,
        items: [{ productId: prodId, variantId: varId, quantity: 99, unitPrice: 500, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 10,
        shippingFee: 10,
        payments: [{ method: "CASH" as any, amount: 1000 }],
      },
      "wh-1"
    );

    expect(partialResult.totalAmount).toBe(49500);
    expect(partialResult.paidAmount).toBe(1000);
    expect(partialResult.dueAmount).toBe(48500);
    expect(partialResult.paymentStatus).toBe("PARTIAL");
    expect(partialResult.changeAmount).toBe(0);
  });

  it("10. Completes full HTTP POST /api/sales online checkout (Cotton 500 - 10 + 10 = 500 paid) with SaleItem.totalPrice persisted", async () => {
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: saleId,
      ...data,
      items: data.items.create,
      payments: data.payments.create,
    }));
    const movementCreateSpy = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (cb: any) => {
      const tx = {
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1", name: "Main Warehouse" }) },
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: prodId,
            name: "Cotton",
            costPrice: 100,
            sellingPrice: 500,
            taxRate: 0,
            taxType: "EXCLUSIVE",
            variants: [{ id: varId, color: "Black", size: "M", priceDiff: 0, stockQty: 100 }],
          }),
        },
        productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        stockBalance: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        sale: { create: saleCreateSpy },
        stockMovement: { create: movementCreateSpy },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    const httpRes = await runRouter(saleRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        channel: "ONLINE",
        warehouseId: "wh-1",
        orderDiscount: 10,
        shippingFee: 10,
        items: [{ productId: prodId, variantId: varId, quantity: 1, unitPrice: 500, discountAmount: 0, taxAmount: 0 }],
        payments: [{ method: "CASH", amount: 500 }],
      },
    });

    expect(httpRes.status).toBe(201);
    expect(httpRes.body.success).toBe(true);
    expect(httpRes.body.data.totalAmount).toBe(500);
    expect(httpRes.body.data.paidAmount).toBe(500);
    expect(httpRes.body.data.dueAmount).toBe(0);
    expect(httpRes.body.data.items[0].totalPrice).toBe(500);
    expect(movementCreateSpy).toHaveBeenCalledTimes(1);
  });
});
