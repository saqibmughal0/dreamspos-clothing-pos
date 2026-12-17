import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PosService } from "../src/modules/pos/pos.service";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";

describe("POS Checkout — Per-Piece Item Discount, Overall Discount (Rs) & Manual Sales Tax (Rs)", () => {
  const posService = new PosService();
  const companyId = "11111111-1111-4111-8111-111111111111";
  const storeId = "22222222-2222-4222-8222-222222222222";
  const cashierId = "33333333-3333-4333-8333-333333333333";
  const productId = "44444444-4444-4444-8444-444444444444";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockCheckoutTx(overrides: { customer?: any; sellingPrice?: number; costPrice?: number } = {}) {
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-test-1",
      ...data,
      createdAt: new Date("2026-12-11T10:00:00Z"),
      customer: overrides.customer || null,
      cashier: { id: cashierId, name: "Cashier One", email: "cashier@test.local" },
      items: data.items.create.map((it: any) => ({
        ...it,
        product: { name: "Silk Kurta", articleCode: "ART-2026-03", sku: "KRT-003" },
      })),
      payments: data.payments.create,
    }));

    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-1",
          register: { id: "reg-1", storeId },
        }),
      },
      customer: {
        findFirst: vi.fn().mockResolvedValue(overrides.customer || null),
        update: vi.fn().mockResolvedValue({}),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: productId,
          name: "Silk Kurta",
          sellingPrice: overrides.sellingPrice ?? 1500,
          costPrice: overrides.costPrice ?? 800,
        }),
      },
      stockBalance: {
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
        create: saleCreateSpy,
      },
      customerLedgerEntry: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return { tx, saleCreateSpy };
  }

  it("1. Computes Item Disc (2500) + Overall Discount (200) + Manual Sales Tax (100) = 4900 and returns articleCode & discountAmount", async () => {
    const { saleCreateSpy } = mockCheckoutTx();

    const res = await posService.checkout(
      companyId,
      cashierId,
      {
        storeId,
        customerId: null,
        channel: SalesChannel.POS,
        items: [
          {
            productId,
            quantity: 5,
            unitPrice: 1500,
            discountAmount: 2500,
            taxAmount: 0,
          },
        ],
        orderDiscount: 200,
        orderTax: 100,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 5000 }],
        useAdvanceAmount: 0,
      },
      UserRole.CASHIER
    );

    expect(res.subtotal).toBe(5000);
    expect(res.discountAmount).toBe(200);
    expect(res.taxAmount).toBe(100);
    expect(res.totalAmount).toBe(4900);
    expect(res.changeDue).toBe(100);
    expect(res.items[0].articleCode).toBe("ART-2026-03");
    expect(res.items[0].discountAmount).toBe(2500);
    expect(res.items[0].totalPrice).toBe(5000);
    expect(saleCreateSpy).toHaveBeenCalledTimes(1);
  });

  it("2. Combines automatic product tax (300) and manual orderTax (100) cleanly without double-counting or overwriting", async () => {
    mockCheckoutTx();

    const res = await posService.checkout(
      companyId,
      cashierId,
      {
        storeId,
        customerId: null,
        channel: SalesChannel.POS,
        items: [
          {
            productId,
            quantity: 5,
            unitPrice: 1500,
            discountAmount: 2500,
            taxAmount: 300,
          },
        ],
        orderDiscount: 200,
        orderTax: 100,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CARD, amount: 5200 }],
        useAdvanceAmount: 0,
      },
      UserRole.ADMIN
    );

    expect(res.subtotal).toBe(5000);
    expect(res.discountAmount).toBe(200);
    expect(res.taxAmount).toBe(400);
    expect(res.totalAmount).toBe(5200);
  });

  it("3. Rejects negative or excessive manual overall discount and negative manual sales tax with 400", async () => {
    mockCheckoutTx({ sellingPrice: 1000, costPrice: 500 });
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId, quantity: 2, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 2500,
          orderTax: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 2000 }],
          useAdvanceAmount: 0,
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow("Overall discount cannot exceed the eligible subtotal");

    mockCheckoutTx();
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId, quantity: 2, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 0,
          orderTax: -25,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 2000 }],
          useAdvanceAmount: 0,
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow("Sales tax cannot be negative");
  });

  it("4. getReceiptData / Print Last Receipt preserves distinct Article Codes and item discountAmount without substituting SKU", async () => {
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValueOnce({
      id: "sale-rcp-1",
      invoiceNumber: "INV-20261211-0001",
      createdAt: new Date("2026-12-11T11:00:00Z"),
      company: { name: "M. Bilal Collection" },
      store: { name: "Main Store", address: "Lahore", phone: "03214040470" },
      cashier: { name: "Cashier One" },
      customer: null,
      notes: "",
      subtotal: 6500,
      discountAmount: 20,
      customerDiscountType: null,
      customerDiscountPercent: null,
      taxAmount: 100,
      shippingFee: 0,
      totalAmount: 6580,
      paidAmount: 6580,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [
        {
          product: { name: "Silk kurta", articleCode: "ART-2026-01", sku: "KRT-001" },
          variant: null,
          size: null,
          color: null,
          quantity: 5,
          unitPrice: 1500,
          discountAmount: 2500,
          taxAmount: 0,
          totalPrice: 5000,
        },
        {
          product: { name: "Plain Shawl", articleCode: null, sku: "SHW-009" },
          variant: null,
          size: null,
          color: null,
          quantity: 1,
          unitPrice: 1500,
          discountAmount: 0,
          taxAmount: 0,
          totalPrice: 1500,
        },
      ],
      payments: [{ method: "CASH", amount: 6600 }],
    } as any);

    const receipt = await posService.getReceiptData("sale-rcp-1", companyId);
    expect(receipt).not.toBeNull();
    expect(receipt!.items[0].articleCode).toBe("ART-2026-01");
    expect(receipt!.items[0].discountAmount).toBe(2500);
    // Product without articleCode must remain null (never substitute SKU "SHW-009")
    expect(receipt!.items[1].articleCode).toBeNull();
    expect(receipt!.items[1].sku).toBe("SHW-009");
    expect(receipt!.taxAmount).toBe(100);
    expect(receipt!.totalAmount).toBe(6580);
  });
});
