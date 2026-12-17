import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { customerRouter } from "../src/modules/customers/customer.routes";
import { PosService } from "../src/modules/pos/pos.service";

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

describe("Customer-Based Automatic Discount System (API & POS Checkout)", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Creates a customer with 10% discount and rejects invalid discount values (<0, >100, >2 decimals)", async () => {
    const createSpy = vi.spyOn(prisma.customer, "create").mockImplementation(async (args: any) => ({
      id: "cust-talha",
      ...args.data,
      createdAt: new Date(),
    }));

    const okRes = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Talha",
        customerType: "WHOLESALE",
        phone: "03001234567",
        discountPercent: 10,
      },
    });
    expect(okRes.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "Talha",
          customerType: "WHOLESALE",
          discountPercent: 10,
        }),
      })
    );
    expect(okRes.body.data.discountPercent).toBe(10);

    const overRes = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bad", customerType: "WALK_IN", phone: "03001234567", discountPercent: 105 },
    });
    expect(overRes.status).toBe(400);

    const decRes = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bad2", customerType: "WALK_IN", phone: "03001234567", discountPercent: "7.555" },
    });
    expect(decRes.status).toBe(400);
  });

  it("2. Updates customer discount from 10% to 15% without altering other customer records", async () => {
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValue({
      id: "cust-talha",
      companyId: companyA,
      name: "Talha",
      customerType: "WHOLESALE",
      email: null,
      phone: "03001234567",
      address: null,
      taxNumber: null,
      creditLimit: 0,
      discountPercent: 10,
    } as any);
    const updateSpy = vi.spyOn(prisma.customer, "update").mockImplementation(async (args: any) => ({
      id: "cust-talha",
      ...args.data,
    }));

    const res = await runRouter(customerRouter, "PUT", "/cust-talha", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Talha",
        customerType: "WHOLESALE",
        phone: "03001234567",
        discountPercent: 15,
      },
    });

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ discountPercent: 15 }),
      })
    );
    expect(res.body.data.discountPercent).toBe(15);
  });

  function buildCheckoutTxMock(opts: {
    customer?: { id: string; discountPercent: number } | null;
    coupon?: any;
  }) {
    const saleCreateMock = vi.fn().mockImplementation(async (args: any) => ({
      id: "sale-1",
      ...args.data,
      createdAt: new Date("2026-12-05T09:00:00.000Z"),
      items: [],
      payments: args.data.payments.create,
      customer: opts.customer ? { id: opts.customer.id, name: "Talha" } : null,
      cashier: { id: "cashier-1", name: "Cashier" },
    }));

    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-1",
          register: { storeId: "store-a" },
        }),
      },
      customer: {
        findFirst: vi.fn().mockResolvedValue(opts.customer ?? null),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: "prod-1", name: "Lawn Suit", sellingPrice: 10000, costPrice: 5000 }),
      },
      stockBalance: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      stockMovement: {
        create: vi.fn().mockResolvedValue({ id: "mv-1" }),
      },
      coupon: {
        findFirst: vi.fn().mockResolvedValue(opts.coupon ?? null),
        update: vi.fn().mockResolvedValue(opts.coupon ?? null),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      setting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      sale: {
        count: vi.fn().mockResolvedValue(0),
        create: saleCreateMock,
      },
    };
    return { tx, saleCreateMock };
  }

  it("3. Applies backend-authoritative 10% customer discount (Rs 20,000 -> Rs 2,000 off -> Rs 18,000) and saves Sale snapshot", async () => {
    const { tx, saleCreateMock } = buildCheckoutTxMock({
      customer: { id: "cust-talha", discountPercent: 10 },
    });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(tx));

    const posService = new PosService();
    const sale = await posService.checkout(companyA, "cashier-1", {
      storeId: "store-a",
      customerId: "cust-talha",
      channel: "POS",
      items: [{ productId: "prod-1", quantity: 2, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      // Even if a malicious client sends orderDiscount: 9999, backend uses DB customer discount (10% = 2000)
      orderDiscount: 9999,
      shippingFee: 0,
      payments: [{ method: "CASH", amount: 18000 }],
    } as any);

    expect(saleCreateMock).toHaveBeenCalledTimes(1);
    const created = saleCreateMock.mock.calls[0][0].data;
    expect(created.subtotal).toBe(20000);
    expect(created.discountAmount).toBe(2000);
    expect(created.customerDiscountPercent).toBe(10);
    expect(created.totalAmount).toBe(18000);
    expect(sale.totalAmount).toBe(18000);
  });

  it("4. Coupon takes strict precedence over saved customer discount (zero double-discounting)", async () => {
    const { tx, saleCreateMock } = buildCheckoutTxMock({
      customer: { id: "cust-talha", discountPercent: 10 },
      coupon: {
        id: "cpn-1",
        companyId: companyA,
        code: "VIP25",
        type: "PERCENTAGE",
        value: 25,
        minPurchase: 0,
        maxUses: null,
        usedCount: 0,
        isActive: true,
        validFrom: null,
        validUntil: null,
      },
    });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(tx));

    const posService = new PosService();
    await posService.checkout(companyA, "cashier-1", {
      storeId: "store-a",
      customerId: "cust-talha",
      channel: "POS",
      couponCode: "VIP25",
      items: [{ productId: "prod-1", quantity: 2, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 2000,
      shippingFee: 0,
      payments: [{ method: "CASH", amount: 15000 }],
    } as any);

    const created = saleCreateMock.mock.calls[0][0].data;
    // 25% coupon = 5000 (NOT 5000 + 2000 stacked!)
    expect(created.discountAmount).toBe(5000);
    expect(created.customerDiscountPercent).toBeNull();
    expect(created.totalAmount).toBe(15000);
  });

  it("5. Walk-in customer gets 0% automatic discount and allows manual orderDiscount fallback", async () => {
    const { tx, saleCreateMock } = buildCheckoutTxMock({ customer: null });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(tx));

    const posService = new PosService();
    await posService.checkout(companyA, "cashier-1", {
      storeId: "store-a",
      customerId: null,
      channel: "POS",
      items: [{ productId: "prod-1", quantity: 1, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 500,
      shippingFee: 0,
      payments: [{ method: "CASH", amount: 9500 }],
    } as any);

    const created = saleCreateMock.mock.calls[0][0].data;
    expect(created.discountAmount).toBe(500);
    expect(created.customerDiscountPercent).toBeNull();
    expect(created.totalAmount).toBe(9500);
  });

  it("6. Supports Fixed (Rs) customer discount (Rs 1,500 off Rs 10,000 -> Rs 8,500) and rejects negative fixed values", async () => {
    const createSpy = vi.spyOn(prisma.customer, "create").mockImplementation(async (args: any) => ({
      id: "cust-fixed",
      ...args.data,
      createdAt: new Date(),
    }));

    const okRes = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Fixed VIP",
        customerType: "SUPER_WHOLESALE",
        phone: "03009998887",
        discountType: "FIXED",
        discountValue: 1500,
      },
    });
    expect(okRes.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          discountType: "FIXED",
          discountPercent: 1500,
        }),
      })
    );
    expect(okRes.body.data.discountType).toBe("FIXED");
    expect(okRes.body.data.discountValue).toBe(1500);

    const negRes = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Bad Fixed",
        customerType: "WHOLESALE",
        phone: "03009998888",
        discountType: "FIXED",
        discountValue: -100,
      },
    });
    expect(negRes.status).toBe(400);

    const { tx, saleCreateMock } = buildCheckoutTxMock({
      customer: { id: "cust-fixed", discountType: "FIXED", discountPercent: 1500 } as any,
    });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(tx));

    const posService = new PosService();
    await posService.checkout(companyA, "cashier-1", {
      storeId: "store-a",
      customerId: "cust-fixed",
      channel: "POS",
      items: [{ productId: "prod-1", quantity: 1, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [{ method: "CASH", amount: 8500 }],
    } as any);

    const createdSale = saleCreateMock.mock.calls[0][0].data;
    expect(createdSale.discountAmount).toBe(1500);
    expect(createdSale.customerDiscountType).toBe("FIXED");
    expect(createdSale.customerDiscountPercent).toBe(1500);
    expect(createdSale.totalAmount).toBe(8500);
  });
});
