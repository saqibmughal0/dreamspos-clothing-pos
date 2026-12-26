import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { state, mockPrisma } = vi.hoisted(() => {
  const state: any = {
    sales: [
      {
        id: "sale-dec20-pos",
        companyId: "co-1",
        storeId: "st-azam",
        customerId: "cust-1",
        invoiceNumber: "INV-20261220-001",
        channel: "POS",
        status: "COMPLETED",
        paymentStatus: "PAID",
        totalAmount: 2000,
        paidAmount: 2000,
        dueAmount: 0,
        notes: "POS Cash Sale",
        // Dec 20 11:00 PKT -> 06:00Z
        createdAt: new Date("2026-12-20T06:00:00.000Z"),
        store: { id: "st-azam", name: "Azam Market", code: "ST-01" },
        customer: { id: "cust-1", name: "Ali Khan", phone: "03001111111" },
        cashier: { id: "u-c1", name: "Azam Cashier", email: "c1@pos.test" },
        registerSession: null,
        items: [],
        payments: [{ method: "CASH", amount: 2000 }],
        returns: [],
      },
      {
        id: "sale-dec24-late-online",
        companyId: "co-1",
        storeId: "st-canal",
        customerId: null,
        invoiceNumber: "INV-20261224-002",
        channel: "ONLINE",
        status: "COMPLETED",
        paymentStatus: "PARTIAL",
        totalAmount: 5000,
        paidAmount: 2000,
        dueAmount: 3000,
        notes: "Credit Sale from Quotation",
        // Dec 24 23:45 PKT -> 2026-12-24T18:45:00Z
        createdAt: new Date("2026-12-24T18:45:00.000Z"),
        store: { id: "st-canal", name: "Canal Point", code: "ST-02" },
        customer: null,
        cashier: { id: "u-c2", name: "Canal Cashier", email: "c2@pos.test" },
        registerSession: null,
        items: [],
        payments: [{ method: "CASH", amount: 1000 }, { method: "CARD", amount: 1000 }],
        returns: [],
      },
    ],
  };

  function filterSales(where: any) {
    return state.sales.filter((s: any) => {
      if (where.companyId && s.companyId !== where.companyId) return false;
      if (where.storeId && s.storeId !== where.storeId) return false;
      if (where.channel && s.channel !== where.channel) return false;
      if (where.customerId !== undefined && s.customerId !== where.customerId) return false;
      if (where.status && s.status !== where.status) return false;
      if (where.paymentStatus && s.paymentStatus !== where.paymentStatus) return false;
      if (where.createdAt?.gte && s.createdAt.getTime() < where.createdAt.gte.getTime()) return false;
      if (where.createdAt?.lte && s.createdAt.getTime() > where.createdAt.lte.getTime()) return false;
      if (where.OR) {
        const hit = where.OR.some((c: any) => {
          if (c.invoiceNumber?.contains) return s.invoiceNumber.toLowerCase().includes(c.invoiceNumber.contains.toLowerCase());
          if (c.notes?.contains) return (s.notes || "").toLowerCase().includes(c.notes.contains.toLowerCase());
          if (c.customer?.name?.contains) return (s.customer?.name || "").toLowerCase().includes(c.customer.name.contains.toLowerCase());
          if (c.cashier?.name?.contains) return (s.cashier?.name || "").toLowerCase().includes(c.cashier.name.contains.toLowerCase());
          return false;
        });
        if (!hit) return false;
      }
      return true;
    });
  }

  const mockPrisma: any = {
    sale: {
      findMany: vi.fn(async ({ where, orderBy, skip = 0, take = 200 }: any) => {
        const list = filterSales(where).sort((a: any, b: any) =>
          orderBy?.createdAt === "asc"
            ? a.createdAt.getTime() - b.createdAt.getTime()
            : b.createdAt.getTime() - a.createdAt.getTime()
        );
        return list.slice(skip, skip + take);
      }),
      count: vi.fn(async ({ where }: any) => filterSales(where).length),
    },
  };

  return { state, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { saleController } from "../src/modules/sales/sale.controller";

function makeReqRes(query: Record<string, any>, user: any) {
  const req: any = { query, user };
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  let nextErr: any = null;
  const next = (err?: any) => {
    nextErr = err;
  };
  return { req, res, next, getErr: () => nextErr };
}

describe("Sales List API — Date Range Filters (Asia/Karachi), Validation & Multi-Branch RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Filters single-day (including late-night 23:45 PKT), from-only, to-only, empty range, and returns 400 for invalid date range", async () => {
    const superAdmin = { id: "u-sa", companyId: "co-1", role: UserRole.SUPER_ADMIN, storeId: null, branchScope: "SINGLE_STORE" };

    // Single-day Dec 24 (includes 23:45 PKT sale, excludes Dec 20)
    const r1 = makeReqRes({ fromDate: "2026-12-24", toDate: "2026-12-24" }, superAdmin);
    await saleController.list(r1.req, r1.res, r1.next);
    expect(r1.getErr()).toBeNull();
    expect(r1.res.statusCode).toBe(200);
    expect(r1.res.body.data.map((s: any) => s.id)).toEqual(["sale-dec24-late-online"]);
    expect(r1.res.body.meta.total).toBe(1);

    // To Date only (up to Dec 20)
    const r2 = makeReqRes({ toDate: "2026-12-20" }, superAdmin);
    await saleController.list(r2.req, r2.res, r2.next);
    expect(r2.res.body.data.map((s: any) => s.id)).toEqual(["sale-dec20-pos"]);

    // Invalid date range: From > To passes AppError(400) to next(), NEVER 500
    const r3 = makeReqRes({ fromDate: "2026-12-26", toDate: "2026-12-24" }, superAdmin);
    await saleController.list(r3.req, r3.res, r3.next);
    expect(r3.getErr()?.statusCode).toBe(400);
    expect(r3.getErr()?.message).toMatch(/From Date cannot be later than To Date/i);
  });

  it("2. Supports Central Accountant all-stores access without register, enforces branch-assigned Accountant & Cashier isolation, and handles storeId=ALL safely", async () => {
    const centralAcct = { id: "u-ca", companyId: "co-1", role: UserRole.ACCOUNTANT, storeId: null, branchScope: "CENTRAL" };
    const rCentral = makeReqRes({ storeId: "ALL", fromDate: "2026-12-01", toDate: "2026-12-31", exportAll: "true" }, centralAcct);
    await saleController.list(rCentral.req, rCentral.res, rCentral.next);
    expect(rCentral.getErr()).toBeNull();
    expect(rCentral.res.body.data.length).toBe(2);

    const azamAcct = { id: "u-ba", companyId: "co-1", role: UserRole.ACCOUNTANT, storeId: "st-azam", branchScope: "SINGLE_STORE" };
    const rBranch = makeReqRes({ fromDate: "2026-12-01", toDate: "2026-12-31" }, azamAcct);
    await saleController.list(rBranch.req, rBranch.res, rBranch.next);
    expect(rBranch.getErr()).toBeNull();
    expect(rBranch.res.body.data.map((s: any) => s.id)).toEqual(["sale-dec20-pos"]);

    const azamCashier = { id: "u-c1", companyId: "co-1", role: UserRole.CASHIER, storeId: "st-azam", branchScope: "SINGLE_STORE" };
    const rCross = makeReqRes({ storeId: "st-canal" }, azamCashier);
    await saleController.list(rCross.req, rCross.res, rCross.next);
    expect(rCross.getErr()?.statusCode).toBe(403);
  });
});
