import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { customerRouter } from "../src/modules/customers/customer.routes";
import { errorHandler } from "../src/middleware/errorHandler";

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
        errorHandler(err, req, res, () => {
          resolve({ status: 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Customers Module Operations — List, Search, Status, Add, View, Edit, Safe Delete & Security", () => {
  const companyA = "aaaa1111-1111-4111-8111-aaaaaaaaaaaa";
  const companyB = "bbbb2222-2222-4222-8222-bbbbbbbbbbbb";
  const custId1 = "cust1111-1111-4111-8111-111111111111";
  const custId2 = "cust2222-2222-4222-8222-222222222222";

  const adminTokenA = jwt.sign(
    { id: "admin-a", companyId: companyA, storeId: "store-a", role: UserRole.ADMIN, email: "admin@a.local" },
    config.jwt.secret
  );
  const managerTokenA = jwt.sign(
    { id: "mgr-a", companyId: companyA, storeId: "store-a", role: UserRole.STORE_MANAGER, email: "mgr@a.local" },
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

  it("1. Empty Customer list returns [] with company isolation and Inactive filter returns []", async () => {
    const findSpy = vi.spyOn(prisma.customer, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.customer, "count").mockResolvedValue(0);

    const res = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([]);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: companyA }) })
    );

    const resInactive = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { status: "INACTIVE" },
    });
    expect(resInactive.status).toBe(200);
    expect(resInactive.body.data.items).toEqual([]);
  });

  it("2. Lists customers with search across name, email, phone, taxNumber", async () => {
    const findSpy = vi.spyOn(prisma.customer, "findMany").mockResolvedValue([
      {
        id: custId1,
        companyId: companyA,
        name: "Walk-in Customer",
        email: "walkin@clothingpos.com",
        phone: "000-000-0000",
        address: null,
        taxNumber: null,
        loyaltyPoints: 0,
        loyaltyTier: "BRONZE",
        creditLimit: 0,
        openingBalance: 0,
        currentBalance: 0,
        createdAt: new Date("2026-11-30T08:00:00Z"),
        sales: [{ id: "s1", totalAmount: 2500 }],
      },
    ] as any);
    vi.spyOn(prisma.customer, "count").mockResolvedValue(1);

    const res = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { search: "Walk-in" },
    });

    expect(res.status).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          OR: expect.any(Array),
        }),
      })
    );
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe("Walk-in Customer");
    expect(res.body.data.items[0].totalOrders).toBe(1);
    expect(res.body.data.items[0].totalPurchases).toBe(2500);
  });

  it("3. POST /customers requires valid phone, validates customerType, and creates customer", async () => {
    // Short name -> 400
    const resShort = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "A", phone: "03001234567", customerType: "WHOLESALE" },
    });
    expect(resShort.status).toBe(400);

    // Invalid email -> 400
    const resBadEmail = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bilal Ahmed", email: "not-an-email", phone: "03001234567", customerType: "WHOLESALE" },
    });
    expect(resBadEmail.status).toBe(400);

    // Missing/empty phone -> 400
    const resNoPhone = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bilal Ahmed", email: "", phone: "   ", customerType: "WHOLESALE" },
    });
    expect(resNoPhone.status).toBe(400);
    expect(resNoPhone.body.message).toBe("Phone number is required.");

    // Invalid phone format -> 400
    const resBadPhone = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bilal Ahmed", phone: "123", customerType: "WHOLESALE" },
    });
    expect(resBadPhone.status).toBe(400);

    // Missing customerType -> 400
    const resMissingType = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bilal Ahmed", phone: "03001234567" },
    });
    expect(resMissingType.status).toBe(400);
    expect(resMissingType.body.message).toBe("Please select a customer type.");

    // Invalid customerType -> 400
    const resBadType = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      body: { name: "Bilal Ahmed", phone: "03001234567", customerType: "VIP_GOLD" },
    });
    expect(resBadType.status).toBe(400);

    // Valid customer with Pakistani phone and WHOLESALE type -> 201
    const createSpy = vi.spyOn(prisma.customer, "create").mockResolvedValueOnce({
      id: custId2,
      companyId: companyA,
      name: "Bilal Ahmed",
      customerType: "WHOLESALE",
      email: null,
      phone: "+923001234567",
      address: null,
      taxNumber: null,
      loyaltyPoints: 0,
      loyaltyTier: "BRONZE",
      creditLimit: 0,
      openingBalance: 0,
      currentBalance: 0,
      createdAt: new Date(),
    } as any);

    const resOk = await runRouter(customerRouter, "POST", "/", {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Bilal Ahmed", email: "", phone: "+923001234567", customerType: "WHOLESALE" },
    });
    expect(resOk.status).toBe(201);
    expect(resOk.body.data.name).toBe("Bilal Ahmed");
    expect(resOk.body.data.phone).toBe("+923001234567");
    expect(resOk.body.data.customerType).toBe("WHOLESALE");
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customerType: "WHOLESALE" }),
      })
    );
  });

  it("4. GET /customers/:id returns customer details and 404 for cross-company", async () => {
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId1,
      companyId: companyA,
      name: "Walk-in Customer",
      email: "walkin@clothingpos.com",
      phone: "000-000-0000",
      address: "Lahore",
      taxNumber: null,
      loyaltyPoints: 10,
      loyaltyTier: "BRONZE",
      creditLimit: 5000,
      openingBalance: 0,
      currentBalance: 0,
      createdAt: new Date("2026-11-30T08:00:00Z"),
      sales: [],
    } as any);
    vi.spyOn(prisma.quotation, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.giftCard, "count").mockResolvedValueOnce(0);

    const resOk = await runRouter(customerRouter, "GET", `/${custId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Walk-in Customer");

    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(customerRouter, "GET", `/${custId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resCross.status).toBe(404);
  });

  it("5. PUT /customers/:id enforces company isolation, validates email, and updates customer", async () => {
    // Cross-company -> 404
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce(null);
    const resCross = await runRouter(customerRouter, "PUT", `/${custId1}`, {
      headers: { authorization: `Bearer ${adminTokenB}` },
      body: { name: "Hijacked" },
    });
    expect(resCross.status).toBe(404);

    // Valid update -> 200
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId2,
      companyId: companyA,
      name: "Old Name",
      email: null,
      phone: null,
      address: null,
      taxNumber: null,
      creditLimit: 0,
    } as any);
    vi.spyOn(prisma.customer, "update").mockResolvedValueOnce({
      id: custId2,
      name: "Updated Name",
      customerType: "SUPER_WHOLESALE",
      email: "updated@example.com",
      phone: "03001234567",
      address: "Karachi",
    } as any);

    const resOk = await runRouter(customerRouter, "PUT", `/${custId2}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
      body: {
        name: "Updated Name",
        customerType: "SUPER_WHOLESALE",
        email: "updated@example.com",
        phone: "03001234567",
        address: "Karachi",
      },
    });
    expect(resOk.status).toBe(200);
    expect(resOk.body.data.name).toBe("Updated Name");
    expect(resOk.body.data.customerType).toBe("SUPER_WHOLESALE");

    // Legacy customer with null phone can still update other fields safely
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId1,
      companyId: companyA,
      name: "Legacy Buyer",
      email: null,
      phone: null,
      address: null,
      taxNumber: null,
      creditLimit: 0,
    } as any);
    vi.spyOn(prisma.customer, "update").mockResolvedValueOnce({
      id: custId1,
      name: "Legacy Buyer Updated",
      phone: null,
      address: "Lahore",
    } as any);

    const resLegacy = await runRouter(customerRouter, "PUT", `/${custId1}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
      body: { name: "Legacy Buyer Updated", phone: "", address: "Lahore" },
    });
    expect(resLegacy.status).toBe(200);
    expect(resLegacy.body.data.name).toBe("Legacy Buyer Updated");
  });

  it("6. DELETE /customers/:id protects Walk-in Customer and linked transactions; deletes unused customers", async () => {
    // Legacy Walk-in Customer -> 400
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId1,
      companyId: companyA,
      name: "Walk-in Customer",
    } as any);
    const resWalkin = await runRouter(customerRouter, "DELETE", `/${custId1}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resWalkin.status).toBe(400);
    expect(resWalkin.body.message).toMatch(/Walk-in Customer/i);

    // Linked sales -> 400
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId2,
      companyId: companyA,
      name: "Regular Buyer",
    } as any);
    vi.spyOn(prisma.sale, "count").mockResolvedValueOnce(2);
    vi.spyOn(prisma.quotation, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.giftCard, "count").mockResolvedValueOnce(0);

    const resLinked = await runRouter(customerRouter, "DELETE", `/${custId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resLinked.status).toBe(400);
    expect(resLinked.body.message).toMatch(/2 sale\(s\)/i);

    // Unused customer -> 200
    vi.spyOn(prisma.customer, "findFirst").mockResolvedValueOnce({
      id: custId2,
      companyId: companyA,
      name: "Unused Customer",
    } as any);
    vi.spyOn(prisma.sale, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.quotation, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.giftCard, "count").mockResolvedValueOnce(0);
    const deleteSpy = vi.spyOn(prisma.customer, "delete").mockResolvedValueOnce({} as any);

    const resDeleted = await runRouter(customerRouter, "DELETE", `/${custId2}`, {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resDeleted.status).toBe(200);
    expect(resDeleted.body.data.deleted).toBe(true);
    expect(deleteSpy).toHaveBeenCalled();
  });

  it("7. Enforces 401 Auth and 403 RBAC (Cashier PUT/DELETE -> 403; Manager DELETE -> 403)", async () => {
    const resUnauth = await runRouter(customerRouter, "GET", "/", {});
    expect(resUnauth.status).toBe(401);

    const resCashierPut = await runRouter(customerRouter, "PUT", `/${custId2}`, {
      headers: { authorization: `Bearer ${cashierTokenA}` },
      body: { name: "Test" },
    });
    expect(resCashierPut.status).toBe(403);

    const resMgrDelete = await runRouter(customerRouter, "DELETE", `/${custId2}`, {
      headers: { authorization: `Bearer ${managerTokenA}` },
    });
    expect(resMgrDelete.status).toBe(403);
  });

  it("8. Customer Type filtering, legacy null compatibility, and all three types", async () => {
    // Invalid customerType filter -> 400
    const resBadFilter = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { customerType: "INVALID_TYPE" },
    });
    expect(resBadFilter.status).toBe(400);

    // Legacy customer without assigned customerType returns null (not inferred from name)
    vi.spyOn(prisma.customer, "findMany").mockResolvedValueOnce([
      {
        id: custId1,
        companyId: companyA,
        name: "Walk-in Customer",
        email: null,
        phone: null,
        address: null,
        taxNumber: null,
        loyaltyPoints: 0,
        loyaltyTier: "BRONZE",
        creditLimit: 0,
        openingBalance: 0,
        currentBalance: 0,
        createdAt: new Date("2026-11-30T08:00:00Z"),
        sales: [],
      },
      {
        id: custId2,
        companyId: companyA,
        name: "Super Mart",
        customerType: "SUPER_WHOLESALE",
        email: null,
        phone: "03001234567",
        address: null,
        taxNumber: null,
        loyaltyPoints: 0,
        loyaltyTier: "BRONZE",
        creditLimit: 0,
        openingBalance: 0,
        currentBalance: 0,
        createdAt: new Date("2026-11-30T09:00:00Z"),
        sales: [],
      },
    ] as any);
    vi.spyOn(prisma.customer, "count").mockResolvedValueOnce(2);

    const resAll = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(resAll.status).toBe(200);
    expect(resAll.body.data.items[0].customerType).toBeNull();
    expect(resAll.body.data.items[1].customerType).toBe("SUPER_WHOLESALE");

    // Combined customerType + search filter passes customerType in Prisma where
    const findFilteredSpy = vi.spyOn(prisma.customer, "findMany").mockResolvedValueOnce([
      {
        id: custId2,
        companyId: companyA,
        name: "Super Mart",
        customerType: "SUPER_WHOLESALE",
        email: null,
        phone: "03001234567",
        address: null,
        taxNumber: null,
        loyaltyPoints: 0,
        loyaltyTier: "BRONZE",
        creditLimit: 0,
        openingBalance: 0,
        currentBalance: 0,
        createdAt: new Date("2026-11-30T09:00:00Z"),
        sales: [],
      },
    ] as any);
    vi.spyOn(prisma.customer, "count").mockResolvedValueOnce(1);

    const resFiltered = await runRouter(customerRouter, "GET", "/", {
      headers: { authorization: `Bearer ${adminTokenA}` },
      query: { customerType: "SUPER_WHOLESALE", search: "Mart" },
    });
    expect(resFiltered.status).toBe(200);
    expect(findFilteredSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          customerType: "SUPER_WHOLESALE",
        }),
      })
    );
    expect(resFiltered.body.data.items).toHaveLength(1);
    expect(resFiltered.body.data.items[0].customerType).toBe("SUPER_WHOLESALE");
  });
});
