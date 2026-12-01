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

describe("Income Category Operations — List, Filters, Add, View, Edit, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const catId1 = "ic1ic1c1-1111-4111-8111-111111111111";
  const catId2 = "ic2ic2c2-2222-4222-8222-222222222222";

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

  it("1. Empty Income Category list returns []", async () => {
    vi.spyOn(prisma.incomeCategory, "findMany").mockResolvedValue([]);

    const res = await runRouter(financeRouter, "GET", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
  });

  it("2. Filters categories by search, includes incomeCount", async () => {
    vi.spyOn(prisma.incomeCategory, "findMany").mockResolvedValue([
      {
        id: catId1,
        companyId: companyA,
        name: "Rental Income",
        code: "RENT",
        description: "Monthly rent from tenants",
        createdAt: new Date("2026-11-30T08:00:00Z"),
        _count: { incomes: 3 },
      },
      {
        id: catId2,
        companyId: companyA,
        name: "Interest",
        code: "INT",
        description: "Bank interest",
        createdAt: new Date("2026-11-29T08:00:00Z"),
        _count: { incomes: 0 },
      },
    ] as any);

    const res = await runRouter(financeRouter, "GET", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "rental" },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe("Rental Income");
    expect(res.body.data.items[0].incomeCount).toBe(3);
  });

  it("3. POST /income-categories validates name, rejects duplicates (409), auto-generates code, rejects duplicate code", async () => {
    // Empty/too-short name -> 400
    const resEmpty = await runRouter(financeRouter, "POST", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "X" },
    });
    expect(resEmpty.status).toBe(400);

    // Duplicate name -> 409
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Rental Income",
      code: "RENT",
    } as any);

    const resDupName = await runRouter(financeRouter, "POST", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Rental Income" },
    });
    expect(resDupName.status).toBe(409);
    expect(resDupName.body.message).toMatch(/category name already exists/i);

    // No duplicate name, auto-generates code -> 201
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.incomeCategory, "create").mockResolvedValueOnce({
      id: catId2,
      companyId: companyA,
      name: "Service Fees",
      code: "SERVI-7823",
      description: null,
      createdAt: new Date(),
    } as any);

    const resCreate = await runRouter(financeRouter, "POST", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Service Fees" },
    });
    expect(resCreate.status).toBe(201);
    expect(resCreate.body.data.name).toBe("Service Fees");

    // Duplicate code -> 409
    vi.spyOn(prisma.incomeCategory, "findFirst")
      .mockResolvedValueOnce(null) // name ok
      .mockResolvedValueOnce({ id: catId1, companyId: companyA, code: "RENT" } as any); // code dup

    const resDupCode = await runRouter(financeRouter, "POST", "/income-categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "New Category", code: "RENT" },
    });
    expect(resDupCode.status).toBe(409);
    expect(resDupCode.body.message).toMatch(/code is already in use/i);
  });

  it("4. GET /income-categories/:id returns details and 404 for cross-company", async () => {
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Rental Income",
      code: "RENT",
      description: "Monthly rent",
      createdAt: new Date("2026-11-30T08:00:00Z"),
      _count: { incomes: 5 },
    } as any);

    const resOk = await runRouter(financeRouter, "GET", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.incomeCount).toBe(5);
    expect(resOk.body.data.name).toBe("Rental Income");

    // Cross-company -> 404
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(financeRouter, "GET", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });

  it("5. PUT /income-categories/:id updates category and enforces unique name (409)", async () => {
    // Name duplicate -> 409
    vi.spyOn(prisma.incomeCategory, "findFirst")
      .mockResolvedValueOnce({ id: catId1, companyId: companyA, name: "Old Name", code: "OLD" } as any)
      .mockResolvedValueOnce({ id: catId2, companyId: companyA, name: "Duplicate" } as any);

    const resDup = await runRouter(financeRouter, "PUT", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Duplicate" },
    });
    expect(resDup.status).toBe(409);

    // Successful update
    vi.spyOn(prisma.incomeCategory, "findFirst")
      .mockResolvedValueOnce({ id: catId1, companyId: companyA, name: "Old Name", code: "OLD", description: null } as any)
      .mockResolvedValueOnce(null); // no name dup
    vi.spyOn(prisma.incomeCategory, "update").mockResolvedValueOnce({
      id: catId1,
      name: "Updated Rental",
      code: "OLD",
      description: "Updated desc",
      createdAt: new Date(),
    } as any);

    const resOk = await runRouter(financeRouter, "PUT", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Updated Rental", description: "Updated desc" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Updated Rental");
  });

  it("6. DELETE /income-categories/:id blocks deletion with linked incomes; deletes unused categories", async () => {
    // Has linked incomes -> 400
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce({
      id: catId1,
      companyId: companyA,
      name: "Rental Income",
    } as any);
    vi.spyOn(prisma.income, "count").mockResolvedValueOnce(7);

    const resBlocked = await runRouter(financeRouter, "DELETE", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(400);
    expect(resBlocked.body.message).toMatch(/linked to 7 existing income/i);

    // No linked incomes -> 200
    vi.spyOn(prisma.incomeCategory, "findFirst").mockResolvedValueOnce({
      id: catId2,
      companyId: companyA,
      name: "Interest",
    } as any);
    vi.spyOn(prisma.income, "count").mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.incomeCategory, "delete").mockResolvedValueOnce({} as any);

    const resDeleted = await runRouter(financeRouter, "DELETE", `/income-categories/${catId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
    expect(resDeleted.body.data.deleted).toBe(true);
    expect(resDeleted.body.data.name).toBe("Interest");
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("7. Enforces 401 Auth and 403 RBAC (Cashier POST -> 403; Manager DELETE -> 403)", async () => {
    // No token -> 401
    const resUnauth = await runRouter(financeRouter, "GET", "/income-categories", {});
    expect(resUnauth.status).toBe(401);

    // Cashier cannot POST -> 403
    const resCashier = await runRouter(financeRouter, "POST", "/income-categories", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test Category" },
    });
    expect(resCashier.status).toBe(403);

    // Store Manager cannot DELETE (ADMIN only) -> 403
    const resMgrDelete = await runRouter(financeRouter, "DELETE", `/income-categories/${catId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });
});
