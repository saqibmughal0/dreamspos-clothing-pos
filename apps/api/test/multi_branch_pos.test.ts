import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PosService } from "../src/modules/pos/pos.service";
import { ProductService } from "../src/modules/products/product.service";
import { SaleService } from "../src/modules/sales/sale.service";
import { UserService } from "../src/modules/users/user.service";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";

describe("Multi-Branch POS, Store-Based User Assignment & Dynamic Cash Registers", () => {
  const posService = new PosService();
  const productService = new ProductService();
  const saleService = new SaleService();
  const userService = new UserService();

  const companyId = "11111111-1111-4111-8111-111111111111";
  const canalStoreId = "22222222-2222-4222-8222-222222222201";
  const azamStoreId = "22222222-2222-4222-8222-222222222202";
  const canalWhId = "33333333-3333-4333-8333-333333333301";
  const azamWhId = "33333333-3333-4333-8333-333333333302";
  const reg01Id = "44444444-4444-4444-8444-444444444401";
  const reg02Id = "44444444-4444-4444-8444-444444444402";
  const canalCashierId = "55555555-5555-4555-8555-555555555501";
  const azamCashierId = "55555555-5555-4555-8555-555555555502";
  const productId = "66666666-6666-4666-8666-666666666601";

  const canalStore = { id: canalStoreId, companyId, name: "Canal Road", code: "CANAL", isActive: true };
  const azamStore = { id: azamStoreId, companyId, name: "Azam Market", code: "AZAM", isActive: true };
  const reg01 = { id: reg01Id, storeId: canalStoreId, name: "Canal Road Register 01", terminalId: "REG-01", isActive: true, store: canalStore };
  const reg02 = { id: reg02Id, storeId: azamStoreId, name: "Azam Market Register 02", terminalId: "REG-02", isActive: true, store: azamStore };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockOpenRegisterTx(options: { store: any; storeRegisters: any[]; savedRegId?: string | null; requestedRegLookup?: any; totalStores?: number; totalRegisters?: number }) {
    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          const matchedReg =
            [reg01, reg02, ...(options.storeRegisters || [])].find((r) => r.id === data.registerId) ||
            options.storeRegisters[0];
          return {
            id: `sess-${matchedReg.id}`,
            ...data,
            openedAt: new Date("2026-12-11T09:00:00Z"),
            register: matchedReg,
            user: { id: data.userId, name: "Branch Cashier", email: "cashier@bilal.pk" },
            sales: [],
          };
        }),
      },
      store: {
        findFirst: vi.fn().mockResolvedValue(options.store),
        count: vi.fn().mockResolvedValue(options.totalStores ?? 2),
      },
      setting: {
        findFirst: vi.fn().mockResolvedValue(options.savedRegId ? { value: options.savedRegId } : null),
      },
      cashRegister: {
        findMany: vi.fn().mockResolvedValue(options.storeRegisters),
        findFirst: vi.fn().mockResolvedValue(options.requestedRegLookup ?? options.storeRegisters[0] ?? null),
        count: vi.fn().mockResolvedValue(options.totalRegisters ?? 2),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return tx;
  }

  it("1. Canal Road Cashier automatically opens REG: 01 with storeName 'Canal Road'", async () => {
    mockOpenRegisterTx({ store: canalStore, storeRegisters: [reg01] });

    const session = await posService.openRegister(companyId, canalStoreId, canalCashierId, 5000, {
      role: UserRole.CASHIER,
    });

    expect(session.registerReference).toBe("REG: 01");
    expect(session.registerNumber).toBe("01");
    expect(session.storeName).toBe("Canal Road");
    expect(session.storeId).toBe(canalStoreId);
  });

  it("2. Azam Market Cashier automatically opens REG: 02 with storeName 'Azam Market' (never falls back to REG: 01)", async () => {
    mockOpenRegisterTx({ store: azamStore, storeRegisters: [reg02] });

    const session = await posService.openRegister(companyId, azamStoreId, azamCashierId, 3000, {
      role: UserRole.CASHIER,
    });

    expect(session.registerReference).toBe("REG: 02");
    expect(session.registerNumber).toBe("02");
    expect(session.storeName).toBe("Azam Market");
    expect(session.storeId).toBe(azamStoreId);
  });

  it("3. Unassigned Cashier receives a clear configuration error and cannot open any register", async () => {
    mockOpenRegisterTx({ store: null, storeRegisters: [] });

    await expect(
      posService.openRegister(companyId, null, canalCashierId, 1000, { role: UserRole.CASHIER })
    ).rejects.toThrow(/has not been assigned a store or cash register/i);
  });

  it("4. Cashier whose branch has no configured active register gets a clear error instead of hijacking REG: 01", async () => {
    mockOpenRegisterTx({ store: azamStore, storeRegisters: [], totalStores: 2, totalRegisters: 1 });

    await expect(
      posService.openRegister(companyId, azamStoreId, azamCashierId, 1000, { role: UserRole.CASHIER })
    ).rejects.toThrow(/No active cash register is configured for branch "Azam Market"/i);
  });

  it("5. Cross-branch register open attempt by Cashier is strictly rejected (403)", async () => {
    mockOpenRegisterTx({ store: canalStore, storeRegisters: [reg01], requestedRegLookup: reg02 });

    await expect(
      posService.openRegister(companyId, canalStoreId, canalCashierId, 1000, {
        role: UserRole.CASHIER,
        requestedStoreId: azamStoreId,
      })
    ).rejects.toThrow(/not authorized to open a cash register for another store\/branch/i);
  });

  it("6. Branch-specific stock deduction: Canal Road checkout deducts ONLY Canal Road warehouse and rejects manipulated storeId", async () => {
    const stockDeductSpy = vi.fn().mockResolvedValue({ count: 1 });
    const stockMoveSpy = vi.fn().mockResolvedValue({});

    const makeCheckoutTx = () => ({
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-canal-1",
          registerId: reg01Id,
          register: reg01,
        }),
      },
      warehouse: {
        findMany: vi.fn().mockResolvedValue([
          { id: canalWhId, name: "Canal Road Warehouse", code: "CANAL" },
          { id: azamWhId, name: "Azam Market Warehouse", code: "AZAM" },
        ]),
      },
      store: {
        findFirst: vi.fn().mockResolvedValue(canalStore),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: productId, name: "Silk Kurta", sellingPrice: 1000, costPrice: 600 }),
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
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: "sale-canal-1",
          ...data,
          createdAt: new Date("2026-12-11T10:00:00Z"),
          customer: null,
          cashier: { id: canalCashierId, name: "Canal Cashier", email: "canal@bilal.pk" },
          items: data.items.create.map((it: any) => ({
            ...it,
            product: { name: "Silk Kurta", articleCode: "ART-2026-01", sku: "KRT-001" },
          })),
          payments: data.payments.create,
        })),
      },
    });

    // 6a. Manipulated cross-branch storeId rejected
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(makeCheckoutTx()));
    await expect(
      posService.checkout(
        companyId,
        canalCashierId,
        {
          storeId: azamStoreId,
          customerId: null,
          channel: SalesChannel.POS,
          items: [{ productId, quantity: 10, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [{ method: PaymentMethod.CASH, amount: 10000 }],
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Cross-branch checkout rejected/i);

    // 6b. Valid Canal Road checkout deducts ONLY canalWhId and returns Branch + Register on receipt
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(makeCheckoutTx()));
    const result = await posService.checkout(
      companyId,
      canalCashierId,
      {
        storeId: canalStoreId,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId, quantity: 10, unitPrice: 1000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 10000 }],
      },
      UserRole.CASHIER
    );

    expect(stockDeductSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ productId, warehouseId: canalWhId }),
      })
    );
    expect(result.storeName).toBe("Canal Road");
    expect(result.registerReference).toBe("REG: 01");
  });

  it("7. Product listing returns branch-specific stockQuantity (100 for Canal Road, 50 for Azam Market, 150 consolidated)", async () => {
    const mockProduct = {
      id: productId,
      companyId,
      name: "Silk Kurta",
      sku: "KRT-001",
      articleCode: "ART-2026-01",
      barcode: "123456",
      categoryId: "cat-1",
      category: { name: "Suits" },
      brandId: null,
      brand: null,
      unit: { shortName: "Pcs" },
      costPrice: 800,
      sellingPrice: 1500,
      taxRate: 0,
      taxType: "EXCLUSIVE",
      alertQuantity: 5,
      variants: [],
      stockBalances: [
        { warehouseId: canalWhId, quantity: 100 },
        { warehouseId: azamWhId, quantity: 50 },
      ],
      createdAt: new Date(),
    };

    vi.spyOn(prisma.product, "findMany").mockResolvedValue([mockProduct] as any);
    vi.spyOn(prisma.product, "count").mockResolvedValue(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: canalWhId, name: "Canal Road", code: "CANAL" },
      { id: azamWhId, name: "Azam Market", code: "AZAM" },
    ] as any);

    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce(canalStore as any);
    const canalRes = await productService.list(companyId, { storeId: canalStoreId });
    expect(canalRes.items[0].stockQuantity).toBe(100);
    expect(canalRes.items[0].consolidatedStockQuantity).toBe(150);

    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce(azamStore as any);
    const azamRes = await productService.list(companyId, { storeId: azamStoreId });
    expect(azamRes.items[0].stockQuantity).toBe(50);
    expect(azamRes.items[0].consolidatedStockQuantity).toBe(150);
  });

  it("8. Cross-branch Clothing Exchange is restricted to the original selling branch (403)", async () => {
    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-azam-1",
          registerId: reg02Id,
          register: reg02,
        }),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      sale: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sale-canal-orig",
          companyId,
          storeId: canalStoreId,
          invoiceNumber: "INV-CANAL-01",
          status: "COMPLETED",
          items: [],
          returns: [],
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    await expect(
      saleService.processProductExchange(companyId, azamStoreId, azamCashierId, UserRole.CASHIER, {
        originalSaleId: "sale-canal-orig",
        returnItems: [{ saleItemId: "item-1", quantity: 1 }],
        replacementItems: [{ productId, quantity: 1 }],
        payments: [],
      })
    ).rejects.toThrow(/Cross-branch exchanges are currently restricted to the original selling branch/i);
  });

  it("9. Historical receipt reprint preserves original branch & register and blocks cross-branch cashier access", async () => {
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValue({
      id: "sale-hist-1",
      companyId,
      storeId: canalStoreId,
      invoiceNumber: "INV-2026-0099",
      createdAt: new Date("2026-12-10T10:00:00Z"),
      company: { name: "M. Bilal Collection" },
      store: canalStore,
      registerSession: { registerId: reg01Id, register: reg01 },
      cashier: { name: "Canal Cashier" },
      customer: null,
      items: [],
      payments: [],
      subtotal: 1500,
      discountAmount: 0,
      taxAmount: 0,
      shippingFee: 0,
      totalAmount: 1500,
      paidAmount: 1500,
      dueAmount: 0,
      paymentStatus: "PAID",
    } as any);

    // Super Admin can reprint and gets persisted Canal Road + REG: 01
    const adminReceipt = await posService.getReceiptData("sale-hist-1", companyId, {
      role: UserRole.SUPER_ADMIN,
      userStoreId: azamStoreId,
    });
    expect(adminReceipt?.storeName).toBe("Canal Road");
    expect(adminReceipt?.registerReference).toBe("REG: 01");

    // Azam Market Cashier is blocked from viewing Canal Road's receipt
    await expect(
      posService.getReceiptData("sale-hist-1", companyId, {
        role: UserRole.CASHIER,
        userStoreId: azamStoreId,
      })
    ).rejects.toThrow(/not authorized to view receipts from another store\/branch/i);
  });

  it("10. Prevents assigning a Cash Register belonging to an unrelated branch during User Update", async () => {
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: canalCashierId,
      companyId,
      storeId: canalStoreId,
      name: "Canal Cashier",
      email: "canal@bilal.pk",
      phone: "03001234567",
      isActive: true,
      role: { id: "r-cashier", name: UserRole.CASHIER },
      store: canalStore,
    } as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue(canalStore as any);
    vi.spyOn(prisma.cashRegister, "findFirst").mockResolvedValue(reg02 as any);

    await expect(
      userService.updateCompanyUser(companyId, "admin-1", canalCashierId, {
        storeId: canalStoreId,
        registerId: reg02Id,
      })
    ).rejects.toThrow(/does not belong to the assigned store\/branch/i);
  });
});
