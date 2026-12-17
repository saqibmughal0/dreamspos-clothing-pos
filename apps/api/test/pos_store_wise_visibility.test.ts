import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { PaymentMethod, SalesChannel, UserRole } from "@dreamspos/shared";
import { ProductService } from "../src/modules/products/product.service";
import { ProductController } from "../src/modules/products/product.controller";
import { PosService } from "../src/modules/pos/pos.service";

describe("POS Store-Wise Product Visibility, Barcode Scanning & Stock Isolation (AD1920 / AD1921 / AD1922)", () => {
  const productService = new ProductService();
  const productController = new ProductController();
  const posService = new PosService();

  const companyId = "comp-bilal";
  const canalStoreId = "store-canal";
  const azamStoreId = "store-azam";
  const canalWhId = "wh-canal";
  const azamWhId = "wh-azam";

  function makeFixtures(canalAd1920Qty = 100, azamAd1920Qty = 50) {
    return [
      {
        id: "prod-ad1920",
        companyId,
        name: "Lawn Suit AD1920",
        sku: "AD1920",
        articleCode: "AD1920",
        barcode: "AD1920",
        costPrice: 3000,
        sellingPrice: 4500,
        taxRate: 0,
        taxType: "EXCLUSIVE",
        alertQuantity: 5,
        isActive: true,
        image: null,
        images: null,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        category: { name: "Lawn" },
        brand: { name: "M. Bilal" },
        unit: { shortName: "Pcs" },
        variants: [],
        stockBalances: [
          { warehouseId: canalWhId, quantity: canalAd1920Qty, reservedQuantity: 0 },
          { warehouseId: azamWhId, quantity: azamAd1920Qty, reservedQuantity: 0 },
        ],
      },
      {
        id: "prod-ad1921",
        companyId,
        name: "Kurta AD1921",
        sku: "AD1921",
        articleCode: "AD1921",
        barcode: "AD1921",
        costPrice: 2500,
        sellingPrice: 3800,
        taxRate: 0,
        taxType: "EXCLUSIVE",
        alertQuantity: 5,
        isActive: true,
        image: null,
        images: null,
        createdAt: new Date("2026-12-02T00:00:00Z"),
        category: { name: "Kurta" },
        brand: { name: "M. Bilal" },
        unit: { shortName: "Pcs" },
        variants: [],
        stockBalances: [
          { warehouseId: canalWhId, quantity: 0, reservedQuantity: 0 },
          { warehouseId: azamWhId, quantity: 80, reservedQuantity: 0 },
        ],
      },
      {
        id: "prod-ad1922",
        companyId,
        name: "Shawl AD1922",
        sku: "AD1922",
        articleCode: "AD1922",
        barcode: "AD1922",
        costPrice: 2000,
        sellingPrice: 3200,
        taxRate: 0,
        taxType: "EXCLUSIVE",
        alertQuantity: 5,
        isActive: true,
        image: null,
        images: null,
        createdAt: new Date("2026-12-03T00:00:00Z"),
        category: { name: "Shawl" },
        brand: { name: "M. Bilal" },
        unit: { shortName: "Pcs" },
        variants: [],
        stockBalances: [
          { warehouseId: canalWhId, quantity: 40, reservedQuantity: 0 },
          { warehouseId: azamWhId, quantity: 0, reservedQuantity: 0 },
        ],
      },
    ];
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.store, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where?.id === canalStoreId) return { id: canalStoreId, name: "Canal Point", code: "CP" } as any;
      if (where?.id === azamStoreId) return { id: azamStoreId, name: "Azam Market", code: "AM" } as any;
      return null;
    });
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: canalWhId, name: "Canal Point Store Inventory", code: "STORE-WH-CP", storeId: canalStoreId, isActive: true },
      { id: azamWhId, name: "Azam Market Store Inventory", code: "STORE-WH-AM", storeId: azamStoreId, isActive: true },
    ] as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where?.storeId === canalStoreId) return { id: canalWhId, storeId: canalStoreId, isActive: true } as any;
      if (where?.storeId === azamStoreId) return { id: azamWhId, storeId: azamStoreId, isActive: true } as any;
      return null;
    });
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([]);
  });

  it("1. Canal Point POS shows ONLY AD1920 (100 pcs) and AD1922 (40 pcs); Azam Market POS shows ONLY AD1920 (50 pcs) and AD1921 (80 pcs)", async () => {
    const fixtures = makeFixtures(100, 50);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue(fixtures as any);

    const canalRes = await productService.list(companyId, {
      storeId: canalStoreId,
      inStockOnly: true,
      viewerRole: "CASHIER",
      page: 1,
      limit: 50,
    });
    expect(canalRes.items.map((i) => ({ code: i.articleCode, qty: i.stockQuantity }))).toEqual([
      { code: "AD1920", qty: 100 },
      { code: "AD1922", qty: 40 },
    ]);
    expect(canalRes.meta.total).toBe(2);

    const azamRes = await productService.list(companyId, {
      storeId: azamStoreId,
      inStockOnly: true,
      viewerRole: "CASHIER",
      page: 1,
      limit: 50,
    });
    expect(azamRes.items.map((i) => ({ code: i.articleCode, qty: i.stockQuantity }))).toEqual([
      { code: "AD1920", qty: 50 },
      { code: "AD1921", qty: 80 },
    ]);
    expect(azamRes.meta.total).toBe(2);
  });

  it("2. Barcode scan scopes stock strictly to active store (AD1921 is out of stock at Canal Point, 80 pcs at Azam Market)", async () => {
    const ad1921 = makeFixtures()[1];
    vi.spyOn(prisma.productVariant, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.product, "findFirst").mockResolvedValue(ad1921 as any);

    const canalScan = await productService.findByBarcode(companyId, "AD1921", "CASHIER", canalStoreId);
    expect(canalScan?.stockQuantity).toBe(0);
    expect((canalScan as any)?.inStockAtStore).toBe(false);

    const azamScan = await productService.findByBarcode(companyId, "AD1921", "CASHIER", azamStoreId);
    expect(azamScan?.stockQuantity).toBe(80);
    expect((azamScan as any)?.inStockAtStore).toBe(true);
  });

  it("3. Rejects unauthorized cross-store inventory access (403) on both product list and barcode scan for CASHIER", async () => {
    const nextList = vi.fn();
    await productController.list(
      {
        user: { companyId, role: UserRole.CASHIER, storeId: canalStoreId },
        query: { storeId: azamStoreId, inStockOnly: "true" },
      } as any,
      { status: vi.fn().mockReturnValue({ json: vi.fn() }) } as any,
      nextList
    );
    expect(nextList).toHaveBeenCalledTimes(1);
    expect(nextList.mock.calls[0][0].statusCode).toBe(403);

    const nextScan = vi.fn();
    await productController.findByBarcode(
      {
        user: { companyId, role: UserRole.CASHIER, storeId: canalStoreId },
        params: { code: "AD1921" },
        query: { storeId: azamStoreId },
      } as any,
      { status: vi.fn().mockReturnValue({ json: vi.fn() }) } as any,
      nextScan
    );
    expect(nextScan).toHaveBeenCalledTimes(1);
    expect(nextScan.mock.calls[0][0].statusCode).toBe(403);
  });

  it("4. Selling 5 pcs of AD1920 at Canal Point deducts ONLY Canal Point warehouse (100 -> 95), leaving Azam Market untouched at 50 pcs", async () => {
    const balances: Record<string, number> = {
      [canalWhId]: 100,
      [azamWhId]: 50,
    };

    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sess-canal",
          registerId: "reg-01",
          register: {
            id: "reg-01",
            name: "Canal REG 01",
            terminalId: "REG-01",
            storeId: canalStoreId,
            store: { id: canalStoreId, name: "Canal Point", isActive: true },
          },
        }),
      },
      customer: { findFirst: vi.fn().mockResolvedValue(null) },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: canalWhId, storeId: canalStoreId, isActive: true }),
      },
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: "prod-ad1920",
          name: "Lawn Suit AD1920",
          sellingPrice: 4500,
          costPrice: 3000,
        }),
      },
      stockBalance: {
        updateMany: vi.fn().mockImplementation(async ({ where, data }: any) => {
          const wh = where.warehouseId;
          const dec = Number(data.quantity.decrement);
          if ((balances[wh] || 0) >= dec) {
            balances[wh] -= dec;
            return { count: 1 };
          }
          return { count: 0 };
        }),
      },
      stockMovement: { create: vi.fn().mockResolvedValue({ id: "mv-1" }) },
      setting: { findMany: vi.fn().mockResolvedValue([]) },
      sale: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: "sale-canal-ad1920",
          ...data,
          createdAt: new Date("2026-12-17T10:00:00Z"),
          items: data.items.create.map((i: any) => ({ ...i, product: { name: "Lawn Suit AD1920", articleCode: "AD1920", sku: "AD1920" } })),
          payments: data.payments.create,
          customer: null,
          cashier: { id: "cashier-c1", name: "Canal Cashier", email: "c1@test.local" },
        })),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const saleRes = await posService.checkout(
      companyId,
      "cashier-c1",
      {
        storeId: canalStoreId,
        customerId: null,
        channel: SalesChannel.POS,
        items: [{ productId: "prod-ad1920", quantity: 5, unitPrice: 4500, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [{ method: PaymentMethod.CASH, amount: 22500 }],
      },
      UserRole.CASHIER
    );

    expect(saleRes.totalAmount).toBe(22500);
    expect(balances[canalWhId]).toBe(95);
    expect(balances[azamWhId]).toBe(50);
  });
});
