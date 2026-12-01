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

describe("Category Module Operations — Scoping, Search, RBAC & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const catId = "cat-1111-1111-4111-8111-111111111111";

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

  it("1. Lists categories with company-scoped active product counts and search filter", async () => {
    const findManySpy = vi.spyOn(prisma.category, "findMany").mockResolvedValue([
      {
        id: catId,
        name: "Silk",
        code: "SILK-01",
        slug: "silk",
        isActive: true,
        createdAt: new Date(),
        _count: { products: 2, subCategories: 0 },
      },
    ] as any);

    const res = await runRouter(catalogRouter, "GET", "/categories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Silk" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          _count: {
            select: {
              products: { where: { companyId: companyA, isActive: true } },
              subCategories: true,
            },
          },
        },
      })
    );
    expect(res.body.data.items[0]._count.products).toBe(2);
  });

  it("2. Rejects unauthorized category deletion for CASHIER role (403)", async () => {
    const res = await runRouter(catalogRouter, "DELETE", `/categories/${catId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(res.status).toBe(403);
  });

  it("3. Deletes an unused category cleanly when zero products and zero subcategories reference it", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Unused" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    vi.spyOn(prisma.subCategory, "count").mockResolvedValue(0);
    const deleteSpy = vi.spyOn(prisma.category, "delete").mockResolvedValue({ id: catId } as any);

    const res = await runRouter(catalogRouter, "DELETE", `/categories/${catId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: catId } });
  });

  it("4. Blocks deleting a category linked to products (409) without deleting it", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Silk" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    vi.spyOn(prisma.subCategory, "count").mockResolvedValue(0);
    const deleteSpy = vi.spyOn(prisma.category, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/categories/${catId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/3 product\(s\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("5. Blocks deleting a category linked to subcategories (409) preventing cascade deletion", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Apparel" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    vi.spyOn(prisma.subCategory, "count").mockResolvedValue(2);
    const deleteSpy = vi.spyOn(prisma.category, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/categories/${catId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/2 subcategory\(ies\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("6. Blocks cross-company category deletion when another company's products reference it (403)", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Shared" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    vi.spyOn(prisma.subCategory, "count").mockResolvedValue(0);
    const deleteSpy = vi.spyOn(prisma.category, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/categories/${catId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/another company/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
