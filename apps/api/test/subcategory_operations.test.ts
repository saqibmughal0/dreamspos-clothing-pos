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

describe("Sub Category Module Operations — Scoping, CRUD, RBAC & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const catId = "cat-1111-1111-4111-8111-111111111111";
  const subId = "sub-1111-1111-4111-8111-111111111111";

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

  it("1. Lists sub-categories with company-scoped exclusion and search filter", async () => {
    const findManySpy = vi.spyOn(prisma.subCategory, "findMany").mockResolvedValue([
      {
        id: subId,
        categoryId: catId,
        name: "silk",
        code: "1212",
        description: "Fine silk",
        category: { id: catId, name: "Silk", isActive: true, _count: { products: 1 } },
      },
    ] as any);

    const res = await runRouter(catalogRouter, "GET", "/subcategories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "1212" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          NOT: {
            category: {
              products: {
                some: { companyId: { not: companyA } },
                none: { companyId: companyA },
              },
            },
          },
          OR: expect.any(Array),
        }),
      })
    );
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe("silk");
  });

  it("2. Creates a sub-category when parent category exists and is accessible (201)", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Silk" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const createSpy = vi.spyOn(prisma.subCategory, "create").mockResolvedValue({
      id: subId,
      categoryId: catId,
      name: "Raw Silk",
      code: "RS-01",
      description: "Premium weave",
      category: { id: catId, name: "Silk", isActive: true },
    } as any);

    const res = await runRouter(catalogRouter, "POST", "/subcategories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId, name: "Raw Silk", code: "rs-01", description: "Premium weave" },
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          categoryId: catId,
          name: "Raw Silk",
          code: "RS-01",
        }),
      })
    );
  });

  it("3. Rejects creating a sub-category under another company's exclusive parent category (403)", async () => {
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId, name: "Other Co Cat" } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0).mockResolvedValueOnce(2);
    const createSpy = vi.spyOn(prisma.subCategory, "create");

    const res = await runRouter(catalogRouter, "POST", "/subcategories", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId, name: "Sneaky Sub" },
    });

    expect(res.status).toBe(403);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("4. Updates an existing sub-category with valid data (200)", async () => {
    vi.spyOn(prisma.subCategory, "findUnique").mockResolvedValue({ id: subId, categoryId: catId, name: "Old" } as any);
    vi.spyOn(prisma.product, "count")
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0);
    vi.spyOn(prisma.category, "findUnique").mockResolvedValue({ id: catId } as any);
    const updateSpy = vi.spyOn(prisma.subCategory, "update").mockResolvedValue({
      id: subId,
      categoryId: catId,
      name: "Updated Silk",
      code: "1212",
      description: "Updated desc",
      category: { id: catId, name: "Silk", isActive: true },
    } as any);

    const res = await runRouter(catalogRouter, "PUT", `/subcategories/${subId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { categoryId: catId, name: "Updated Silk", code: "1212", description: "Updated desc" },
    });

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: subId },
      })
    );
  });

  it("5. Deletes an unused sub-category cleanly without touching its parent category (200)", async () => {
    vi.spyOn(prisma.subCategory, "findUnique").mockResolvedValue({
      id: subId,
      categoryId: catId,
      name: "Unused Sub",
      category: { id: catId, name: "Silk" },
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0);
    const deleteSubSpy = vi.spyOn(prisma.subCategory, "delete").mockResolvedValue({ id: subId } as any);
    const deleteCatSpy = vi.spyOn(prisma.category, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/subcategories/${subId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(deleteSubSpy).toHaveBeenCalledWith({ where: { id: subId } });
    expect(deleteCatSpy).not.toHaveBeenCalled();
  });

  it("6. Blocks deleting a referenced sub-category on FK constraint error (409) without exposing raw SQL", async () => {
    vi.spyOn(prisma.subCategory, "findUnique").mockResolvedValue({
      id: subId,
      categoryId: catId,
      name: "Referenced Sub",
      category: { id: catId, name: "Silk" },
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.subCategory, "delete").mockRejectedValue(
      Object.assign(new Error("Foreign key constraint failed on the field: `sub_category_id`"), {
        code: "P2003",
      })
    );

    const res = await runRouter(catalogRouter, "DELETE", `/subcategories/${subId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/referenced by existing products or business records/i);
    expect(res.body.message).not.toMatch(/Foreign key constraint failed/i);
  });

  it("7. Rejects unauthorized sub-category deletion for CASHIER role (403)", async () => {
    const res = await runRouter(catalogRouter, "DELETE", `/subcategories/${subId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(res.status).toBe(403);
  });

  it("8. Rejects cross-company sub-category deletion attempt (403)", async () => {
    vi.spyOn(prisma.subCategory, "findUnique").mockResolvedValue({
      id: subId,
      categoryId: catId,
      name: "Other Co Sub",
      category: { id: catId, name: "Shared" },
    } as any);
    vi.spyOn(prisma.product, "count").mockResolvedValueOnce(2);
    const deleteSpy = vi.spyOn(prisma.subCategory, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/subcategories/${subId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/another company/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
