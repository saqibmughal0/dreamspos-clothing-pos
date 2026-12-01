import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { promotionsRouter, computeCouponStatus } from "../src/modules/promotions/promotions.routes";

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

describe("Promotional Coupons Operations — List, Status, Create, Validate, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const companyB = "bbbb2222-2222-4222-8222-222222222222";
  const couponId1 = "11111111-1111-4111-8111-111111111111";
  const couponId2 = "22222222-2222-4222-8222-222222222222";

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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Loads real company-scoped coupons with effectiveStatus and supports search filtering", async () => {
    const findManySpy = vi.spyOn(prisma.coupon, "findMany").mockResolvedValue([
      {
        id: couponId1,
        companyId: companyA,
        name: "Eid Sale",
        code: "EID10",
        type: "FIXED",
        value: 10,
        minPurchase: 0,
        maxUses: 5,
        usedCount: 0,
        validUntil: new Date("2026-12-31T00:00:00Z"),
        isActive: true,
        createdAt: new Date("2026-11-30T00:00:00Z"),
      },
      {
        id: couponId2,
        companyId: companyA,
        name: "Winter Clearance",
        code: "WIN20",
        type: "PERCENTAGE",
        value: 20,
        minPurchase: 500,
        maxUses: 10,
        usedCount: 10,
        validUntil: new Date("2026-12-31T00:00:00Z"),
        isActive: true,
        createdAt: new Date("2026-11-29T00:00:00Z"),
      },
    ] as any);

    const resAll = await runRouter(promotionsRouter, "GET", "/coupons", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resAll.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(resAll.body.data.items).toHaveLength(2);
    expect(resAll.body.data.items[0].effectiveStatus).toBe("Active");
    expect(resAll.body.data.items[1].effectiveStatus).toBe("Usage Limit Reached");

    const resFiltered = await runRouter(promotionsRouter, "GET", "/coupons", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "EID10" },
    });
    expect(resFiltered.status).toBe(200);
    expect(resFiltered.body.data.items).toHaveLength(1);
    expect(resFiltered.body.data.items[0].code).toBe("EID10");
  });

  it("2. Computes accurate coupon statuses (Active, Inactive, Expired, Usage Limit Reached)", () => {
    expect(computeCouponStatus({ isActive: false, maxUses: 5, usedCount: 0, validUntil: null })).toBe("Inactive");
    expect(computeCouponStatus({ isActive: true, maxUses: 5, usedCount: 5, validUntil: null })).toBe("Usage Limit Reached");
    expect(computeCouponStatus({ isActive: true, maxUses: null, usedCount: 0, validUntil: new Date("2020-01-01T00:00:00Z") })).toBe("Expired");
    expect(computeCouponStatus({ isActive: true, maxUses: 5, usedCount: 1, validUntil: new Date("2099-12-31T00:00:00Z") })).toBe("Active");
  });

  it("3. Rejects redemption of expired or exhausted coupons via POST /coupons/validate", async () => {
    vi.spyOn(prisma.coupon, "findFirst").mockResolvedValue({
      id: couponId1,
      companyId: companyA,
      code: "OLD50",
      type: "FIXED",
      value: 50,
      minPurchase: 0,
      maxUses: 5,
      usedCount: 0,
      validUntil: new Date("2020-01-01T00:00:00Z"),
      isActive: true,
    } as any);

    const res = await runRouter(promotionsRouter, "POST", "/coupons/validate", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { code: "OLD50", subtotal: 1000 },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("Expired");
  });

  it("4. Validates duplicate coupon code (409) and invalid percentage discount (> 100)", async () => {
    const resPct = await runRouter(promotionsRouter, "POST", "/coupons", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bad Pct", code: "BAD150", type: "PERCENTAGE", value: 150 },
    });
    expect(resPct.status).toBe(400);

    vi.spyOn(prisma.coupon, "findFirst").mockResolvedValue({ id: couponId1 } as any);
    const resDup = await runRouter(promotionsRouter, "POST", "/coupons", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Eid Sale", code: "EID10", type: "FIXED", value: 10 },
    });
    expect(resDup.status).toBe(409);
  });

  it("5. Deactivates used coupons instead of hard-deleting, and hard-deletes unused coupons", async () => {
    vi.spyOn(prisma.coupon, "findFirst").mockResolvedValue({
      id: couponId1,
      companyId: companyA,
      code: "USED10",
      usedCount: 3,
    } as any);
    const updateSpy = vi.spyOn(prisma.coupon, "update").mockResolvedValue({ id: couponId1, isActive: false } as any);
    const deleteSpy = vi.spyOn(prisma.coupon, "delete").mockResolvedValue({ id: couponId1 } as any);

    const resUsed = await runRouter(promotionsRouter, "DELETE", `/coupons/${couponId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resUsed.status).toBe(200);
    expect(resUsed.body.archived).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith({ where: { id: couponId1 }, data: { isActive: false } });
    expect(deleteSpy).not.toHaveBeenCalled();

    vi.spyOn(prisma.coupon, "findFirst").mockResolvedValue({
      id: couponId2,
      companyId: companyA,
      code: "UNUSED10",
      usedCount: 0,
    } as any);
    const resUnused = await runRouter(promotionsRouter, "DELETE", `/coupons/${couponId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resUnused.status).toBe(200);
    expect(resUnused.body.archived).toBe(false);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: couponId2 } });
  });

  it("6. Enforces RBAC (403 for Cashier), authentication (401), and cross-company isolation", async () => {
    const resUnauth = await runRouter(promotionsRouter, "GET", "/coupons");
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(promotionsRouter, "DELETE", `/coupons/${couponId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashier.status).toBe(403);

    const findFirstSpy = vi.spyOn(prisma.coupon, "findFirst").mockResolvedValue(null);
    const resCross = await runRouter(promotionsRouter, "DELETE", `/coupons/${couponId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(findFirstSpy).toHaveBeenCalledWith({ where: { id: couponId1, companyId: companyB } });
    expect(resCross.status).toBe(404);
  });
});
