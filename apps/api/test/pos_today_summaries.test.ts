import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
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
        const status = err.statusCode || 500;
        resolve({ status, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("POS Today's Sale & Today's Profit Real-Time Summaries", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const storeA1 = "11111111-1111-4111-8111-111111111111";
  const storeA2 = "11111111-1111-4111-8111-111111111112";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: storeA1, role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierTokenA1 = jwt.sign(
    { id: "cashier-a1", companyId: companyA, storeId: storeA1, role: UserRole.CASHIER, email: "cashier1@a.local" },
    config.jwt.secret
  );
  const warehouseTokenA = jwt.sign(
    { id: "wh-a", companyId: companyA, storeId: null, role: UserRole.WAREHOUSE_STAFF, email: "wh@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Rejects unauthenticated requests and unauthorized roles (WAREHOUSE_STAFF)", async () => {
    const unauthSale = await runRouter(posRouter, "GET", "/today-sales-summary");
    expect(unauthSale.status).toBe(401);

    const unauthProfit = await runRouter(posRouter, "GET", "/today-profit-summary");
    expect(unauthProfit.status).toBe(401);

    const forbiddenSale = await runRouter(posRouter, "GET", "/today-sales-summary", {
      headers: { authorization: `Bearer ${warehouseTokenA}` },
    });
    expect(forbiddenSale.status).toBe(403);

    const forbiddenProfit = await runRouter(posRouter, "GET", "/today-profit-summary", {
      headers: { authorization: `Bearer ${warehouseTokenA}` },
    });
    expect(forbiddenProfit.status).toBe(403);
  });

  it("2. Returns exact Rs 0 values and honest Not Available flags when no transactions exist", async () => {
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.stockAdjustment, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([]);

    const saleRes = await runRouter(posRouter, "GET", "/today-sales-summary", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.data.hasTransactions).toBe(false);
    expect(saleRes.body.data.timezone).toBe("Asia/Karachi");
    expect(saleRes.body.data.metrics.totalSaleAmount).toBe(0);
    expect(saleRes.body.data.metrics.cashPayments).toBe(0);
    expect(saleRes.body.data.metrics.cardPayments).toBe(0);
    expect(saleRes.body.data.metrics.bankTransferPayments).toBe(0);
    expect(saleRes.body.data.metrics.totalPaymentsReceived).toBe(0);
    expect(saleRes.body.data.metrics.totalSalesReturns).toBe(0);
    expect(saleRes.body.data.metrics.totalExpenses).toBe(0);
    expect(saleRes.body.data.metrics.totalCash).toBe(0);
    // Unsupported methods must return null (rendered as Not Available), never fabricated values
    expect(saleRes.body.data.metrics.chequePayments).toBeNull();
    expect(saleRes.body.data.metrics.depositPayments).toBeNull();
    expect(saleRes.body.data.metrics.scanAndPayPayments).toBeNull();
    expect(saleRes.body.data.supported.chequePayments).toBe(false);

    const profitRes = await runRouter(posRouter, "GET", "/today-profit-summary", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(profitRes.status).toBe(200);
    expect(profitRes.body.data.hasTransactions).toBe(false);
    expect(profitRes.body.data.isProfitComplete).toBe(true);
    expect(profitRes.body.data.metrics.totalSales).toBe(0);
    expect(profitRes.body.data.metrics.productRevenue).toBe(0);
    expect(profitRes.body.data.metrics.costOfGoodsSold).toBe(0);
    expect(profitRes.body.data.metrics.grossProfit).toBe(0);
    expect(profitRes.body.data.metrics.operatingExpenses).toBe(0);
    expect(profitRes.body.data.metrics.netProfit).toBe(0);
    expect(profitRes.body.data.metrics.totalCash).toBe(0);
    expect(profitRes.body.data.metrics.purchaseShippingCost).toBeNull();
    expect(profitRes.body.data.metrics.depositPayments).toBeNull();
  });

  it("3. Accurately aggregates cash (with change deducted), card, bank, split payments, returns, and expenses without double-counting", async () => {
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      // Cash sale of 2000 where customer gave 2500 (500 change returned -> net cash retained = 2000)
      {
        id: "s1",
        totalAmount: "2000.0000",
        dueAmount: "0.0000",
        payments: [{ method: "CASH", amount: "2500.0000" }],
      },
      // Card sale of 3500
      {
        id: "s2",
        totalAmount: "3500.0000",
        dueAmount: "0.0000",
        payments: [{ method: "CARD", amount: "3500.0000" }],
      },
      // Split sale of 1500: 600 CASH + 900 BANK_TRANSFER
      {
        id: "s3",
        totalAmount: "1500.0000",
        dueAmount: "0.0000",
        payments: [
          { method: "CASH", amount: "600.0000" },
          { method: "BANK_TRANSFER", amount: "900.0000" },
        ],
      },
    ] as any);

    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([
      { refundAmount: "500.0000", refundMethod: "CASH" },
      { refundAmount: "300.0000", refundMethod: "CARD" },
    ] as any);

    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([
      { amount: "400.0000", taxAmount: "0.0000", paymentMethod: "CASH" },
      { amount: "250.0000", taxAmount: "50.0000", paymentMethod: "BANK_TRANSFER" },
    ] as any);

    const res = await runRouter(posRouter, "GET", "/today-sales-summary", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    const m = res.body.data.metrics;
    expect(m.totalSaleAmount).toBe(7000); // 2000 + 3500 + 1500
    expect(m.cashPayments).toBe(2600); // 2000 (net of 500 change) + 600
    expect(m.cardPayments).toBe(3500);
    expect(m.bankTransferPayments).toBe(900);
    expect(m.totalPaymentsReceived).toBe(7000); // 2600 + 3500 + 900 (no split duplication)
    expect(m.totalSalesReturns).toBe(800); // 500 + 300
    expect(m.netSalesAmount).toBe(6200); // 7000 - 800
    expect(m.totalExpenses).toBe(700); // 400 + (250 + 50)
    // Total Cash = Cash Payments (2600) - Cash Refunds (500) - Cash Expenses (400) = 1700 (excludes opening float)
    expect(m.totalCash).toBe(1700);
  });

  it("4. Computes Gross Profit & Net Profit without double-deducting discounts or returns", async () => {
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      {
        id: "s1",
        // 2 items @ 1000 each with 100 line discount => subtotal = 1900; orderDiscount = 200 => totalAmount = 1700
        subtotal: "1900.0000",
        discountAmount: "200.0000",
        taxAmount: "0.0000",
        shippingFee: "0.0000",
        totalAmount: "1700.0000",
        payments: [{ method: "CASH", amount: "1700.0000" }],
        items: [
          {
            quantity: "2.0000",
            discountAmount: "100.0000",
            product: { id: "p1", name: "Kurta", costPrice: "500.0000" },
            variant: null,
          },
        ],
      },
    ] as any);

    // Customer returns 1 item for 850 (restocked -> 500 COGS reversed)
    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([
      {
        refundAmount: "850.0000",
        refundMethod: "CASH",
        items: [
          {
            quantity: "1.0000",
            isRestocked: true,
            product: { costPrice: "500.0000" },
            saleItem: { variant: null },
          },
        ],
      },
    ] as any);

    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([
      { amount: "150.0000", taxAmount: "0.0000", paymentMethod: "CASH" },
    ] as any);

    vi.spyOn(prisma.stockAdjustment, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        costPrice: "500.0000",
        variants: [],
        stockBalances: [{ quantity: "10.0000" }],
      },
    ] as any);

    const res = await runRouter(posRouter, "GET", "/today-profit-summary", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.isProfitComplete).toBe(true);
    expect(d.metrics.totalSales).toBe(1700);
    expect(d.metrics.discounts).toBe(300); // 200 order + 100 line
    expect(d.metrics.salesReturns).toBe(850);
    // Product Revenue = (1900 - 200) - 850 = 850 (discounts NOT deducted twice!)
    expect(d.metrics.productRevenue).toBe(850);
    // COGS = (2 * 500) - (1 * 500) = 500
    expect(d.metrics.costOfGoodsSold).toBe(500);
    // Gross Profit = 850 - 500 = 350
    expect(d.metrics.grossProfit).toBe(350);
    // Operating Expenses = 150
    expect(d.metrics.operatingExpenses).toBe(150);
    // Net Profit = 350 - 150 = 200
    expect(d.metrics.netProfit).toBe(200);
    // Closing Stock Value = 10 * 500 = 5000 (excluded from profit)
    expect(d.metrics.closingStockValue).toBe(5000);
    // Total Cash = 1700 - 850 - 150 = 700
    expect(d.metrics.totalCash).toBe(700);
  });

  it("5. Flags missing product cost instead of presenting fabricated profit", async () => {
    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      {
        id: "s-nocost",
        subtotal: "1000.0000",
        discountAmount: "0.0000",
        taxAmount: "0.0000",
        shippingFee: "0.0000",
        totalAmount: "1000.0000",
        payments: [{ method: "CASH", amount: "1000.0000" }],
        items: [
          {
            quantity: "1.0000",
            discountAmount: "0.0000",
            product: { id: "p-nocost", name: "Unpriced Item", costPrice: "0.0000" },
            variant: null,
          },
        ],
      },
    ] as any);
    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.stockAdjustment, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([]);

    const res = await runRouter(posRouter, "GET", "/today-profit-summary", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.isProfitComplete).toBe(false);
    expect(res.body.data.missingCostItemsCount).toBe(1);
    expect(res.body.data.profitLimitationWarning).toContain("costPrice = 0");
    expect(res.body.data.metrics.grossProfit).toBeNull();
    expect(res.body.data.metrics.netProfit).toBeNull();
    expect(res.body.data.metrics.costOfGoodsSold).toBeNull();
  });

  it("6. Enforces store scoping for Cashiers and rejects cross-store access", async () => {
    const blocked = await runRouter(posRouter, "GET", "/today-sales-summary", {
      headers: { authorization: `Bearer ${cashierTokenA1}` },
      query: { storeId: storeA2 },
    });
    expect(blocked.status).toBe(403);

    vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);
    const saleSpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([]);

    const allowed = await runRouter(posRouter, "GET", "/today-sales-summary", {
      headers: { authorization: `Bearer ${cashierTokenA1}` },
    });
    expect(allowed.status).toBe(200);
    expect(saleSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          storeId: storeA1,
        }),
      })
    );
  });
});
