import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import {
  promotionsRouter,
  computeDiscountPlanStatus,
} from "../src/modules/promotions/promotions.routes";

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
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Discount Plan Operations — List, Status, Create, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const planId1 = "p1p1p1p1-0001-4001-8001-p1p1p1p1p1p1";
  const planId2 = "p2p2p2p2-0002-4002-8002-p2p2p2p2p2p2";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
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

  const makePlan = (overrides = {}) => ({
    id: planId1,
    companyId: companyA,
    name: "Wholesale Plan",
    targetCustomers: "WHOLESALE",
    isActive: true,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    ...overrides,
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── 1. Load company-scoped plans ───────────────────────────────────────────
  it("1. Loads real company-scoped discount plans with effectiveStatus", async () => {
    const findManySpy = vi.spyOn(prisma.discountPlan, "findMany").mockResolvedValue([
      makePlan({ id: planId1, name: "Wholesale Plan", targetCustomers: "WHOLESALE", isActive: true }),
      makePlan({ id: planId2, name: "VIP Plan", targetCustomers: "VIP", isActive: false }),
    ] as any);

    const res = await runRouter(promotionsRouter, "GET", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0].effectiveStatus).toBe("Active");
    expect(res.body.data.items[1].effectiveStatus).toBe("Inactive");
  });

  // ─── 2. Empty list handled gracefully ───────────────────────────────────────
  it("2. Returns empty list without error when no plans exist", async () => {
    vi.spyOn(prisma.discountPlan, "findMany").mockResolvedValue([]);

    const res = await runRouter(promotionsRouter, "GET", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(0);
  });

  // ─── 3. Status computation ───────────────────────────────────────────────────
  it("3. computeDiscountPlanStatus returns correct status for active and inactive plans", () => {
    expect(computeDiscountPlanStatus({ isActive: true })).toBe("Active");
    expect(computeDiscountPlanStatus({ isActive: false })).toBe("Inactive");
  });

  // ─── 4. Search filter ────────────────────────────────────────────────────────
  it("4. Search filter returns only matching plans by name or targetCustomers", async () => {
    vi.spyOn(prisma.discountPlan, "findMany").mockResolvedValue([
      makePlan({ id: planId1, name: "Wholesale Plan", targetCustomers: "WHOLESALE", isActive: true }),
      makePlan({ id: planId2, name: "VIP Plan", targetCustomers: "VIP", isActive: true }),
    ] as any);

    // Search by name fragment
    const resName = await runRouter(promotionsRouter, "GET", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "wholesale" },
    });
    expect(resName.status).toBe(200);
    expect(resName.body.data.items).toHaveLength(1);
    expect(resName.body.data.items[0].name).toBe("Wholesale Plan");

    // Search by targetCustomers fragment
    const resTarget = await runRouter(promotionsRouter, "GET", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "vip" },
    });
    expect(resTarget.status).toBe(200);
    expect(resTarget.body.data.items).toHaveLength(1);
    expect(resTarget.body.data.items[0].name).toBe("VIP Plan");
  });

  // ─── 5. Create validates name and rejects duplicates ──────────────────────
  it("5. POST validates non-empty name, valid targetCustomers, and rejects duplicate plan names", async () => {
    // Missing name → 400
    const resMissingName = await runRouter(promotionsRouter, "POST", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "", targetCustomers: "ALL" },
    });
    expect(resMissingName.status).toBe(400);

    // Invalid targetCustomers → 400
    const resInvalidTarget = await runRouter(promotionsRouter, "POST", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Test Plan", targetCustomers: "INVALID_GROUP" },
    });
    expect(resInvalidTarget.status).toBe(400);

    // Duplicate name → 409
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(makePlan() as any);
    const resDup = await runRouter(promotionsRouter, "POST", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Wholesale Plan", targetCustomers: "WHOLESALE" },
    });
    expect(resDup.status).toBe(409);
    expect(resDup.body.message).toMatch(/already exists/i);
  });

  // ─── 6. Safe delete — deactivates if linked discounts exist ───────────────
  it("6. DELETE deactivates plan if it has linked discounts; hard-deletes if none", async () => {
    // Plan with linked discounts → deactivate
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(makePlan() as any);
    vi.spyOn(prisma.discount, "count").mockResolvedValueOnce(3);
    const updateSpy = vi.spyOn(prisma.discountPlan, "update").mockResolvedValueOnce(
      makePlan({ isActive: false }) as any
    );
    const resDeactivate = await runRouter(promotionsRouter, "DELETE", `/discount-plans/${planId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeactivate.status).toBe(200);
    expect(resDeactivate.body.deactivated).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: false } })
    );

    // Plan without linked discounts → hard-delete
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(makePlan() as any);
    vi.spyOn(prisma.discount, "count").mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.discountPlan, "delete").mockResolvedValueOnce(makePlan() as any);
    const resDelete = await runRouter(promotionsRouter, "DELETE", `/discount-plans/${planId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDelete.status).toBe(200);
    expect(resDelete.body.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  // ─── 7. 401 — no token ──────────────────────────────────────────────────────
  it("7. Returns 401 Unauthorized when no JWT token is provided", async () => {
    const res = await runRouter(promotionsRouter, "GET", "/discount-plans", {});
    expect(res.status).toBe(401);
  });

  // ─── 8. 403 — RBAC blocks Cashier on write endpoints ──────────────────────
  it("8. RBAC returns 403 for Cashier on POST and DELETE endpoints", async () => {
    const resPost = await runRouter(promotionsRouter, "POST", "/discount-plans", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test Plan", targetCustomers: "ALL" },
    });
    expect(resPost.status).toBe(403);

    // For DELETE, need a 404 or 403; since findFirst would need mock, check at least non-200
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(null);
    const resDelete = await runRouter(promotionsRouter, "DELETE", `/discount-plans/${planId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resDelete.status).toBe(403);
  });

  // ─── 9. Cross-company isolation — cannot delete another company's plan ─────
  it("9. Cross-company isolation: plan not found for different companyId returns 404", async () => {
    // Company B's admin trying to delete Company A's plan
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(null);
    const res = await runRouter(promotionsRouter, "DELETE", `/discount-plans/${planId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(res.status).toBe(404);
  });

  // ─── 10. Super Wholesale targetCustomers mapping ────────────────────────────
  it("10. Supports SUPER_WHOLESALE targetCustomers (matching Customer.customerType) without mapping to VIP", async () => {
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(prisma.discountPlan, "create").mockResolvedValueOnce(
      makePlan({ id: "p-sw-1", name: "Super Wholesale Tier", targetCustomers: "SUPER_WHOLESALE" }) as any
    );

    const res = await runRouter(promotionsRouter, "POST", "/discount-plans", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Super Wholesale Tier", targetCustomers: "SUPER_WHOLESALE" },
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ targetCustomers: "SUPER_WHOLESALE" }),
      })
    );
    expect(res.body.data.targetCustomers).toBe("SUPER_WHOLESALE");
  });
});
