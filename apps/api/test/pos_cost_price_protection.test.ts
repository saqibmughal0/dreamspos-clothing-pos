import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";
import { PosService } from "../src/modules/pos/pos.service";
import { ProductService } from "../src/modules/products/product.service";

describe("POS Integer Quantity, Discount Input & Cashier Cost Price Protection", () => {
  const posService = new PosService();
  const productService = new ProductService();
  const companyId = "comp-pos-protect";
  const storeId = "store-canal";
  const cashierId = "user-cashier-1";
  const prodA = "prod-kurta-a";
  const prodB = "prod-shawl-b";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function mockCheckoutTx(productsById: Record<string, { id: string; name: string; sellingPrice: number; costPrice: number | null }>) {
    const saleCreateSpy = vi.fn().mockImplementation(async ({ data }: any) => ({
      id: "sale-protect-1",
      ...data,
      createdAt: new Date("2026-12-17T10:00:00Z"),
      customer: null,
      cashier: { id: cashierId, name: "Cashier One", email: "cashier@test.local" },
      items: data.items.create.map((it: any) => ({
        ...it,
        product: { name: productsById[it.productId]?.name || "Item", articleCode: "ART-01", sku: "SKU-01" },
      })),
      payments: data.payments.create,
    }));
    const stockDeductSpy = vi.fn().mockResolvedValue({ count: 1 });
    const stockMoveSpy = vi.fn().mockResolvedValue({ id: "mv-1" });

    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-1",
          register: { id: "reg-1", storeId, store: { id: storeId, isActive: true } },
        }),
      },
      customer: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: "wh-1" }),
      },
      product: {
        findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
          return productsById[where.id] ?? null;
        }),
      },
      stockBalance: {
        updateMany: stockDeductSpy,
      },
      stockMovement: {
        create: stockMoveSpy,
      },
      setting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      sale: {
        count: vi.fn().mockResolvedValue(0),
        create: saleCreateSpy,
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return { tx, saleCreateSpy, stockDeductSpy, stockMoveSpy };
  }

  it("1. Strips costPrice from product API responses for CASHIER while exposing safe maxDiscountPerPiece, and preserves costPrice for ADMIN", async () => {
    const mockDbProduct = {
      id: prodA,
      name: "Embroidered Kurta",
      sku: "KRT-4500",
      articleCode: "ART-4500",
      season: "Winter",
      fabric: "Khaddar",
      gender: "Women",
      barcode: "8800112233",
      categoryId: "cat-1",
      category: { name: "Kurta" },
      brandId: "br-1",
      brand: { name: "M. Bilal" },
      unit: { shortName: "Pcs" },
      costPrice: 4200,
      sellingPrice: 4500,
      taxRate: 0,
      taxType: "EXCLUSIVE",
      alertQuantity: 5,
      image: null,
      images: null,
      isActive: true,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      variants: [],
      stockBalances: [{ warehouseId: "wh-1", quantity: 50, reservedQuantity: 0 }],
    };

    vi.spyOn(prisma.product, "findMany").mockResolvedValue([mockDbProduct as any]);
    vi.spyOn(prisma.product, "count").mockResolvedValue(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([]);

    const cashierRes = await productService.list(companyId, { page: 1, limit: 10, viewerRole: "CASHIER" });
    const cashierItem: any = cashierRes.items[0];
    expect("costPrice" in cashierItem).toBe(false);
    expect(cashierItem.costPrice).toBeUndefined();
    expect(cashierItem.sellingPrice).toBe(4500);
    expect(cashierItem.maxDiscountPerPiece).toBe(300);
    expect(cashierItem.hasValidCostPrice).toBe(true);

    const adminRes = await productService.list(companyId, { page: 1, limit: 10, viewerRole: "ADMIN" });
    const adminItem: any = adminRes.items[0];
    expect(adminItem.costPrice).toBe(4200);
    expect(adminItem.maxDiscountPerPiece).toBe(300);
  });

  it("2. Rejects decimal, zero, and negative quantities before deducting stock or creating sale", async () => {
    for (const badQty of [0, -2, 1.5]) {
      const { saleCreateSpy, stockDeductSpy } = mockCheckoutTx({
        [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      });

      await expect(
        posService.checkout(
          companyId,
          cashierId,
          {
            storeId,
            customerId: null,
            channel: SalesChannel.POS,
            items: [{ productId: prodA, quantity: badQty, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
            orderDiscount: 0,
            shippingFee: 0,
            payments: [{ method: PaymentMethod.CASH, amount: 4500 }],
          },
          UserRole.CASHIER
        )
      ).rejects.toThrow(/whole number of at least 1/i);

      expect(saleCreateSpy).not.toHaveBeenCalled();
      expect(stockDeductSpy).not.toHaveBeenCalled();
    }
  });

  it("3. Allows Rs 0, Rs 100, and Rs 300 discount on Cost 4,200 / Selling 4,500, and rejects Rs 301, Rs 310, fractional, and Rs 4,500 (zero final price)", async () => {
    // Allowed: 0, 100, 300
    for (const allowedDisc of [0, 100, 300]) {
      const { saleCreateSpy } = mockCheckoutTx({
        [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      });

      const res = await posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: allowedDisc, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 4500 - allowedDisc }],
        },
        UserRole.CASHIER
      );
      expect(res.totalAmount).toBe(4500 - allowedDisc);
      expect(saleCreateSpy).toHaveBeenCalledTimes(1);
    }

    // Rejected: 301, 310, 4500 (zero final selling price)
    for (const badDisc of [301, 310, 4500]) {
      const { saleCreateSpy, stockDeductSpy } = mockCheckoutTx({
        [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      });

      await expect(
        posService.checkout(
          companyId,
          cashierId,
          {
            storeId,
            customerId: null,
            channel: SalesChannel.POS,
            items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: badDisc, taxAmount: 0 }],
            orderDiscount: 0,
            shippingFee: 0,
            payments: [{ method: PaymentMethod.CASH, amount: Math.max(0, 4500 - badDisc) }],
          },
          UserRole.CASHIER
        )
      ).rejects.toThrow("Maximum allowed discount for this item is Rs 300.");

      expect(saleCreateSpy).not.toHaveBeenCalled();
      expect(stockDeductSpy).not.toHaveBeenCalled();
    }

    // Rejected: fractional item discount (10.50)
    const { saleCreateSpy } = mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
    });
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 10.5, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 4489.5 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/whole number in PKR/i);
    expect(saleCreateSpy).not.toHaveBeenCalled();
  });

  it("4. Blocks overall discount bypass for CASHIER (including when sales tax is present) and enforces proportional allocation on multi-product carts", async () => {
    // Single item: Selling 4500, Cost 4200, Item Disc 100 => Remaining margin = 200.
    // Even with Rs 500 manual sales tax + Rs 400 item tax, Overall Discount 201 MUST be blocked!
    const { saleCreateSpy: blockedSpy, stockDeductSpy } = mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
    });

    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 100, taxAmount: 400 }],
          orderDiscount: 201,
          orderTax: 500,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 5099 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Maximum allowed overall discount for this cart is Rs 200/i);
    expect(blockedSpy).not.toHaveBeenCalled();
    expect(stockDeductSpy).not.toHaveBeenCalled();

    // Multi-product proportional allocation:
    // Item A: 4500 / cost 4200 (margin 300), Item B: 2000 / cost 1000 (margin 1000). Subtotal = 6500.
    // Max safe overall discount = floor(6500 * 300 / 4500) = 433.
    const { saleCreateSpy: okMultiSpy } = mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      [prodB]: { id: prodB, name: "Shawl", sellingPrice: 2000, costPrice: 1000 },
    });
    const okMultiRes = await posService.checkout(
      companyId,
      cashierId,
      {
        storeId,
        customerId: null,
        channel: SalesChannel.POS,
        items: [
          { productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 },
          { productId: prodB, quantity: 1, unitPrice: 2000, discountAmount: 0, taxAmount: 0 },
        ],
        orderDiscount: 433,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 6067 }],
      },
      UserRole.CASHIER
    );
    expect(okMultiRes.totalAmount).toBe(6067);
    expect(okMultiSpy).toHaveBeenCalledTimes(1);

    // 434 pushes Item A effective net unit price below Rs 4,200 => REJECTED
    const { saleCreateSpy: badMultiSpy } = mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      [prodB]: { id: prodB, name: "Shawl", sellingPrice: 2000, costPrice: 1000 },
    });
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [
            { productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 },
            { productId: prodB, quantity: 1, unitPrice: 2000, discountAmount: 0, taxAmount: 0 },
          ],
          orderDiscount: 434,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 6066 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Maximum allowed overall discount for this cart is Rs 433/i);
    expect(badMultiSpy).not.toHaveBeenCalled();
  });

  it("5. Ignores client-spoofed unitPrice for CASHIER, blocks invalid/missing costPrice, and preserves ADMIN permissions", async () => {
    // 5a. Spoofed unitPrice: Cashier sends unitPrice: 100 for a Rs 4,500 item with Rs 100 cash -> rejected because authoritative total is Rs 4,500
    mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
    });
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId: prodA, quantity: 1, unitPrice: 100, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 100 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Insufficient cash tendered/i);

    // 5b. Invalid/missing costPrice (0 or > sellingPrice) blocks CASHIER checkout
    mockCheckoutTx({
      [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 0 },
    });
    await expect(
      posService.checkout(
        companyId,
        cashierId,
        {
          storeId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 4500 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Cost price is missing or invalid/i);

    // 5c. Global Minimum Selling Price Protection: ADMIN and SUPER_ADMIN are ALSO blocked from selling below costPrice
    for (const privRole of [UserRole.ADMIN, UserRole.SUPER_ADMIN]) {
      const { saleCreateSpy: adminSpy } = mockCheckoutTx({
        [prodA]: { id: prodA, name: "Kurta", sellingPrice: 4500, costPrice: 4200 },
      });
      await expect(
        posService.checkout(
          companyId,
          cashierId,
          {
            storeId,
            customerId: null,
            channel: SalesChannel.POS,
            items: [{ productId: prodA, quantity: 1, unitPrice: 4500, discountAmount: 500, taxAmount: 0 }],
            orderDiscount: 0,
            shippingFee: 0,
            payments: [{ method: PaymentMethod.CASH, amount: 4000 }],
          },
          privRole
        )
      ).rejects.toThrow(/Selling price cannot be lower than the product cost price/i);
      expect(adminSpy).not.toHaveBeenCalled();
    }
  });
});
