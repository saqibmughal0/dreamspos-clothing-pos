import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { state, mockPrisma } = vi.hoisted(() => {
  const state: any = {
    expenses: [
      {
        id: "exp-1",
        companyId: "co-1",
        categoryId: "cat-1",
        storeId: "st-azam",
        expenseNumber: "EXP-001",
        amount: 500,
        taxAmount: 0,
        paymentMethod: "CASH",
        paymentSource: "POS_CASH_REGISTER",
        cashRegisterAmount: 500,
        status: "RECORDED",
        referenceNumber: "R1",
        // Dec 20 in Asia/Karachi (2026-12-20T10:00:00+05:00)
        date: new Date("2026-12-20T05:00:00.000Z"),
        notes: "Tea",
        createdAt: new Date("2026-12-24T05:00:00.000Z"), // Created later — filter must use `date`, NOT `createdAt`!
        category: { id: "cat-1", name: "Utilities" },
        store: { id: "st-azam", name: "Azam Market" },
        register: null,
        registerSession: null,
        account: null,
      },
      {
        id: "exp-2",
        companyId: "co-1",
        categoryId: "cat-2",
        storeId: "st-canal",
        expenseNumber: "EXP-002",
        amount: 1200,
        taxAmount: 0,
        paymentMethod: "BANK_TRANSFER",
        paymentSource: "OTHER",
        cashRegisterAmount: 0,
        status: "RECORDED",
        referenceNumber: "R2",
        // Dec 24 late night in Asia/Karachi (2026-12-24T23:30:00+05:00 -> 2026-12-24T18:30:00Z)
        date: new Date("2026-12-24T18:30:00.000Z"),
        notes: "Rent",
        createdAt: new Date("2026-12-24T18:30:00.000Z"),
        category: { id: "cat-2", name: "Rent" },
        store: { id: "st-canal", name: "Canal Point" },
        register: null,
        registerSession: null,
        account: null,
      },
    ],
  };

  const mockPrisma: any = {
    expense: {
      findMany: vi.fn(async ({ where }: any) => {
        return state.expenses.filter((e: any) => {
          if (where.companyId && e.companyId !== where.companyId) return false;
          if (where.categoryId && e.categoryId !== where.categoryId) return false;
          if (where.storeId && e.storeId !== where.storeId) return false;
          if (where.date?.gte && e.date.getTime() < where.date.gte.getTime()) return false;
          if (where.date?.lte && e.date.getTime() > where.date.lte.getTime()) return false;
          return true;
        });
      }),
    },
    journalEntry: {
      findMany: vi.fn(async () => []),
    },
  };

  return { state, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { financeService, parseKarachiDateRange } from "../src/modules/finance/finance.service";

describe("Finance Date Range Filters (Asia/Karachi) & Branch Isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. parseKarachiDateRange handles single-day, from-only, to-only, multi-day, and rejects from > to", () => {
    const single = parseKarachiDateRange("2026-12-24", "2026-12-24");
    expect(single.gte?.toISOString()).toBe("2026-12-23T19:00:00.000Z"); // 2026-12-24 00:00:00+05:00
    expect(single.lte?.toISOString()).toBe("2026-12-24T18:59:59.999Z"); // 2026-12-24 23:59:59.999+05:00

    const fromOnly = parseKarachiDateRange("2026-12-20", "");
    expect(fromOnly.gte).toBeDefined();
    expect(fromOnly.lte).toBeUndefined();

    const toOnly = parseKarachiDateRange("", "2026-12-20");
    expect(toOnly.gte).toBeUndefined();
    expect(toOnly.lte).toBeDefined();

    expect(() => parseKarachiDateRange("2026-12-25", "2026-12-24")).toThrow(
      /From Date cannot be later than To Date/i
    );
  });

  it("2. Filters expenses by actual transaction date (not createdAt), includes entire To Date, and combines with category & branch scope", async () => {
    const superAdmin = { userId: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null };

    // Single-day Dec 24: includes exp-2 (23:30 PKT), excludes exp-1 (date Dec 20 even though createdAt is Dec 24!)
    const dec24 = await financeService.listExpenses(
      "co-1",
      { fromDate: "2026-12-24", toDate: "2026-12-24" },
      superAdmin
    );
    expect(dec24.items.map((i) => i.id)).toEqual(["exp-2"]);

    // From Date only (Dec 20 onward): returns both
    const from20 = await financeService.listExpenses("co-1", { fromDate: "2026-12-20" }, superAdmin);
    expect(from20.items.length).toBe(2);

    // Date range with no matching records
    const empty = await financeService.listExpenses(
      "co-1",
      { fromDate: "2026-11-01", toDate: "2026-11-30" },
      superAdmin
    );
    expect(empty.items.length).toBe(0);
    expect(empty.meta.total).toBe(0);

    // Branch-assigned Store Manager (Azam Market) sees ONLY Azam Market records across full range
    const azamManager = { userId: "u-sm", role: UserRole.STORE_MANAGER, storeId: "st-azam" };
    const azamOnly = await financeService.listExpenses(
      "co-1",
      { fromDate: "2026-12-01", toDate: "2026-12-31" },
      azamManager
    );
    expect(azamOnly.items.map((i) => i.id)).toEqual(["exp-1"]);

    // Central Accountant sees all branches
    const centralAcct = {
      userId: "u-ca",
      role: UserRole.ACCOUNTANT,
      storeId: null,
      branchScope: "CENTRAL",
    };
    const centralAll = await financeService.listExpenses(
      "co-1",
      { fromDate: "2026-12-01", toDate: "2026-12-31" },
      centralAcct
    );
    expect(centralAll.items.length).toBe(2);
  });
});
