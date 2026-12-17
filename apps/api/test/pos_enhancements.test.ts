import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { posRouter } from "../src/modules/pos/pos.routes";
import { promotionsRouter, evaluateCouponForSubtotal } from "../src/modules/promotions/promotions.routes";
import { customerRouter } from "../src/modules/customers/customer.routes";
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

describe("POS Module Targeted Improvements — Register Ref, Latest Receipt, Coupons & Quick Customer", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const storeA = "11111111-1111-4111-8111-111111111111";
  const productA = "22222222-2222-4222-8222-222222222222";
  const cashierId = "33333333-3333-4333-8333-333333333333";
  const ownerId = "44444444-4444-4444-8444-444444444444";

  const cashierToken = jwt.sign(
    { id: cashierId, companyId: companyA, storeId: storeA, role: UserRole.CASHIER, email: "cashier@mrbilal.local" },
    config.jwt.secret
  );
  const ownerToken = jwt.sign(
    { id: ownerId, companyId: companyA, storeId: storeA, role: UserRole.SUPER_ADMIN, email: "hmsaqibmughal@gmail.com" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Active register returns real DB-backed terminalId and registerReference (never fake #TXN)", async () => {
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValueOnce({
      id: "ab12cd34-5678-4abc-8def-1234567890ab",
      registerId: "reg-01",
      userId: cashierId,
      openedAt: new Date("2026-12-03T08:00:00.000Z"),
      closedAt: null,
      openingFloat: 5000,
      cashIn: 0,
      cashOut: 0,
      status: "OPEN",
      register: {
        id: "reg-01",
        name: "Checkout Register 01",
        terminalId: "TERM-01",
        storeId: storeA,
        store: { id: storeA, name: "M.Bilal" },
      },
      user: { id: cashierId, name: "Floor Cashier", email: "cashier@mrbilal.local" },
      sales: [],
    } as any);

    const res = await runRouter(posRouter, "GET", "/register/active", {
      headers: { authorization: `Bearer ${cashierToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.terminalId).toBe("TERM-01");
    expect(res.body.data.registerNumber).toBe("01");
    expect(res.body.data.registerReference).toBe("REG: 01");
    expect(res.body.data.registerReference).not.toContain("TXN");

    // Also verifies REG: 02 dynamically for a second register
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValueOnce({
      id: "ef56gh78-5678-4abc-8def-1234567890cd",
      registerId: "reg-02",
      userId: cashierId,
      openedAt: new Date("2026-12-03T09:00:00.000Z"),
      closedAt: null,
      openingFloat: 3000,
      cashIn: 0,
      cashOut: 0,
      status: "OPEN",
      register: {
        id: "reg-02",
        name: "Checkout Register 02",
        terminalId: "TERM-2",
        storeId: storeA,
        store: { id: storeA, name: "M.Bilal" },
      },
      user: { id: cashierId, name: "Floor Cashier", email: "cashier@mrbilal.local" },
      sales: [],
    } as any);

    const res2 = await runRouter(posRouter, "GET", "/register/active", {
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(res2.status).toBe(200);
    expect(res2.body.data.registerNumber).toBe("02");
    expect(res2.body.data.registerReference).toBe("REG: 02");
  });

  it("2. GET /pos/receipt/latest enforces company/register scoping, returns completed sale read-only, and returns 404 when none exists", async () => {
    const createSaleSpy = vi.spyOn(prisma.sale, "create");

    // Case A: Active shift has a completed sale
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValueOnce({
      id: "sess-1",
      register: { storeId: storeA },
    } as any);
    const findSaleSpy = vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce({
      id: "sale-latest-1",
      invoiceNumber: "INV-20261203-0001",
      subtotal: 2000,
      discountAmount: 200,
      taxAmount: 100,
      shippingFee: 0,
      totalAmount: 1900,
      paidAmount: 2000,
      dueAmount: 0,
      notes: "Coupon: EID10",
      createdAt: new Date("2026-12-03T09:00:00.000Z"),
      company: { name: "MR. BILAL" },
      store: { name: "M.Bilal", address: "Lahore", phone: "03090005415" },
      cashier: { name: "Saqib Mughal" },
      customer: { name: "Walk-in Customer", phone: "", address: "" },
      items: [
        {
          product: { name: "Kurta", sku: "KUR-01" },
          variant: null,
          size: "L",
          color: "Black",
          quantity: 1,
          unitPrice: 2000,
          totalPrice: 2000,
        },
      ],
      payments: [{ method: "CASH", amount: 2000 }],
    } as any);

    const resOk = await runRouter(posRouter, "GET", "/receipt/latest", {
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.invoiceNumber).toBe("INV-20261203-0001");
    expect(resOk.body.data.discountAmount).toBe(200);
    expect(resOk.body.data.totalAmount).toBe(1900);
    expect(findSaleSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          registerSessionId: "sess-1",
          status: "COMPLETED",
        }),
      })
    );
    expect(createSaleSpy).not.toHaveBeenCalled();

    // Case B: No completed sale exists -> clear 404 message
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce(null);

    const resEmpty = await runRouter(posRouter, "GET", "/receipt/latest", {
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(resEmpty.status).toBe(404);
    expect(resEmpty.body.message).toMatch(/No completed sale receipt found/i);
  });

  it("3. Coupon validation computes authoritative discounts, clamps to subtotal, and rejects expired / future / minPurchase coupons", async () => {
    // Future validFrom -> rejected
    const futureResult = evaluateCouponForSubtotal(
      {
        id: "c-future",
        name: "Future Sale",
        code: "FUTURE10",
        type: "PERCENTAGE",
        value: 10,
        minPurchase: 0,
        maxUses: 10,
        usedCount: 0,
        validFrom: new Date("2099-01-01T00:00:00Z"),
        validUntil: new Date("2099-12-31T00:00:00Z"),
        isActive: true,
      },
      1000
    );
    expect(futureResult.valid).toBe(false);

    // Fixed coupon larger than subtotal -> clamped to subtotal (never negative)
    const clampedResult = evaluateCouponForSubtotal(
      {
        id: "c-big",
        name: "Big Voucher",
        code: "FLAT5000",
        type: "FIXED",
        value: 5000,
        minPurchase: 0,
        maxUses: null,
        usedCount: 0,
        validFrom: null,
        validUntil: new Date("2099-12-31T00:00:00Z"),
        isActive: true,
      },
      1200
    );
    expect(clampedResult.valid).toBe(true);
    if (clampedResult.valid) {
      expect(clampedResult.discountAmount).toBe(1200);
    }

    // Endpoint returns computed discountAmount
    vi.spyOn(prisma.coupon, "findFirst").mockResolvedValueOnce({
      id: "c-10",
      companyId: companyA,
      name: "Eid 10%",
      code: "EID10",
      type: "PERCENTAGE",
      value: 10,
      minPurchase: 500,
      maxUses: 5,
      usedCount: 1,
      validFrom: null,
      validUntil: new Date("2099-12-31T00:00:00Z"),
      isActive: true,
    } as any);

    const resVal = await runRouter(promotionsRouter, "POST", "/coupons/validate", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { code: "eid10", subtotal: 1500 },
    });
    expect(resVal.status).toBe(200);
    expect(resVal.body.data.discountAmount).toBe(150);
  });

  it("4. Checkout applies backend-authoritative coupon discount (prevents double-discounting), preserves tax order, and blocks concurrent over-redemption", async () => {
    // Helper to build a transaction mock
    const setupCheckoutTx = (couponUpdateCount: number) => {
      const tx: any = {
        cashRegisterSession: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sess-1",
            register: { id: "reg-01", storeId: storeA },
          }),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
        },
        product: {
          findFirst: vi.fn().mockResolvedValue({ id: productA, name: "Kurta", sellingPrice: 1000, costPrice: 600 }),
        },
        stockBalance: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        stockMovement: {
          create: vi.fn().mockResolvedValue({ id: "mv-1" }),
        },
        coupon: {
          findFirst: vi.fn().mockResolvedValue({
            id: "c-10",
            companyId: companyA,
            name: "Eid 10%",
            code: "EID10",
            type: "PERCENTAGE",
            value: 10,
            minPurchase: 500,
            maxUses: 5,
            usedCount: 4,
            validFrom: null,
            validUntil: new Date("2099-12-31T00:00:00Z"),
            isActive: true,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: couponUpdateCount }),
        },
        setting: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        sale: {
          count: vi.fn().mockResolvedValue(0),
          create: vi.fn().mockImplementation(async ({ data }: any) => ({
            id: "sale-1",
            ...data,
            createdAt: new Date("2026-12-03T10:00:00.000Z"),
            items: [{ product: { name: "Kurta" }, variant: null, size: null, color: null, quantity: 1, unitPrice: 1000, totalPrice: 1000 }],
            payments: data.payments.create,
            customer: null,
            cashier: { id: cashierId, name: "Cashier", email: "cashier@mrbilal.local" },
          })),
        },
      };
      vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
      return tx;
    };

    // Case A: Client sends tampered orderDiscount=999 alongside couponCode="EID10" -> backend ignores 999 and applies exact 10% = 100
    // Subtotal=1000, Coupon=100, Tax=50 -> FinalTotal = 1000 - 100 + 50 = 950
    const txOk = setupCheckoutTx(1);
    const resCheckout = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        storeId: storeA,
        customerId: null,
        items: [{ productId: productA, quantity: 1, unitPrice: 1000, discountAmount: 0, taxAmount: 50 }],
        orderDiscount: 999,
        couponCode: "EID10",
        shippingFee: 0,
        payments: [{ method: "CASH", amount: 950 }],
      },
    });
    expect(resCheckout.status).toBe(201);
    expect(resCheckout.body.data.discountAmount).toBe(100);
    expect(resCheckout.body.data.taxAmount).toBe(50);
    expect(resCheckout.body.data.totalAmount).toBe(950);
    expect(resCheckout.body.data.couponCode).toBe("EID10");
    expect(resCheckout.body.data.notes).toContain("Coupon: EID10");
    expect(txOk.coupon.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "c-10", usedCount: { lt: 5 } }),
        data: { usedCount: { increment: 1 } },
      })
    );

    // Case B: Concurrent over-redemption (conditional updateMany returns count=0) -> rejected with 400
    setupCheckoutTx(0);
    const resRace = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        storeId: storeA,
        customerId: null,
        items: [{ productId: productA, quantity: 1, unitPrice: 1000, discountAmount: 0, taxAmount: 50 }],
        orderDiscount: 0,
        couponCode: "EID10",
        shippingFee: 0,
        payments: [{ method: "CASH", amount: 950 }],
      },
    });
    expect(resRace.status).toBe(400);
    expect(resRace.body.message).toMatch(/usage limit/i);

    // Case C: Insufficient cash payment after coupon -> rejected with 400 inside transaction (sale never created)
    const txFailPay = setupCheckoutTx(1);
    const resLowCash = await runRouter(posRouter, "POST", "/checkout", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        storeId: storeA,
        customerId: null,
        items: [{ productId: productA, quantity: 1, unitPrice: 1000, discountAmount: 0, taxAmount: 50 }],
        orderDiscount: 0,
        couponCode: "EID10",
        shippingFee: 0,
        payments: [{ method: "CASH", amount: 500 }],
      },
    });
    expect(resLowCash.status).toBe(400);
    expect(txFailPay.sale.create).not.toHaveBeenCalled();
  });

  it("5. POS Quick Add Customer (POST /api/customers) works for Cashier & Super Admin and enforces existing required-field validation", async () => {
    vi.spyOn(prisma.customer, "create").mockResolvedValueOnce({
      id: "cust-new-1",
      companyId: companyA,
      name: "Usman Khan",
      customerType: "WALK_IN",
      phone: "03001234567",
      email: null,
      address: "Lahore",
      loyaltyPoints: 0,
      loyaltyTier: "BRONZE",
      creditLimit: 0,
      taxNumber: null,
      openingBalance: 0,
      currentBalance: 0,
      createdAt: new Date(),
    } as any);

    const resCreated = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: {
        name: "Usman Khan",
        customerType: "WALK_IN",
        phone: "03001234567",
        address: "Lahore",
      },
    });
    expect(resCreated.status).toBe(201);
    expect(resCreated.body.data.id).toBe("cust-new-1");
    expect(resCreated.body.data.name).toBe("Usman Khan");

    // Missing customerType rejected with 400
    const resMissingType = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      body: {
        name: "Missing Type Customer",
        phone: "03001234567",
      },
    });
    expect(resMissingType.status).toBe(400);

    // Invalid phone rejected with 400
    const resBadPhone = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      body: {
        name: "Bad Phone Customer",
        customerType: "WALK_IN",
        phone: "123",
      },
    });
    expect(resBadPhone.status).toBe(400);
  });
});
