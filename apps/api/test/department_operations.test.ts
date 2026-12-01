import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { hrmRouter } from "../src/modules/hrm/hrm.routes";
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

describe("HRM Departments — List, Get by ID, Add, Edit, Safe Delete & RBAC", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const deptId1 = "d1111111-1111-4111-8111-111111111111";
  const deptId2 = "d2222222-2222-4222-8222-222222222222";
  const missingId = "99999999-9999-4999-8999-999999999999";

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

  it("1. GET /departments returns company-scoped departments with _count.employees", async () => {
    const findSpy = vi.spyOn(prisma.department, "findMany").mockResolvedValue([
      {
        id: deptId1,
        companyId: companyA,
        name: "Stitching",
        code: "01",
        isActive: true,
        createdAt: new Date("2026-11-30T17:05:19Z"),
        _count: { employees: 2 },
      },
    ] as any);

    const res = await runRouter(hrmRouter, "GET", "/departments", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(res.body.data.items[0].code).toBe("01");
    expect(res.body.data.items[0]._count.employees).toBe(2);
  });

  it("2. GET /departments/:id validates UUID (400), enforces company isolation (404), and returns department", async () => {
    const resInvalid = await runRouter(hrmRouter, "GET", "/departments/01", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalid.status).toBe(400);

    vi.spyOn(prisma.department, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === deptId1 && where.companyId === companyA) {
        return {
          id: deptId1,
          companyId: companyA,
          name: "Stitching",
          code: "01",
          description: null,
          isActive: true,
          _count: { employees: 2 },
        } as any;
      }
      return null;
    });

    const resOwned = await runRouter(hrmRouter, "GET", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resOwned.status).toBe(200);
    expect(resOwned.body.data.name).toBe("Stitching");
    expect(resOwned.body.data.code).toBe("01");

    const resCross = await runRouter(hrmRouter, "GET", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    const resMissing = await runRouter(hrmRouter, "GET", `/departments/${missingId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissing.status).toBe(404);
  });

  it("3. POST /departments preserves leading-zero code and rejects duplicate code (409)", async () => {
    vi.spyOn(prisma.department, "findFirst").mockResolvedValueOnce({ id: deptId1 } as any);
    const resDup = await runRouter(hrmRouter, "POST", "/departments", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Embroidery", code: "01" },
    });
    expect(resDup.status).toBe(409);

    vi.spyOn(prisma.department, "findFirst").mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(prisma.department, "create").mockResolvedValueOnce({
      id: deptId2,
      companyId: companyA,
      name: "Embroidery",
      code: "02",
      isActive: true,
      _count: { employees: 0 },
    } as any);

    const resOk = await runRouter(hrmRouter, "POST", "/departments", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Embroidery", code: "02" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.code).toBe("02");
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: "02" }),
      })
    );
  });

  it("4. PUT /departments/:id validates name, rejects duplicate code, enforces isolation, and preserves employees", async () => {
    const existing = {
      id: deptId1,
      companyId: companyA,
      name: "Finishing",
      code: "03",
      description: null,
      isActive: true,
    };

    vi.spyOn(prisma.department, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === deptId1 && where.companyId === companyA) return existing as any;
      if (where.code === "01" && where.companyId === companyA) return { id: deptId2 } as any;
      return null;
    });

    // Cross-company rejected
    const resCross = await runRouter(hrmRouter, "PUT", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hack" },
    });
    expect(resCross.status).toBe(404);

    // Empty name rejected
    const resEmptyName = await runRouter(hrmRouter, "PUT", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "   " },
    });
    expect(resEmptyName.status).toBe(400);

    // Duplicate code rejected
    const resDupCode = await runRouter(hrmRouter, "PUT", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { code: "01" },
    });
    expect(resDupCode.status).toBe(409);

    // Valid update (employee records never touched)
    const empUpdateSpy = vi.spyOn(prisma.employee, "updateMany");
    const updateSpy = vi.spyOn(prisma.department, "update").mockResolvedValueOnce({
      ...existing,
      name: "Finishing & QA",
      code: "03",
      isActive: false,
      _count: { employees: 2 },
    } as any);

    const resOk = await runRouter(hrmRouter, "PUT", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
      body: { name: "Finishing & QA", code: "03", isActive: false },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Finishing & QA");
    expect(resOk.body.data.code).toBe("03");
    expect(resOk.body.data._count.employees).toBe(2);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(empUpdateSpy).not.toHaveBeenCalled();
  });

  it("5. DELETE /departments/:id blocks departments with assigned employees (409) and deletes empty (200)", async () => {
    vi.spyOn(prisma.department, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === deptId1 && where.companyId === companyA) {
        return { id: deptId1, companyId: companyA, _count: { employees: 2 } } as any;
      }
      if (where.id === deptId2 && where.companyId === companyA) {
        return { id: deptId2, companyId: companyA, _count: { employees: 0 } } as any;
      }
      return null;
    });

    const resBlocked = await runRouter(hrmRouter, "DELETE", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(409);

    vi.spyOn(prisma.department, "delete").mockResolvedValueOnce({ id: deptId2 } as any);
    const resDeleted = await runRouter(hrmRouter, "DELETE", `/departments/${deptId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
  });

  it("6. RBAC: 401 unauthenticated; 403 Cashier on POST, PUT, DELETE", async () => {
    const resNoAuth = await runRouter(hrmRouter, "GET", "/departments", {});
    expect(resNoAuth.status).toBe(401);

    const resCashierPost = await runRouter(hrmRouter, "POST", "/departments", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPost.status).toBe(403);

    const resCashierPut = await runRouter(hrmRouter, "PUT", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPut.status).toBe(403);

    const resCashierDelete = await runRouter(hrmRouter, "DELETE", `/departments/${deptId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);
  });
});
