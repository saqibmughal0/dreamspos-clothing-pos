import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { supplierRouter } from "../src/modules/suppliers/supplier.routes";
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

describe("Suppliers Module Operations — List, Search, Status, Add, View, Edit, Safe Delete & Security", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const supId1 = "51111111-1111-4111-8111-111111111111";
  const supId2 = "52222222-2222-4222-8222-222222222222";
  const missingSupId = "99999999-9999-4999-8999-999999999999";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const managerTokenA = jwt.sign(
    { id: "mgr-a", companyId: companyA, storeId: "store-a", role: UserRole.STORE_MANAGER, email: "mgr@a.local" },
    config.jwt.secret
  );
  const cashierTokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: "store-a", role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );
  const adminTokenB = jwt.sign(
    { id: "admin-b", companyId: companyB, storeId: "store-b", role: UserRole.ADMIN, email: "admin@b.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Empty Suppliers list returns [] with company isolation and Inactive filter returns []", async () => {
    const findSpy = vi.spyOn(prisma.supplier, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.supplier, "count").mockResolvedValue(0);

    const res = await runRouter(supplierRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: companyA }) })
    );

    const resInactive = await runRouter(supplierRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "INACTIVE" },
    });
    expect(resInactive.status).toBe(200);
    expect(resInactive.body.data.items).toEqual([]);
  });

  it("2. Lists suppliers with SU00n code, search across name/email/phone/taxNumber, and limit up to 1000", async () => {
    const findSpy = vi.spyOn(prisma.supplier, "findMany").mockResolvedValue([
      {
        id: supId1,
        companyId: companyA,
        name: "Al-Noor Textiles",
        email: "alnoor@textiles.pk",
        phone: "0300-1234567",
        address: "Lahore",
        taxNumber: "NTN-1001",
        openingBalance: 0,
        currentBalance: 5000,
        createdAt: new Date("2026-11-30T08:00:00Z"),
        purchases: [{ id: "p1", totalAmount: 15000 }],
        _count: { returns: 1, payments: 2 },
      },
    ] as any);
    vi.spyOn(prisma.supplier, "count").mockResolvedValue(1);

    const res = await runRouter(supplierRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Al-Noor", limit: "200" },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      id: supId1,
      code: "SU001",
      name: "Al-Noor Textiles",
      isActive: true,
      country: "Pakistan",
      totalPurchases: 15000,
      totalOrders: 1,
      returnsCount: 1,
      paymentsCount: 2,
    });
    expect(res.body.data.meta.limit).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 200,
        where: expect.objectContaining({
          companyId: companyA,
          OR: expect.arrayContaining([
            expect.objectContaining({ name: { contains: "Al-Noor" } }),
            expect.objectContaining({ taxNumber: { contains: "Al-Noor" } }),
          ]),
        }),
      })
    );
  });

  it("3. GET /:id returns supplier details; rejects invalid ID (400) and cross-company/missing (404)", async () => {
    const resInvalid = await runRouter(supplierRouter, "GET", "/SU001", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalid.status).toBe(400);
    expect(resInvalid.body.message).toMatch(/invalid supplier id/i);

    vi.spyOn(prisma.supplier, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === supId1 && where.companyId === companyA) {
        return {
          id: supId1,
          companyId: companyA,
          name: "Al-Noor Textiles",
          email: "alnoor@textiles.pk",
          phone: "0300-1234567",
          address: "Lahore",
          taxNumber: "NTN-1001",
          openingBalance: 0,
          currentBalance: 5000,
          createdAt: new Date("2026-11-30T08:00:00Z"),
          purchases: [],
          payments: [],
          _count: { returns: 0, payments: 0 },
        } as any;
      }
      return null;
    });

    const resOwned = await runRouter(supplierRouter, "GET", `/${supId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOwned.status).toBe(200);
    expect(resOwned.body.data.name).toBe("Al-Noor Textiles");

    const resCross = await runRouter(supplierRouter, "GET", `/${supId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    const resMissing = await runRouter(supplierRouter, "GET", `/${missingSupId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissing.status).toBe(404);
  });

  it("4. POST / validates name, email, phone, openingBalance; creates supplier with 201", async () => {
    const resBadName = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "A" },
    });
    expect(resBadName.status).toBe(400);

    const resBadEmail = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Valid Supplier", email: "bad-email" },
    });
    expect(resBadEmail.status).toBe(400);

    const resBadPhone = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Valid Supplier", phone: "abc" },
    });
    expect(resBadPhone.status).toBe(400);

    const resBadBal = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Valid Supplier", openingBalance: -100 },
    });
    expect(resBadBal.status).toBe(400);

    const created = {
      id: supId2,
      companyId: companyA,
      name: "Karachi Fabrics",
      email: "sales@karachifabrics.pk",
      phone: "0321-9876543",
      address: "Karachi",
      taxNumber: "NTN-2002",
      openingBalance: 1000,
      currentBalance: 1000,
      createdAt: new Date(),
    };
    vi.spyOn(prisma.supplier, "create").mockResolvedValue(created as any);

    const resOk = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Karachi Fabrics",
        email: "sales@karachifabrics.pk",
        phone: "0321-9876543",
        address: "Karachi",
        taxNumber: "NTN-2002",
        openingBalance: 1000,
      },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.name).toBe("Karachi Fabrics");
  });

  it("5. PUT /:id enforces company isolation (404), validates fields, and preserves balances", async () => {
    const existing = {
      id: supId1,
      companyId: companyA,
      name: "Al-Noor Textiles",
      email: "alnoor@textiles.pk",
      phone: "0300-1234567",
      address: "Lahore",
      taxNumber: "NTN-1001",
      openingBalance: 0,
      currentBalance: 5000,
    };

    vi.spyOn(prisma.supplier, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === supId1 && where.companyId === companyA) return existing as any;
      return null;
    });

    const resCross = await runRouter(supplierRouter, "PUT", `/${supId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hijack" },
    });
    expect(resCross.status).toBe(404);

    const resInvalidId = await runRouter(supplierRouter, "PUT", "/bad-id", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Valid Name" },
    });
    expect(resInvalidId.status).toBe(400);

    const updateSpy = vi.spyOn(prisma.supplier, "update").mockResolvedValue({
      ...existing,
      name: "Al-Noor Mills",
    } as any);

    const resOk = await runRouter(supplierRouter, "PUT", `/${supId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Al-Noor Mills", phone: "0300-7654321" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Al-Noor Mills");
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ currentBalance: expect.anything(), openingBalance: expect.anything() }),
      })
    );
  });

  it("6. DELETE /:id blocks suppliers with linked purchases/returns/payments/balance (409) and deletes unused suppliers (200)", async () => {
    vi.spyOn(prisma.supplier, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === supId1 && where.companyId === companyA) {
        return {
          id: supId1,
          companyId: companyA,
          name: "Linked Supplier",
          currentBalance: 2500,
          _count: { purchases: 2, returns: 1, payments: 1 },
        } as any;
      }
      if (where.id === supId2 && where.companyId === companyA) {
        return {
          id: supId2,
          companyId: companyA,
          name: "Unused Supplier",
          currentBalance: 0,
          _count: { purchases: 0, returns: 0, payments: 0 },
        } as any;
      }
      return null;
    });

    const resBlocked = await runRouter(supplierRouter, "DELETE", `/${supId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(409);
    expect(resBlocked.body.message).toMatch(/2 purchase\(s\)/i);

    const deleteSpy = vi.spyOn(prisma.supplier, "delete").mockResolvedValue({ id: supId2 } as any);
    const resDeleted = await runRouter(supplierRouter, "DELETE", `/${supId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
    expect(resDeleted.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: supId2 } });
  });

  it("7. RBAC: 401 no token; Cashier blocked on POST/PUT/DELETE; Store Manager blocked on DELETE", async () => {
    const resNoAuth = await runRouter(supplierRouter, "GET", "/", {});
    expect(resNoAuth.status).toBe(401);

    const resCashierPost = await runRouter(supplierRouter, "POST", "/", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test Supplier" },
    });
    expect(resCashierPost.status).toBe(403);

    const resCashierPut = await runRouter(supplierRouter, "PUT", `/${supId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test Supplier" },
    });
    expect(resCashierPut.status).toBe(403);

    const resCashierDelete = await runRouter(supplierRouter, "DELETE", `/${supId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);

    const resManagerDelete = await runRouter(supplierRouter, "DELETE", `/${supId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resManagerDelete.status).toBe(403);
  });
});
