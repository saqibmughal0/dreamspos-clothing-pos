import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { financeRouter } from "../src/modules/finance/finance.routes";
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

describe("Income Module Operations — List, Search, View, Edit, Add, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const catId1 = "c1c1c1c1-1111-4111-8111-111111111111";
  const incId1 = "i1i1i1i1-1111-4111-8111-111111111111";
  const incId2 = "i2i2i2i2-2222-4222-8222-222222222222";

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

  it("1. Loads real company-scoped Income records and supports search", async () => {
    const findManySpy = vi.spyOn(prisma.income, "findMany").mockResolvedValue([
      {
        id: incId1,
        companyId: companyA,
        categoryId: catId1,
        incomeNumber: "INC-555946",
        amount: 1200,
        paymentMethod: "CASH",
        referenceNumber: null,
        date: new Date("2026-11-30T00:00:00Z"),
        notes: "nice",
        createdAt: new Date("2026-11-30T00:00:00Z"),
        category: { id: catId1, name: "Sales" },
      },
      {
        id: incId2,
        companyId: companyA,
        categoryId: catId1,
        incomeNumber: "INC-999000",
        amount: 500,
        paymentMethod: "BANK_TRANSFER",
        referenceNumber: "REF-99",
        date: new Date("2026-11-29T00:00:00Z"),
        notes: "Scrap sale",
        createdAt: new Date("2026-11-29T00:00:00Z"),
        category: { id: catId1, name: "Other" },
      },
    ] as any);
    vi.spyOn(prisma.journalEntry, "findMany").mockResolvedValue([]);

    const res = await runRouter(financeRouter, "GET", "/incomes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "INC-555946" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].incomeNumber).toBe("INC-555946");
    expect(res.body.data.items[0].amount).toBe(1200);
  });

  it("2. Empty Income list returns items: []", async () => {
    vi.spyOn(prisma.income, "findMany").mockResolvedValue([]);

    const res = await runRouter(financeRouter, "GET", "/incomes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
  });

  it("3. GET /incomes/:id returns real record and 404 for cross-company", async () => {
    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce({
      id: incId1,
      companyId: companyA,
      categoryId: catId1,
      incomeNumber: "INC-555946",
      amount: 1200,
      paymentMethod: "CASH",
      referenceNumber: null,
      date: new Date("2026-11-30T00:00:00Z"),
      notes: "nice",
      createdAt: new Date("2026-11-30T00:00:00Z"),
      category: { id: catId1, name: "Sales" },
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);

    const resOk = await runRouter(financeRouter, "GET", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.incomeNumber).toBe("INC-555946");

    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(financeRouter, "GET", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });

  it("4. POST /incomes validates positive amount and category ownership", async () => {
    const resNeg = await runRouter(financeRouter, "POST", "/incomes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: -10 },
    });
    expect(resNeg.status).toBe(400);

    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce(null);
    const resNoCat = await runRouter(financeRouter, "POST", "/incomes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: 500 },
    });
    expect(resNoCat.status).toBe(404);

    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Sales",
    } as any);
    vi.spyOn(prisma.income, "create").mockResolvedValueOnce({
      id: incId2,
      incomeNumber: "INC-1002",
      amount: 500,
      category: { name: "Sales" },
    } as any);

    const resOk = await runRouter(financeRouter, "POST", "/incomes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: 500, paymentMethod: "CASH", notes: "Extra" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.amount).toBe(500);
  });

  it("5. PUT /incomes/:id updates unposted income and blocks posted income", async () => {
    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce({ id: incId1, companyId: companyA } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce({ id: "je-1" } as any);

    const resPosted = await runRouter(financeRouter, "PUT", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { amount: 2000 },
    });
    expect(resPosted.status).toBe(400);
    expect(resPosted.body.message).toMatch(/posted to a journal entry/i);

    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce({
      id: incId1,
      companyId: companyA,
      categoryId: catId1,
      amount: 1200,
      paymentMethod: "CASH",
      referenceNumber: null,
      date: new Date("2026-11-30T00:00:00Z"),
      notes: "nice",
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.income, "update").mockResolvedValueOnce({
      id: incId1,
      incomeNumber: "INC-555946",
      amount: 1500,
      category: { name: "Sales" },
    } as any);

    const resOk = await runRouter(financeRouter, "PUT", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { amount: 1500, notes: "Updated" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.amount).toBe(1500);
  });

  it("6. DELETE /incomes/:id deletes unposted income and blocks posted income", async () => {
    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce({ id: incId1, companyId: companyA } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce({ id: "je-1" } as any);

    const resPosted = await runRouter(financeRouter, "DELETE", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resPosted.status).toBe(400);

    vi.spyOn(prisma.income, "findFirst").mockResolvedValueOnce({
      id: incId1,
      companyId: companyA,
      incomeNumber: "INC-1002",
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);
    const deleteSpy = vi.spyOn(prisma.income, "delete").mockResolvedValueOnce({} as any);

    const resOk = await runRouter(financeRouter, "DELETE", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("7. Enforces 401 Auth and 403 RBAC (Cashier & non-Admin delete)", async () => {
    const resUnauth = await runRouter(financeRouter, "GET", "/incomes", {});
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(financeRouter, "POST", "/incomes", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { categoryId: catId1, amount: 100 },
    });
    expect(resCashier.status).toBe(403);

    const resMgrDelete = await runRouter(financeRouter, "DELETE", `/incomes/${incId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });
});
