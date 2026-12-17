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

describe("Quotation List Operations — API, Search, Company Isolation & Convert/Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const companyB = "bbbb2222-2222-4222-8222-222222222222";
  const qtId1 = "11111111-1111-4111-8111-111111111111";
  const qtId2 = "22222222-2222-4222-8222-222222222222";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );

  const adminTokenB = jwt.sign(
    { id: "admin-b", companyId: companyB, storeId: "store-b", role: UserRole.ADMIN, email: "admin@b.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Loads real company-scoped quotations from GET /api/sales/quotations", async () => {
    const findManySpy = vi.spyOn(prisma.quotation, "findMany").mockResolvedValue([
      {
        id: qtId1,
        companyId: companyA,
        quotationNumber: "QT-896137",
        customerId: null,
        subtotal: 100000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 100000,
        status: "PENDING",
        validUntil: null,
        convertedSaleId: null,
        notes: null,
        createdAt: new Date("2026-11-30T10:00:00Z"),
        items: [{ id: "qi-1", productId: "prod-1", variantId: null, quantity: 10, unitPrice: 10000, totalPrice: 100000 }],
      },
    ] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([{ id: "prod-1", name: "Silk Fabrics", sku: "SF-01" }] as any);

    const res = await runRouter(saleRouter, "GET", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      quotationNumber: "QT-896137",
      productName: "Silk Fabrics",
      customerName: "Walk-in Customer",
      totalAmount: 100000,
      status: "PENDING",
    });
  });

  it("2. Handles empty quotation list cleanly", async () => {
    vi.spyOn(prisma.quotation, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);

    const res = await runRouter(saleRouter, "GET", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
  });

  it("3. Supports search-filtered quotation query for exports and search", async () => {
    vi.spyOn(prisma.quotation, "findMany").mockResolvedValue([
      {
        id: qtId1,
        companyId: companyA,
        quotationNumber: "QT-896137",
        customerId: null,
        subtotal: 100000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 100000,
        status: "PENDING",
        validUntil: null,
        convertedSaleId: null,
        notes: null,
        createdAt: new Date("2026-11-30T10:00:00Z"),
        items: [{ id: "qi-1", productId: "prod-1", variantId: null, quantity: 10, unitPrice: 10000, totalPrice: 100000 }],
      },
      {
        id: qtId2,
        companyId: companyA,
        quotationNumber: "QT-111222",
        customerId: "cust-1",
        subtotal: 5000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 5000,
        status: "CONVERTED",
        validUntil: null,
        convertedSaleId: "sale-1",
        notes: null,
        createdAt: new Date("2026-11-29T10:00:00Z"),
        items: [{ id: "qi-2", productId: "prod-2", variantId: null, quantity: 5, unitPrice: 1000, totalPrice: 5000 }],
      },
    ] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([{ id: "cust-1", name: "Bilal Traders" }] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: "prod-1", name: "Silk Fabrics", sku: "SF-01" },
      { id: "prod-2", name: "Cotton Roll", sku: "CR-02" },
    ] as any);

    const res = await runRouter(saleRouter, "GET", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Silk" },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].quotationNumber).toBe("QT-896137");
  });

  it("4. Rejects unauthenticated requests with 401", async () => {
    const res = await runRouter(saleRouter, "GET", "/quotations");
    expect(res.status).toBe(401);
  });

  it("5. Enforces company isolation on GET and DELETE /quotations/:id", async () => {
    const findManySpy = vi.spyOn(prisma.quotation, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);

    await runRouter(saleRouter, "GET", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(findManySpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyB } }));

    const findFirstSpy = vi.spyOn(prisma.quotation, "findFirst").mockResolvedValue(null);
    const delRes = await runRouter(saleRouter, "DELETE", `/quotations/${qtId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(findFirstSpy).toHaveBeenCalledWith({ where: { id: qtId1, companyId: companyB } });
    expect(delRes.status).toBe(404);
  });

  it("6. Add Quotation creates a PENDING quotation with calculated totals", async () => {
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([{ id: "prod-1", name: "Silk Fabrics", costPrice: 100, variants: [] }] as any);
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValue(null);
    const createSpy = vi.spyOn(prisma.quotation, "create").mockResolvedValue({
      id: qtId1,
      quotationNumber: "QT-20261205-0001",
      subtotal: 2000,
      totalAmount: 2000,
      status: "PENDING",
      items: [],
    } as any);

    const res = await runRouter(saleRouter, "POST", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        customerId: null,
        items: [{ productId: "prod-1", quantity: 4, unitPrice: 500 }],
      },
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: companyA,
          subtotal: 2000,
          totalAmount: 2000,
          status: "PENDING",
        }),
      })
    );
  });

  it("7. Convert to Sale prevents duplicate conversion and failed conversion does not create sale", async () => {
    const saleCreateMock = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx: any = {
        quotation: {
          findFirst: vi.fn().mockResolvedValue({
            id: qtId1,
            companyId: companyA,
            status: "CONVERTED",
            convertedSaleId: "sale-existing",
            items: [],
          }),
        },
        sale: { create: saleCreateMock },
      };
      return cb(tx);
    });

    const res = await runRouter(saleRouter, "POST", `/quotations/${qtId1}/convert-to-sale`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(500);
    expect(res.body.message).toContain("already converted");
    expect(saleCreateMock).not.toHaveBeenCalled();
  });

  it("8. Creates a multi-article quotation (4 articles), recalculates totals on backend without double-discounting, and never touches stock or sales", async () => {
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: "p-1", name: "Article 1", costPrice: 100, variants: [] },
      { id: "p-2", name: "Article 2", costPrice: 100, variants: [] },
      { id: "p-3", name: "Article 3", costPrice: 100, variants: [] },
      { id: "p-4", name: "Article 4", costPrice: 100, variants: [] },
    ] as any);
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValue({ id: "cust-sw" } as any);
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValue(null);
    const saleCreateSpy = vi.spyOn(prisma.sale, "create");
    const createSpy = vi.spyOn(prisma.quotation, "create").mockImplementation(async (args: any) => ({
      id: qtId1,
      ...args.data,
      items: args.data.items.create,
    }));

    const res = await runRouter(saleRouter, "POST", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        customerId: "cust-sw",
        discountAmount: 1000,
        taxAmount: 500,
        validUntil: "2026-12-20",
        notes: "Wholesale bulk quote",
        // Spoofed totalAmount should be ignored by backend
        totalAmount: 1,
        items: [
          { productId: "p-1", quantity: 5, unitPrice: 2500, discountAmount: 500 }, // net 12000
          { productId: "p-2", quantity: 3, unitPrice: 3000, discountAmount: 0 }, // net 9000
          { productId: "p-3", quantity: 10, unitPrice: 1800, discountAmount: 0 }, // net 18000
          { productId: "p-4", quantity: 2, unitPrice: 4000, discountAmount: 0 }, // net 8000
        ],
      },
    });

    expect(res.status).toBe(201);
    expect(saleCreateSpy).not.toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledTimes(1);
    const createdData = createSpy.mock.calls[0][0].data as any;
    expect(createdData.quotationNumber).toMatch(/^QT-\d{8}-0001$/);
    expect(createdData.subtotal).toBe(47000); // 47500 gross - 500 item disc
    expect(createdData.discountAmount).toBe(1000);
    expect(createdData.taxAmount).toBe(500);
    expect(createdData.totalAmount).toBe(46500); // 47000 - 1000 + 500
    expect(createdData.items.create).toHaveLength(4);
  });

  it("9. Retries quotation number generation safely on P2002 concurrent collision", async () => {
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([{ id: "p-1", name: "Article 1", costPrice: 100, variants: [] }] as any);
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValue(null);

    let attempts = 0;
    const createSpy = vi.spyOn(prisma.quotation, "create").mockImplementation(async (args: any) => {
      attempts++;
      if (attempts === 1) {
        const err: any = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      }
      return { id: qtId1, ...args.data, items: args.data.items.create };
    });

    const res = await runRouter(saleRouter, "POST", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        items: [{ productId: "p-1", quantity: 2, unitPrice: 1500 }],
      },
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(res.body.data.quotationNumber).toMatch(/^QT-\d{8}-0002$/);
  });

  it("10. Edits a pending quotation atomically, preserves original quotationNumber, and blocks editing CONVERTED quotations", async () => {
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValueOnce({
      id: qtId1,
      companyId: companyA,
      quotationNumber: "QT-20261205-0001",
      status: "PENDING",
      convertedSaleId: null,
      items: [],
    } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([{ id: "p-1", name: "Article 1", costPrice: 100, variants: [] }, { id: "p-2", name: "Article 2", costPrice: 100, variants: [] }] as any);

    const deleteManyMock = vi.fn().mockResolvedValue({ count: 1 });
    const updateMock = vi.fn().mockImplementation(async (args: any) => ({
      id: qtId1,
      quotationNumber: "QT-20261205-0001",
      ...args.data,
      items: args.data.items.create,
    }));
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        quotationItem: { deleteMany: deleteManyMock },
        quotation: { update: updateMock },
      })
    );

    const editRes = await runRouter(saleRouter, "PUT", `/quotations/${qtId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        customerId: null,
        discountAmount: 200,
        taxAmount: 0,
        notes: "Updated multi-article quote",
        items: [
          { productId: "p-1", quantity: 2, unitPrice: 2500 },
          { productId: "p-2", quantity: 1, unitPrice: 3000 },
        ],
      },
    });

    expect(editRes.status).toBe(200);
    expect(deleteManyMock).toHaveBeenCalledWith({ where: { quotationId: qtId1 } });
    expect(editRes.body.data.quotationNumber).toBe("QT-20261205-0001");
    expect(editRes.body.data.subtotal).toBe(8000);
    expect(editRes.body.data.totalAmount).toBe(7800);

    // Block editing CONVERTED quotation
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValueOnce({
      id: qtId2,
      companyId: companyA,
      quotationNumber: "QT-111222",
      status: "CONVERTED",
      convertedSaleId: "sale-1",
      items: [],
    } as any);

    const blockedRes = await runRouter(saleRouter, "PUT", `/quotations/${qtId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        items: [{ productId: "p-1", quantity: 1, unitPrice: 1000 }],
      },
    });

    expect(blockedRes.status).toBe(400);
    expect(blockedRes.body.message).toContain("Converted quotations cannot be edited");
  });

  it("11. Enforces company product/customer ownership, validation errors, and RBAC on DELETE", async () => {
    // Reject cross-company product
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([] as any);
    const badProdRes = await runRouter(saleRouter, "POST", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        items: [{ productId: "foreign-prod", quantity: 1, unitPrice: 1000 }],
      },
    });
    expect(badProdRes.status).toBe(400);
    expect(badProdRes.body.message).toContain("not found in your company catalog");

    // Reject empty items
    const emptyRes = await runRouter(saleRouter, "POST", "/quotations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { items: [] },
    });
    expect(emptyRes.status).toBe(400);

    // Cashier cannot delete quotation (RBAC 403)
    const cashierTokenA = jwt.sign(
      { id: "cashier-a", companyId: companyA, storeId: "store-a", role: UserRole.CASHIER, email: "cashier@a.local" },
      config.jwt.secret
    );
    const cashierDelRes = await runRouter(saleRouter, "DELETE", `/quotations/${qtId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(cashierDelRes.status).toBe(403);

    // Block deleting CONVERTED quotation even for Admin
    vi.spyOn(prisma.quotation, "findFirst").mockResolvedValueOnce({
      id: qtId2,
      companyId: companyA,
      status: "CONVERTED",
      convertedSaleId: "sale-1",
    } as any);
    const convertedDelRes = await runRouter(saleRouter, "DELETE", `/quotations/${qtId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(convertedDelRes.status).toBe(400);
    expect(convertedDelRes.body.message).toContain("Converted quotations cannot be deleted");
  });
});
