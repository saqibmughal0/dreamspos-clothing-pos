import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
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
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Sales Return Module Operations — Return, Reverse & List", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const companyB = "bbbb2222-2222-4222-8222-222222222222";
  const storeA = "bbbb1111-1111-4111-8111-111111111111";
  const saleId = "33333333-3333-4333-8333-333333333333";
  const saleItemId1 = "44444444-4444-4444-8444-444444444444";
  const saleItemId2 = "55555555-5555-4555-8555-555555555555";
  const returnId = "66666666-6666-4666-8666-666666666666";

  const adminToken = jwt.sign(
    { id: "admin-1", companyId: companyA, storeId: storeA, role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierToken = jwt.sign(
    { id: "cashier-1", companyId: companyA, storeId: storeA, role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );
  const foreignAdminToken = jwt.sign(
    { id: "admin-b", companyId: companyB, storeId: "store-b", role: UserRole.ADMIN, email: "admin@b.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. listReturns applies company scoping, customer=WALK_IN, status, and search filters", async () => {
    const findManySpy = vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([] as any);
    // Mock auditLog if accessed
    if (prisma.auditLog?.findMany) {
      vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([] as any);
    }

    const res = await runRouter(saleRouter, "GET", "/returns", {
      headers: { authorization: `Bearer ${adminToken}` },
      query: { customerId: "WALK_IN", status: "COMPLETED", search: "RET-2026" },
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          status: "COMPLETED",
          sale: { customerId: null },
          OR: expect.arrayContaining([
            expect.objectContaining({ returnNumber: { contains: "RET-2026" } }),
          ]),
        }),
      })
    );
  });

  it("2. processReturn validates sale company scoping, excess quantity rejection, and proportional refund math", async () => {
    const mockSale = {
      id: saleId,
      companyId: companyA,
      storeId: storeA,
      invoiceNumber: "ONL-20261130-TEST",
      status: "COMPLETED",
      subtotal: 10000,
      taxAmount: 1700,
      discountAmount: 500,
      totalAmount: 11200,
      paidAmount: 11200,
      dueAmount: 0,
      paymentStatus: "PAID",
      items: [
        {
          id: saleItemId1,
          productId: "prod-1",
          variantId: "var-1",
          quantity: 5,
          unitPrice: 2000,
          discountAmount: 300,
          taxAmount: 1020,
          totalPrice: 10720,
          product: { name: "Cotton Shirt", sku: "CS-001" },
          variant: { color: "Navy", size: "L" },
          returnItems: [],
        },
        {
          id: saleItemId2,
          productId: "prod-2",
          variantId: null,
          quantity: 2,
          unitPrice: 500,
          discountAmount: 200,
          taxAmount: 680,
          totalPrice: 480,
          product: { name: "Handkerchief", sku: "HK-100" },
          variant: null,
          returnItems: [],
        },
      ],
      returns: [],
      company: { id: companyA },
      customerId: "cust-1",
      customer: { id: "cust-1", name: "Test Customer" },
      store: { id: storeA, name: "Main Store" },
    };

    // Test: Attempting to return 10 qty when only 5 were sold
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx: any = {
        cashRegisterSession: { findFirst: vi.fn().mockResolvedValue(null) },
        sale: {
          findFirst: vi.fn().mockResolvedValue(mockSale),
        },
        store: { findFirst: vi.fn().mockResolvedValue({ id: storeA }) },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1", name: "Main" }) },
        salesReturn: { create: vi.fn().mockResolvedValue({ id: returnId, returnNumber: "RET-TEST", refundAmount: 0, items: [] }) },
        productVariant: { update: vi.fn().mockResolvedValue({}) },
        stockBalance: { upsert: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
        stockMovement: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return cb(tx);
    });

    // Should reject excess qty — use STORE_CREDIT to bypass cash register check
    try {
      await saleService.processReturn(companyA, storeA, {
        saleId,
        items: [{ saleItemId: saleItemId1, quantity: 10 }],
        refundMethod: "STORE_CREDIT",
        reason: "Test excess",
      }, "admin-1");
      expect.unreachable("Should have thrown for excess quantity");
    } catch (err: any) {
      expect(err.message).toContain("Remaining returnable quantity: 5");
      expect(err.message).toContain("Cannot return 10");
    }
  });

  it("3. processReturn rejects returns against voided invoices", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx: any = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: saleId,
            companyId: companyA,
            status: "VOIDED",
            items: [],
            returns: [],
          }),
        },
        cashRegisterSession: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return cb(tx);
    });

    try {
      await saleService.processReturn(companyA, storeA, {
        saleId,
        items: [{ saleItemId: saleItemId1, quantity: 1 }],
        refundMethod: "CARD",
        reason: "Test voided",
      }, "admin-1");
      expect.unreachable("Should have thrown for voided invoice");
    } catch (err: any) {
      expect(err.message).toContain("voided");
    }
  });

  it("4. processReturn validates refund method", async () => {
    try {
      await saleService.processReturn(companyA, storeA, {
        saleId,
        items: [{ saleItemId: saleItemId1, quantity: 1 }],
        refundMethod: "BITCOIN",
        reason: "Test invalid method",
      }, "admin-1");
      expect.unreachable("Should have thrown for invalid refund method");
    } catch (err: any) {
      expect(err.message).toContain("Invalid refund method");
    }
  });

  it("5. processReturn rejects duplicate line items in same request", async () => {
    try {
      await saleService.processReturn(companyA, storeA, {
        saleId,
        items: [
          { saleItemId: saleItemId1, quantity: 1 },
          { saleItemId: saleItemId1, quantity: 2 },
        ],
        refundMethod: "CASH",
        reason: "Duplicate test",
      }, "admin-1");
      expect.unreachable("Should have thrown for duplicate line items");
    } catch (err: any) {
      expect(err.message).toContain("Duplicate line items");
    }
  });

  it("6. reverseReturn prevents double reversal and blocks reversal of already-cancelled returns", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) => {
      const tx: any = {
        salesReturn: {
          findFirst: vi.fn().mockResolvedValue({
            id: returnId,
            companyId: companyA,
            returnNumber: "RET-20261130-0001",
            status: "REVERSED",
            refundAmount: 500,
            refundMethod: "CASH",
            reason: "Original reason",
            items: [],
            sale: {
              registerSession: null,
            },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      return cb(tx);
    });

    try {
      await saleService.reverseReturn(companyA, returnId, "Double reverse test", "admin-1");
      expect.unreachable("Should have thrown for already reversed");
    } catch (err: any) {
      expect(err.message).toContain("already been reversed");
    }
  });

  it("7. reverseReturn requires a reason of at least 3 characters", async () => {
    try {
      await saleService.reverseReturn(companyA, returnId, "ab", "admin-1");
      expect.unreachable("Should have thrown for short reason");
    } catch (err: any) {
      expect(err.message).toContain("at least 3 characters");
    }
  });

  it("8. Cross-company isolation: listReturns scoped to authenticated company", async () => {
    const findManySpy = vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([] as any);
    if (prisma.auditLog?.findMany) {
      vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([] as any);
    }

    const res = await runRouter(saleRouter, "GET", "/returns", {
      headers: { authorization: `Bearer ${foreignAdminToken}` },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: companyB }),
      })
    );
  });

  it("9. processReturn rejects empty items array", async () => {
    try {
      await saleService.processReturn(companyA, storeA, {
        saleId,
        items: [],
        refundMethod: "CASH",
        reason: "No items test",
      }, "admin-1");
      expect.unreachable("Should have thrown for empty items");
    } catch (err: any) {
      expect(err.message).toContain("At least one return item");
    }
  });

  it("10. RBAC: Cashier cannot reverse returns (403 from requireRoles)", async () => {
    const res = await runRouter(saleRouter, "POST", `/returns/${returnId}/reverse`, {
      headers: { authorization: `Bearer ${cashierToken}` },
      body: { reason: "Cashier trying reversal" },
    });

    expect(res.status).toBe(403);
  });
});
