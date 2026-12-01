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

describe("Brands Module Operations — Scoping, CRUD, RBAC & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const brandId = "brand-1111-1111-4111-8111-111111111111";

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

  it("1. Lists brands with company-scoped active product counts, cross-company exclusion, and search filter", async () => {
    const findManySpy = vi.spyOn(prisma.brand, "findMany").mockResolvedValue([
      {
        id: brandId,
        name: "M. Bilal",
        description: "Signature label",
        createdAt: new Date(),
        _count: { products: 3 },
      },
    ] as any);

    const res = await runRouter(catalogRouter, "GET", "/brands", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Bilal" },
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
    expect(res.body.data.items[0]._count.products).toBe(3);
  });

  it("2. Creates a brand (201) and handles duplicate brand names cleanly (409)", async () => {
    vi.spyOn(prisma.brand, "create")
      .mockResolvedValueOnce({ id: brandId, name: "New Label", description: "Desc" } as any)
      .mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

    const okRes = await runRouter(catalogRouter, "POST", "/brands", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "New Label", description: "Desc" },
    });
    expect(okRes.status).toBe(201);

    const dupRes = await runRouter(catalogRouter, "POST", "/brands", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "New Label" },
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.message).toMatch(/already exists/i);
  });

  it("3. Updates an accessible brand (200) and blocks cross-company modification (403)", async () => {
    vi.spyOn(prisma.brand, "findUnique").mockResolvedValue({ id: brandId, name: "Brand X" } as any);
    vi.spyOn(prisma.product, "count")
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(2);
    vi.spyOn(prisma.brand, "update").mockResolvedValue({
      id: brandId,
      name: "Brand X Updated",
      description: "Updated",
    } as any);

    const okRes = await runRouter(catalogRouter, "PUT", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Brand X Updated", description: "Updated" },
    });
    expect(okRes.status).toBe(200);

    const crossRes = await runRouter(catalogRouter, "PUT", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Hijack" },
    });
    expect(crossRes.status).toBe(403);
  });

  it("4. Deletes an unused brand cleanly (200)", async () => {
    vi.spyOn(prisma.brand, "findUnique").mockResolvedValue({ id: brandId, name: "Unused Brand" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.brand, "delete").mockResolvedValue({ id: brandId } as any);

    const res = await runRouter(catalogRouter, "DELETE", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: brandId } });
  });

  it("5. Blocks deleting a brand referenced by products (409) without modifying products", async () => {
    vi.spyOn(prisma.brand, "findUnique").mockResolvedValue({ id: brandId, name: "M. Bilal" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(4).mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.brand, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/4 product\(s\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("6. Handles Prisma P2003 foreign-key error safely (409) without exposing raw DB text", async () => {
    vi.spyOn(prisma.brand, "findUnique").mockResolvedValue({ id: brandId, name: "FK Brand" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    vi.spyOn(prisma.brand, "delete").mockRejectedValue(
      Object.assign(new Error("Foreign key constraint failed on `products_brand_id_fkey`"), { code: "P2003" })
    );

    const res = await runRouter(catalogRouter, "DELETE", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).not.toMatch(/products_brand_id_fkey/i);
  });

  it("7. Rejects unauthorized brand deletion for CASHIER role (403)", async () => {
    const res = await runRouter(catalogRouter, "DELETE", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(res.status).toBe(403);
  });

  it("8. Rejects cross-company brand deletion attempt (403)", async () => {
    vi.spyOn(prisma.brand, "findUnique").mockResolvedValue({ id: brandId, name: "Other Co Brand" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(2);
    const deleteSpy = vi.spyOn(prisma.brand, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/brands/${brandId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/another company/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
