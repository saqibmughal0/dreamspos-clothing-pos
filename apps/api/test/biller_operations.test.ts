import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { billerRouter } from "../src/modules/people/billers.routes";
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

describe("Billers Module — List, Search, Status Filter, Add, View, Edit, Deactivate, Delete & Security", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const companyB = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const billerId1 = "b1111111-1111-4111-8111-111111111111";
  const billerId2 = "b2222222-2222-4222-8222-222222222222";
  const missingBillerId = "99999999-9999-4999-8999-999999999999";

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

  // ── 1. Empty list ──────────────────────────────────────────────────────────
  it("1. Empty list returns [] with company isolation; INACTIVE filter also returns []", async () => {
    const findSpy = vi.spyOn(prisma.biller, "findMany").mockResolvedValue([]);

    const res = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: companyA }) })
    );

    const resInactive = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "INACTIVE" },
    });
    expect(resInactive.status).toBe(200);
    expect(resInactive.body.data.items).toEqual([]);
  });

  // ── 2. Status filter ──────────────────────────────────────────────────────
  it("2. Status filter ACTIVE/INACTIVE passes correct isActive to Prisma where", async () => {
    const activeBiller = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: "talha@blankslate.com",
      phone: "0300-1234567",
      address: null,
      city: "Lahore",
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date("2026-11-01T00:00:00Z"),
    };

    const findSpy = vi.spyOn(prisma.biller, "findMany").mockResolvedValue([activeBiller] as any);

    const resActive = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "ACTIVE" },
    });
    expect(resActive.status).toBe(200);
    expect(resActive.body.data.items).toHaveLength(1);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: companyA, isActive: true }) })
    );

    vi.restoreAllMocks();
    vi.spyOn(prisma.biller, "findMany").mockResolvedValue([]);

    const resInactive = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "INACTIVE" },
    });
    expect(resInactive.status).toBe(200);
    const inactiveSpy = vi.spyOn(prisma.biller, "findMany").mockResolvedValue([]);
    // Check it is called with isActive: false for INACTIVE
    await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "INACTIVE" },
    });
    expect(inactiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: false }) })
    );
  });

  // ── 3. GET /:id ────────────────────────────────────────────────────────────
  it("3. GET /:id returns biller details; 404 for cross-company lookup", async () => {
    const biller = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: null,
      phone: null,
      address: null,
      city: null,
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date("2026-11-01T00:00:00Z"),
    };

    vi.spyOn(prisma.biller, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === billerId1 && where.companyId === companyA) return biller as any;
      return null;
    });

    // Company A can view their biller
    const req1 = { method: "GET", url: `/${billerId1}`, path: `/${billerId1}` };
    const res1 = await runRouter(billerRouter, "GET", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res1.status).toBe(200);
    expect(res1.body.data.name).toBe("Talha");

    // Company B cannot view company A's biller
    const res2 = await runRouter(billerRouter, "GET", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(res2.status).toBe(404);
  });

  // ── 4. POST / validation and creation ─────────────────────────────────────
  it("4. POST / validates name length, email format; creates biller with 201", async () => {
    // Name too short
    const resTooShort = await runRouter(billerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "X" },
    });
    expect(resTooShort.status).toBe(400);
    expect(resTooShort.body.message).toMatch(/at least 2/i);

    // Bad email
    const resBadEmail = await runRouter(billerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Talha", email: "not-an-email" },
    });
    expect(resBadEmail.status).toBe(400);
    expect(resBadEmail.body.message).toMatch(/email/i);

    // Valid create
    const created = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: null,
      phone: null,
      address: null,
      city: "Lahore",
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date(),
    };
    vi.spyOn(prisma.biller, "create").mockResolvedValue(created as any);

    const resOk = await runRouter(billerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Talha", companyName: "blankslate", city: "Lahore" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.name).toBe("Talha");
  });

  // ── 5. PUT /:id ────────────────────────────────────────────────────────────
  it("5. PUT /:id enforces company isolation (404); validates name and email; updates biller", async () => {
    const existing = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: null,
      phone: null,
      address: null,
      city: null,
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.biller, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === billerId1 && where.companyId === companyA) return existing as any;
      return null;
    });

    // Cross-company isolation
    const resCross = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hacker" },
    });
    expect(resCross.status).toBe(404);

    // Name too short
    const resBadName = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "X" },
    });
    expect(resBadName.status).toBe(400);
    expect(resBadName.body.message).toMatch(/at least 2/i);

    // Bad email
    const resBadEmail = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { email: "bad@@email" },
    });
    expect(resBadEmail.status).toBe(400);

    // Valid update
    const updated = { ...existing, name: "Talha Khan" };
    vi.spyOn(prisma.biller, "update").mockResolvedValue(updated as any);

    const resOk = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Talha Khan" },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Talha Khan");
  });

  // ── 6. DELETE /:id ─────────────────────────────────────────────────────────
  it("6. DELETE /:id deactivates when ?mode=deactivate; permanently deletes otherwise; 404 cross-company", async () => {
    const existing = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: null,
      phone: null,
      address: null,
      city: null,
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.biller, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where.id === billerId1 && where.companyId === companyA) return existing as any;
      return null;
    });

    // Cross-company isolation
    const resCross = await runRouter(billerRouter, "DELETE", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);

    // Deactivate mode
    const deactivated = { ...existing, isActive: false };
    const updateSpy = vi.spyOn(prisma.biller, "update").mockResolvedValue(deactivated as any);
    const resDeactivate = await runRouter(billerRouter, "DELETE", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { mode: "deactivate" },
    });
    expect(resDeactivate.status).toBe(200);
    expect(resDeactivate.body.data.deactivated).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: false } })
    );

    // Permanent delete
    const deleteSpy = vi.spyOn(prisma.biller, "delete").mockResolvedValue(existing as any);
    const resDelete = await runRouter(billerRouter, "DELETE", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDelete.status).toBe(200);
    expect(resDelete.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: billerId1 } })
    );
  });

  // ── 7. RBAC ─────────────────────────────────────────────────────────────────
  it("7. RBAC: 401 no token; Cashier blocked on POST/PUT; Cashier blocked on DELETE", async () => {
    // No token → 401
    const resNoToken = await runRouter(billerRouter, "GET", "/", {});
    expect(resNoToken.status).toBe(401);

    // Cashier cannot create
    const resCashierPost = await runRouter(billerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Should Fail" },
    });
    expect(resCashierPost.status).toBe(403);

    // Cashier cannot update
    const resCashierPut = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Should Fail" },
    });
    expect(resCashierPut.status).toBe(403);

    // Cashier cannot delete
    const resCashierDelete = await runRouter(billerRouter, "DELETE", `/${billerId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashierDelete.status).toBe(403);

    // Store Manager can read and write but NOT delete (delete is ADMIN only)
    vi.spyOn(prisma.biller, "findMany").mockResolvedValue([]);
    const resMgrGet = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrGet.status).toBe(200);

    // Manager blocked from delete
    const resMgrDelete = await runRouter(billerRouter, "DELETE", `/${billerId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });

  // ── 8. Search ──────────────────────────────────────────────────────────────
  it("8. Search param passes OR clause across name, companyName, email, phone, taxNumber", async () => {
    const findSpy = vi.spyOn(prisma.biller, "findMany").mockResolvedValue([]);

    await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "talha" },
    });

    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          OR: expect.arrayContaining([
            expect.objectContaining({ name: expect.objectContaining({ contains: "talha" }) }),
            expect.objectContaining({ email: expect.objectContaining({ contains: "talha" }) }),
          ]),
        }),
      })
    );
  });

  // ── 9. Code generation ─────────────────────────────────────────────────────
  it("9. GET / returns BL-00n codes generated from index position", async () => {
    const billerA = {
      id: billerId1,
      companyId: companyA,
      name: "Talha",
      companyName: "blankslate",
      email: null,
      phone: null,
      address: null,
      city: null,
      country: "Pakistan",
      taxNumber: null,
      isActive: true,
      createdAt: new Date("2026-11-01T00:00:00Z"),
    };
    const billerB = {
      ...billerA,
      id: billerId2,
      name: "Ahmed",
    };

    vi.spyOn(prisma.biller, "findMany").mockResolvedValue([billerA, billerB] as any);

    const res = await runRouter(billerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    const items = res.body.data.items;
    expect(items[0].code).toBe("BL-001");
    expect(items[1].code).toBe("BL-002");
  });

  // ── 10. Invalid ID, Nonexistent UUID & Phone validation ────────────────────
  it("10. Invalid biller ID returns 400; nonexistent UUID returns 404; invalid phone returns 400", async () => {
    // Invalid IDs (e.g. display code BL-001 instead of UUID)
    const resInvalidGet = await runRouter(billerRouter, "GET", "/BL-001", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalidGet.status).toBe(400);
    expect(resInvalidGet.body.message).toMatch(/invalid biller id/i);

    const resInvalidPut = await runRouter(billerRouter, "PUT", "/not-a-uuid", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Test" },
    });
    expect(resInvalidPut.status).toBe(400);

    const resInvalidDelete = await runRouter(billerRouter, "DELETE", "/not-a-uuid", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resInvalidDelete.status).toBe(400);

    // Nonexistent valid UUID -> 404
    vi.spyOn(prisma.biller, "findFirst").mockResolvedValue(null);
    const resMissingGet = await runRouter(billerRouter, "GET", `/${missingBillerId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resMissingGet.status).toBe(404);
    expect(resMissingGet.body.message).toMatch(/biller not found/i);

    const resMissingPut = await runRouter(billerRouter, "PUT", `/${missingBillerId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Updated Name" },
    });
    expect(resMissingPut.status).toBe(404);

    // Invalid phone on POST and PUT -> 400
    const resBadPhonePost = await runRouter(billerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Talha", phone: "abc" },
    });
    expect(resBadPhonePost.status).toBe(400);
    expect(resBadPhonePost.body.message).toMatch(/phone/i);

    vi.spyOn(prisma.biller, "findFirst").mockResolvedValue({
      id: billerId1,
      companyId: companyA,
      name: "Talha",
    } as any);
    const resBadPhonePut = await runRouter(billerRouter, "PUT", `/${billerId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { phone: "xx" },
    });
    expect(resBadPhonePut.status).toBe(400);
    expect(resBadPhonePut.body.message).toMatch(/phone/i);
  });
});
