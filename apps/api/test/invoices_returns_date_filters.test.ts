import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { saleController } from "../src/modules/sales/sale.controller";

function makeReq(query: Record<string, any>, userOverrides: Partial<any> = {}) {
  return {
    query,
    user: {
      id: "user-1",
      companyId: "comp-1",
      role: UserRole.SUPER_ADMIN,
      storeId: null,
      branchScope: "CENTRAL",
      email: "admin@bilalofficial.com",
      ...userOverrides,
    },
  } as any;
}

function makeRes() {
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
  return res;
}

describe("Invoices (GET /sales) & Sales Returns (GET /sales/returns) server-side date filters", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("GET /sales filters by business saleDate in Asia/Karachi (inclusive end date) and maps UNPAID -> DUE", async () => {
    const findManySpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([] as any);
    const countSpy = vi.spyOn(prisma.sale, "count").mockResolvedValue(0 as any);

    const req = makeReq({
      fromDate: "2026-12-10",
      toDate: "2026-12-20",
      paymentStatus: "UNPAID",
      customerId: "cust-1",
      status: "COMPLETED",
      search: "INV-2026",
      sortBy: "OLDEST",
    });
    const res = makeRes();
    const next = vi.fn();

    await saleController.list(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(countSpy).toHaveBeenCalledTimes(1);

    const whereArg = (findManySpy.mock.calls[0][0] as any).where;
    expect(whereArg.saleDate).toBeDefined();
    expect(whereArg.createdAt).toBeUndefined();
    expect(whereArg.saleDate.gte.toISOString()).toBe("2026-12-09T19:00:00.000Z"); // 2026-12-10 00:00:00 PKT
    expect(whereArg.saleDate.lte.toISOString()).toBe("2026-12-20T18:59:59.999Z"); // 2026-12-20 23:59:59.999 PKT
    expect(whereArg.paymentStatus).toBe("DUE");
    expect(whereArg.customerId).toBe("cust-1");
    expect(whereArg.status).toBe("COMPLETED");
    expect((findManySpy.mock.calls[0][0] as any).orderBy).toEqual([
      { saleDate: "asc" },
      { createdAt: "asc" },
    ]);
  });

  it("GET /sales rejects invalid date range where fromDate > toDate", async () => {
    const req = makeReq({ fromDate: "2026-12-25", toDate: "2026-12-10" });
    const res = makeRes();
    const next = vi.fn();

    await saleController.list(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 400 });
  });

  it("GET /sales supports exportAll=true and enforces Cashier branch isolation", async () => {
    const findManySpy = vi.spyOn(prisma.sale, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.sale, "count").mockResolvedValue(0 as any);

    // Cashier accessing own branch with exportAll=true
    const reqOwn = makeReq(
      { exportAll: "true", fromDate: "2026-12-01", toDate: "2026-12-27" },
      { role: UserRole.CASHIER, storeId: "store-A", branchScope: "SINGLE_STORE" }
    );
    const resOwn = makeRes();
    const nextOwn = vi.fn();

    await saleController.list(reqOwn, resOwn, nextOwn);
    expect(nextOwn).not.toHaveBeenCalled();
    expect((findManySpy.mock.calls[0][0] as any).take).toBe(5000);
    expect((findManySpy.mock.calls[0][0] as any).where.storeId).toBe("store-A");

    // Cashier trying to export another branch -> 403
    const reqOther = makeReq(
      { storeId: "store-B", exportAll: "true" },
      { role: UserRole.CASHIER, storeId: "store-A", branchScope: "SINGLE_STORE" }
    );
    const resOther = makeRes();
    const nextOther = vi.fn();

    await saleController.list(reqOther, resOther, nextOther);
    expect(nextOther).toHaveBeenCalledTimes(1);
    expect(nextOther.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it("GET /sales/returns filters by actual return transaction date (createdAt), supports sortBy and meta totals", async () => {
    const findManySpy = vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.salesReturn, "count").mockResolvedValue(3 as any);
    vi.spyOn(prisma.salesReturn, "aggregate").mockResolvedValue({
      _sum: { refundAmount: 14500 },
    } as any);

    const req = makeReq({
      fromDate: "2026-12-01",
      toDate: "2026-12-27",
      customerId: "cust-2",
      status: "COMPLETED",
      sortBy: "AMOUNT_DESC",
      search: "RET-",
    });
    const res = makeRes();
    const next = vi.fn();

    await saleController.listReturns(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    const callArg = findManySpy.mock.calls[0][0] as any;
    expect(callArg.where.createdAt.gte.toISOString()).toBe("2026-11-30T19:00:00.000Z");
    expect(callArg.where.createdAt.lte.toISOString()).toBe("2026-12-27T18:59:59.999Z");
    expect(callArg.where.sale).toEqual({ customerId: "cust-2" });
    expect(callArg.orderBy).toEqual({ refundAmount: "desc" });
    expect(res.body.meta).toMatchObject({
      total: 3,
      totalRefundAmount: 14500,
      fromDate: "2026-12-01",
      toDate: "2026-12-27",
      timezone: "Asia/Karachi",
    });
  });

  it("GET /sales/returns rejects fromDate > toDate and blocks Cashier cross-branch access", async () => {
    const reqInvalid = makeReq({ fromDate: "2026-12-27", toDate: "2026-12-01" });
    const nextInvalid = vi.fn();
    await saleController.listReturns(reqInvalid, makeRes(), nextInvalid);
    expect(nextInvalid).toHaveBeenCalledTimes(1);
    expect(nextInvalid.mock.calls[0][0]).toMatchObject({ statusCode: 400 });

    const reqCross = makeReq(
      { storeId: "store-B" },
      { role: UserRole.CASHIER, storeId: "store-A", branchScope: "SINGLE_STORE" }
    );
    const nextCross = vi.fn();
    await saleController.listReturns(reqCross, makeRes(), nextCross);
    expect(nextCross).toHaveBeenCalledTimes(1);
    expect(nextCross.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });
});
