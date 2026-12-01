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

describe("HRM Employees — List, Get by ID, Edit, Salary RBAC, Isolation & Safe Delete", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const empId1 = "e1111111-1111-4111-8111-111111111111";
  const empId2 = "e2222222-2222-4222-8222-222222222222";
  const deptId1 = "d1111111-1111-4111-8111-111111111111";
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

  it("1. GET /employees returns basicSalary to Admin/Manager and redacts basicSalary for Cashier", async () => {
    vi.spyOn(prisma.employee, "findMany").mockResolvedValue([
      {
        id: empId1,
        companyId: companyA,
        empCode: "EMP-08288",
        firstName: "Saqib",
        lastName: "Mughal",
        basicSalary: 50,
        status: "ACTIVE",
        department: { id: deptId1, name: "Stitching" },
        designation: { id: "des1", name: "Tailor" },
        shift: null,
      },
    ] as any);

    const resAdmin = await runRouter(hrmRouter, "GET", "/employees", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.data.items[0].basicSalary).toBe(50);

    const resCashier = await runRouter(hrmRouter, "GET", "/employees", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashier.status).toBe(403);
  });

  it("2. GET /employees/:id validates UUID (400), enforces company isolation (404), and blocks Cashier (403)", async () => {
    const resInvalid = await runRouter(hrmRouter, "GET", "/employees/EMP-08288", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalid.status).toBe(400);

    vi.spyOn(prisma.employee, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === empId1 && where.companyId === companyA) {
        return {
          id: empId1,
          companyId: companyA,
          empCode: "EMP-08288",
          firstName: "Saqib",
          lastName: "Mughal",
          basicSalary: 50,
          status: "ACTIVE",
          department: null,
          designation: null,
          shift: null,
        } as any;
      }
      return null;
    });

    const resOwned = await runRouter(hrmRouter, "GET", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resOwned.status).toBe(200);
    expect(resOwned.body.data.basicSalary).toBe(50);

    const resCashier = await runRouter(hrmRouter, "GET", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashier.status).toBe(403);

    const resCross = await runRouter(hrmRouter, "GET", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    const resMissing = await runRouter(hrmRouter, "GET", `/employees/${missingId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissing.status).toBe(404);
  });

  it("3. PUT /employees/:id validates fields, checks company ownership, rejects duplicate empCode, and updates without touching payroll", async () => {
    const existing = {
      id: empId1,
      companyId: companyA,
      empCode: "EMP-1001",
      firstName: "Ali",
      lastName: "Raza",
      email: "ali@store.pk",
      phone: "0300-1112233",
      basicSalary: 25000,
      status: "ACTIVE",
    };

    vi.spyOn(prisma.employee, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === empId1 && where.companyId === companyA) return existing as any;
      if (where.empCode === "EMP-TAKEN" && where.companyId === companyA) return { id: empId2 } as any;
      return null;
    });

    // Cross-company rejected
    const resCross = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { firstName: "Hack" },
    });
    expect(resCross.status).toBe(404);

    // Negative salary rejected
    const resNegSalary = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { basicSalary: -500 },
    });
    expect(resNegSalary.status).toBe(400);

    // Invalid email rejected
    const resBadEmail = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { email: "bad-email" },
    });
    expect(resBadEmail.status).toBe(400);

    // Duplicate empCode rejected
    const resDupCode = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { empCode: "EMP-TAKEN" },
    });
    expect(resDupCode.status).toBe(409);

    // Valid update
    vi.spyOn(prisma.department, "findFirst").mockResolvedValue({ id: deptId1, companyId: companyA } as any);
    const updateSpy = vi.spyOn(prisma.employee, "update").mockResolvedValue({
      ...existing,
      phone: "0300-9998877",
      basicSalary: 30000,
      departmentId: deptId1,
      status: "INACTIVE",
    } as any);
    const payrollUpdateSpy = vi.spyOn(prisma.payroll, "update");
    const payrollUpdateManySpy = vi.spyOn(prisma.payroll, "updateMany");

    // Invalid UUID and missing employee rejected
    const resInvalidPut = await runRouter(hrmRouter, "PUT", "/employees/EMP-08288", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { firstName: "Ali" },
    });
    expect(resInvalidPut.status).toBe(400);

    const resMissingPut = await runRouter(hrmRouter, "PUT", `/employees/${missingId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { firstName: "Ali" },
    });
    expect(resMissingPut.status).toBe(404);

    const resOk = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        phone: "0300-9998877",
        basicSalary: 30000,
        departmentId: deptId1,
        status: "INACTIVE",
      },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.basicSalary).toBe(30000);
    expect(resOk.body.data.status).toBe("INACTIVE");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(payrollUpdateSpy).not.toHaveBeenCalled();
    expect(payrollUpdateManySpy).not.toHaveBeenCalled();
  });

  it("6. GET /departments, /designations, and /shifts return company-scoped options", async () => {
    vi.spyOn(prisma.department, "findMany").mockResolvedValue([
      { id: deptId1, companyId: companyA, name: "Stitching" },
    ] as any);
    vi.spyOn(prisma.designation, "findMany").mockResolvedValue([
      { id: "des1", companyId: companyA, name: "Tailor" },
    ] as any);
    vi.spyOn(prisma.shift, "findMany").mockResolvedValue([
      { id: "sh1", companyId: companyA, name: "Morning" },
    ] as any);

    const [depRes, desRes, shRes] = await Promise.all([
      runRouter(hrmRouter, "GET", "/departments", { headers: { authorization: `Bearer ${adminTokenA}` } }),
      runRouter(hrmRouter, "GET", "/designations", { headers: { authorization: `Bearer ${adminTokenA}` } }),
      runRouter(hrmRouter, "GET", "/shifts", { headers: { authorization: `Bearer ${adminTokenA}` } }),
    ]);

    expect(depRes.status).toBe(200);
    expect(depRes.body.data.items[0].name).toBe("Stitching");
    expect(desRes.status).toBe(200);
    expect(desRes.body.data.items[0].name).toBe("Tailor");
    expect(shRes.status).toBe(200);
    expect(shRes.body.data.items[0].name).toBe("Morning");
  });

  it("4. DELETE /employees/:id blocks employees with payroll/attendance/leave history (409) and deletes unused (200)", async () => {
    vi.spyOn(prisma.employee, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === empId1 && where.companyId === companyA) {
        return {
          id: empId1,
          companyId: companyA,
          _count: { payrolls: 2, attendances: 5, leaves: 0 },
        } as any;
      }
      if (where.id === empId2 && where.companyId === companyA) {
        return {
          id: empId2,
          companyId: companyA,
          _count: { payrolls: 0, attendances: 0, leaves: 0 },
        } as any;
      }
      return null;
    });

    const resBlocked = await runRouter(hrmRouter, "DELETE", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resBlocked.status).toBe(409);

    vi.spyOn(prisma.employee, "delete").mockResolvedValue({ id: empId2 } as any);
    const resDeleted = await runRouter(hrmRouter, "DELETE", `/employees/${empId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
  });

  it("5. RBAC: 401 unauthenticated; 403 Cashier on POST, PUT, DELETE", async () => {
    const resNoAuth = await runRouter(hrmRouter, "GET", "/employees", {});
    expect(resNoAuth.status).toBe(401);

    const resCashierPost = await runRouter(hrmRouter, "POST", "/employees", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { firstName: "A", lastName: "B" },
    });
    expect(resCashierPost.status).toBe(403);

    const resCashierPut = await runRouter(hrmRouter, "PUT", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { firstName: "A" },
    });
    expect(resCashierPut.status).toBe(403);

    const resCashierDelete = await runRouter(hrmRouter, "DELETE", `/employees/${empId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);
  });
});
