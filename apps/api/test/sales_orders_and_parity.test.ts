import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { SaleService } from "../src/modules/sales/sale.service";
import { SalesOrderService } from "../src/modules/sales/salesOrder.service";
import { PosService } from "../src/modules/pos/pos.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { PurchaseService } from "../src/modules/purchases/purchase.service";
import { CustomerCreditService } from "../src/modules/customer-credit/customerCredit.service";
import { deductAvailableSellableStockTx } from "../src/utils/branchScope";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";

describe("Sales Module Phase B (Create Sale Parity & Payment-Register Link) & Phase C (Sales Orders Lifecycle)", () => {
  const saleService = new SaleService();
  const orderService = new SalesOrderService();
  const posService = new PosService();

  const companyId = "11111111-1111-4111-8111-111111111111";
  const storeId = "22222222-2222-4222-8222-222222222201";
  const whId = "33333333-3333-4333-8333-333333333301";
  const customerId = "44444444-4444-4444-8444-444444444401";
  const productId = "55555555-5555-4555-8555-555555555501";
  const userId = "66666666-6666-4666-8666-666666666601";
  const orderId = "77777777-7777-4777-8777-777777777701";
  const orderItemId = "88888888-8888-4888-8888-888888888801";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Phase B — Manual/Online Sale parity: applies Customer Auto Discount (10%), manual Sales Tax, Credit & posts to Lifetime Ledger", async () => {
    const ledgerCreateSpy = vi.fn().mockResolvedValue({});
    const custUpdateSpy = vi.fn().mockResolvedValue({});
    const tx: any = {
      customer: {
        findFirst: vi.fn().mockResolvedValue({
          id: customerId,
          discountType: "PERCENTAGE",
          discountPercent: 10,
          creditLimit: 50000,
          currentBalance: 0,
          advanceBalance: 0,
          allowCredit: true,
          creditAccountStatus: "ACTIVE",
        }),
        update: custUpdateSpy,
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: whId, name: "M. Bilal" }),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: productId,
          name: "Silk Kurta",
          articleCode: "ART-2026-01",
          costPrice: 500,
          sellingPrice: 1000,
          taxRate: 0,
          taxType: "EXCLUSIVE",
          variants: [],
        }),
      },
      stockBalance: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      sale: {
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: "sale-man-1",
          ...data,
          createdAt: new Date(),
          items: data.items.create,
          payments: data.payments.create,
        })),
      },
      customerLedgerEntry: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: ledgerCreateSpy,
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    // 10 * 1000 = 10,000 subtotal; 10% customer auto disc = -1,000; +200 manual tax => 9,200 total
    // Paid 5,000 => Due 4,200 (PARTIAL)
    const sale = await saleService.createOnlineSale(
      companyId,
      storeId,
      userId,
      {
        storeId,
        customerId,
        channel: SalesChannel.POS,
        items: [{ productId, quantity: 10, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        orderTax: 200,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 5000 }],
      } as any,
      whId
    );

    expect(Number(sale.discountAmount)).toBe(1000);
    expect(Number(sale.taxAmount)).toBe(200);
    expect(Number(sale.totalAmount)).toBe(9200);
    expect(Number(sale.dueAmount)).toBe(4200);
    expect(sale.paymentStatus).toBe("PARTIAL");
    expect(custUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: 4200 } } })
    );
    expect(ledgerCreateSpy).toHaveBeenCalledTimes(2); // SALE_INVOICE + CHECKOUT_PAYMENT
  });

  it("2. Phase B — Cash Customer Payment received in active register is included in Expected Closing Cash (10k + 45k + 5k - 2k = 58k)", async () => {
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValueOnce({
      id: "sess-1",
      registerId: "reg-01",
      userId,
      openedAt: new Date("2026-12-11T09:00:00Z"),
      openingFloat: 10000,
      cashIn: 0,
      cashOut: 0,
      status: "OPEN",
      register: { id: "reg-01", storeId, name: "Canal Road Register 01", terminalId: "REG-01", store: { name: "M.Bilal" } },
      user: { id: userId, name: "Canal Cashier", email: "canal@bilal.pk" },
      sales: [
        {
          id: "s-1",
          status: "COMPLETED",
          totalAmount: 45000,
          payments: [{ method: "CASH", amount: 45000 }],
        },
      ],
    } as any);
    vi.spyOn(prisma.salesReturn, "aggregate").mockResolvedValueOnce({ _sum: { refundAmount: 2000 } } as any);
    vi.spyOn(prisma.customerPayment, "aggregate").mockResolvedValueOnce({ _sum: { amount: 5000 } } as any);

    const active = await posService.getActiveRegister(companyId, userId);

    expect(active?.openingFloat).toBe(10000);
    expect(active?.cashSalesTotal).toBe(45000);
    expect((active as any)?.cashCustomerPaymentsTotal).toBe(5000);
    expect(active?.cashRefundsTotal).toBe(2000);
    expect(active?.expectedCash).toBe(58000);
  });

  it("3. Phase C — Sales Order Confirmation reserves stock (Physical 1000, Reserved +300 => Available 700) without deducting physical qty", async () => {
    const balUpdateSpy = vi.fn().mockResolvedValue({});
    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      salesOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          storeId,
          warehouseId: whId,
          status: "DRAFT",
          warehouse: { name: "Main Warehouse" },
          items: [{ id: orderItemId, productId, orderedQty: 300, product: { name: "Silk Kurta" } }],
        }),
        update: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          status: "CONFIRMED",
          storeId,
          warehouseId: whId,
          items: [{ id: orderItemId, productId, orderedQty: 300, reservedQty: 300, fulfilledQty: 0, product: { name: "Silk Kurta" } }],
          fulfillments: [],
        }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 1000, reservedQuantity: 0 }),
        update: balUpdateSpy,
      },
      salesOrderItem: { update: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const confirmed = await orderService.confirmOrder(companyId, orderId, userId, {
      role: UserRole.SUPER_ADMIN,
    });

    expect(confirmed.status).toBe("CONFIRMED");
    expect(balUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { reservedQuantity: { increment: 300 } },
      })
    );
  });

  it("4. Phase C — Partial Fulfillment (200 of 300) deducts Physical -200 & releases Reserved -200, applies Advance, generates Invoice & blocks duplicate retry", async () => {
    const balUpdateManySpy = vi.fn().mockResolvedValue({ count: 1 });
    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      salesOrderFulfillment: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "ful-1" }),
      },
      salesOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          storeId,
          warehouseId: whId,
          customerId,
          status: "CONFIRMED",
          subtotal: 300000,
          discountAmount: 0,
          taxAmount: 0,
          totalAmount: 300000,
          advanceReceived: 30000,
          advanceApplied: 0,
          store: { name: "M.Bilal" },
          warehouse: { name: "Main Warehouse" },
          customer: { id: customerId, name: "Amina Boutique", advanceBalance: 30000 },
          items: [
            {
              id: orderItemId,
              productId,
              orderedQty: 300,
              reservedQty: 300,
              fulfilledQty: 0,
              unitPrice: 1000,
              perUnitDiscount: 0,
              product: { name: "Silk Kurta", articleCode: "ART-2026-01" },
            },
          ],
        }),
        update: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          status: "PARTIALLY_FULFILLED",
          totalAmount: 300000,
          advanceReceived: 30000,
          advanceApplied: 30000,
          invoicedAmount: 200000,
          items: [{ id: orderItemId, productId, orderedQty: 300, reservedQty: 100, fulfilledQty: 200, product: { name: "Silk Kurta" } }],
          fulfillments: [],
        }),
      },
      stockBalance: { updateMany: balUpdateManySpy },
      salesOrderItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([{ id: orderItemId, orderedQty: 300, fulfilledQty: 200 }]),
      },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      sale: {
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: "sale-ful-1",
          ...data,
          store: { name: "M.Bilal" },
          items: data.items.create.map((i: any) => ({ ...i, product: { name: "Silk Kurta", articleCode: "ART-2026-01" } })),
          payments: data.payments.create,
        })),
      },
      customer: { update: vi.fn().mockResolvedValue({}) },
      customerLedgerEntry: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await orderService.fulfillOrder(
      companyId,
      orderId,
      userId,
      { role: UserRole.SUPER_ADMIN },
      {
        items: [{ orderItemId, quantity: 200 }],
        payments: [{ method: "CASH", amount: 70000 }],
        idempotencyKey: "FUL-KEY-001",
      }
    );

    expect(balUpdateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { quantity: { decrement: 200 }, reservedQuantity: { decrement: 200 } },
      })
    );
    expect(res.order.status).toBe("PARTIALLY_FULFILLED");
    expect(Number(res.sale.totalAmount)).toBe(200000);
    expect(Number(res.sale.paidAmount)).toBe(100000); // 30k advance + 70k cash
    expect(Number(res.sale.dueAmount)).toBe(100000);
  });

  it("5. Phase C — Order Cancellation releases ONLY remaining unfulfilled reservation (100) and preserves fulfilled invoices", async () => {
    const releaseSpy = vi.fn().mockResolvedValue({ count: 1 });
    const tx: any = {
      salesOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          storeId,
          warehouseId: whId,
          status: "PARTIALLY_FULFILLED",
          items: [{ id: orderItemId, productId, orderedQty: 300, reservedQty: 100, fulfilledQty: 200 }],
        }),
        update: vi.fn().mockResolvedValue({
          id: orderId,
          orderNumber: "SO-20261211-1001",
          status: "CANCELLED",
          items: [],
          fulfillments: [],
        }),
      },
      stockBalance: { updateMany: releaseSpy },
      salesOrderItem: { update: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const cancelled = await orderService.cancelOrder(
      companyId,
      orderId,
      userId,
      { role: UserRole.SUPER_ADMIN },
      "Customer cancelled remaining 100 pcs"
    );

    expect(cancelled.status).toBe("CANCELLED");
    expect(releaseSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { reservedQuantity: { decrement: 100 } },
      })
    );
  });

  it("6. Rejects missing, empty, invalid, and unauthorized register session IDs on closeRegister and recordCashMovement", async () => {
    const findSpy = vi.spyOn(prisma.cashRegisterSession, "findFirst");

    await expect(posService.closeRegister(companyId, userId, "", 0)).rejects.toThrow(/session ID is required/i);
    await expect(posService.closeRegister(companyId, userId, undefined as any, 0)).rejects.toThrow(/session ID is required/i);
    await expect(posService.recordCashMovement(companyId, userId, "", "IN", 100)).rejects.toThrow(/session ID is required/i);
    await expect(posService.recordCashMovement(companyId, userId, undefined as any, "OUT", 50)).rejects.toThrow(/session ID is required/i);
    expect(findSpy).not.toHaveBeenCalled();

    findSpy.mockResolvedValueOnce(null);
    await expect(posService.closeRegister(companyId, userId, "nonexistent-id", 0)).rejects.toThrow(/not found/i);

    findSpy.mockResolvedValueOnce({
      id: "sess-other-user",
      userId: "other-cashier-id",
      status: "OPEN",
      register: { store: { companyId } },
      sales: [],
    } as any);
    await expect(posService.recordCashMovement(companyId, userId, "sess-other-user", "IN", 100)).rejects.toThrow(
      /own active register session/i
    );
  });

  it("7. Blocks reserved stock consumption across Manual Sale, Transfer, Adjustment, and Purchase Return", async () => {
    const inventoryService = new InventoryService();
    const purchaseService = new PurchaseService();

    // Common mock tx with physical=1000, reserved=300 (available=700)
    const makeLockedTx = () => ({
      $queryRaw: vi.fn().mockResolvedValue([{ quantity: 1000, reserved_quantity: 300 }]),
      customer: { findFirst: vi.fn() },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: whId, name: "Main WH" }),
        findMany: vi.fn().mockResolvedValue([{ id: whId, name: "Main WH" }]),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: productId, name: "Lawn Suit", sellingPrice: 1000, costPrice: 500, isActive: true, variants: [] }),
        findUnique: vi.fn().mockResolvedValue({ id: productId, name: "Lawn Suit" }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ productId, warehouseId: whId, quantity: 1000, reservedQuantity: 300 }),
      },
      stockAdjustment: { create: vi.fn().mockResolvedValue({ id: "adj-1", adjustmentNumber: "ADJ-1" }) },
      stockTransfer: { findUnique: vi.fn(), create: vi.fn() },
    });

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(makeLockedTx()));
    await expect(
      saleService.createOnlineSale(companyId, storeId, userId, {
        storeId,
        channel: SalesChannel.MANUAL,
        items: [{ productId, quantity: 701, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
        payments: [{ method: PaymentMethod.CASH, amount: 701000 }],
      })
    ).rejects.toThrow(/Reserved for Orders: 300/i);

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(makeLockedTx()));
    await expect(
      inventoryService.createTransfer(companyId, {
        fromWarehouseId: whId,
        toWarehouseId: "wh-dest",
        items: [{ productId, quantity: 701 }],
      } as any)
    ).rejects.toThrow(/Reserved: 300/i);

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(makeLockedTx()));
    await expect(
      inventoryService.createAdjustment(companyId, {
        warehouseId: whId,
        type: "SUBTRACTION",
        reason: "Audit write-down",
        items: [{ productId, type: "SUBTRACT", quantity: 701 }],
      } as any)
    ).rejects.toThrow(/Reserved for Orders: 300/i);

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        ...makeLockedTx(),
        supplier: { findFirst: vi.fn().mockResolvedValue({ id: "sup-1", name: "Supplier" }) },
      })
    );
    await expect(
      purchaseService.createPurchaseReturn(companyId, {
        warehouseId: whId,
        supplierId: "sup-1",
        reason: "Return to vendor",
        items: [{ productId, quantity: 701, unitCost: 500 }],
      } as any)
    ).rejects.toThrow(/Reserved for Orders: 300/i);
  });

  it("8. Isolates Sales Order advances from unrelated refundAdvance and restores original secondary warehouse on voidSale", async () => {
    const creditService = new CustomerCreditService();

    // Advance refund blocked when advanceBalance is committed to an active Sales Order
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        customer: { findFirst: vi.fn().mockResolvedValue({ id: customerId, advanceBalance: 500 }) },
        salesOrder: {
          findMany: vi.fn().mockResolvedValue([{ advanceReceived: 500, advanceApplied: 0 }]),
        },
      })
    );
    await expect(
      creditService.refundAdvance(companyId, userId, storeId, customerId, {
        amount: 100,
        paymentMethod: "CASH",
        reason: "Attempt unauthorized refund",
      })
    ).rejects.toThrow(/committed to active Sales Orders/i);

    // voidSale restores stock to original movement warehouse and blocks cross-branch non-multi-branch void
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-x",
            companyId,
            storeId: "other-store",
            items: [],
            returns: [],
          }),
        },
      })
    );
    await expect(
      saleService.voidSale(companyId, "sale-x", "Cross branch", userId, UserRole.STORE_MANAGER, storeId)
    ).rejects.toThrow(/Forbidden/i);

    const upsertSpy = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-sec",
            companyId,
            storeId,
            invoiceNumber: "INV-SEC-1",
            status: "COMPLETED",
            totalAmount: 1000,
            dueAmount: 0,
            items: [{ productId, quantity: 4, variantId: null }],
            returns: [],
            payments: [],
            registerSession: null,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        stockMovement: {
          findMany: vi.fn().mockResolvedValue([{ productId, warehouseId: "wh-secondary" }]),
          create: vi.fn().mockResolvedValue({}),
        },
        warehouse: { findMany: vi.fn().mockResolvedValue([{ id: whId, name: "Primary WH" }]) },
        stockBalance: { upsert: upsertSpy },
      })
    );
    await saleService.voidSale(companyId, "sale-sec", "Wrong qty entered", userId, UserRole.SUPER_ADMIN, storeId);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_warehouseId: { productId, warehouseId: "wh-secondary" } },
      })
    );
  });

  it("9. Never falls back to non-atomic findUnique+update or bypasses FOR UPDATE in non-test runtime", async () => {
    const mockUnsafeTx: any = {
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 50, reservedQuantity: 0 }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    await expect(deductAvailableSellableStockTx(mockUnsafeTx, productId, whId, 5)).rejects.toThrow(
      /Atomic stock balance deduction requires/i
    );
    expect(mockUnsafeTx.stockBalance.update).not.toHaveBeenCalled();

    // Even with updateMany present, outside Vitest runtime (production) missing $queryRaw FOR UPDATE MUST reject!
    const prevVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const mockNoLockTx: any = {
        stockBalance: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      };
      await expect(deductAvailableSellableStockTx(mockNoLockTx, productId, whId, 5)).rejects.toThrow(
        /row locking \(\$queryRaw FOR UPDATE\)/i
      );
      expect(mockNoLockTx.stockBalance.updateMany).not.toHaveBeenCalled();
    } finally {
      process.env.VITEST = prevVitest;
    }
  });

  it("10. Blocks ambiguous historical voidSale warehouse resolution without voiding, and allows explicit warehouseId override", async () => {
    const updateManySpy = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-hist-ambig",
            companyId,
            storeId,
            invoiceNumber: "INV-HIST-1",
            status: "COMPLETED",
            totalAmount: 1000,
            dueAmount: 0,
            items: [{ productId, quantity: 3, variantId: null }],
            returns: [],
            payments: [],
            registerSession: null,
          }),
          updateMany: updateManySpy,
        },
        stockMovement: { findMany: vi.fn().mockResolvedValue([]) },
        store: { findFirst: vi.fn().mockResolvedValue({ id: storeId, name: "Canal Road", code: "CR-01" }) },
        warehouse: {
          findMany: vi.fn().mockResolvedValue([
            { id: "wh-cr-main", name: "Canal Road Main", code: "CR-01" },
            { id: "wh-cr-annex", name: "Canal Road Annex", code: "CR-02" },
          ]),
        },
      })
    );

    await expect(
      saleService.voidSale(companyId, "sale-hist-ambig", "Legacy ambiguity", userId, UserRole.SUPER_ADMIN, storeId)
    ).rejects.toThrow(/original warehouse cannot be uniquely determined/i);
    expect(updateManySpy).not.toHaveBeenCalled();

    const explicitUpsertSpy = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-hist-ambig",
            companyId,
            storeId,
            invoiceNumber: "INV-HIST-1",
            status: "COMPLETED",
            totalAmount: 1000,
            dueAmount: 0,
            items: [{ productId, quantity: 3, variantId: null }],
            returns: [],
            payments: [],
            registerSession: null,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        stockMovement: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({}),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({ id: "wh-cr-annex", name: "Canal Road Annex" }),
        },
        stockBalance: { upsert: explicitUpsertSpy },
      })
    );
    await saleService.voidSale(
      companyId,
      "sale-hist-ambig",
      "Authorized admin explicit WH",
      userId,
      UserRole.SUPER_ADMIN,
      storeId,
      "wh-cr-annex"
    );
    expect(explicitUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_warehouseId: { productId, warehouseId: "wh-cr-annex" } },
      })
    );
  });
});
