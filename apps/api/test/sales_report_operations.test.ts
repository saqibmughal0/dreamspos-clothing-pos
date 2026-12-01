import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { reportsRouter } from "../src/modules/reports/reports.routes";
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

describe("Reports — Sales Report (Stores, Products, Date Range, Summary Cards & Product Aggregation)", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const storeA = "s1111111-1111-4111-8111-111111111111";
  const prodA = "p1111111-1111-4111-8111-111111111111";
  const prodArchived = "p2222222-2222-4222-8222-222222222222";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: storeA, role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Rejects unauthenticated requests with 401 and invalid date range with 400", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/sales", {});
    expect(resUnauth.status).toBe(401);

    const resBadDate = await runRouter(reportsRouter, "GET", "/sales", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-12-10", endDate: "2026-12-01" },
    });
    expect(resBadDate.status).toBe(400);
  });

  it("2. Aggregates POS & Online sales, split/partial payments without double-counting, and includes archived products", async () => {
    const saleFindSpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      {
        id: "sale-1",
        companyId: companyA,
        storeId: storeA,
        invoiceNumber: "INV-001",
        channel: "POS",
        status: "COMPLETED",
        paymentStatus: "PAID",
        subtotal: 100000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 100000,
        paidAmount: 100000,
        dueAmount: 0,
        createdAt: new Date("2026-11-30T07:33:38Z"),
        customer: null,
        cashier: { name: "Admin" },
        store: { name: "Flagship Retail Store" },
        // Split payments must NOT double-count paidAmount
        payments: [{ method: "CASH" }, { method: "CARD" }],
        items: [
          {
            productId: prodA,
            quantity: 100,
            totalPrice: 100000,
            product: {
              id: prodA,
              name: "Silk Fabrics",
              sku: "TSH-M-BLK-COT-001",
              articleCode: null,
              isActive: true,
              image: null,
              category: { name: "Fabrics" },
              brand: { name: "MR Bilal" },
              variants: [{ stockQty: 20 }, { stockQty: 30 }],
              stockBalances: [],
            },
          },
        ],
      },
      {
        id: "sale-2",
        companyId: companyA,
        storeId: storeA,
        invoiceNumber: "ONL-001",
        channel: "ONLINE",
        status: "COMPLETED",
        paymentStatus: "PARTIAL",
        subtotal: 6000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 6000,
        paidAmount: 1000,
        dueAmount: 5000,
        createdAt: new Date("2026-11-30T06:27:04Z"),
        customer: { name: "Walk-in Customer" },
        cashier: { name: "Online" },
        store: { name: "Flagship Retail Store" },
        payments: [{ method: "ONLINE_BANK" }],
        items: [
          {
            productId: prodArchived,
            quantity: 3,
            totalPrice: 6000,
            product: {
              id: prodArchived,
              name: "Half T-Shirts",
              sku: "KRT-001",
              articleCode: null,
              isActive: false,
              image: null,
              category: { name: "Shirts" },
              brand: null,
              variants: [],
              stockBalances: [{ quantity: 12 }],
            },
          },
        ],
      },
    ] as any);

    vi.spyOn(prisma.store, "findMany").mockResolvedValue([
      { id: storeA, name: "Flagship Retail Store", code: "STR-01", isActive: true },
    ] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: prodA, name: "Silk Fabrics", sku: "TSH-M-BLK-COT-001", articleCode: null, isActive: true },
      { id: prodArchived, name: "Half T-Shirts", sku: "KRT-001", articleCode: null, isActive: false },
    ] as any);

    const res = await runRouter(reportsRouter, "GET", "/sales", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-11-26", endDate: "2026-11-30", storeId: storeA },
    });

    expect(res.status).toBe(200);
    expect(saleFindSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          status: "COMPLETED",
          storeId: storeA,
          createdAt: {
            gte: new Date("2026-11-26T00:00:00.000+05:00"),
            lte: new Date("2026-11-30T23:59:59.999+05:00"),
          },
        }),
      })
    );

    expect(res.body.data.summary).toMatchObject({
      totalSales: 106000,
      totalPaid: 101000,
      totalUnpaid: 5000,
      overdue: 0,
      ordersCount: 2,
    });
    expect(res.body.data.productRows).toHaveLength(2);
    expect(res.body.data.productRows[0]).toMatchObject({
      productName: "Silk Fabrics",
      sku: "TSH-M-BLK-COT-001",
      soldQty: 100,
      soldAmount: 100000,
      instockQty: 50,
    });
    expect(res.body.data.productRows[1]).toMatchObject({
      productName: "Half T-Shirts",
      isActive: false,
      soldQty: 3,
      soldAmount: 6000,
      instockQty: 12,
    });
    expect(res.body.data.filterOptions.stores).toHaveLength(1);
    expect(res.body.data.filterOptions.products).toHaveLength(2);
  });

  it("3. Filters by productId and handles empty report cleanly", async () => {
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      {
        id: "sale-mix",
        companyId: companyA,
        storeId: storeA,
        invoiceNumber: "INV-MIX",
        channel: "POS",
        status: "COMPLETED",
        paymentStatus: "PARTIAL",
        subtotal: 1000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 1000,
        paidAmount: 400,
        dueAmount: 600,
        createdAt: new Date("2026-11-30T10:00:00Z"),
        customer: null,
        cashier: { name: "Admin" },
        store: { name: "Flagship Retail Store" },
        payments: [],
        items: [
          {
            productId: prodA,
            quantity: 2,
            totalPrice: 500,
            product: {
              id: prodA,
              name: "Silk Fabrics",
              sku: "TSH-01",
              isActive: true,
              category: { name: "Fabrics" },
              brand: null,
              variants: [],
              stockBalances: [{ quantity: 10 }],
            },
          },
          {
            productId: prodArchived,
            quantity: 1,
            totalPrice: 500,
            product: {
              id: prodArchived,
              name: "Other",
              sku: "OTH-01",
              isActive: true,
              category: { name: "Other" },
              brand: null,
              variants: [],
              stockBalances: [],
            },
          },
        ],
      },
    ] as any);
    vi.spyOn(prisma.store, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([]);

    const resProd = await runRouter(reportsRouter, "GET", "/sales", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { productId: prodA },
    });
    expect(resProd.status).toBe(200);
    expect(resProd.body.data.productRows).toHaveLength(1);
    expect(resProd.body.data.summary.totalSales).toBe(500);
    expect(resProd.body.data.summary.totalPaid).toBe(200);
    expect(resProd.body.data.summary.totalUnpaid).toBe(300);

    // Empty report
    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([]);
    const resEmpty = await runRouter(reportsRouter, "GET", "/sales", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2020-01-01", endDate: "2020-01-02" },
    });
    expect(resEmpty.status).toBe(200);
    expect(resEmpty.body.data.productRows).toEqual([]);
    expect(resEmpty.body.data.summary.totalSales).toBe(0);
  });

  it("4. GET /reports/best-sellers enforces auth, validates Asia/Karachi dates, filters by storeId, and aggregates products", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/best-sellers", {});
    expect(resUnauth.status).toBe(401);

    const resBadDate = await runRouter(reportsRouter, "GET", "/best-sellers", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-12-05", endDate: "2026-12-01" },
    });
    expect(resBadDate.status).toBe(400);

    const findItemsSpy = vi.spyOn(prisma.saleItem, "findMany").mockResolvedValue([
      {
        productId: prodA,
        quantity: 200,
        totalPrice: 205000,
        product: {
          id: prodA,
          sku: "TSH-M-BLK-COT-001",
          name: "Silk Fabrics",
          category: { name: "Fabrics" },
          brand: { name: "MR Bilal" },
          variants: [{ stockQty: 100 }],
          stockBalances: [],
        },
      },
      {
        productId: prodArchived,
        quantity: 3,
        totalPrice: 6000,
        product: {
          id: prodArchived,
          sku: "KRT-001",
          name: "Half T-Shirts",
          category: { name: "Shirts" },
          brand: null,
          variants: [{ stockQty: 97 }],
          stockBalances: [],
        },
      },
    ] as any);

    const resOk = await runRouter(reportsRouter, "GET", "/best-sellers", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-11-26", endDate: "2026-11-30", storeId: storeA },
    });

    expect(resOk.status).toBe(200);
    expect(findItemsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sale: expect.objectContaining({
            companyId: companyA,
            status: "COMPLETED",
            storeId: storeA,
            createdAt: {
              gte: new Date("2026-11-26T00:00:00.000+05:00"),
              lte: new Date("2026-11-30T23:59:59.999+05:00"),
            },
          }),
        }),
      })
    );
    expect(resOk.body.data.items).toHaveLength(2);
    expect(resOk.body.data.items[0]).toMatchObject({
      sku: "TSH-M-BLK-COT-001",
      productName: "Silk Fabrics",
      soldQty: 200,
      soldAmount: 205000,
      instockQty: 100,
    });
  });

  it("5. GET /reports/purchases enforces auth, validates Asia/Karachi dates, maps store->warehouse, handles partial receipts & returns, and enforces company isolation", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/purchases", {});
    expect(resUnauth.status).toBe(401);

    const resBadDate = await runRouter(reportsRouter, "GET", "/purchases", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-12-05", endDate: "2026-12-01" },
    });
    expect(resBadDate.status).toBe(400);

    const storeSpy = vi.spyOn(prisma.store, "findMany").mockResolvedValue([
      { id: storeA, name: "M.Bilal", code: "12", isActive: true },
      { id: "store-unlinked", name: "Flagship Retail Store", code: "STORE-01", isActive: true },
    ] as any);
    const whSpy = vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: "wh-12", name: "M. Bilal", code: "12" },
    ] as any);
    const prodSpy = vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: prodA, name: "Silk Fabrics", sku: "TSH-M-BLK-COT-001", articleCode: null, isActive: true },
      { id: prodArchived, name: "Half T-Shirts", sku: "KRT-001", articleCode: "ART-1", isActive: false },
    ] as any);

    // Foreign company storeId -> 404
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([] as any);
    const resForeignStore = await runRouter(reportsRouter, "GET", "/purchases", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { storeId: "foreign-store-id" },
    });
    expect(resForeignStore.status).toBe(404);

    // Unlinked store returns 0 rows + clear storeMappingNote
    const resUnlinked = await runRouter(reportsRouter, "GET", "/purchases", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { storeId: "store-unlinked" },
    });
    expect(resUnlinked.status).toBe(200);
    expect(resUnlinked.body.data.productRows).toEqual([]);
    expect(resUnlinked.body.data.filterOptions.storeMappingNote).toContain("Flagship Retail Store");

    // Partial receipt (6 of 10 received @ 100 each = 600) minus 1 active return (100) + 1 cancelled return (ignored)
    const purchaseFindSpy = vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([
      {
        id: "pur-1",
        purchaseNumber: "PO-001",
        totalAmount: 1000,
        paidAmount: 600,
        status: "PARTIALLY_RECEIVED",
        paymentStatus: "PARTIAL",
        createdAt: new Date("2026-11-28T10:00:00.000+05:00"),
        supplier: { name: "Aqib" },
        warehouse: { name: "M. Bilal" },
        items: [
          {
            productId: prodArchived,
            quantity: 10,
            receivedQty: 6,
            unitCost: 100,
            totalCost: 1000,
            product: {
              id: prodArchived,
              name: "Half T-Shirts",
              sku: "KRT-001",
              articleCode: "ART-1",
              image: null,
              isActive: false,
              category: { name: "Shirts" },
              brand: { name: "MR Bilal" },
              stockBalances: [{ warehouseId: "wh-12", quantity: 97 }],
            },
            variant: null,
            returnItems: [
              { quantity: 1, totalAmount: 100, purchaseReturn: { status: "COMPLETED" } },
              { quantity: 2, totalAmount: 200, purchaseReturn: { status: "CANCELLED" } },
            ],
          },
        ],
      },
    ] as any);

    const resOk = await runRouter(reportsRouter, "GET", "/purchases", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-11-26", endDate: "2026-11-30", storeId: storeA },
    });

    expect(resOk.status).toBe(200);
    expect(storeSpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(whSpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(prodSpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(purchaseFindSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          status: { in: ["RECEIVED", "PARTIALLY_RECEIVED"] },
          warehouseId: { in: ["wh-12"] },
          createdAt: {
            gte: new Date("2026-11-26T00:00:00.000+05:00"),
            lte: new Date("2026-11-30T23:59:59.999+05:00"),
          },
        }),
      })
    );

    expect(resOk.body.data.summary).toMatchObject({
      totalPurchaseAmount: 500,
      totalPurchasedQty: 5,
      totalOrderedQty: 10,
      totalReceivedQty: 6,
      totalReturnedQty: 1,
      purchasesCount: 1,
    });
    expect(resOk.body.data.productRows).toHaveLength(1);
    expect(resOk.body.data.productRows[0]).toMatchObject({
      id: prodArchived,
      productName: "Half T-Shirts",
      sku: "KRT-001",
      supplierName: "Aqib",
      purchasedQty: 5,
      purchaseAmount: 500,
      instockQty: 97,
      isActive: false,
    });
  });

  it("6. GET /reports/inventory enforces auth, validates Asia/Karachi dates, filters by category/product/unit, and avoids StockBalance double-counting", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/inventory", {});
    expect(resUnauth.status).toBe(401);

    const resBadDate = await runRouter(reportsRouter, "GET", "/inventory", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-12-10", endDate: "2026-12-01" },
    });
    expect(resBadDate.status).toBe(400);

    const prodFindSpy = vi.spyOn(prisma.product, "findMany")
      .mockResolvedValueOnce([
        {
          id: prodA,
          name: "Silk Fabrics",
          sku: "TSH-M-BLK-COT-001",
          articleCode: "5901234123457",
          isActive: true,
          categoryId: "cat-silk",
          unitId: "unit-mb",
          category: { id: "cat-silk", name: "Silk" },
          unit: { id: "unit-mb", name: "M. Bilal", shortName: "M. Bilal" },
        },
        {
          id: prodArchived,
          name: "Half T-Shirts",
          sku: "KRT-001",
          articleCode: "ART-2026-01",
          isActive: false,
          categoryId: "cat-ex",
          unitId: "unit-sh",
          category: { id: "cat-ex", name: "Example" },
          unit: { id: "unit-sh", name: "SHIRTS", shortName: "shirts" },
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          id: prodA,
          name: "Silk Fabrics",
          sku: "TSH-M-BLK-COT-001",
          articleCode: "5901234123457",
          image: "/uploads/products/silk.jpg",
          isActive: true,
          categoryId: "cat-silk",
          unitId: "unit-mb",
          category: { id: "cat-silk", name: "Silk" },
          brand: null,
          unit: { id: "unit-mb", name: "M. Bilal", shortName: "M. Bilal" },
          variants: [{ stockQty: 99 }],
          stockBalances: [{ quantity: 100 }],
        },
      ] as any);

    const resOk = await runRouter(reportsRouter, "GET", "/inventory", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: {
        startDate: "2026-11-26",
        endDate: "2026-11-30",
        categoryId: "cat-silk",
        unitId: "unit-mb",
      },
    });

    expect(resOk.status).toBe(200);
    expect(prodFindSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(prodFindSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          categoryId: "cat-silk",
          unitId: "unit-mb",
        }),
      })
    );
    expect(resOk.body.data.items).toHaveLength(1);
    expect(resOk.body.data.items[0]).toMatchObject({
      id: prodA,
      productName: "Silk Fabrics",
      sku: "TSH-M-BLK-COT-001",
      category: "Silk",
      unit: "M. Bilal",
      instockQty: 100,
    });
    expect(resOk.body.data.filterOptions.categories).toHaveLength(2);
    expect(resOk.body.data.filterOptions.units).toHaveLength(2);
    expect(resOk.body.data.filterOptions.products).toHaveLength(2);
    expect(resOk.body.data.filterOptions.dateSemanticsNote).toContain("Current Stock");
  });

  it("7. GET /reports/expenses enforces auth, validates Asia/Karachi dates, filters by category/paymentMethod/status, and totals amount+taxAmount", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/expenses", {});
    expect(resUnauth.status).toBe(401);

    const resBadDate = await runRouter(reportsRouter, "GET", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { startDate: "2026-12-10", endDate: "2026-12-01" },
    });
    expect(resBadDate.status).toBe(400);

    vi.spyOn(prisma.expenseCategory, "findMany").mockResolvedValue([
      { id: "ec-1", name: "Fabrics", code: "12" },
    ] as any);
    vi.spyOn(prisma.expense, "findMany")
      .mockResolvedValueOnce([{ paymentMethod: "CASH" }] as any)
      .mockResolvedValueOnce([
        {
          id: "exp-1",
          expenseNumber: "EXP-919014",
          categoryId: "ec-1",
          amount: 1000,
          taxAmount: 10,
          paymentMethod: "CASH",
          referenceNumber: "12",
          date: new Date("2026-11-30T00:00:00.000Z"),
          notes: null,
          category: { name: "Fabrics" },
        },
      ] as any);
    vi.spyOn(prisma.expense, "count").mockResolvedValue(1);
    vi.spyOn(prisma.expense, "aggregate").mockResolvedValue({
      _sum: { amount: 1000, taxAmount: 10 },
    } as any);

    const resOk = await runRouter(reportsRouter, "GET", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: {
        startDate: "2026-11-30",
        endDate: "2026-11-30",
        categoryId: "ec-1",
        paymentMethod: "CASH",
        status: "Recorded",
      },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.summary).toMatchObject({
      totalExpenses: 1010,
      baseAmount: 1000,
      taxAmount: 10,
      expenseCount: 1,
    });
    expect(resOk.body.data.items).toHaveLength(1);
    expect(resOk.body.data.items[0]).toMatchObject({
      expenseNumber: "EXP-919014",
      categoryName: "Fabrics",
      totalAmount: 1010,
      paymentMethod: "CASH",
      status: "Recorded",
    });

    // Unsupported status returns 0 rows cleanly
    vi.spyOn(prisma.expense, "findMany").mockResolvedValueOnce([{ paymentMethod: "CASH" }] as any);
    const resPending = await runRouter(reportsRouter, "GET", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "Pending" },
    });
    expect(resPending.status).toBe(200);
    expect(resPending.body.data.items).toEqual([]);
    expect(resPending.body.data.summary.totalExpenses).toBe(0);
  });

  it("8. GET /reports/annual enforces auth, validates year & store ownership, aggregates 12 Asia/Karachi months, and discloses store attribution limits", async () => {
    const resUnauth = await runRouter(reportsRouter, "GET", "/annual", {});
    expect(resUnauth.status).toBe(401);

    const resBadYear = await runRouter(reportsRouter, "GET", "/annual", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { year: "1995" },
    });
    expect(resBadYear.status).toBe(400);

    vi.spyOn(prisma.store, "findMany").mockResolvedValue([
      { id: storeA, name: "Flagship Retail Store", code: "STORE-01", isActive: true },
    ] as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: "wh-1", name: "Main Stockroom / Warehouse", code: "WH-01" },
    ] as any);

    const resForeignStore = await runRouter(reportsRouter, "GET", "/annual", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { year: "2026", storeId: "foreign-store-id" },
    });
    expect(resForeignStore.status).toBe(404);

    vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      { totalAmount: 211533, createdAt: new Date("2026-11-30T07:33:38.140Z") },
    ] as any);
    vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([
      { refundAmount: 100000, createdAt: new Date("2026-11-30T07:30:39.470Z") },
    ] as any);
    vi.spyOn(prisma.purchase, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.purchaseReturn, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([
      { amount: 1000, taxAmount: 10, date: new Date("2026-11-30T00:00:00.000Z") },
    ] as any);
    vi.spyOn(prisma.income, "findMany").mockResolvedValue([
      { amount: 1200, date: new Date("2026-11-30T16:19:15.946Z") },
    ] as any);

    const resAll = await runRouter(reportsRouter, "GET", "/annual", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { year: "2026" },
    });
    expect(resAll.status).toBe(200);
    expect(resAll.body.data.year).toBe(2026);
    expect(resAll.body.data.months).toHaveLength(12);
    expect(resAll.body.data.months[10]).toMatchObject({
      month: "November",
      sales: 111533,
      purchases: 0,
      expenses: 1010,
      otherIncome: 1200,
      indicativeBalance: 111723,
    });
    expect(resAll.body.data.totals).toMatchObject({
      sales: 111533,
      purchases: 0,
      expenses: 1010,
      otherIncome: 1200,
      indicativeBalance: 111723,
    });

    // Single store view excludes company-wide expenses/income and discloses attribution note
    const resStore = await runRouter(reportsRouter, "GET", "/annual", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { year: "2026", storeId: storeA },
    });
    expect(resStore.status).toBe(200);
    expect(resStore.body.data.totals).toMatchObject({
      sales: 111533,
      purchases: 0,
      expenses: 0,
      otherIncome: 0,
      indicativeBalance: 111533,
    });
    expect(resStore.body.data.storeAttributionNote).toContain("company level");
  });
});
