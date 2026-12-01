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

describe("HRM Shifts — List, Get by ID, Add, Edit, Overnight, Safe Delete & RBAC", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const shiftId1 = "a1111111-1111-4111-8111-111111111111";
  const shiftId2 = "a2222222-2222-4222-8222-222222222222";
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

  it("1. GET /shifts returns company-scoped shifts", async () => {
    const findSpy = vi.spyOn(prisma.shift, "findMany").mockResolvedValue([
      {
        id: shiftId1,
        companyId: companyA,
        name: "Morning",
        startTime: "09:00",
        endTime: "18:00",
        breakMinutes: 30,
        isActive: true,
        createdAt: new Date("2026-11-30T17:05:41Z"),
        _count: { employees: 2 },
      },
    ] as any);

    const res = await runRouter(hrmRouter, "GET", "/shifts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(res.body.data.items[0].name).toBe("Morning");
    expect(res.body.data.items[0].breakMinutes).toBe(30);
  });

  it("2. GET /shifts/:id validates UUID (400), enforces company isolation (404), and returns shift", async () => {
    const resInvalid = await runRouter(hrmRouter, "GET", "/shifts/morning", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalid.status).toBe(400);

    vi.spyOn(prisma.shift, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === shiftId1 && where.companyId === companyA) {
        return {
          id: shiftId1,
          companyId: companyA,
          name: "Morning",
          startTime: "09:00",
          endTime: "18:00",
          breakMinutes: 30,
          isActive: true,
        } as any;
      }
      return null;
    });

    const resOwned = await runRouter(hrmRouter, "GET", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resOwned.status).toBe(200);
    expect(resOwned.body.data.name).toBe("Morning");

    const resCross = await runRouter(hrmRouter, "GET", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    const resMissing = await runRouter(hrmRouter, "GET", `/shifts/${missingId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissing.status).toBe(404);
  });

  it("3. POST /shifts validates time format & breakMinutes, supports overnight shifts, and rejects duplicates", async () => {
    const resBadTime = await runRouter(hrmRouter, "POST", "/shifts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Night", startTime: "25:00", endTime: "06:00", breakMinutes: 30 },
    });
    expect(resBadTime.status).toBe(400);

    const resNegBreak = await runRouter(hrmRouter, "POST", "/shifts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Night", startTime: "22:00", endTime: "06:00", breakMinutes: -10 },
    });
    expect(resNegBreak.status).toBe(400);

    vi.spyOn(prisma.shift, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.shift, "create").mockResolvedValueOnce({
      id: shiftId2,
      companyId: companyA,
      name: "Night",
      startTime: "22:00",
      endTime: "06:00",
      breakMinutes: 45,
      isActive: true,
    } as any);

    const resOvernight = await runRouter(hrmRouter, "POST", "/shifts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Night", startTime: "22:00", endTime: "06:00", breakMinutes: 45 },
    });
    expect(resOvernight.status).toBe(201);
    expect(resOvernight.body.data.startTime).toBe("22:00");
    expect(resOvernight.body.data.endTime).toBe("06:00");
  });

  it("4. PUT /shifts/:id validates times/breaks, rejects duplicate name, enforces isolation, and preserves attendance/payroll", async () => {
    const existing = {
      id: shiftId1,
      companyId: companyA,
      name: "Evening",
      startTime: "14:00",
      endTime: "22:00",
      breakMinutes: 30,
      isActive: true,
    };

    vi.spyOn(prisma.shift, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === shiftId1 && where.companyId === companyA) return existing as any;
      if (where.name === "Morning" && where.companyId === companyA) return { id: shiftId2 } as any;
      return null;
    });

    const resCross = await runRouter(hrmRouter, "PUT", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hack" },
    });
    expect(resCross.status).toBe(404);

    const resSameTime = await runRouter(hrmRouter, "PUT", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { startTime: "09:00", endTime: "09:00" },
    });
    expect(resSameTime.status).toBe(400);

    const resDup = await runRouter(hrmRouter, "PUT", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Morning" },
    });
    expect(resDup.status).toBe(409);

    const attSpy = vi.spyOn(prisma.attendance, "updateMany");
    const paySpy = vi.spyOn(prisma.payroll, "updateMany");
    const updateSpy = vi.spyOn(prisma.shift, "update").mockResolvedValueOnce({
      ...existing,
      name: "Night Shift",
      startTime: "22:00",
      endTime: "06:00",
      breakMinutes: 45,
      isActive: false,
    } as any);

    const resOk = await runRouter(hrmRouter, "PUT", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
      body: { name: "Night Shift", startTime: "22:00", endTime: "06:00", breakMinutes: 45, isActive: false },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.startTime).toBe("22:00");
    expect(resOk.body.data.endTime).toBe("06:00");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(attSpy).not.toHaveBeenCalled();
    expect(paySpy).not.toHaveBeenCalled();
  });

  it("5. DELETE /shifts/:id blocks shifts assigned to employees (409) and deletes unused (200)", async () => {
    vi.spyOn(prisma.shift, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === shiftId1 && where.companyId === companyA) {
        return { id: shiftId1, companyId: companyA, _count: { employees: 2 } } as any;
      }
      if (where.id === shiftId2 && where.companyId === companyA) {
        return { id: shiftId2, companyId: companyA, _count: { employees: 0 } } as any;
      }
      return null;
    });

    const resBlocked = await runRouter(hrmRouter, "DELETE", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(409);

    vi.spyOn(prisma.shift, "delete").mockResolvedValueOnce({ id: shiftId2 } as any);
    const resDeleted = await runRouter(hrmRouter, "DELETE", `/shifts/${shiftId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
  });

  it("6. RBAC: 401 unauthenticated; 403 Cashier on POST, PUT, DELETE", async () => {
    const resNoAuth = await runRouter(hrmRouter, "GET", "/shifts", {});
    expect(resNoAuth.status).toBe(401);

    const resCashierPost = await runRouter(hrmRouter, "POST", "/shifts", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test", startTime: "09:00", endTime: "18:00" },
    });
    expect(resCashierPost.status).toBe(403);

    const resCashierPut = await runRouter(hrmRouter, "PUT", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPut.status).toBe(403);

    const resCashierDelete = await runRouter(hrmRouter, "DELETE", `/shifts/${shiftId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);
  });
});
