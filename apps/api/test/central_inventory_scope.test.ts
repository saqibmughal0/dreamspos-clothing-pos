import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import {
  CENTRAL_BRANCH_SCOPE,
  SINGLE_STORE_BRANCH_SCOPE,
  isCentralInventoryUser,
  normalizeUserBranchScope,
  resolveAuthorizedStoreScope,
  resolveReadOnlyStoreScope,
} from "../src/utils/branchScope";
import { userService } from "../src/modules/users/user.service";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { errorHandler } from "../src/middleware/errorHandler";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: {
    role: UserRole;
    storeId?: string | null;
    branchScope?: string | null;
    body?: any;
    query?: Record<string, string>;
  }
) {
  const token = jwt.sign(
    {
      id: "user-test-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : null,
      branchScope: opts.branchScope ?? SINGLE_STORE_BRANCH_SCOPE,
      role: opts.role,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "user@test.local",
    },
    config.jwt.secret
  );
  const qs = opts.query ? "?" + new URLSearchParams(opts.query).toString() : "";
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: `${path}${qs}`,
      originalUrl: `${path}${qs}`,
      path,
      headers: { authorization: `Bearer ${token}` },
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
          resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Central (All Stores) Assignment — Strictly Inventory Role Only", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Normalizes CENTRAL scope strictly for INVENTORY and ACCOUNTANT roles and denies CENTRAL for Cashier, Admin, Supervisor", () => {
    expect(normalizeUserBranchScope(UserRole.INVENTORY, "CENTRAL")).toBe(CENTRAL_BRANCH_SCOPE);
    expect(normalizeUserBranchScope(UserRole.ACCOUNTANT, "CENTRAL")).toBe(CENTRAL_BRANCH_SCOPE);
    expect(isCentralInventoryUser(UserRole.INVENTORY, "CENTRAL")).toBe(true);
    expect(isCentralInventoryUser(UserRole.ACCOUNTANT, "CENTRAL")).toBe(false);

    // Unassigned INVENTORY / ACCOUNTANT (null/SINGLE_STORE) is NOT Central
    expect(isCentralInventoryUser(UserRole.INVENTORY, null)).toBe(false);
    expect(isCentralInventoryUser(UserRole.INVENTORY, "SINGLE_STORE")).toBe(false);
    expect(normalizeUserBranchScope(UserRole.ACCOUNTANT, null)).toBe(SINGLE_STORE_BRANCH_SCOPE);

    // Non-Central roles NEVER receive CENTRAL scope
    expect(normalizeUserBranchScope(UserRole.CASHIER, "CENTRAL")).toBe(SINGLE_STORE_BRANCH_SCOPE);
    expect(normalizeUserBranchScope(UserRole.ADMIN, "CENTRAL")).toBe(SINGLE_STORE_BRANCH_SCOPE);
    expect(normalizeUserBranchScope(UserRole.SUPERVISOR, "CENTRAL")).toBe(SINGLE_STORE_BRANCH_SCOPE);
  });

  it("2. Rejects creating Central assignment for Cashier, Admin, and Supervisor via UserService", async () => {
    const fakeAvatar = { buffer: Buffer.from("img"), originalname: "avatar.png" };

    for (const disallowedRole of [UserRole.CASHIER, UserRole.ADMIN, UserRole.SUPERVISOR]) {
      vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce(null);
      vi.spyOn(prisma.role, "findUnique").mockResolvedValueOnce({ id: `role-${disallowedRole}`, name: disallowedRole } as any);

      await expect(
        userService.createCompanyUser(
          "comp-1",
          "admin-1",
          {
            name: "Test User",
            phone: "03001234567",
            email: `${disallowedRole.toLowerCase()}@test.local`,
            role: disallowedRole,
            password: "Password@123",
            description: "Testing disallowed central scope",
            storeId: "CENTRAL",
            branchScope: "CENTRAL",
          },
          fakeAvatar
        )
      ).rejects.toThrow(/only available for Inventory and Accountant roles/i);
    }
  });

  it("3. Revalidates and revokes CENTRAL scope + refresh tokens when an Inventory user's role is changed away from INVENTORY", async () => {
    const refreshDeleteSpy = vi.spyOn(prisma.refreshToken, "deleteMany").mockResolvedValue({ count: 1 } as any);
    const updateSpy = vi.spyOn(prisma.user, "update").mockImplementation(async ({ data }: any) => ({
      id: "inv-u1",
      companyId: "comp-1",
      name: "Central User",
      email: "central@test.local",
      phone: "03001234567",
      avatar: null,
      isActive: true,
      emailVerified: true,
      storeId: data.storeId ?? null,
      branchScope: data.branchScope ?? SINGLE_STORE_BRANCH_SCOPE,
      role: { id: "role-cashier", name: UserRole.CASHIER },
      store: null,
      createdAt: new Date(),
    }) as any);

    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({
      id: "inv-u1",
      companyId: "comp-1",
      name: "Central User",
      email: "central@test.local",
      phone: "03001234567",
      isActive: true,
      storeId: null,
      branchScope: CENTRAL_BRANCH_SCOPE,
      role: { id: "role-inv", name: UserRole.INVENTORY },
      store: null,
    } as any);
    vi.spyOn(prisma.role, "findUnique").mockResolvedValueOnce({ id: "role-cashier", name: UserRole.CASHIER } as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({} as any);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValue([] as any);

    const updated = await userService.updateCompanyUser("comp-1", "admin-1", "inv-u1", {
      role: UserRole.CASHIER,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ branchScope: SINGLE_STORE_BRANCH_SCOPE }),
      })
    );
    expect(updated.branchScope).toBe(SINGLE_STORE_BRANCH_SCOPE);
    expect(refreshDeleteSpy).toHaveBeenCalledWith({ where: { userId: "inv-u1" } });
  });

  it("4. Central Inventory accesses all stores (including newly created stores), while unassigned Inventory & unassigned Cashier fail closed (403)", () => {
    // Central Inventory -> all stores (undefined) or any requested store
    expect(
      resolveAuthorizedStoreScope(UserRole.INVENTORY, null, undefined, "Forbidden", CENTRAL_BRANCH_SCOPE)
    ).toBeUndefined();
    expect(
      resolveAuthorizedStoreScope(UserRole.INVENTORY, null, "newly-created-store-99", "Forbidden", CENTRAL_BRANCH_SCOPE)
    ).toBe("newly-created-store-99");

    // Unassigned Inventory (SINGLE_STORE + null storeId) -> MUST fail closed
    expect(() =>
      resolveAuthorizedStoreScope(UserRole.INVENTORY, null, undefined, "Forbidden", SINGLE_STORE_BRANCH_SCOPE)
    ).toThrow(/assigned a store or cash register/i);

    // Unassigned Cashier -> MUST fail closed
    expect(() =>
      resolveAuthorizedStoreScope(UserRole.CASHIER, null, undefined, "Forbidden", CENTRAL_BRANCH_SCOPE)
    ).toThrow(/assigned a store or cash register/i);

    // Accountant branch scope remains untouched (company-wide read without storeId; branch-restricted with storeId)
    expect(
      resolveReadOnlyStoreScope(UserRole.ACCOUNTANT, null, undefined, "Forbidden")
    ).toBeUndefined();
    expect(() =>
      resolveReadOnlyStoreScope(UserRole.ACCOUNTANT, "store-1", "store-2", "Forbidden")
    ).toThrow(/Forbidden/);
  });

  it("5. Central Inventory allocates 100 units across 3 branches (40 + 35 + 25) independently without duplicating quantities; single-store Inventory is blocked (403)", async () => {
    const upserts: Array<{ warehouseId: string; quantity: number }> = [];
    const movements: Array<{ warehouseId: string; quantity: number }> = [];

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: "prod-ad1920",
            name: "AD1920",
            sku: "AD1920",
            costPrice: 1200,
          }),
        },
        warehouse: {
          findMany: vi.fn().mockResolvedValue([
            { id: "wh-azam", name: "Azam Market", storeId: "st-azam" },
            { id: "wh-canal", name: "Canal Point", storeId: "st-canal" },
            { id: "wh-main", name: "Main Store", storeId: "st-main" },
          ]),
        },
        stockAdjustment: {
          create: vi.fn().mockImplementation(async ({ data }: any) => ({
            id: `adj-${data.warehouseId}`,
            ...data,
          })),
        },
        stockBalance: {
          upsert: vi.fn().mockImplementation(async ({ where, create }: any) => {
            upserts.push({
              warehouseId: where.productId_warehouseId.warehouseId,
              quantity: create.quantity,
            });
            return {};
          }),
        },
        stockMovement: {
          create: vi.fn().mockImplementation(async ({ data }: any) => {
            movements.push({ warehouseId: data.warehouseId, quantity: data.quantity });
            return {};
          }),
        },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
      };
      return await fn(tx);
    });

    const allocPayload = {
      productId: "prod-ad1920",
      actionType: "ADD",
      reason: "Opening multi-branch allocation",
      allocations: [
        { warehouseId: "wh-azam", quantity: 40 },
        { warehouseId: "wh-canal", quantity: 35 },
        { warehouseId: "wh-main", quantity: 25 },
      ],
    };

    // Central Inventory succeeds and allocates 40 + 35 + 25 = 100 (NOT 100 to each branch)
    const okRes = await runRouter(inventoryRouter, "POST", "/adjustments/allocate", {
      role: UserRole.INVENTORY,
      storeId: null,
      branchScope: CENTRAL_BRANCH_SCOPE,
      body: allocPayload,
    });

    expect(okRes.status).toBe(201);
    expect(okRes.body.data.totalAllocated).toBe(100);
    expect(upserts).toEqual([
      { warehouseId: "wh-azam", quantity: 40 },
      { warehouseId: "wh-canal", quantity: 35 },
      { warehouseId: "wh-main", quantity: 25 },
    ]);
    expect(movements).toEqual([
      { warehouseId: "wh-azam", quantity: 40 },
      { warehouseId: "wh-canal", quantity: 35 },
      { warehouseId: "wh-main", quantity: 25 },
    ]);

    // Single-store Inventory user cannot perform multi-branch allocation -> 403
    const blockedRes = await runRouter(inventoryRouter, "POST", "/adjustments/allocate", {
      role: UserRole.INVENTORY,
      storeId: "st-azam",
      branchScope: SINGLE_STORE_BRANCH_SCOPE,
      body: allocPayload,
    });
    expect(blockedRes.status).toBe(403);
  });
});
