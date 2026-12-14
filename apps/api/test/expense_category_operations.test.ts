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

describe("Expense Category Operations — List, Filters, Add, View, Edit, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const catId1 = "c1c1c1c1-1111-4111-8111-111111111111";
  const catId2 = "c2c2c2c2-2222-4222-8222-222222222222";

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

  it("1. Empty Expense Category list returns []", async () => {
    vi.spyOn(prisma.expenseCategory, "findMany").mockResolvedValue([]);

    const res = await runRouter(financeRouter, "GET", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("2. Filters categories by Asia/Karachi dateFilter, status, and search with expenseCount", async () => {
    const findManySpy = vi.spyOn(prisma.expenseCategory, "findMany").mockResolvedValue([
      {
        id: catId1,
        companyId: companyA,
        name: "Store Utilities",
        code: "UTIL",
        description: "Electricity & gas",
        createdAt: new Date("2026-11-30T08:00:00Z"),
        _count: { expenses: 4 },
      },
      {
        id: catId2,
        companyId: companyA,
        name: "Packaging",
        code: "PKG",
        description: "Shopping bags",
        createdAt: new Date("2026-11-29T08:00:00Z"),
        _count: { expenses: 0 },
      },
    ] as any);

    const res = await runRouter(financeRouter, "GET", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { dateFilter: "last7days", status: "Active", search: "Electricity" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          createdAt: { gte: expect.any(Date) },
        }),
      })
    );
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe("Store Utilities");
    expect(res.body.data[0].expenseCount).toBe(4);
    expect(res.body.data[0].status).toBe("Active");
  });

  it("3. POST /expense-categories validates name, rejects duplicates (409), and auto-generates code", async () => {
    const resEmpty = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: " " },
    });
    expect(resEmpty.status).toBe(400);

    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      name: "Store Utilities",
    } as any);
    const resDup = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Store Utilities" },
    });
    expect(resDup.status).toBe(409);

    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(prisma.expenseCategory, "create").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Store Rent",
      code: "STORER-1234",
      description: "Monthly rent",
      _count: { expenses: 0 },
    } as any);

    const resOk = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "  Store Rent  ", description: "Monthly rent" },
    });
    expect(resOk.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: companyA, name: "Store Rent" }),
      })
    );

    // Empty string code "" with name "Fabrics" and description "nice" -> 201
    vi.spyOn(prisma.expenseCategory, "findFirst")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    vi.spyOn(prisma.expenseCategory, "create").mockResolvedValueOnce({
      id: catId2,
      companyId: companyA,
      name: "Fabrics",
      code: "FABRIC-5678",
      description: "nice",
      _count: { expenses: 0 },
    } as any);
    const resBlankCode = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Fabrics", code: "", description: "nice" },
    });
    expect(resBlankCode.status).toBe(201);
    expect(resBlankCode.body.data.name).toBe("Fabrics");

    // Duplicate manual code -> 409
    vi.spyOn(prisma.expenseCategory, "findFirst")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: catId1, code: "FAB" } as any);
    const resDupCode = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Fabrics 2", code: "FAB" },
    });
    expect(resDupCode.status).toBe(409);
    expect(resDupCode.body.message).toMatch(/code is already in use/i);

    // Invalid 1-char code -> 400 with field-specific errors array
    const resShortCode = await runRouter(financeRouter, "POST", "/expense-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Fabrics 3", code: "F" },
    });
    expect(resShortCode.status).toBe(400);
    expect(Array.isArray(resShortCode.body.errors)).toBe(true);
    expect(resShortCode.body.errors[0].field).toBe("code");
  });

  it("4. GET /expense-categories/:id returns details and 404 for cross-company", async () => {
    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Store Utilities",
      code: "UTIL",
      _count: { expenses: 2 },
    } as any);

    const resOk = await runRouter(financeRouter, "GET", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.expenseCount).toBe(2);

    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(financeRouter, "GET", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });

  it("5. PUT /expense-categories/:id updates category and enforces unique name (409)", async () => {
    vi.spyOn(prisma.expenseCategory, "findFirst")
      .mockResolvedValueOnce({ id: catId1, companyId: companyA, name: "Old Name", code: "OLD" } as any)
      .mockResolvedValueOnce({ id: catId2, companyId: companyA, name: "Duplicate" } as any);

    const resDup = await runRouter(financeRouter, "PUT", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Duplicate" },
    });
    expect(resDup.status).toBe(409);

    vi.spyOn(prisma.expenseCategory, "findFirst")
      .mockResolvedValueOnce({ id: catId1, companyId: companyA, name: "Old Name", code: "OLD" } as any)
      .mockResolvedValueOnce(null);
    vi.spyOn(prisma.expenseCategory, "update").mockResolvedValueOnce({
      id: catId1,
      name: "Updated Utilities",
      code: "OLD",
      description: "Updated desc",
      _count: { expenses: 3 },
    } as any);

    const resOk = await runRouter(financeRouter, "PUT", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Updated Utilities", description: "Updated desc" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Updated Utilities");
  });

  it("6. DELETE /expense-categories/:id blocks deletion when linked expenses exist, deletes when unused", async () => {
    // Linked expenses -> 400
    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Store Utilities",
    } as any);
    vi.spyOn(prisma.expense, "count").mockResolvedValueOnce(5);

    const resBlocked = await runRouter(financeRouter, "DELETE", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(400);
    expect(resBlocked.body.message).toMatch(/linked to 5 existing expense/i);

    // Unused -> 200
    vi.spyOn(prisma.expenseCategory, "findFirst").mockResolvedValueOnce({
      id: catId2,
      companyId: companyA,
      name: "Unused Cat",
    } as any);
    vi.spyOn(prisma.expense, "count").mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.expenseCategory, "delete").mockResolvedValueOnce({} as any);

    const resDeleted = await runRouter(financeRouter, "DELETE", `/expense-categories/${catId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
    expect(resDeleted.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("7. Enforces 401 Auth and 403 RBAC (Cashier edit/delete & non-Admin delete)", async () => {
    const resUnauth = await runRouter(financeRouter, "GET", "/expense-categories", {});
    expect(resUnauth.status).toBe(401);

    const resCashierEdit = await runRouter(financeRouter, "PUT", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test Cat" },
    });
    expect(resCashierEdit.status).toBe(403);

    const resCashierDelete = await runRouter(financeRouter, "DELETE", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);

    const resMgrDelete = await runRouter(financeRouter, "DELETE", `/expense-categories/${catId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });
});
