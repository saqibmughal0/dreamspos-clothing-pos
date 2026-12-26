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

describe("Expenses Module Operations — List, Filters, Add, View, Edit, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const catId1 = "c1c1c1c1-1111-4111-8111-111111111111";
  const expId1 = "e1e1e1e1-1111-4111-8111-111111111111";
  const expId2 = "e2e2e2e2-2222-4222-8222-222222222222";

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

  it("1. Empty Expenses List returns items: [] and meta.total: 0", async () => {
    vi.spyOn(prisma.expense, "findMany").mockResolvedValue([]);

    const res = await runRouter(financeRouter, "GET", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.meta.total).toBe(0);
  });

  it("2. Filters expenses by categoryId, status (Recorded/Posted), and search", async () => {
    const findManySpy = vi.spyOn(prisma.expense, "findMany").mockResolvedValue([
      {
        id: expId1,
        companyId: companyA,
        categoryId: catId1,
        expenseNumber: "EXP-1001",
        amount: 5000,
        taxAmount: 0,
        paymentMethod: "CASH",
        referenceNumber: "BILL-1",
        date: new Date("2026-11-30T00:00:00Z"),
        notes: "Electricity bill",
        createdAt: new Date("2026-11-30T00:00:00Z"),
        category: { id: catId1, name: "Utilities" },
      },
      {
        id: expId2,
        companyId: companyA,
        categoryId: catId1,
        expenseNumber: "EXP-1002",
        amount: 1200,
        taxAmount: 0,
        paymentMethod: "BANK_TRANSFER",
        referenceNumber: null,
        date: new Date("2026-11-29T00:00:00Z"),
        notes: "Water dispenser",
        createdAt: new Date("2026-11-29T00:00:00Z"),
        category: { id: catId1, name: "Utilities" },
      },
    ] as any);
    vi.spyOn(prisma.journalEntry, "findMany").mockResolvedValue([
      { referenceId: expId2 },
    ] as any);

    const res = await runRouter(financeRouter, "GET", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { categoryId: catId1, status: "Recorded", search: "Electricity" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA, categoryId: catId1 } })
    );
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].expenseNumber).toBe("EXP-1001");
    expect(res.body.data.items[0].status).toBe("Recorded");
  });

  it("3. POST /expenses validates category ownership and positive amount, and creates expense", async () => {
    // Negative amount rejected by schema -> 400
    const resNeg = await runRouter(financeRouter, "POST", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: -50, paymentMethod: "CASH" },
    });
    expect(resNeg.status).toBe(400);

    // Cross-company / missing category -> 404
    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce(null);
    const resNoCat = await runRouter(financeRouter, "POST", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: 500, paymentMethod: "CASH" },
    });
    expect(resNoCat.status).toBe(404);

    // Valid expense -> 201
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => fn(prisma));
    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Utilities",
    } as any);
    vi.spyOn(prisma.expense, "create").mockResolvedValueOnce({
      id: expId1,
      expenseNumber: "EXP-5001",
      amount: 500,
      taxAmount: 0,
      category: { name: "Utilities" },
    } as any);

    const resOk = await runRouter(financeRouter, "POST", "/expenses", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId1, amount: 500, paymentMethod: "CASH", paymentSource: "CASH_ACCOUNT", notes: "Gas bill" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.amount).toBe(500);
  });

  it("4. GET /expenses/:id returns saved expense and 404 for cross-company", async () => {
    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce({
      id: expId1,
      companyId: companyA,
      categoryId: catId1,
      expenseNumber: "EXP-1001",
      amount: 5000,
      taxAmount: 0,
      paymentMethod: "CASH",
      referenceNumber: null,
      date: new Date("2026-11-30T00:00:00Z"),
      notes: "Electricity bill",
      createdAt: new Date("2026-11-30T00:00:00Z"),
      category: { id: catId1, name: "Utilities" },
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);

    const resOk = await runRouter(financeRouter, "GET", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.expenseNumber).toBe("EXP-1001");
    expect(resOk.body.data.isPosted).toBe(false);

    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(financeRouter, "GET", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });

  it("5. PUT /expenses/:id updates unposted expense and blocks posted expense", async () => {
    // Posted expense -> 400
    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce({ id: expId1, companyId: companyA } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce({ id: "je-1" } as any);

    const resPosted = await runRouter(financeRouter, "PUT", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { amount: 9999 },
    });
    expect(resPosted.status).toBe(400);
    expect(resPosted.body.message).toMatch(/posted to a journal entry/i);

    // Unposted expense -> 200
    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce({
      id: expId1,
      companyId: companyA,
      categoryId: catId1,
      amount: 5000,
      taxAmount: 0,
      paymentMethod: "CASH",
      referenceNumber: null,
      date: new Date("2026-11-30T00:00:00Z"),
      notes: "Old note",
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => fn(prisma));
    vi.spyOn(prisma.expense, "update").mockResolvedValueOnce({
      id: expId1,
      amount: 5500,
      taxAmount: 0,
      category: { name: "Utilities" },
    } as any);

    const resOk = await runRouter(financeRouter, "PUT", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { amount: 5500, paymentSource: "CASH_ACCOUNT", notes: "Updated note" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.amount).toBe(5500);
  });

  it("6. DELETE /expenses/:id deletes unposted expense and blocks posted expense", async () => {
    // Posted -> 400
    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce({ id: expId1, companyId: companyA } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce({ id: "je-1" } as any);

    const resPosted = await runRouter(financeRouter, "DELETE", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resPosted.status).toBe(400);
    expect(resPosted.body.message).toMatch(/posted journal entries/i);

    // Unposted -> 200
    vi.spyOn(prisma.expense, "findFirst").mockResolvedValueOnce({
      id: expId1,
      companyId: companyA,
      expenseNumber: "EXP-1001",
    } as any);
    vi.spyOn(prisma.journalEntry, "findFirst").mockResolvedValueOnce(null);
    const deleteSpy = vi.spyOn(prisma.expense, "delete").mockResolvedValueOnce({} as any);

    const resOk = await runRouter(financeRouter, "DELETE", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("7. Enforces 401 Auth and 403 RBAC (Cashier edit/delete & non-Admin delete)", async () => {
    const resUnauth = await runRouter(financeRouter, "GET", "/expenses", {});
    expect(resUnauth.status).toBe(401);

    const resCashierEdit = await runRouter(financeRouter, "PUT", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { amount: 100 },
    });
    expect(resCashierEdit.status).toBe(403);

    const resCashierDelete = await runRouter(financeRouter, "DELETE", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);

    const resMgrDelete = await runRouter(financeRouter, "DELETE", `/expenses/${expId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });
});
