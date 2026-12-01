import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import {
  promotionsRouter,
  computeDiscountStatus,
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

describe("Discounts Operations — List, Status, Create, Validate, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const discountId1 = "d1d1d1d1-0001-4001-8001-d1d1d1d1d1d1";
  const discountId2 = "d2d2d2d2-0002-4002-8002-d2d2d2d2d2d2";
  const planId1 = "p1p1p1p1-0001-4001-8001-p1p1p1p1p1p1";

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

  const makeDiscount = (overrides = {}) => ({
    id: discountId1,
    companyId: companyA,
    planId: planId1,
    name: "Wholesale",
    type: "FIXED",
    value: 50,
    validFrom: null,
    validUntil: new Date("2099-12-31T00:00:00Z"),
    isActive: true,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    plan: { id: planId1, name: "Wholesale", isActive: true },
    ...overrides,
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Loads company-scoped discounts with effectiveStatus and linked plan", async () => {
    const findManySpy = vi.spyOn(prisma.discount, "findMany").mockResolvedValue([
      makeDiscount(),
      makeDiscount({
        id: discountId2,
        name: "Old Promo",
        type: "PERCENTAGE",
        value: 15,
        validUntil: new Date("2020-01-01T00:00:00Z"),
      }),
    ] as any);

    const res = await runRouter(promotionsRouter, "GET", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: companyA } })
    );
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0].effectiveStatus).toBe("Active");
    expect(res.body.data.items[0].value).toBe(50);
    expect(res.body.data.items[0].plan.name).toBe("Wholesale");
    expect(res.body.data.items[1].effectiveStatus).toBe("Expired");
  });

  it("2. Returns empty list gracefully when no discounts exist", async () => {
    vi.spyOn(prisma.discount, "findMany").mockResolvedValue([]);

    const res = await runRouter(promotionsRouter, "GET", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(0);
  });

  it("3. computeDiscountStatus distinguishes Active, Inactive, Expired, and Scheduled", () => {
    expect(computeDiscountStatus({ isActive: false })).toBe("Inactive");
    expect(
      computeDiscountStatus({ isActive: true, validFrom: new Date("2099-01-01T00:00:00Z") })
    ).toBe("Scheduled");
    expect(
      computeDiscountStatus({ isActive: true, validUntil: new Date("2020-01-01T00:00:00Z") })
    ).toBe("Expired");
    expect(
      computeDiscountStatus({ isActive: true, validUntil: new Date("2099-12-31T00:00:00Z") })
    ).toBe("Active");
  });

  it("4. Search filter matches discount name or linked plan name", async () => {
    vi.spyOn(prisma.discount, "findMany").mockResolvedValue([
      makeDiscount({ id: discountId1, name: "Wholesale", plan: { id: planId1, name: "Wholesale" } }),
      makeDiscount({ id: discountId2, name: "Eid Special", plan: null }),
    ] as any);

    const res = await runRouter(promotionsRouter, "GET", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "eid" },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe("Eid Special");
  });

  it("5. POST validates name, value, percentage limit, date range, cross-company planId, and duplicates", async () => {
    const resMissing = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "", value: 10 },
    });
    expect(resMissing.status).toBe(400);

    const resPct = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Over 100", type: "PERCENTAGE", value: 120 },
    });
    expect(resPct.status).toBe(400);

    const resDates = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: {
        name: "Bad Dates",
        type: "FIXED",
        value: 50,
        validFrom: "2026-12-10",
        validUntil: "2026-12-01",
      },
    });
    expect(resDates.status).toBe(400);

    // Cross-company or missing planId -> 404
    vi.spyOn(prisma.discountPlan, "findFirst").mockResolvedValueOnce(null);
    const resPlanMissing = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Cross Plan", planId: "other-co-plan", type: "FIXED", value: 50 },
    });
    expect(resPlanMissing.status).toBe(404);

    // Duplicate name -> 409
    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(makeDiscount() as any);
    const resDup = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Wholesale", type: "FIXED", value: 50 },
    });
    expect(resDup.status).toBe(409);
  });

  it("6. POST /discounts/validate rejects expired/inactive discounts and computes valid discount amounts", async () => {
    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(
      makeDiscount({ validUntil: new Date("2020-01-01T00:00:00Z") }) as any
    );
    const resExpired = await runRouter(promotionsRouter, "POST", "/discounts/validate", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { discountId: discountId1, subtotal: 1000 },
    });
    expect(resExpired.status).toBe(400);
    expect(resExpired.body.message).toMatch(/Expired/i);

    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(
      makeDiscount({ type: "PERCENTAGE", value: 10 }) as any
    );
    const resValid = await runRouter(promotionsRouter, "POST", "/discounts/validate", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { discountId: discountId1, subtotal: 500 },
    });
    expect(resValid.status).toBe(200);
    expect(resValid.body.data.discountAmount).toBe(50);
  });

  it("7. DELETE deactivates active plan-linked discount and hard-deletes unlinked discount", async () => {
    // Plan-linked & active -> deactivate
    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(makeDiscount() as any);
    const updateSpy = vi.spyOn(prisma.discount, "update").mockResolvedValueOnce(
      makeDiscount({ isActive: false }) as any
    );
    const resDeact = await runRouter(promotionsRouter, "DELETE", `/discounts/${discountId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeact.status).toBe(200);
    expect(resDeact.body.deactivated).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ data: { isActive: false } }));

    // Unlinked -> hard delete
    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(
      makeDiscount({ planId: null }) as any
    );
    const deleteSpy = vi.spyOn(prisma.discount, "delete").mockResolvedValueOnce(
      makeDiscount({ planId: null }) as any
    );
    const resDel = await runRouter(promotionsRouter, "DELETE", `/discounts/${discountId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDel.status).toBe(200);
    expect(resDel.body.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("8. Enforces 401 Auth, 403 RBAC for Cashier, and 404 cross-company isolation", async () => {
    const resUnauth = await runRouter(promotionsRouter, "GET", "/discounts", {});
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(promotionsRouter, "POST", "/discounts", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test", type: "FIXED", value: 10 },
    });
    expect(resCashier.status).toBe(403);

    vi.spyOn(prisma.discount, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(promotionsRouter, "DELETE", `/discounts/${discountId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });
});
