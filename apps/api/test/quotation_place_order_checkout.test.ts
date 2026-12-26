import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { saleRouter } from "../src/modules/sales/sale.routes";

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

describe("Quotation Place Order & Payment Checkout — POS Payment Methods, Credit, Stock & Duplicate Guard", () => {
  const companyId = "comp-qt-1";
  const storeId = "store-qt-1";
  const whId = "wh-qt-1";
  const qtId = "qt-order-1";
  const custId = "cust-reg-1";
  const prodId = "prod-qt-1";

  const adminToken = jwt.sign(
    { id: "u-admin", companyId, storeId, role: UserRole.ADMIN, email: "admin@qt.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildBaseTx(overrides: Record<string, any> = {}) {
    const quotation = {
      id: qtId,
      companyId,
      storeId,
      customerId: overrides.customerId !== undefined ? overrides.customerId : null,
      quotationNumber: "QT-20261224-0001",
      status: overrides.status || "PENDING",
      convertedSaleId: overrides.convertedSaleId || null,
      subtotal: 10000,
      discountAmount: 500,
      taxAmount: 0,
      totalAmount: 9500,
      notes: "Special quoted rate",
      items: [
        {
          id: "qi-1",
          productId: prodId,
          variantId: null,
          quantity: 5,
          unitPrice: 2000,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 10000,
        },
      ],
    };

    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-qt-1",
      ...data,
      createdAt: new Date("2026-12-24T08:00:00.000Z"),
      items: [
        {
          productId: prodId,
          quantity: 5,
          unitPrice: 2000,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 10000,
          product: { name: "Ladies Kurta", articleCode: "ART-01", sku: "SKU-01" },
        },
      ],
      payments: data.payments?.create || [],
      customer: overrides.customerRecord || null,
      cashier: { id: "u-admin", name: "Admin User", email: "admin@qt.local" },
    }));

    const qtUpdateSpy = vi.fn().mockResolvedValue({
      ...quotation,
      status: "CONVERTED",
      convertedSaleId: "sale-qt-1",
    });

    const ledgerCreateSpy = vi.fn().mockResolvedValue({ id: "led-1" });
    const stockMoveSpy = vi.fn().mockResolvedValue({ id: "sm-1" });

    const availQty = overrides.availableStock !== undefined ? overrides.availableStock : 50;
    const tx: any = {
      $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray) => {
        const sql = Array.isArray(strings) ? strings.join(" ") : String(strings || "");
        if (sql.includes("stock_balances")) {
          return [{ quantity: availQty, reserved_qty: 0 }];
        }
        return [{ id: qtId }];
      }),
      $executeRaw: vi.fn().mockResolvedValue(overrides.stockDeductFail ? 0 : 1),
      quotation: {
        findFirst: vi.fn().mockResolvedValue(quotation),
        update: qtUpdateSpy,
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          { id: prodId, name: "Ladies Kurta", costPrice: 1200, sellingPrice: 2500 },
        ]),
      },
      customer: {
        findFirst: vi.fn().mockResolvedValue(overrides.customerRecord || null),
        update: vi.fn().mockResolvedValue(overrides.customerRecord || null),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: whId, companyId, storeId, name: "Store WH", isActive: true }),
        findMany: vi.fn().mockResolvedValue([{ id: whId, companyId, storeId, name: "Store WH", isActive: true }]),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({
          productId: prodId,
          warehouseId: whId,
          quantity: availQty,
          reservedQty: 0,
        }),
        update: vi.fn().mockResolvedValue({
          productId: prodId,
          warehouseId: whId,
          quantity: Math.max(0, availQty - 5),
        }),
        updateMany: vi.fn().mockResolvedValue({ count: overrides.stockDeductFail ? 0 : 1 }),
      },
      sale: {
        count: vi.fn().mockResolvedValue(10),
        findMany: vi.fn().mockResolvedValue([]),
        create: saleCreateSpy,
      },
      stockMovement: { create: stockMoveSpy },
      customerLedgerEntry: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: ledgerCreateSpy,
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: "aud-1" }) },
    };

    return { tx, saleCreateSpy, qtUpdateSpy, ledgerCreateSpy, stockMoveSpy };
  }

  it("1. Supports Cash, Card, Bank, JazzCash, Easypaisa, Cheque, and Split Payment preserving quoted prices and returning invoiceData", async () => {
    const scenarios = [
      [{ method: "CASH", amount: 10000 }],
      [{ method: "CARD", amount: 9500, referenceNumber: "CARD-991" }],
      [{ method: "BANK_TRANSFER", amount: 9500, referenceNumber: "BNK-201" }],
      [{ method: "JAZZCASH", amount: 9500, referenceNumber: "JC-301" }],
      [{ method: "EASYPAISA", amount: 9500, referenceNumber: "EP-401" }],
      [{ method: "CHEQUE", amount: 9500, referenceNumber: "CHQ-501" }],
      [
        { method: "CASH", amount: 4500 },
        { method: "CARD", amount: 5000, referenceNumber: "SPLIT-01" },
      ],
    ];

    for (const payments of scenarios) {
      const { tx, saleCreateSpy, qtUpdateSpy, stockMoveSpy } = buildBaseTx();
      vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(tx));

      const res = await runRouter(saleRouter, "POST", `/quotations/${qtId}/convert-to-sale`, {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { payments },
      });

      expect(res.status).toBe(201);
      expect(res.body.data.quotation.status).toBe("CONVERTED");
      expect(res.body.data.sale.totalAmount).toBe(9500);
      expect(res.body.data.invoiceData.quotationNumber).toBe("QT-20261224-0001");
      expect(res.body.data.invoiceData.totalAmount).toBe(9500);
      expect(res.body.data.invoiceData.payments).toHaveLength(payments.length);
      expect(saleCreateSpy).toHaveBeenCalledTimes(1);
      expect(qtUpdateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: "CONVERTED", convertedSaleId: "sale-qt-1" } })
      );
      expect(stockMoveSpy).toHaveBeenCalledTimes(1);
    }
  });

  it("2. Blocks walk-in customer credit/partial payment (400) and allows eligible registered customer partial credit with ledger entries", async () => {
    // Walk-in partial payment -> 400
    const walkIn = buildBaseTx({ customerId: null });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(walkIn.tx));

    const walkInRes = await runRouter(saleRouter, "POST", `/quotations/${qtId}/convert-to-sale`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { payments: [{ method: "CASH", amount: 5000 }], isCreditSale: true },
    });
    expect(walkInRes.status).toBe(400);
    expect(walkInRes.body.message).toMatch(/walk-in/i);
    expect(walkIn.saleCreateSpy).not.toHaveBeenCalled();

    // Registered customer partial payment -> 201 with PARTIAL status & ledger entries
    const regCustomer = {
      id: custId,
      name: "Bilal Traders",
      allowCredit: true,
      creditAccountStatus: "ACTIVE",
      creditLimit: 50000,
      currentBalance: 2000,
      advanceBalance: 0,
      blockCreditIfOverdue: false,
      defaultDueDays: 30,
    };
    const reg = buildBaseTx({ customerId: custId, customerRecord: regCustomer });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(reg.tx));

    const regRes = await runRouter(saleRouter, "POST", `/quotations/${qtId}/convert-to-sale`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { payments: [{ method: "CASH", amount: 4500 }], isCreditSale: true },
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.invoiceData.paymentStatus).toBe("PARTIAL");
    expect(regRes.body.data.invoiceData.paidAmount).toBe(4500);
    expect(regRes.body.data.invoiceData.dueAmount).toBe(5000);
    expect(reg.ledgerCreateSpy).toHaveBeenCalledTimes(2); // SALE_INVOICE + CHECKOUT_PAYMENT
  });

  it("3. Prevents duplicate conversion (409) and rolls back cleanly on insufficient stock (400)", async () => {
    const alreadyConverted = buildBaseTx({ status: "CONVERTED", convertedSaleId: "sale-old-1" });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(alreadyConverted.tx));

    const dupRes = await runRouter(saleRouter, "POST", `/quotations/${qtId}/convert-to-sale`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { payments: [{ method: "CASH", amount: 9500 }] },
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.message).toMatch(/already converted/i);
    expect(alreadyConverted.saleCreateSpy).not.toHaveBeenCalled();

    const noStock = buildBaseTx({ availableStock: 2, stockDeductFail: true });
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => cb(noStock.tx));

    const stockRes = await runRouter(saleRouter, "POST", `/quotations/${qtId}/convert-to-sale`, {
      headers: { authorization: `Bearer ${adminToken}` },
      body: { payments: [{ method: "CASH", amount: 9500 }] },
    });
    expect(stockRes.status).toBe(400);
    expect(stockRes.body.message).toMatch(/Insufficient available sellable stock/i);
    expect(noStock.saleCreateSpy).not.toHaveBeenCalled();
    expect(noStock.qtUpdateSpy).not.toHaveBeenCalled();
  });
});
