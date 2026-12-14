import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { userRouter } from "../src/modules/users/user.routes";
import { reportsRouter } from "../src/modules/reports/reports.routes";
import { dashboardRouter } from "../src/modules/dashboard/dashboard.routes";
import { financeRouter } from "../src/modules/finance/finance.routes";
import { hrmRouter } from "../src/modules/hrm/hrm.routes";
import { purchaseRouter } from "../src/modules/purchases/purchase.routes";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { supplierRouter } from "../src/modules/suppliers/supplier.routes";
import { storageService } from "../src/modules/storage/storage.service";
import { errorHandler } from "../src/middleware/errorHandler";
import { markUserActivated } from "../src/middleware/auth";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: any; query?: Record<string, string>; file?: any } = {}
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
      file: opts.file,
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

describe("User Management & Role-Based Access Control (SUPER_ADMIN, ADMIN, CASHIER)", () => {
  const companyA = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ownerId = "u-owner-saqib";
  const adminId = "u-admin-staff";
  const cashierId = "u-cashier-staff";

  // Primary owner token (even if DB role was ADMIN, effective role resolves to SUPER_ADMIN)
  const ownerToken = jwt.sign(
    { id: ownerId, companyId: companyA, role: UserRole.ADMIN, email: "hmsaqibmughal@gmail.com" },
    config.jwt.secret
  );
  const adminToken = jwt.sign(
    { id: adminId, companyId: companyA, role: UserRole.ADMIN, email: "manager@mrbilal.local" },
    config.jwt.secret
  );
  const cashierToken = jwt.sign(
    { id: cashierId, companyId: companyA, role: UserRole.CASHIER, email: "cashier@mrbilal.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
    markUserActivated(cashierId);
    markUserActivated(adminId);
  });

  it("1. Existing primary Super Admin (hmsaqibmughal@gmail.com) retains full User Management access; ADMIN and CASHIER receive 403", async () => {
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([
      {
        id: ownerId,
        name: "Saqib Mughal",
        email: "hmsaqibmughal@gmail.com",
        phone: "+923090005415",
        avatar: "/uploads/avatars/owner.jpg",
        passwordHash: "$2b$10$SECRET_HASH_MUST_NOT_LEAK",
        isActive: true,
        emailVerified: true,
        storeId: "s1",
        store: { id: "s1", name: "Flagship Retail Store" },
        role: { id: "r-admin", name: "ADMIN" },
        createdAt: new Date("2026-11-07T14:45:08.555Z"),
      },
    ] as any);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([]);

    const resOwner = await runRouter(userRouter, "GET", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resOwner.status).toBe(200);
    expect(resOwner.body.data.items).toHaveLength(1);
    expect(resOwner.body.data.items[0].role).toBe("SUPER_ADMIN");
    expect(resOwner.body.data.items[0].isPrimarySuperAdmin).toBe(true);
    expect(resOwner.body.data.items[0].passwordHash).toBeUndefined();

    // ADMIN and CASHIER must be rejected with 403 on all User Management endpoints
    for (const token of [adminToken, cashierToken]) {
      const rList = await runRouter(userRouter, "GET", "/", { headers: { authorization: `Bearer ${token}` } });
      expect(rList.status).toBe(403);

      const rCreate = await runRouter(userRouter, "POST", "/", {
        headers: { authorization: `Bearer ${token}` },
        body: { name: "Hacker", email: "h@x.com", role: "ADMIN" },
      });
      expect(rCreate.status).toBe(403);

      const rMatrix = await runRouter(userRouter, "GET", "/roles/matrix", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(rMatrix.status).toBe(403);

      const rDelReqs = await runRouter(userRouter, "GET", "/delete-requests", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(rDelReqs.status).toBe(403);
    }
  });

  it("2. Super Admin can create ADMIN/CASHIER with required fields & avatar, but SUPER_ADMIN assignment and duplicate emails are rejected", async () => {
    const fakePng = { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), originalname: "pic.png" };

    // Reject SUPER_ADMIN assignment
    const resSuper = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      file: fakePng,
      body: {
        name: "Attempted Super",
        phone: "03001234567",
        email: "newsuper@mrbilal.local",
        role: "SUPER_ADMIN",
        password: "Password123!",
        description: "Should fail",
      },
    });
    expect(resSuper.status).toBe(400);

    // Reject missing avatar
    const resNoAvatar = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      body: {
        name: "Valid Cashier",
        phone: "03001234567",
        email: "cashier2@mrbilal.local",
        role: "CASHIER",
        password: "Password123!",
        description: "Evening shift cashier",
      },
    });
    expect(resNoAvatar.status).toBe(400);

    // Reject duplicate email (active user)
    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({
      id: "existing-id",
      email: "cashier@mrbilal.local",
      isActive: true,
    } as any);
    const resDup = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      file: fakePng,
      body: {
        name: "Dup User",
        phone: "03001234567",
        email: "cashier@mrbilal.local",
        role: "CASHIER",
        password: "Password123!",
        description: "Duplicate email test",
      },
    });
    expect(resDup.status).toBe(409);

    // Succeed creating CASHIER with normalized PK phone and persisted avatar
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(prisma));
    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce(null);
    vi.spyOn(prisma.role, "findUnique").mockResolvedValueOnce({ id: "r-cashier", name: "CASHIER" } as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "s1", name: "Flagship Retail Store" } as any);
    vi.spyOn(storageService, "saveAvatar").mockResolvedValueOnce({
      url: "/uploads/avatars/avatar-new.png",
      provider: "local",
    });
    vi.spyOn(prisma.user, "create").mockResolvedValueOnce({
      id: "new-cashier-id",
      name: "Bilal Cashier",
      email: "bilal.cashier@mrbilal.local",
      phone: "+923001234567",
      avatar: "/uploads/avatars/avatar-new.png",
      isActive: true,
      emailVerified: true,
      storeId: "s1",
      store: { id: "s1", name: "Flagship Retail Store" },
      role: { id: "r-cashier", name: "CASHIER" },
      createdAt: new Date(),
    } as any);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "a1" } as any);

    const resOk = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      file: fakePng,
      body: {
        name: "Bilal Cashier",
        phone: "03001234567",
        email: "bilal.cashier@mrbilal.local",
        role: "CASHIER",
        password: "Password123!",
        description: "Front desk POS cashier",
      },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data).toMatchObject({
      name: "Bilal Cashier",
      phone: "+923001234567",
      role: "CASHIER",
      avatar: "/uploads/avatars/avatar-new.png",
      description: "Front desk POS cashier",
    });
    // Ensure password is never logged in audit logs
    for (const call of auditSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("Password123!");
    }
  });

  it("3. Protects primary Super Admin from deactivation/demotion and immediately revokes deactivated user sessions", async () => {
    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({
      id: ownerId,
      email: "hmsaqibmughal@gmail.com",
      isActive: true,
      role: { name: "ADMIN" },
    } as any);
    const resProtect = await runRouter(userRouter, "DELETE", `/${ownerId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resProtect.status).toBe(403);

    // Deactivate cashier -> atomically archives email, clears OAuth/reset tokens, revokes refresh tokens & blocks subsequent JWT use
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(prisma));
    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({
      id: cashierId,
      email: "cashier@mrbilal.local",
      isActive: true,
      role: { name: "CASHIER" },
    } as any);
    const updSpy = vi.spyOn(prisma.user, "update").mockResolvedValueOnce({ id: cashierId, isActive: false } as any);
    const revSpy = vi.spyOn(prisma.refreshToken, "deleteMany").mockResolvedValueOnce({ count: 1 } as any);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValueOnce({ id: "a2" } as any);

    const resDeact = await runRouter(userRouter, "DELETE", `/${cashierId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resDeact.status).toBe(200);
    expect(resDeact.body.data.emailReleased).toBe(true);
    expect(revSpy).toHaveBeenCalledWith({ where: { userId: cashierId } });
    const updateArg = updSpy.mock.calls[0][0] as any;
    expect(updateArg.data.isActive).toBe(false);
    expect(updateArg.data.email).toMatch(/^deleted\+.+@deleted\.invalid$/);
    expect(updateArg.data.email.length).toBeLessThanOrEqual(191);
    expect(updateArg.data.googleId).toBeNull();
    expect(updateArg.data.pendingEmail).toBeNull();
    expect(updateArg.data.verificationTokenHash).toBeNull();
    expect(updateArg.data.resetPasswordTokenHash).toBeNull();
    expect(JSON.stringify(auditSpy.mock.calls[0][0])).toContain("cashier@mrbilal.local");

    // Deactivated cashier's existing JWT is immediately rejected with 401
    const resStaleJwt = await runRouter(userRouter, "GET", "/me", {
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(resStaleJwt.status).toBe(401);
  });

  it("4. CASHIER is blocked (403) from restricted Reports, Finance, HRM Payroll, Purchases, and Suppliers", async () => {
    const blockedRoutes: Array<[any, string, string]> = [
      [reportsRouter, "GET", "/annual"],
      [reportsRouter, "GET", "/tax"],
      [reportsRouter, "GET", "/income"],
      [financeRouter, "GET", "/accounts"],
      [financeRouter, "GET", "/profit-loss"],
      [hrmRouter, "GET", "/payrolls"],
      [purchaseRouter, "GET", "/"],
      [supplierRouter, "GET", "/"],
    ];

    for (const [router, method, path] of blockedRoutes) {
      const res = await runRouter(router, method, path, {
        headers: { authorization: `Bearer ${cashierToken}` },
      });
      expect(res.status).toBe(403);
    }
  });

  it("5. Roles & Permissions matrix and Delete Account Request review are SUPER_ADMIN-only", async () => {
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([
      { id: ownerId, email: "hmsaqibmughal@gmail.com", isActive: true, role: { name: "ADMIN" } },
      { id: cashierId, email: "cashier@mrbilal.local", isActive: true, role: { name: "CASHIER" } },
    ] as any);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([]);

    const resMatrix = await runRouter(userRouter, "GET", "/roles/matrix", {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resMatrix.status).toBe(200);
    expect(resMatrix.body.data.roles).toHaveLength(6);
    expect(resMatrix.body.data.roles.map((r: any) => r.code)).toContain("ACCOUNTANT");
    expect(resMatrix.body.data.roles.map((r: any) => r.code)).toContain("INVENTORY");
    expect(resMatrix.body.data.roles.map((r: any) => r.code)).toContain("SUPERVISOR");
    expect(resMatrix.body.data.matrix.length).toBeGreaterThanOrEqual(15);
  });

  it("6. Soft-deleted users are excluded from normal GET /users list while active & edited-inactive users remain visible", async () => {
    const legacyId = "6ffc622e-6da1-4cf5-a463-ad657de4318d";
    const talhaId = "d0c24fc9-e92d-44e7-a447-0164c984cbb2";
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([
      {
        id: ownerId,
        name: "Saqib Mughal",
        email: "hmsaqibmughal@gmail.com",
        phone: "+923090005415",
        avatar: null,
        isActive: true,
        emailVerified: true,
        store: { id: "s1", name: "Flagship Retail Store" },
        role: { id: "r1", name: "ADMIN" },
        createdAt: new Date(),
      },
      {
        id: talhaId,
        name: "Talha Mughal",
        email: "muhammadtalha860@gmail.com",
        phone: "+923001234567",
        avatar: null,
        isActive: true,
        emailVerified: true,
        store: { id: "s1", name: "Flagship Retail Store" },
        role: { id: "r1", name: "ADMIN" },
        createdAt: new Date(),
      },
      {
        id: legacyId,
        name: "Admin Manager",
        email: "admin@dreamspos.com",
        phone: null,
        avatar: null,
        isActive: false,
        emailVerified: false,
        store: { id: "s1", name: "Flagship Retail Store" },
        role: { id: "r2", name: "SUPER_ADMIN" },
        createdAt: new Date(),
      },
    ] as any);

    vi.spyOn(prisma.auditLog, "findMany")
      .mockResolvedValueOnce([]) // descriptions
      .mockResolvedValueOnce([
        { entityId: legacyId, action: "USER_DELETED", createdAt: new Date() },
        { entityId: talhaId, action: "USER_UPDATED", createdAt: new Date() },
      ] as any);

    const resList = await runRouter(userRouter, "GET", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(resList.status).toBe(200);
    expect(resList.body.data.items).toHaveLength(2);
    expect(resList.body.data.items.map((u: any) => u.email)).toEqual([
      "hmsaqibmughal@gmail.com",
      "muhammadtalha860@gmail.com",
    ]);
  });

  it("7. Email held by a merely inactive/suspended user (no USER_DELETED audit log) is NOT released and returns 409", async () => {
    const fakePng = {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      originalname: "pic.png",
    };

    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({
      id: "suspended-user-id",
      email: "suspended@mrbilal.local",
      isActive: false,
    } as any);
    vi.spyOn(prisma.auditLog, "findFirst").mockResolvedValueOnce({
      action: "USER_UPDATED",
    } as any);

    const res = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      file: fakePng,
      body: {
        name: "Reuse Attempt",
        phone: "03001234567",
        email: "suspended@mrbilal.local",
        role: "CASHIER",
        password: "Password123!",
        description: "Should be blocked for suspended user",
      },
    });
    expect(res.status).toBe(409);
  });

  it("8. Email held by a legacy confirmed soft-deleted user (USER_DELETED audit log) is atomically archived and reused", async () => {
    const fakePng = {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      originalname: "pic.png",
    };
    const legacyDeletedId = "legacy-deleted-user-1";

    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({
      id: legacyDeletedId,
      email: "reused.staff@mrbilal.local",
      isActive: false,
    } as any);
    vi.spyOn(prisma.auditLog, "findFirst").mockResolvedValueOnce({
      action: "USER_DELETED",
    } as any);
    vi.spyOn(prisma.role, "findUnique").mockResolvedValueOnce({ id: "r-cashier", name: "CASHIER" } as any);
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "s1", name: "Flagship Retail Store" } as any);
    vi.spyOn(storageService, "saveAvatar").mockResolvedValueOnce({
      url: "/uploads/avatars/avatar-reused.png",
      provider: "local",
    });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(prisma));
    const archiveSpy = vi.spyOn(prisma.user, "update").mockResolvedValueOnce({ id: legacyDeletedId } as any);
    const revokeSpy = vi.spyOn(prisma.refreshToken, "deleteMany").mockResolvedValueOnce({ count: 0 } as any);
    vi.spyOn(prisma.user, "create").mockResolvedValueOnce({
      id: "brand-new-user-id",
      name: "New Staff",
      email: "reused.staff@mrbilal.local",
      phone: "+923001234567",
      avatar: "/uploads/avatars/avatar-reused.png",
      isActive: true,
      emailVerified: true,
      storeId: "s1",
      store: { id: "s1", name: "Flagship Retail Store" },
      role: { id: "r-cashier", name: "CASHIER" },
      createdAt: new Date(),
    } as any);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "a-tx" } as any);

    const res = await runRouter(userRouter, "POST", "/", {
      headers: { authorization: `Bearer ${ownerToken}` },
      file: fakePng,
      body: {
        name: "New Staff",
        phone: "03001234567",
        email: "reused.staff@mrbilal.local",
        role: "CASHIER",
        password: "Password123!",
        description: "Rehired cashier with reused email",
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe("reused.staff@mrbilal.local");
    expect(archiveSpy).toHaveBeenCalledTimes(1);
    const archiveData = (archiveSpy.mock.calls[0][0] as any).data;
    expect(archiveData.email).toMatch(/^deleted\+.+@deleted\.invalid$/);
    expect(archiveData.googleId).toBeNull();
    expect(archiveData.resetPasswordTokenHash).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith({ where: { userId: legacyDeletedId } });
    expect(auditSpy.mock.calls.some((c: any) => c[0]?.data?.action === "USER_EMAIL_RELEASED")).toBe(true);
  });

  it("9. Confirmed soft-deleted accounts cannot be reactivated via PUT /users/:id", async () => {
    const deletedId = "deleted-user-no-reactivate";
    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({
      id: deletedId,
      email: "deleted+abc+123+deadbeef@deleted.invalid",
      isActive: false,
      role: { id: "r-cashier", name: "CASHIER" },
      store: { id: "s1", name: "Flagship Retail Store" },
    } as any);
    vi.spyOn(prisma.auditLog, "findFirst").mockResolvedValueOnce({
      action: "USER_DELETED",
    } as any);

    const res = await runRouter(userRouter, "PUT", `/${deletedId}`, {
      headers: { authorization: `Bearer ${ownerToken}` },
      body: { isActive: true },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Deleted user accounts cannot be reactivated/i);
  });
});
