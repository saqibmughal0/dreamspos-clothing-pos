import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { SaleService } from "../src/modules/sales/sale.service";
import { UserRole } from "@dreamspos/shared";

describe("Product-to-Product Clothing Exchange (Variant-Free, PKR, Credit & Inventory Safe)", () => {
  const saleService = new SaleService();
  const companyId = "11111111-1111-4111-8111-111111111111";
  const storeId = "22222222-2222-4222-8222-222222222222";
  const cashierId = "33333333-3333-4333-8333-333333333333";
  const origSaleId = "44444444-4444-4444-8444-444444444444";
  const origItemId = "55555555-5555-4555-8555-555555555555";
  const retProductId = "66666666-6666-4666-8666-666666666666";
  const repProductId = "77777777-7777-4777-8777-777777777777";
  const customerId = "88888888-8888-4888-8888-888888888888";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildExchangeTx(options: {
    origSaleOverrides?: Partial<any>;
    repProduct?: Partial<any>;
    customer?: any;
    stockDeductCount?: number;
    existingIdempotentAudit?: any;
    priorReturns?: any[];
  } = {}) {
    const origSale = {
      id: origSaleId,
      companyId,
      storeId,
      invoiceNumber: "INV-2026-0001",
      customerId: options.customer ? customerId : null,
      subtotal: 5000,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 5000,
      paidAmount: 5000,
      dueAmount: 0,
      paymentStatus: "PAID",
      status: "COMPLETED",
      customer: options.customer || null,
      items: [
        {
          id: origItemId,
          productId: retProductId,
          variantId: null,
          quantity: 5,
          unitPrice: 1500,
          discountAmount: 2500, // 500/pc discount => net 1000/pc => 5000 total
          taxAmount: 0,
          totalPrice: 5000,
          product: {
            id: retProductId,
            name: "Silk Kurta",
            articleCode: "ART-2026-01",
            sku: "KRT-001",
          },
        },
      ],
      returns: options.priorReturns || [],
      ...options.origSaleOverrides,
    };

    const repProduct = {
      id: repProductId,
      companyId,
      name: "Embroidered Lawn Suit",
      articleCode: "ART-2026-09",
      sku: "LWN-009",
      costPrice: 1000,
      sellingPrice: 5000,
      taxRate: 0,
      isActive: true,
      ...options.repProduct,
    };

    const stockUpsertSpy = vi.fn().mockResolvedValue({});
    const stockUpdateManySpy = vi.fn().mockResolvedValue({
      count: options.stockDeductCount ?? 1,
    });
    const stockMovementSpy = vi.fn().mockResolvedValue({});
    const salesReturnCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "ret-ex-1",
      ...data,
    }));
    const saleUpdateSpy = vi.fn().mockResolvedValue({});
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-ex-1",
      ...data,
      createdAt: new Date("2026-12-11T12:00:00Z"),
      customer: options.customer || null,
      cashier: { id: cashierId, name: "Cashier One", email: "cashier@test.local" },
      items: data.items.create.map((it: any) => ({
        ...it,
        product: {
          name: repProduct.name,
          articleCode: repProduct.articleCode,
          sku: repProduct.sku,
        },
      })),
      payments: data.payments.create,
    }));
    const ledgerCreateSpy = vi.fn().mockResolvedValue({});
    const auditCreateSpy = vi.fn().mockResolvedValue({});
    const customerUpdateSpy = vi.fn().mockResolvedValue({});

    const cashSessionUpdateSpy = vi.fn().mockResolvedValue({ id: "sess-1" });
    const accountUpdateManySpy = vi.fn().mockResolvedValue({ count: 1 });
    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-1",
          openingFloat: 50000,
          cashIn: 0,
          cashOut: 0,
          register: { id: "reg-1", storeId },
          ...(options.sessionOverrides || {}),
        }),
        update: cashSessionUpdateSpy,
      },
      account: {
        updateMany: accountUpdateManySpy,
      },
      auditLog: {
        findFirst: vi.fn().mockResolvedValue(options.existingIdempotentAudit || null),
        create: auditCreateSpy,
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      sale: {
        findFirst: vi.fn().mockResolvedValue(origSale),
        findMany: vi.fn().mockResolvedValue([]),
        update: saleUpdateSpy,
        create: saleCreateSpy,
        count: vi.fn().mockResolvedValue(0),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue(repProduct),
      },
      customer: {
        findFirst: vi.fn().mockResolvedValue(options.customer || null),
        update: customerUpdateSpy,
      },
      setting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      stockBalance: {
        upsert: stockUpsertSpy,
        updateMany: stockUpdateManySpy,
        findUnique: vi.fn().mockResolvedValue({ quantity: 0 }),
      },
      stockMovement: {
        create: stockMovementSpy,
      },
      salesReturn: {
        create: salesReturnCreateSpy,
        count: vi.fn().mockResolvedValue(0),
      },
      customerLedgerEntry: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: ledgerCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return {
      tx,
      stockUpsertSpy,
      stockUpdateManySpy,
      stockMovementSpy,
      salesReturnCreateSpy,
      saleUpdateSpy,
      saleCreateSpy,
      ledgerCreateSpy,
      auditCreateSpy,
      customerUpdateSpy,
      cashSessionUpdateSpy,
      accountUpdateManySpy,
    };
  }

  it("1. Scenario A — Equal-Value Exchange: returns 5x Silk Kurta (net Rs 5,000) for Rs 5,000 replacement => Rs 0 payable, 0 new cash payments", async () => {
    const spies = buildExchangeTx();

    const result = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [],
        reason: "Customer preferred Lawn Suit",
      }
    );

    expect(result.isExchange).toBe(true);
    expect(result.originalInvoiceNumber).toBe("INV-2026-0001");
    expect(result.newBillTotal).toBe(5000);
    expect(result.previousBillAdjustment).toBe(5000);
    expect(result.remainingPayable).toBe(0);
    expect(result.paidAmount).toBe(0);
    expect(result.dueAmount).toBe(0);
    expect(result.paymentStatus).toBe("PAID");
    expect(result.payments).toHaveLength(0);
    expect(result.returnedItems[0].articleCode).toBe("ART-2026-01");
    expect(result.items[0].articleCode).toBe("ART-2026-09");
    expect(spies.stockUpsertSpy).toHaveBeenCalledTimes(1); // Resellable restocked
    expect(spies.stockUpdateManySpy).toHaveBeenCalledTimes(1); // Replacement deducted
    expect(spies.salesReturnCreateSpy).toHaveBeenCalledTimes(1);
    expect(spies.saleCreateSpy).toHaveBeenCalledTimes(1);
    expect(spies.auditCreateSpy).toHaveBeenCalledTimes(1);
  });

  it("2. Scenario B — Partial Return + Higher-Value Exchange with Cash payment and Change Returned", async () => {
    const spies = buildExchangeTx({
      repProduct: { sellingPrice: 3500 },
    });

    // Return 2 of 5 (2 * net 1000 = Rs 2,000 adjustment)
    // Replacement: 2 * 3500 = Rs 7,000, less 0 discount => Remaining Payable = Rs 5,000
    // Cash tendered: Rs 6,000 => Change Returned = Rs 1,000
    const result = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 2, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 2, perUnitDiscount: 0 }],
        payments: [{ method: "CASH", amount: 6000 }],
      }
    );

    expect(result.previousBillAdjustment).toBe(2000);
    expect(result.newBillTotal).toBe(7000);
    expect(result.remainingPayable).toBe(5000);
    expect(result.paidAmount).toBe(5000);
    expect(result.changeDue).toBe(1000);
    expect(result.dueAmount).toBe(0);
    expect(result.paymentStatus).toBe("PAID");
    expect(spies.saleCreateSpy.mock.calls[0][0].data.payments.create).toEqual([
      expect.objectContaining({ method: "CASH", amount: 6000 }),
    ]);
  });

  it("3. Scenarios C & D — Registered Customer Partial Payment + Credit updates Customer Lifetime Ledger accurately", async () => {
    const spies = buildExchangeTx({
      repProduct: { sellingPrice: 8000 },
      customer: {
        id: customerId,
        name: "Amina Boutique",
        phone: "0300-1234567",
        address: "Lahore",
        isWalkIn: false,
        creditEnabled: true,
        creditStatus: "ACTIVE",
        creditLimit: 50000,
        outstandingBalance: 1000,
        advanceBalance: 0,
        discountType: "PERCENTAGE",
        discountPercent: 0,
      },
    });

    // Return 5 items = Rs 5,000 adjustment
    // Replacement = Rs 8,000 => Remaining Payable = Rs 3,000
    // Customer pays Rs 1,000 Cash + Rs 2,000 Credit
    const result = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        customerId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [{ method: "CASH", amount: 1000 }],
      }
    );

    expect(result.remainingPayable).toBe(3000);
    expect(result.paidAmount).toBe(1000);
    expect(result.dueAmount).toBe(2000);
    expect(result.paymentStatus).toBe("PARTIAL");
    // 3 ledger entries: EXCHANGE_RETURN_CREDIT (-5000), SALE_INVOICE (+8000), CHECKOUT_PAYMENT (-1000)
    expect(spies.ledgerCreateSpy).toHaveBeenCalledTimes(3);
    const ledgerTypes = spies.ledgerCreateSpy.mock.calls.map((c: any) => c[0].data.entryType);
    expect(ledgerTypes).toEqual(["EXCHANGE_RETURN_CREDIT", "SALE_INVOICE", "CHECKOUT_PAYMENT"]);
    // Customer outstanding balance increases by +2000 (from 1000 to 3000)
    expect(spies.customerUpdateSpy).toHaveBeenCalled();
  });

  it("4. Walk-in Customer is strictly blocked from placing Remaining Payable on credit", async () => {
    buildExchangeTx({
      repProduct: { sellingPrice: 7000 },
      customer: null,
    });

    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [{ method: "CASH", amount: 500 }], // Remaining is 2000, short by 1500
      })
    ).rejects.toThrow(/Insufficient payment for Walk-in Customer/i);
  });

  it("5. Scenario A — Lower-Value Exchange with Customer Cash Refund (Rs 2,226.43), Bank Transfer Refund, Drawer Validation & Ledger Reconciliation", async () => {
    // 5a. Exact decimal example: Return adjustment Rs 16,026.43 vs New Bill Rs 13,800.00 => Refund Rs 2,226.43 (CASH)
    const spiesCash = buildExchangeTx({
      origSaleOverrides: {
        subtotal: 16026.43,
        totalAmount: 16026.43,
        paidAmount: 16026.43,
        dueAmount: 0,
        items: [
          {
            id: origItemId,
            productId: "prod-orig-1",
            variantId: null,
            quantity: 1,
            unitPrice: 16026.43,
            discountAmount: 0,
            taxAmount: 0,
            totalPrice: 16026.43,
            product: { id: "prod-orig-1", name: "Bridal Suit", articleCode: "ART-BR-01" },
          },
        ],
      },
      repProduct: { sellingPrice: 13800 },
      customer: {
        id: customerId,
        name: "Amina Boutique",
        phone: "0300-1234567",
        address: "Lahore",
        creditLimit: 50000,
        currentBalance: 0,
        advanceBalance: 0,
        discountType: "PERCENTAGE",
        discountPercent: 0,
      },
    });

    const cashResult = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 1, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
        refundMethod: "CASH",
      }
    );

    expect(cashResult.previousBillAdjustment).toBe(16026.43);
    expect(cashResult.newBillTotal).toBe(13800);
    expect(cashResult.remainingPayable).toBe(0);
    expect(cashResult.refundToCustomer).toBe(2226.43);
    expect(cashResult.refundMethod).toBe("CASH");
    expect(cashResult.dueAmount).toBe(0);
    expect(cashResult.paymentStatus).toBe("PAID");
    // Cash drawer cashOut incremented by Rs 2,226.43 (50,000 -> 47,773.57 expected cash)
    expect(spiesCash.cashSessionUpdateSpy).toHaveBeenCalledWith({
      where: { id: "sess-1" },
      data: { cashOut: { increment: 2226.43 } },
    });
    // Account 1010 (Cash on Hand) decremented by Rs 2,226.43
    expect(spiesCash.accountUpdateManySpy).toHaveBeenCalledWith({
      where: { companyId, accountNumber: "1010" },
      data: { balance: { decrement: 2226.43 } },
    });
    // Customer ledger reconciles cleanly: EXCHANGE_RETURN_CREDIT (-16026.43), SALE_INVOICE (+13800), EXCHANGE_REFUND (+2226.43) => net 0
    const ledgerTypes = spiesCash.ledgerCreateSpy.mock.calls.map((c: any) => c[0].data.entryType);
    expect(ledgerTypes).toEqual(["EXCHANGE_RETURN_CREDIT", "SALE_INVOICE", "EXCHANGE_REFUND"]);

    // 5b. Non-cash BANK_TRANSFER refund does NOT affect physical cash drawer (cashOut untouched, Account 1020 decremented)
    const spiesBank = buildExchangeTx({
      repProduct: { sellingPrice: 3000 },
    });
    const bankResult = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
        refundMethod: "BANK_TRANSFER",
        refundReferenceNumber: "TXN-9988",
      }
    );
    expect(bankResult.refundToCustomer).toBe(2000);
    expect(bankResult.refundMethod).toBe("BANK_TRANSFER");
    expect(spiesBank.cashSessionUpdateSpy).not.toHaveBeenCalled();
    expect(spiesBank.accountUpdateManySpy).toHaveBeenCalledWith({
      where: { companyId, accountNumber: "1020" },
      data: { balance: { decrement: 2000 } },
    });

    // 5c. Rejects missing or unsupported refund method (e.g., silent CARD refund)
    buildExchangeTx({ repProduct: { sellingPrice: 3000 } });
    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
      })
    ).rejects.toThrow(/Refund payment method is required/i);

    buildExchangeTx({ repProduct: { sellingPrice: 3000 } });
    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
        refundMethod: "CARD",
      })
    ).rejects.toThrow(/Unsupported refund payment method/i);

    // 5d. Rejects CASH refund when active register drawer has insufficient cash
    buildExchangeTx({
      repProduct: { sellingPrice: 3000 },
      sessionOverrides: { openingFloat: 500, cashIn: 0, cashOut: 0 },
    });
    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
        refundMethod: "CASH",
      })
    ).rejects.toThrow(/Insufficient cash in active register drawer/i);
  });

  it("6. Original Unpaid Credit Invoice Reconciliation: reduces original dueAmount first, never treats unpaid debt as cash paid", async () => {
    const spies = buildExchangeTx({
      origSaleOverrides: {
        paidAmount: 2000,
        dueAmount: 3000,
        paymentStatus: "PARTIAL",
      },
      repProduct: { sellingPrice: 4000 },
    });

    // Return Rs 5,000 value on an invoice where only Rs 2,000 was paid and Rs 3,000 is still due:
    // - Rs 3,000 clears original unpaid dueAmount (creditReductionOnOrigSale = 3000)
    // - Rs 2,000 is the true cash-backed eligibleExchangeAdjustment toward the Rs 4,000 new bill
    // - Remaining Payable = 4000 - 2000 = Rs 2,000
    const result = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [{ method: "CASH", amount: 2000 }],
      }
    );

    expect(result.creditReductionOnOrigSale).toBe(3000);
    expect(result.previousBillAdjustment).toBe(2000);
    expect(result.remainingPayable).toBe(2000);
    expect(result.paidAmount).toBe(2000);
    expect(spies.saleUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: origSaleId },
        data: expect.objectContaining({ dueAmount: 0, paymentStatus: "PAID" }),
      })
    );
  });

  it("7. Prevents duplicate return/exchange exceeding remaining eligible quantity", async () => {
    buildExchangeTx({
      priorReturns: [
        {
          id: "prior-ret-1",
          refundAmount: 3000,
          status: "COMPLETED",
          items: [{ saleItemId: origItemId, quantity: 3 }],
        },
      ],
    });

    // Only 2 of 5 remain eligible; requesting 3 must fail
    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 3, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [],
      })
    ).rejects.toThrow(/exceeds remaining eligible quantity \(2\)/i);
  });

  it("8. Damaged returned item is NOT added back to sellable stock while replacement stock is deducted", async () => {
    const spies = buildExchangeTx();

    const result = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: false, condition: "DAMAGED" }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [],
      }
    );

    expect(result.returnedItems[0].isRestocked).toBe(false);
    expect(spies.stockUpsertSpy).not.toHaveBeenCalled(); // Damaged NOT restocked
    expect(spies.stockUpdateManySpy).toHaveBeenCalledTimes(1); // Replacement deducted
  });

  it("9. Rejects exchange when replacement product has insufficient stock (negative stock prevented)", async () => {
    buildExchangeTx({ stockDeductCount: 0 });

    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [],
      })
    ).rejects.toThrow(/Insufficient stock/i);
  });

  it("10. Rejects duplicate exchange submission with the same idempotencyKey (HTTP 409)", async () => {
    buildExchangeTx({
      existingIdempotentAudit: { id: "audit-existing-1" },
    });

    await expect(
      saleService.processProductExchange(companyId, storeId, cashierId, UserRole.CASHIER, {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, isRestocked: true }],
        replacementItems: [{ productId: repProductId, quantity: 1, perUnitDiscount: 0 }],
        payments: [],
        idempotencyKey: "EXCH-DUP-KEY-001",
      })
    ).rejects.toThrow(/already been processed/i);
  });

  it("11. Persists optional per-item English/Urdu remarks on sales_return_items and allows empty remarks with default sellable restock", async () => {
    const spiesWithRemarks = buildExchangeTx({
      repProduct: { sellingPrice: 5000 },
    });

    const withRemarks = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [
          {
            saleItemId: origItemId,
            quantity: 5,
            remarks: "  Size issue — سائز تبدیل کرنا ہے  ",
          },
        ],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
      }
    );

    expect(withRemarks.returnedItems[0].isRestocked).toBe(true);
    expect(withRemarks.returnedItems[0].remarks).toBe("Size issue — سائز تبدیل کرنا ہے");
    const createdReturnItems = spiesWithRemarks.salesReturnCreateSpy.mock.calls[0][0].data.items.create;
    expect(createdReturnItems[0]).toMatchObject({
      saleItemId: origItemId,
      isRestocked: true,
      remarks: "Size issue — سائز تبدیل کرنا ہے",
    });

    // Empty / whitespace remarks allowed and omitted cleanly
    const spiesEmpty = buildExchangeTx({
      repProduct: { sellingPrice: 5000 },
    });
    const withoutRemarks = await saleService.processProductExchange(
      companyId,
      storeId,
      cashierId,
      UserRole.CASHIER,
      {
        originalSaleId: origSaleId,
        returnItems: [{ saleItemId: origItemId, quantity: 5, remarks: "   " }],
        replacementItems: [{ productId: repProductId, quantity: 1 }],
        payments: [],
      }
    );

    expect(withoutRemarks.returnedItems[0].isRestocked).toBe(true);
    expect(withoutRemarks.returnedItems[0].remarks).toBeNull();
    const emptyReturnItems = spiesEmpty.salesReturnCreateSpy.mock.calls[0][0].data.items.create;
    expect(emptyReturnItems[0].remarks).toBeUndefined();
  });
});
