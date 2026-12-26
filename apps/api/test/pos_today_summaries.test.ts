import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { state, resetState, mockPrisma } = vi.hoisted(() => {
  const state: any = {
    stores: [],
    sales: [],
    returns: [],
    expenses: [],
    customerPayments: [],
    stockAdjustments: [],
    products: [],
    company: { id: "co-1", name: "M. Bilal Collections" },
    user: { id: "u-admin", name: "Super Admin", email: "admin@pos.test" },
  };

  function resetState() {
    state.stores = [
      { id: "st-azam", companyId: "co-1", name: "Azam Market", address: "Azam Market, Lahore", phone: "0300-1111111", whatsapp: "0300-1111111" },
      { id: "st-canal", companyId: "co-1", name: "Canal Point", address: "Canal Point, Lahore", phone: "0300-2222222", whatsapp: "0300-2222222" },
    ];
    state.sales = [];
    state.returns = [];
    state.expenses = [];
    state.customerPayments = [];
    state.stockAdjustments = [];
    state.products = [];
  }

  const mockPrisma: any = {
    store: {
      findFirst: vi.fn(async ({ where }: any) =>
        state.stores.find((s: any) => s.id === where.id && s.companyId === where.companyId) || null
      ),
    },
    setting: {
      findMany: vi.fn(async () => []),
    },
    company: {
      findFirst: vi.fn(async () => state.company),
    },
    user: {
      findFirst: vi.fn(async () => state.user),
    },
    cashRegisterSession: {
      findFirst: vi.fn(async () => null),
    },
    sale: {
      findMany: vi.fn(async ({ where }: any) =>
        state.sales.filter(
          (s: any) =>
            s.companyId === where.companyId &&
            s.status === where.status &&
            (!where.storeId || s.storeId === where.storeId)
        )
      ),
    },
    salesReturn: {
      findMany: vi.fn(async ({ where }: any) =>
        state.returns.filter(
          (r: any) =>
            r.companyId === where.companyId &&
            r.status === where.status &&
            (!where.storeId || r.storeId === where.storeId)
        )
      ),
    },
    expense: {
      findMany: vi.fn(async ({ where }: any) =>
        state.expenses.filter(
          (e: any) =>
            e.companyId === where.companyId &&
            (!where.status?.not || e.status !== where.status.not) &&
            (!where.storeId || e.storeId === where.storeId)
        )
      ),
    },
    customerPayment: {
      findMany: vi.fn(async ({ where }: any) =>
        state.customerPayments.filter(
          (cp: any) =>
            cp.companyId === where.companyId &&
            (!where.storeId || cp.storeId === where.storeId)
        )
      ),
    },
    stockAdjustment: {
      findMany: vi.fn(async ({ where }: any) =>
        state.stockAdjustments.filter(
          (adj: any) =>
            adj.companyId === where.companyId &&
            adj.status === where.status &&
            (!where.warehouse?.storeId || adj.warehouseStoreId === where.warehouse.storeId)
        )
      ),
    },
    product: {
      findMany: vi.fn(async () => state.products),
    },
  };

  return { state, resetState, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { posService } from "../src/modules/pos/pos.service";

describe("POS Today's Sale & Today's Profit Calculation Audit", () => {
  beforeEach(() => {
    resetState();
    vi.clearAllMocks();
  });

  it("1. User's exact example: Sales 4,000, COGS 2,000, Operating Expenses 2,500, Normal Stock Addition 900,000 -> Net Loss -500 (NEVER +899,500)", async () => {
    state.sales = [
      {
        id: "s-1",
        companyId: "co-1",
        storeId: "st-azam",
        status: "COMPLETED",
        subtotal: 4000,
        discountAmount: 0,
        taxAmount: 0,
        shippingFee: 0,
        totalAmount: 4000,
        dueAmount: 0,
        payments: [{ method: "CASH", amount: 4000 }],
        items: [
          {
            quantity: 2,
            discountAmount: 0,
            product: { id: "p-1", name: "Kurta", costPrice: 1000 },
            variant: null,
          },
        ],
      },
    ];
    state.expenses = [
      {
        id: "e-1",
        companyId: "co-1",
        storeId: "st-azam",
        status: "RECORDED",
        amount: 2500,
        taxAmount: 0,
        paymentMethod: "CASH",
        cashRegisterAmount: 2500,
      },
    ];
    // Opening stock / normal stock addition of Rs 900,000 -> inventory asset ONLY, NEVER profit!
    state.stockAdjustments = [
      {
        id: "adj-1",
        companyId: "co-1",
        warehouseStoreId: "st-azam",
        status: "COMPLETED",
        type: "OPENING_STOCK",
        items: [{ type: "ADD", subtotal: 900000 }],
      },
    ];

    const res = await posService.getTodayProfitSummary({
      companyId: "co-1",
      userId: "u-admin",
      role: UserRole.SUPER_ADMIN,
    });

    expect(res.metrics.totalSales).toBe(4000);
    expect(res.metrics.productRevenue).toBe(4000);
    expect(res.metrics.costOfGoodsSold).toBe(2000);
    expect(res.metrics.grossProfit).toBe(2000);
    expect(res.metrics.operatingExpenses).toBe(2500);
    expect(res.metrics.operatingProfit).toBe(-500);
    expect(res.metrics.stockAdditionsValue).toBe(900000);
    expect(res.metrics.recognizedInventoryLoss).toBe(0);
    expect(res.metrics.netProfit).toBe(-500);
  });

  it("2. Recognizes damaged/missing stock losses in Net Profit while keeping closing stock value excluded", async () => {
    state.sales = [
      {
        id: "s-1",
        companyId: "co-1",
        storeId: "st-azam",
        status: "COMPLETED",
        subtotal: 5000,
        discountAmount: 0,
        taxAmount: 0,
        shippingFee: 0,
        totalAmount: 5000,
        dueAmount: 0,
        payments: [{ method: "CASH", amount: 5000 }],
        items: [
          {
            quantity: 2,
            discountAmount: 0,
            product: { id: "p-1", name: "Suit", costPrice: 1500 },
            variant: null,
          },
        ],
      },
    ];
    state.stockAdjustments = [
      {
        id: "adj-dmg",
        companyId: "co-1",
        warehouseStoreId: "st-azam",
        status: "COMPLETED",
        type: "DAMAGED",
        items: [{ type: "DAMAGE", subtotal: 400 }],
      },
    ];
    state.products = [
      { costPrice: 1000, variants: [], stockBalances: [{ quantity: 100 }] }, // 100,000 closing stock asset
    ];

    const res = await posService.getTodayProfitSummary({
      companyId: "co-1",
      userId: "u-admin",
      role: UserRole.SUPER_ADMIN,
    });

    // Gross Profit = 5000 - 3000 = 2000; Operating Profit = 2000; Recognized Damage Loss = 400; Net Profit = 1600
    expect(res.metrics.grossProfit).toBe(2000);
    expect(res.metrics.recognizedInventoryLoss).toBe(400);
    expect(res.metrics.closingStockValue).toBe(100000);
    expect(res.metrics.netProfit).toBe(1600);
  });

  it("3. Today's Sale accurately splits all POS payment methods (Cash, Card, Bank, JazzCash, Easypaisa, Cheque, Split, Credit), separates Customer Credit Collections, and deducts only Cash Expenses & Cash Refunds", async () => {
    state.sales = [
      // Split sale: Total 1000 (Cash 400 + JazzCash 600)
      {
        id: "s-1",
        companyId: "co-1",
        storeId: "st-azam",
        status: "COMPLETED",
        totalAmount: 1000,
        dueAmount: 0,
        payments: [
          { method: "CASH", amount: 400 },
          { method: "JAZZCASH", amount: 600 },
        ],
      },
      // Credit sale: Total 1500 (Easypaisa 500 + Pay Later Due 1000)
      {
        id: "s-2",
        companyId: "co-1",
        storeId: "st-azam",
        status: "COMPLETED",
        totalAmount: 1500,
        dueAmount: 1000,
        payments: [{ method: "EASYPAISA", amount: 500 }],
      },
      // Card + Bank + Cheque sale: Total 3000
      {
        id: "s-3",
        companyId: "co-1",
        storeId: "st-azam",
        status: "COMPLETED",
        totalAmount: 3000,
        dueAmount: 0,
        payments: [
          { method: "CARD", amount: 1000 },
          { method: "BANK_TRANSFER", amount: 1200 },
          { method: "CHEQUE", amount: 800 },
        ],
      },
    ];
    // Customer credit collection on older invoice: Rs 700 cash + Rs 300 bank (separate from new sales!)
    state.customerPayments = [
      { id: "cp-1", companyId: "co-1", storeId: "st-azam", amount: 700, paymentMethod: "CASH" },
      { id: "cp-2", companyId: "co-1", storeId: "st-azam", amount: 300, paymentMethod: "BANK_TRANSFER" },
    ];
    // Cash refund Rs 100 + Bank refund Rs 200
    state.returns = [
      { id: "r-1", companyId: "co-1", storeId: "st-azam", status: "COMPLETED", refundAmount: 100, refundMethod: "CASH" },
      { id: "r-2", companyId: "co-1", storeId: "st-azam", status: "COMPLETED", refundAmount: 200, refundMethod: "BANK_TRANSFER" },
    ];
    // Expenses: Cash Rs 250, Bank Rs 1000 (must NOT reduce cash), Split Rs 500 with Rs 150 from POS drawer
    state.expenses = [
      { id: "e-1", companyId: "co-1", storeId: "st-azam", status: "RECORDED", amount: 250, taxAmount: 0, paymentMethod: "CASH", cashRegisterAmount: 250 },
      { id: "e-2", companyId: "co-1", storeId: "st-azam", status: "RECORDED", amount: 1000, taxAmount: 0, paymentMethod: "BANK_TRANSFER", cashRegisterAmount: 0 },
      { id: "e-3", companyId: "co-1", storeId: "st-azam", status: "RECORDED", amount: 500, taxAmount: 0, paymentMethod: "SPLIT", cashRegisterAmount: 150 },
    ];

    const res = await posService.getTodaySalesSummary({
      companyId: "co-1",
      userId: "u-admin",
      role: UserRole.SUPER_ADMIN,
    });

    expect(res.metrics.totalSaleAmount).toBe(5500);
    expect(res.metrics.cashPayments).toBe(400);
    expect(res.metrics.cardPayments).toBe(1000);
    expect(res.metrics.bankTransferPayments).toBe(1200);
    expect(res.metrics.jazzCashPayments).toBe(600);
    expect(res.metrics.easypaisaPayments).toBe(500);
    expect(res.metrics.chequePayments).toBe(800);
    expect(res.metrics.payLaterAmount).toBe(1000);
    expect(res.metrics.totalPaymentsReceived).toBe(4500); // 400+1000+1200+600+500+800 (excludes 1000 due & 1000 credit collections)
    expect(res.metrics.customerCreditCollections).toBe(1000);
    expect(res.metrics.cashCustomerCreditCollections).toBe(700);
    expect(res.metrics.nonCashCustomerCreditCollections).toBe(300);
    expect(res.metrics.totalSalesReturns).toBe(300);
    expect(res.metrics.cashRefunds).toBe(100);
    expect(res.metrics.totalExpenses).toBe(1750);
    expect(res.metrics.cashExpenses).toBe(400); // 250 Cash + 150 Split drawer portion (Bank 1000 excluded!)
    // Total Cash = 400 (cash sales) + 700 (cash credit collections) - 100 (cash refund) - 400 (cash expenses) = 600
    expect(res.metrics.totalCash).toBe(600);
  });

  it("4. Enforces multi-branch isolation for Cashiers and blocks Cashiers from Today's Profit (403)", async () => {
    state.sales = [
      { id: "s-azam", companyId: "co-1", storeId: "st-azam", status: "COMPLETED", totalAmount: 1000, dueAmount: 0, payments: [{ method: "CASH", amount: 1000 }] },
      { id: "s-canal", companyId: "co-1", storeId: "st-canal", status: "COMPLETED", totalAmount: 9000, dueAmount: 0, payments: [{ method: "CASH", amount: 9000 }] },
    ];

    // Azam Cashier sees ONLY Azam Market's Rs 1,000
    const azamSaleSummary = await posService.getTodaySalesSummary({
      companyId: "co-1",
      userId: "u-cashier",
      role: UserRole.CASHIER,
      userStoreId: "st-azam",
    });
    expect(azamSaleSummary.metrics.totalSaleAmount).toBe(1000);
    expect(azamSaleSummary.reportMeta.storeName).toBe("Azam Market");

    // Azam Cashier requesting Canal Point is rejected
    await expect(
      posService.getTodaySalesSummary({
        companyId: "co-1",
        userId: "u-cashier",
        role: UserRole.CASHIER,
        userStoreId: "st-azam",
        requestedStoreId: "st-canal",
      })
    ).rejects.toThrow(/not authorized/i);

    // Cashier requesting Today's Profit is strictly rejected
    await expect(
      posService.getTodayProfitSummary({
        companyId: "co-1",
        userId: "u-cashier",
        role: UserRole.CASHIER,
        userStoreId: "st-azam",
      })
    ).rejects.toThrow(/not authorized/i);
  });
});
