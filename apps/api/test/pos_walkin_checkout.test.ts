import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { PaymentMethod, PosCheckoutSchema, SalesChannel, UserRole } from "@dreamspos/shared";
import { posRouter } from "../src/modules/pos/pos.routes";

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
    res.send = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };

    router.handle(req, res, (err: any) => {
      if (err) {
        if (err.name === "ZodError") {
          resolve({
            status: 400,
            body: {
              success: false,
              message: "Validation Error",
              errors: err.errors.map((e: any) => ({ field: e.path.join("."), message: e.message })),
            },
          });
          return;
        }
        const status = err.statusCode || 500;
        resolve({ status, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Walk-in Customer Checkout, Validation & Payment Regression Tests", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const storeA = "11111111-1111-4111-8111-111111111111";
  const productA = "33333333-3333-4333-8333-333333333333";
  const registeredCustomerUuid = "22222222-2222-4222-8222-222222222222";

  const tokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: storeA, role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  const basePayload = {
    storeId: storeA,
    channel: SalesChannel.POS,
    items: [
      {
        productId: productA,
        quantity: 1,
        unitPrice: 6000,
        discountAmount: 0,
        taxAmount: 600,
      },
    ],
    orderDiscount: 0,
    shippingFee: 0,
    payments: [{ method: PaymentMethod.CASH, amount: 6600 }],
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Schema accepts Walk-in checkout with null, omitted, or legacy 'cust-walkin' customerId", () => {
    const withNull = PosCheckoutSchema.safeParse({ ...basePayload, customerId: null });
    expect(withNull.success).toBe(true);
    if (withNull.success) expect(withNull.data.customerId).toBeNull();

    const omitted = PosCheckoutSchema.safeParse({ ...basePayload });
    expect(omitted.success).toBe(true);
    if (omitted.success) expect(omitted.data.customerId).toBeNull();

    const legacy = PosCheckoutSchema.safeParse({ ...basePayload, customerId: "cust-walkin" });
    expect(legacy.success).toBe(true);
    if (legacy.success) expect(legacy.data.customerId).toBeNull();
  });

  it("2. Schema strictly rejects invalid non-UUID customerIds for registered customers", () => {
    const invalid1 = PosCheckoutSchema.safeParse({ ...basePayload, customerId: "not-a-uuid" });
    expect(invalid1.success).toBe(false);

    const invalid2 = PosCheckoutSchema.safeParse({ ...basePayload, customerId: "cust-12345" });
    expect(invalid2.success).toBe(false);

    const validUuid = PosCheckoutSchema.safeParse({ ...basePayload, customerId: registeredCustomerUuid });
    expect(validUuid.success).toBe(true);
    if (validUuid.success) expect(validUuid.data.customerId).toBe(registeredCustomerUuid);
  });

  it("3. Rejects unauthenticated checkout with 401 and invalid customerId with 400", async () => {
    const unauth = await runRouter(posRouter, "POST", "/checkout", {
      body: { ...basePayload, customerId: null },
    });
    expect(unauth.status).toBe(401);

    const badCust = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: "invalid-customer-id" },
    });
    expect(badCust.status).toBe(400);
    expect(badCust.body.message).toBe("Validation Error");
  });

  it("4. Completes Walk-in Cash sale (6000 + 600 tax = 6600) with exact tender and change due", async () => {
    const saleCreateMock = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-walkin-1",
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
      items: [
        {
          product: { name: "Product-1" },
          size: null,
          color: null,
          quantity: 1,
          unitPrice: 6000,
          totalPrice: 6000,
        },
      ],
      payments: data.payments.create,
      customer: null,
    }));

    const stockUpdateMock = vi.fn().mockResolvedValue({ count: 1 });

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sess-1",
            register: { storeId: storeA },
          }),
        },
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: productA, name: "Product-1", sellingPrice: 6000, costPrice: 4000 }),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
        },
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 10 }),
          updateMany: stockUpdateMock,
        },
        stockMovement: {
          create: vi.fn().mockResolvedValue({}),
        },
        setting: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        sale: {
          count: vi.fn().mockResolvedValue(0),
          create: saleCreateMock,
        },
      };
      return await fn(tx);
    });

    const exactRes = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: null, payments: [{ method: PaymentMethod.CASH, amount: 6600 }] },
    });

    expect(exactRes.status).toBe(201);
    expect(exactRes.body.data.totalAmount).toBe(6600);
    expect(exactRes.body.data.paidAmount).toBe(6600);
    expect(exactRes.body.data.changeDue).toBe(0);
    expect(saleCreateMock).toHaveBeenCalledTimes(1);
    expect(saleCreateMock.mock.calls[0][0].data.customerId).toBeNull();
    expect(stockUpdateMock).toHaveBeenCalledTimes(1);

    // Cash with change returned (tendered 7000 for 6600 -> 400 change)
    const changeRes = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: "cust-walkin", payments: [{ method: PaymentMethod.CASH, amount: 7000 }] },
    });
    expect(changeRes.status).toBe(201);
    expect(changeRes.body.data.changeDue).toBe(400);
  });

  it("5. Rejects insufficient cash and nonexistent/cross-company customer UUID without creating a sale", async () => {
    const saleCreateMock = vi.fn();

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: {
          findFirst: vi.fn().mockResolvedValue({ id: "sess-1", register: { storeId: storeA } }),
        },
        customer: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: productA, name: "Product-1", sellingPrice: 6000, costPrice: 4000 }),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
        },
        stockBalance: {
          findUnique: vi.fn().mockResolvedValue({ quantity: 10 }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        stockMovement: {
          create: vi.fn().mockResolvedValue({}),
        },
        setting: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        sale: {
          count: vi.fn().mockResolvedValue(0),
          create: saleCreateMock,
        },
      };
      return await fn(tx);
    });

    // Insufficient cash
    const lowCash = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: null, payments: [{ method: PaymentMethod.CASH, amount: 6000 }] },
    });
    expect(lowCash.status).toBe(400);
    expect(lowCash.body.message).toMatch(/insufficient cash/i);
    expect(saleCreateMock).not.toHaveBeenCalled();

    // Cross-company / nonexistent registered customer UUID
    const unknownCustomer = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: registeredCustomerUuid },
    });
    expect(unknownCustomer.status).toBe(400);
    expect(unknownCustomer.body.message).toMatch(/customer was not found/i);
    expect(saleCreateMock).not.toHaveBeenCalled();
  });

  it("6. Enforces mandatory open cash register shift before checkout", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        cashRegisterSession: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };
      return await fn(tx);
    });

    const res = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${tokenA}` },
      body: { ...basePayload, customerId: null },
    });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/active cash register shift is required/i);
  });
});
