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

describe("Invoices Module Operations — List Filters, Details Security & Safe Void", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const saleId = "33333333-3333-4333-8333-333333333333";

  const adminToken = jwt.sign(
    { id: "admin-1", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Supports customerId=WALK_IN (customerId: null) filter on GET /api/sales for Invoices", async () => {
    const findManySpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
      {
        id: saleId,
        invoiceNumber: "INV-20261126-0001",
        channel: "POS",
        totalAmount: 2001,
        paidAmount: 2001,
        dueAmount: 0,
        status: "COMPLETED",
        paymentStatus: "PAID",
        customerId: null,
        customer: null,
        cashier: { id: "u-1", name: "Saqib Mughal", email: "saqib@bilal.pk", avatar: null },
        items: [],
        payments: [],
        returns: [],
        createdAt: new Date("2026-11-26T10:00:00Z"),
      },
    ] as any);

    vi.spyOn(prisma.sale, "count").mockResolvedValue(1);
    const res = await runRouter(saleRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      query: { customerId: "WALK_IN", paymentStatus: "PAID", search: "INV-20261126" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          customerId: null,
          paymentStatus: "PAID",
          OR: expect.any(Array),
        }),
      })
    );
    expect(res.body.data[0].invoiceNumber).toBe("INV-20261126-0001");
  });

  it("2. Strips sensitive cashier fields (uses safe select) and enforces company scoping on GET /api/sales/:id", async () => {
    const findFirstSpy = vi.spyOn(prisma.sale, "findFirst").mockResolvedValue({
      id: saleId,
      invoiceNumber: "ONL-20261130-4658-62",
      channel: "ONLINE",
      totalAmount: 105000,
      paidAmount: 1000,
      dueAmount: 104000,
      status: "COMPLETED",
      paymentStatus: "PARTIAL",
      cashier: { id: "u-1", name: "Saqib Mughal", email: "saqib@bilal.pk", avatar: null },
      customer: null,
      items: [],
      payments: [{ id: "p-1", method: "CASH", amount: 1000 }],
      returns: [],
    } as any);

    const res = await runRouter(saleRouter, "GET", `/${saleId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(findFirstSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: saleId, companyId: companyA },
        include: expect.objectContaining({
          cashier: {
            select: { id: true, name: true, email: true, avatar: true },
          },
        }),
      })
    );
    expect(res.body.data.cashier).not.toHaveProperty("passwordHash");
    expect(res.body.data.totalAmount).toBe(105000);
    expect(res.body.data.paidAmount + res.body.data.dueAmount).toBe(105000);
  });

  it("3. Rejects cross-company GET /api/sales/:id with 404", async () => {
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValue(null);

    const res = await runRouter(saleRouter, "GET", `/${saleId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(404);
  });
});
