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

describe("Variant Attributes Module Operations — Scoping, Deduplication, RBAC & Safe Delete", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";
  const attrId = "attr-1111-1111-4111-811111111111";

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

  it("1. Lists variant attributes scoped strictly to companyId with search filter", async () => {
    const findManySpy = vi.spyOn(prisma.variantAttribute, "findMany").mockResolvedValue([
      {
        id: attrId,
        companyId: companyA,
        name: "small",
        values: "S",
        isActive: true,
        createdAt: new Date(),
      },
    ] as any);

    const res = await runRouter(catalogRouter, "GET", "/variant-attributes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "small" },
    });

    expect(res.status).toBe(200);
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          OR: expect.any(Array),
        }),
      })
    );
    expect(res.body.data.items).toHaveLength(1);
  });

  it("2. Creates a variant attribute, deduplicates values, and rejects duplicate names (409)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: attrId } as any);
    const createSpy = vi.spyOn(prisma.variantAttribute, "create").mockResolvedValue({
      id: attrId,
      companyId: companyA,
      name: "Size",
      values: "S, M, L",
      isActive: true,
    } as any);

    const okRes = await runRouter(catalogRouter, "POST", "/variant-attributes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Size", values: "S, M, s, L,  " },
    });
    expect(okRes.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: companyA,
          name: "Size",
          values: "S, M, L",
        }),
      })
    );

    const dupRes = await runRouter(catalogRouter, "POST", "/variant-attributes", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Size", values: "XL" },
    });
    expect(dupRes.status).toBe(409);
  });

  it("3. Updates an existing variant attribute for the authenticated company (200)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst").mockResolvedValueOnce({
      id: attrId,
      companyId: companyA,
      name: "Color",
      values: "Black",
      isActive: true,
    } as any);
    const updateSpy = vi.spyOn(prisma.variantAttribute, "update").mockResolvedValue({
      id: attrId,
      companyId: companyA,
      name: "Color",
      values: "Black, Navy",
      isActive: true,
    } as any);

    const res = await runRouter(catalogRouter, "PUT", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Color", values: "Black, Navy, black" },
    });

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: attrId },
        data: expect.objectContaining({ values: "Black, Navy" }),
      })
    );
  });

  it("4. Deletes an unused variant attribute cleanly (200)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst").mockResolvedValue({
      id: attrId,
      companyId: companyA,
      name: "Unused Attr",
      values: "XXXL",
      isActive: true,
    } as any);
    vi.spyOn(prisma.productVariant, "count").mockResolvedValue(0);
    vi.spyOn(prisma.product, "count").mockResolvedValue(0);
    const deleteSpy = vi.spyOn(prisma.variantAttribute, "delete").mockResolvedValue({ id: attrId } as any);

    const res = await runRouter(catalogRouter, "DELETE", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith({ where: { id: attrId } });
  });

  it("5. Blocks deleting a variant attribute whose values are used by existing product variants (409)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst").mockResolvedValue({
      id: attrId,
      companyId: companyA,
      name: "Size",
      values: "S, M",
      isActive: true,
    } as any);
    vi.spyOn(prisma.productVariant, "count").mockResolvedValue(3);
    vi.spyOn(prisma.product, "count").mockResolvedValue(0);
    const deleteSpy = vi.spyOn(prisma.variantAttribute, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/3 product variant\(s\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("6. Blocks deleting a variant attribute whose values are used by product fabric/season/gender (409)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst").mockResolvedValue({
      id: attrId,
      companyId: companyA,
      name: "Fabric",
      values: "Silk, Cotton",
      isActive: true,
    } as any);
    vi.spyOn(prisma.productVariant, "count").mockResolvedValue(0);
    vi.spyOn(prisma.product, "count").mockResolvedValue(2);
    const deleteSpy = vi.spyOn(prisma.variantAttribute, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/2 product\(s\)/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("7. Rejects unauthorized deletion for CASHIER role (403)", async () => {
    const res = await runRouter(catalogRouter, "DELETE", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
    });
    expect(res.status).toBe(403);
  });

  it("8. Rejects cross-company deletion attempt (404 due to strict companyId isolation)", async () => {
    vi.spyOn(prisma.variantAttribute, "findFirst").mockResolvedValue(null);
    const deleteSpy = vi.spyOn(prisma.variantAttribute, "delete");

    const res = await runRouter(catalogRouter, "DELETE", `/variant-attributes/${attrId}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.status).toBe(404);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});
