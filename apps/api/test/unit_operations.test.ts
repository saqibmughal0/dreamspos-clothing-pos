import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";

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

describe("Units Module Operations — Scoping, CRUD, RBAC & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const unitId = "unit-1111-1111-4111-8111-111111111111";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const cashierTokenA = jwt.sign(
    { id: "cashier-a", companyId: companyA, storeId: "store-a", role: UserRole.CASHIER, email: "cashier@a.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Lists units with company-scoped active product counts, cross-company exclusion, and search filter", async () => {
    const findManySpy = vi.spyOn(prisma.unit, "findMany").mockResolvedValue([
      {
        id: unitId,
        name: "SHIRTS",
        shortName: "SH",
        allowDecimal: false,
        createdAt: new Date(),
        _count: { products: 2 },
      },
    ] as any);

    const res = await runRouter(catalogRouter, "GET", "/units", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "SH" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          NOT: {
            products: {
              some: { companyId: { not: companyA } },
              none: { companyId: companyA },
            },
          },
          OR: expect.any(Array),
        }),
        include: {
          _count: {
            select: {
              products: { where: { companyId: companyA, isActive: true } },
            },
          },
        },
      })
    );
    expect(res.body.data.items[0]._count.products).toBe(2);
  });

  it("2. Creates a unit (201) and handles duplicate unit names cleanly (409)", async () => {
    vi.spyOn(prisma.unit, "create")
      .mockResolvedValueOnce({ id: unitId, name: "Meter", shortName: "m", allowDecimal: true } as any)
      .mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

    const okRes = await runRouter(catalogRouter, "POST", "/units", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Meter", shortName: "m", allowDecimal: true },
    });
    expect(okRes.status).toBe(201);

    const dupRes = await runRouter(catalogRouter, "POST", "/units", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Meter", shortName: "m" },
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.message).toMatch(/already exists/i);
  });

  it("3. Updates an accessible unit (200) and rejects cross-company modification (403)", async () => {
    vi.spyOn(prisma.unit, "findUnique").mockResolvedValue({ id: unitId, name: "Piece" } as any);
    vi.spyOn(prisma.product, "count")
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(3);
    vi.spyOn(prisma.unit, "update").mockResolvedValue({
      id: unitId,
      name: "Piece Updated",
      shortName: "Pcs",
      allowDecimal: false,
    } as any);

    const okRes = await runRouter(catalogRouter, "PUT", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Piece Updated", shortName: "Pcs" },
    });
    expect(okRes.status).toBe(200);

    const crossRes = await runRouter(catalogRouter, "PUT", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Hijack" },
    });
    expect(crossRes.status).toBe(403);
  });

  it("4. Deletes an unused unit cleanly (200)", async () => {
    vi.spyOn(prisma.unit, "findUnique").mockResolvedValue({
      id: unitId,
      name: "Unused Unit",
      shortName: "UU",
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.unit, "delete").mockResolvedValue({ id: unitId } as any);

    const res = await runRouter(catalogRouter, "DELETE", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: unitId } });
  });

  it("5. Blocks deleting a unit referenced by products (409) without modifying products", async () => {
    vi.spyOn(prisma.unit, "findUnique").mockResolvedValue({
      id: unitId,
      name: "M. Bilal",
      shortName: "MB",
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.unit, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/currently used by 2 existing product\(s\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("6. Handles Prisma P2003 foreign-key error safely (409) without exposing raw DB text", async () => {
    vi.spyOn(prisma.unit, "findUnique").mockResolvedValue({
      id: unitId,
      name: "FK Unit",
      shortName: "FK",
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    vi.spyOn(prisma.unit, "delete").mockRejectedValue(
      Object.assign(new Error("Foreign key constraint failed on `products_unit_id_fkey`"), { code: "P2003" })
    );

    const res = await runRouter(catalogRouter, "DELETE", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).not.toMatch(/products_unit_id_fkey/i);
  });

  it("7. Rejects unauthorized unit deletion for CASHIER role (403)", async () => {
    const res = await runRouter(catalogRouter, "DELETE", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(res.status).toBe(403);
  });

  it("8. Rejects cross-company unit deletion attempt (403)", async () => {
    vi.spyOn(prisma.unit, "findUnique").mockResolvedValue({
      id: unitId,
      name: "Other Co Unit",
      shortName: "OC",
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const deleteSpy = vi.spyOn(prisma.unit, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/units/${unitId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/another company/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
