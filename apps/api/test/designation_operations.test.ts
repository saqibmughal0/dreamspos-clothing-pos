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

describe("HRM Designations — List, Get by ID, Add, Edit, Safe Delete & RBAC", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const desigId1 = "f1111111-1111-4111-8111-111111111111";
  const desigId2 = "f2222222-2222-4222-8222-222222222222";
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

  it("1. GET /designations returns company-scoped designations with _count.employees", async () => {
    const findSpy = vi.spyOn(prisma.designation, "findMany").mockResolvedValue([
      {
        id: desigId1,
        companyId: companyA,
        name: "Tailor",
        isActive: true,
        createdAt: new Date("2026-11-30T17:06:21Z"),
        _count: { employees: 2 },
      },
    ] as any);

    const res = await runRouter(hrmRouter, "GET", "/designations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(res.body.data.items[0].name).toBe("Tailor");
    expect(res.body.data.items[0]._count.employees).toBe(2);
  });

  it("2. GET /designations/:id validates UUID (400), enforces company isolation (404), and returns designation", async () => {
    const resInvalid = await runRouter(hrmRouter, "GET", "/designations/tailor", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalid.status).toBe(400);

    vi.spyOn(prisma.designation, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === desigId1 && where.companyId === companyA) {
        return {
          id: desigId1,
          companyId: companyA,
          name: "Tailor",
          description: null,
          isActive: true,
          _count: { employees: 2 },
        } as any;
      }
      return null;
    });

    const resOwned = await runRouter(hrmRouter, "GET", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resOwned.status).toBe(200);
    expect(resOwned.body.data.name).toBe("Tailor");

    const resCross = await runRouter(hrmRouter, "GET", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    const resMissing = await runRouter(hrmRouter, "GET", `/designations/${missingId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissing.status).toBe(404);
  });

  it("3. POST /designations rejects duplicate names (409) and creates valid designation", async () => {
    vi.spyOn(prisma.designation, "findFirst").mockResolvedValueOnce({ id: desigId1 } as any);
    const resDup = await runRouter(hrmRouter, "POST", "/designations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Tailor" },
    });
    expect(resDup.status).toBe(409);

    vi.spyOn(prisma.designation, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.designation, "create").mockResolvedValueOnce({
      id: desigId2,
      companyId: companyA,
      name: "Master Cutter",
      isActive: true,
      _count: { employees: 0 },
    } as any);

    const resOk = await runRouter(hrmRouter, "POST", "/designations", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Master Cutter" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.name).toBe("Master Cutter");
  });

  it("4. PUT /designations/:id validates name, rejects duplicate name, enforces isolation, and preserves employees", async () => {
    const existing = {
      id: desigId1,
      companyId: companyA,
      name: "Cutter",
      description: null,
      isActive: true,
    };

    vi.spyOn(prisma.designation, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === desigId1 && where.companyId === companyA) return existing as any;
      if (where.name === "Tailor" && where.companyId === companyA) return { id: desigId2 } as any;
      return null;
    });

    const resCross = await runRouter(hrmRouter, "PUT", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hack" },
    });
    expect(resCross.status).toBe(404);

    const resEmpty = await runRouter(hrmRouter, "PUT", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "   " },
    });
    expect(resEmpty.status).toBe(400);

    const resDup = await runRouter(hrmRouter, "PUT", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Tailor" },
    });
    expect(resDup.status).toBe(409);

    const empUpdateSpy = vi.spyOn(prisma.employee, "updateMany");
    const updateSpy = vi.spyOn(prisma.designation, "update").mockResolvedValueOnce({
      ...existing,
      name: "Senior Cutter",
      isActive: false,
      _count: { employees: 2 },
    } as any);

    const resOk = await runRouter(hrmRouter, "PUT", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
      body: { name: "Senior Cutter", isActive: false },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Senior Cutter");
    expect(resOk.body.data._count.employees).toBe(2);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(empUpdateSpy).not.toHaveBeenCalled();
  });

  it("5. DELETE /designations/:id blocks designations with assigned employees (409) and deletes unused (200)", async () => {
    vi.spyOn(prisma.designation, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === desigId1 && where.companyId === companyA) {
        return { id: desigId1, companyId: companyA, _count: { employees: 2 } } as any;
      }
      if (where.id === desigId2 && where.companyId === companyA) {
        return { id: desigId2, companyId: companyA, _count: { employees: 0 } } as any;
      }
      return null;
    });

    const resBlocked = await runRouter(hrmRouter, "DELETE", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(409);

    vi.spyOn(prisma.designation, "delete").mockResolvedValueOnce({ id: desigId2 } as any);
    const resDeleted = await runRouter(hrmRouter, "DELETE", `/designations/${desigId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
  });

  it("6. RBAC: 401 unauthenticated; 403 Cashier on POST, PUT, DELETE", async () => {
    const resNoAuth = await runRouter(hrmRouter, "GET", "/designations", {});
    expect(resNoAuth.status).toBe(401);

    const resCashierPost = await runRouter(hrmRouter, "POST", "/designations", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPost.status).toBe(403);

    const resCashierPut = await runRouter(hrmRouter, "PUT", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPut.status).toBe(403);

    const resCashierDelete = await runRouter(hrmRouter, "DELETE", `/designations/${desigId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);
  });
});
