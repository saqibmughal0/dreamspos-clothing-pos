import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { promotionsRouter, computeGiftCardStatus } from "../src/modules/promotions/promotions.routes";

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

describe("Gift Cards Operations — List, Status, Issue, Validate, Safe Revoke & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const companyB = "bbbb2222-2222-4222-8222-222222222222";
  const gcId1 = "11111111-1111-4111-8111-111111111111";
  const gcId2 = "22222222-2222-4222-8222-222222222222";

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

  it("1. Loads real company-scoped gift cards from GET /promotions/gift-cards", async () => {
    const findManySpy = vi.spyOn(prisma.giftCard, "findMany").mockResolvedValue([
      {
        id: gcId1,
        companyId: companyA,
        customerId: null,
        cardNumber: "GC-2026-001",
        initialBalance: 500,
        currentBalance: 500,
        issuedDate: new Date("2026-11-30T00:00:00Z"),
        expiryDate: new Date("2099-12-31T00:00:00Z"),
        status: "ACTIVE",
        createdAt: new Date("2026-11-30T00:00:00Z"),
      },
    ] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([] as any);

    const res = await runRouter(promotionsRouter, "GET", "/gift-cards", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: companyA } }));
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      cardNumber: "GC-2026-001",
      customerName: "Walk-in Customer",
      initialBalance: 500,
      currentBalance: 500,
      status: "ACTIVE",
    });
  });

  it("2. Handles empty gift card list cleanly", async () => {
    vi.spyOn(prisma.giftCard, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.customer, "findMany").mockResolvedValue([] as any);

    const res = await runRouter(promotionsRouter, "GET", "/gift-cards", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
  });

  it("3. Computes accurate gift card statuses (ACTIVE, EXPIRED, REVOKED, EXHAUSTED)", () => {
    expect(computeGiftCardStatus({ status: "REVOKED", currentBalance: 500, expiryDate: null })).toBe("REVOKED");
    expect(computeGiftCardStatus({ status: "ACTIVE", currentBalance: 0, expiryDate: null })).toBe("EXHAUSTED");
    expect(computeGiftCardStatus({ status: "ACTIVE", currentBalance: 500, expiryDate: new Date("2020-01-01T00:00:00Z") })).toBe("EXPIRED");
    expect(computeGiftCardStatus({ status: "ACTIVE", currentBalance: 500, expiryDate: new Date("2099-12-31T00:00:00Z") })).toBe("ACTIVE");
  });

  it("4. Rejects expired card redemption and insufficient balance via POST /gift-cards/validate", async () => {
    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue({
      id: gcId1,
      companyId: companyA,
      cardNumber: "GC-EXP",
      initialBalance: 500,
      currentBalance: 500,
      expiryDate: new Date("2020-01-01T00:00:00Z"),
      status: "ACTIVE",
    } as any);

    const resExp = await runRouter(promotionsRouter, "POST", "/gift-cards/validate", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { cardNumber: "GC-EXP", amount: 100 },
    });
    expect(resExp.status).toBe(400);
    expect(resExp.body.message).toContain("EXPIRED");

    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue({
      id: gcId2,
      companyId: companyA,
      cardNumber: "GC-LOW",
      initialBalance: 500,
      currentBalance: 200,
      expiryDate: new Date("2099-12-31T00:00:00Z"),
      status: "ACTIVE",
    } as any);

    const resLow = await runRouter(promotionsRouter, "POST", "/gift-cards/validate", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { cardNumber: "GC-LOW", amount: 300 },
    });
    expect(resLow.status).toBe(400);
    expect(resLow.body.message).toContain("Insufficient gift card balance");
  });

  it("5. Prevents duplicate gift card issuance (409) and creates valid card with matching initial/current balance", async () => {
    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue({ id: gcId1 } as any);
    const resDup = await runRouter(promotionsRouter, "POST", "/gift-cards", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { cardNumber: "GC-2026-001", initialBalance: 500 },
    });
    expect(resDup.status).toBe(409);

    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue(null);
    const createSpy = vi.spyOn(prisma.giftCard, "create").mockResolvedValue({
      id: gcId2,
      cardNumber: "GC-2026-NEW",
      initialBalance: 1000,
      currentBalance: 1000,
      status: "ACTIVE",
    } as any);

    const resOk = await runRouter(promotionsRouter, "POST", "/gift-cards", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { cardNumber: "gc-2026-new", initialBalance: 1000 },
    });
    expect(resOk.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: companyA,
          cardNumber: "GC-2026-NEW",
          initialBalance: 1000,
          currentBalance: 1000,
        }),
      })
    );
  });

  it("6. Revokes gift cards with redemption history instead of deleting, and blocks duplicate revocation", async () => {
    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue({
      id: gcId1,
      companyId: companyA,
      cardNumber: "GC-USED",
      initialBalance: 500,
      currentBalance: 250,
      status: "ACTIVE",
    } as any);
    const updateSpy = vi.spyOn(prisma.giftCard, "update").mockResolvedValue({ id: gcId1, status: "REVOKED" } as any);
    const deleteSpy = vi.spyOn(prisma.giftCard, "delete").mockResolvedValue({ id: gcId1 } as any);

    const resUsed = await runRouter(promotionsRouter, "DELETE", `/gift-cards/${gcId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resUsed.status).toBe(200);
    expect(resUsed.body.archived).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith({ where: { id: gcId1 }, data: { status: "REVOKED" } });
    expect(deleteSpy).not.toHaveBeenCalled();

    vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue({
      id: gcId1,
      companyId: companyA,
      status: "REVOKED",
    } as any);
    const resAgain = await runRouter(promotionsRouter, "DELETE", `/gift-cards/${gcId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resAgain.status).toBe(400);
    expect(resAgain.body.message).toContain("already revoked");
  });

  it("7. Enforces RBAC (403 for Cashier), auth (401), and cross-company isolation", async () => {
    const resUnauth = await runRouter(promotionsRouter, "GET", "/gift-cards");
    expect(resUnauth.status).toBe(401);

    const resCashier = await runRouter(promotionsRouter, "DELETE", `/gift-cards/${gcId1}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(resCashier.status).toBe(403);

    const findFirstSpy = vi.spyOn(prisma.giftCard, "findFirst").mockResolvedValue(null);
    const resCross = await runRouter(promotionsRouter, "DELETE", `/gift-cards/${gcId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(findFirstSpy).toHaveBeenCalledWith({ where: { id: gcId1, companyId: companyB } });
    expect(resCross.status).toBe(404);
  });
});
