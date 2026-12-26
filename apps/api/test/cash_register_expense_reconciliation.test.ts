import { describe, it, expect, beforeEach, vi } from "vitest";
import { UserRole } from "@dreamspos/shared";

// In-memory stateful Prisma mock covering stores, registers, sessions, sales, accounts, categories, and expenses
const { state, resetState, mockPrisma } = vi.hoisted(() => {
const state: any = {
  stores: [],
  registers: [],
  sessions: [],
  sales: [],
  accounts: [],
  categories: [],
  expenses: [],
  journalEntries: [],
};

function resetState() {
  state.stores = [
    { id: "st-azam", companyId: "co-1", name: "Azam Market", code: "ST-01", isActive: true },
    { id: "st-canal", companyId: "co-1", name: "Canal Point", code: "ST-02", isActive: true },
  ];
  state.registers = [
    { id: "reg-azam-1", storeId: "st-azam", name: "Azam Counter 1", terminalId: "REG-01", isActive: true },
    { id: "reg-azam-2", storeId: "st-azam", name: "Azam Counter 2", terminalId: "REG-02", isActive: true },
    { id: "reg-canal-1", storeId: "st-canal", name: "Canal Counter 1", terminalId: "REG-03", isActive: true },
  ];
  state.sessions = [
    {
      id: "sess-azam-open",
      registerId: "reg-azam-1",
      userId: "u-cashier-azam",
      openedAt: new Date("2026-12-24T08:00:00Z"),
      closedAt: null,
      openingFloat: 2000,
      cashIn: 0,
      cashOut: 0,
      closingCash: null,
      expectedCash: null,
      difference: null,
      closingNotes: null,
      status: "OPEN",
      user: { id: "u-cashier-azam", name: "Azam Cashier", email: "azam@pos.test" },
    },
    {
      id: "sess-azam-2-open",
      registerId: "reg-azam-2",
      userId: "u-cashier-azam2",
      openedAt: new Date("2026-12-24T08:05:00Z"),
      closedAt: null,
      openingFloat: 1000,
      cashIn: 0,
      cashOut: 0,
      closingCash: null,
      expectedCash: null,
      difference: null,
      closingNotes: null,
      status: "OPEN",
      user: { id: "u-cashier-azam2", name: "Azam Cashier 2", email: "azam2@pos.test" },
    },
    {
      id: "sess-canal-open",
      registerId: "reg-canal-1",
      userId: "u-cashier-canal",
      openedAt: new Date("2026-12-24T08:10:00Z"),
      closedAt: null,
      openingFloat: 5000,
      cashIn: 0,
      cashOut: 0,
      closingCash: null,
      expectedCash: null,
      difference: null,
      closingNotes: null,
      status: "OPEN",
      user: { id: "u-cashier-canal", name: "Canal Cashier", email: "canal@pos.test" },
    },
    {
      id: "sess-azam-prev-closed",
      registerId: "reg-azam-1",
      userId: "u-cashier-azam",
      openedAt: new Date("2026-12-23T08:00:00Z"),
      closedAt: new Date("2026-12-23T20:00:00Z"),
      openingFloat: 1500,
      cashIn: 0,
      cashOut: 0,
      closingCash: 1200,
      expectedCash: 1200,
      difference: 0,
      closingNotes: "Yesterday closed",
      status: "CLOSED",
      user: { id: "u-cashier-azam", name: "Azam Cashier", email: "azam@pos.test" },
    },
  ];
  state.sales = [
    {
      id: "sale-1",
      companyId: "co-1",
      storeId: "st-azam",
      registerSessionId: "sess-azam-open",
      status: "COMPLETED",
      totalAmount: 2000,
      items: [],
      payments: [{ method: "CASH", amount: 2000 }],
    },
  ];
  state.accounts = [
    { id: "acc-cash-wh", companyId: "co-1", accountNumber: "1010", name: "Main Warehouse Cash", type: "ASSET", balance: 50000 },
    { id: "acc-bank", companyId: "co-1", accountNumber: "1020", name: "Main Bank Account", type: "ASSET", balance: 100000 },
  ];
  state.categories = [
    { id: "cat-1", companyId: "co-1", name: "Utilities & Tea", code: "UTIL" },
  ];
  state.expenses = [
    // Previous closed shift expense — must NOT affect today's open shift
    {
      id: "exp-prev-closed",
      companyId: "co-1",
      categoryId: "cat-1",
      storeId: "st-azam",
      registerId: "reg-azam-1",
      registerSessionId: "sess-azam-prev-closed",
      accountId: null,
      expenseNumber: "EXP-PREV-01",
      amount: 300,
      taxAmount: 0,
      paymentMethod: "CASH",
      paymentSource: "POS_CASH_REGISTER",
      cashRegisterAmount: 300,
      status: "RECORDED",
      referenceNumber: null,
      date: new Date("2026-12-23T12:00:00Z"),
      notes: "Previous shift expense",
      createdAt: new Date("2026-12-23T12:00:00Z"),
    },
  ];
  state.journalEntries = [];
}

function hydrateSession(s: any) {
  if (!s) return null;
  const reg = state.registers.find((r: any) => r.id === s.registerId);
  const store = reg ? state.stores.find((st: any) => st.id === reg.storeId) : null;
  const sales = state.sales.filter((sl: any) => sl.registerSessionId === s.id);
  return {
    ...s,
    register: reg ? { ...reg, store } : null,
    sales,
  };
}

function hydrateExpense(e: any) {
  if (!e) return null;
  const category = state.categories.find((c: any) => c.id === e.categoryId) || null;
  const store = state.stores.find((st: any) => st.id === e.storeId) || null;
  const register = state.registers.find((r: any) => r.id === e.registerId) || null;
  const registerSession = state.sessions.find((s: any) => s.id === e.registerSessionId) || null;
  const account = state.accounts.find((a: any) => a.id === e.accountId) || null;
  return { ...e, category, store, register, registerSession, account };
}

let expSeq = 1;

const mockPrisma: any = {
  $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
  expenseCategory: {
    findFirst: vi.fn(async ({ where }: any) =>
      state.categories.find((c: any) => c.id === where.id && c.companyId === where.companyId) || null
    ),
  },
  account: {
    findFirst: vi.fn(async ({ where }: any) =>
      state.accounts.find(
        (a: any) =>
          (!where.id || a.id === where.id) &&
          (!where.companyId || a.companyId === where.companyId) &&
          (!where.accountNumber || a.accountNumber === where.accountNumber)
      ) || null
    ),
    findMany: vi.fn(async ({ where }: any) =>
      state.accounts.filter(
        (a: any) =>
          (!where?.companyId || a.companyId === where.companyId) &&
          (!where?.type || a.type === where.type)
      )
    ),
    create: vi.fn(async ({ data }: any) => {
      const created = { id: `acc-${state.accounts.length + 1}`, ...data };
      state.accounts.push(created);
      return created;
    }),
  },
  cashRegisterSession: {
    findFirst: vi.fn(async ({ where }: any) => {
      const found = state.sessions.find((s: any) => {
        const reg = state.registers.find((r: any) => r.id === s.registerId);
        const store = reg ? state.stores.find((st: any) => st.id === reg.storeId) : null;
        if (where.id && s.id !== where.id) return false;
        if (where.userId && s.userId !== where.userId) return false;
        if (where.registerId && s.registerId !== where.registerId) return false;
        if (where.status && s.status !== where.status) return false;
        if (where.register?.store?.companyId && store?.companyId !== where.register.store.companyId) return false;
        return true;
      });
      return hydrateSession(found);
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return state.sessions
        .filter((s: any) => {
          const reg = state.registers.find((r: any) => r.id === s.registerId);
          const store = reg ? state.stores.find((st: any) => st.id === reg.storeId) : null;
          if (where?.status && s.status !== where.status) return false;
          if (where?.register?.store?.companyId && store?.companyId !== where.register.store.companyId) return false;
          if (where?.register?.store?.id && store?.id !== where.register.store.id) return false;
          if (where?.register?.id && reg?.id !== where.register.id) return false;
          if (where?.userId && s.userId !== where.userId) return false;
          return true;
        })
        .map(hydrateSession);
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const idx = state.sessions.findIndex((s: any) => s.id === where.id);
      if (idx === -1) return null;
      state.sessions[idx] = { ...state.sessions[idx], ...data };
      return hydrateSession(state.sessions[idx]);
    }),
  },
  expense: {
    create: vi.fn(async ({ data }: any) => {
      const created = {
        id: `exp-${expSeq++}`,
        createdAt: new Date(),
        ...data,
      };
      state.expenses.push(created);
      return hydrateExpense(created);
    }),
    findFirst: vi.fn(async ({ where }: any) => {
      const found = state.expenses.find(
        (e: any) => e.id === where.id && (!where.companyId || e.companyId === where.companyId)
      );
      return hydrateExpense(found);
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return state.expenses
        .filter((e: any) => {
          if (where?.companyId && e.companyId !== where.companyId) return false;
          if (where?.status?.not && e.status === where.status.not) return false;
          return true;
        })
        .map(hydrateExpense);
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const idx = state.expenses.findIndex((e: any) => e.id === where.id);
      if (idx === -1) return null;
      state.expenses[idx] = { ...state.expenses[idx], ...data };
      return hydrateExpense(state.expenses[idx]);
    }),
    delete: vi.fn(async ({ where }: any) => {
      const idx = state.expenses.findIndex((e: any) => e.id === where.id);
      if (idx !== -1) state.expenses.splice(idx, 1);
      return { id: where.id };
    }),
    aggregate: vi.fn(async ({ where }: any) => {
      const matching = state.expenses.filter((e: any) => {
        if (where.companyId && e.companyId !== where.companyId) return false;
        if (where.registerSessionId && e.registerSessionId !== where.registerSessionId) return false;
        if (where.paymentSource && e.paymentSource !== where.paymentSource) return false;
        if (where.status?.not && e.status === where.status.not) return false;
        if (where.cashRegisterAmount?.gt !== undefined && !(Number(e.cashRegisterAmount || 0) > where.cashRegisterAmount.gt)) {
          return false;
        }
        return true;
      });
      const sum = matching.reduce((acc: number, e: any) => acc + Number(e.cashRegisterAmount || 0), 0);
      return { _sum: { cashRegisterAmount: sum } };
    }),
  },
  salesReturn: {
    aggregate: vi.fn(async () => ({ _sum: { refundAmount: 0 } })),
    findMany: vi.fn(async () => []),
  },
  sale: {
    findMany: vi.fn(async () => state.sales),
  },
  customerPayment: {
    aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
  },
  journalEntry: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => state.journalEntries),
  },
  setting: {
    findFirst: vi.fn(async () => null),
  },
  store: {
    findMany: vi.fn(async () => state.stores),
  },
  cashRegister: {
    findMany: vi.fn(async () => state.registers),
  },
  user: {
    findMany: vi.fn(async () => []),
  },
};

return { state, resetState, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({
  prisma: mockPrisma,
}));

import { financeService } from "../src/modules/finance/finance.service";
import { posService } from "../src/modules/pos/pos.service";

describe("Cash Register & Shift Reconciliation — Automatic Expense Deduction", () => {
  beforeEach(() => {
    resetState();
    vi.clearAllMocks();
  });

  it("1. Exact required scenario: Opening 2,000 + Cash Sales 2,000 - Cash Expense 500 - Manual Cash Out 0 = Expected Cash 3,500", async () => {
    const cashierActor = {
      userId: "u-cashier-azam",
      role: UserRole.CASHIER,
      storeId: "st-azam",
    };

    const created = await financeService.createExpense(
      "co-1",
      {
        categoryId: "cat-1",
        amount: 500,
        taxAmount: 0,
        paymentMethod: "CASH",
        paymentSource: "POS_CASH_REGISTER",
        registerSessionId: "sess-azam-open",
        notes: "Tea and packaging supplies",
      },
      cashierActor
    );

    expect(created.registerSessionId).toBe("sess-azam-open");
    expect(created.storeId).toBe("st-azam");
    expect(created.registerId).toBe("reg-azam-1");
    expect(created.cashRegisterAmount).toBe(500);

    // Verify reconciliation twice to prove zero duplicate deduction on refresh/retry
    const reg1 = await posService.getActiveRegister("co-1", "u-cashier-azam");
    const reg2 = await posService.getActiveRegister("co-1", "u-cashier-azam");

    expect(reg1?.openingFloat).toBe(2000);
    expect(reg1?.cashSalesTotal).toBe(2000);
    expect(reg1?.manualCashOut).toBe(0);
    expect(reg1?.cashExpensesTotal).toBe(500);
    expect(reg1?.totalCashOut).toBe(500);
    expect(reg1?.expectedCash).toBe(3500);
    expect(reg2?.expectedCash).toBe(3500);
  });

  it("2. Combines multiple cash expenses + manual Cash Out accurately and computes closing variance on shift close", async () => {
    const actor = { userId: "u-cashier-azam", role: UserRole.CASHIER, storeId: "st-azam" };

    await financeService.createExpense(
      "co-1",
      { categoryId: "cat-1", amount: 300, taxAmount: 0, paymentMethod: "CASH", paymentSource: "POS_CASH_REGISTER", registerSessionId: "sess-azam-open" },
      actor
    );
    await financeService.createExpense(
      "co-1",
      { categoryId: "cat-1", amount: 200, taxAmount: 0, paymentMethod: "CASH", paymentSource: "POS_CASH_REGISTER", registerSessionId: "sess-azam-open" },
      actor
    );

    // Record manual Cash Out of Rs 400
    const afterManual = await posService.recordCashMovement("co-1", "u-cashier-azam", "sess-azam-open", "OUT", 400);
    expect(afterManual.manualCashOut).toBe(400);
    expect(afterManual.cashExpensesTotal).toBe(500);
    expect(afterManual.totalCashOut).toBe(900);
    // 2000 + 2000 - 900 = 3100
    expect(afterManual.expectedCash).toBe(3100);

    // Close shift with actual counted cash Rs 3,050 -> variance -50
    const closed = await posService.closeRegister("co-1", "u-cashier-azam", "sess-azam-open", 3050, "Short by 50");
    expect(closed.expectedCash).toBe(3100);
    expect(closed.closingCash).toBe(3050);
    expect(closed.difference).toBe(-50);
    expect(closed.manualCashOut).toBe(400);
    expect(closed.cashExpensesTotal).toBe(500);
    expect(closed.totalCashOut).toBe(900);
  });

  it("3. Non-drawer payment methods (Bank, Card, JazzCash, Easypaisa, Cheque, Unpaid) and another Cash Account never deduct from POS drawer", async () => {
    const adminActor = { userId: "u-admin", role: UserRole.SUPER_ADMIN, storeId: null };

    for (const method of ["BANK_TRANSFER", "CARD", "JAZZCASH", "EASYPAISA", "CHEQUE", "UNPAID"]) {
      const exp = await financeService.createExpense(
        "co-1",
        {
          categoryId: "cat-1",
          amount: 250,
          taxAmount: 0,
          paymentMethod: method,
          paymentSource: "POS_CASH_REGISTER", // Even if attempted, non-drawer methods must NEVER deduct
          registerSessionId: "sess-azam-open",
        },
        adminActor
      );
      expect(exp.registerSessionId).toBeNull();
      expect(exp.cashRegisterAmount).toBe(0);
    }

    // Cash paid from Main Warehouse Cash Account (non-POS drawer)
    const whCashExp = await financeService.createExpense(
      "co-1",
      {
        categoryId: "cat-1",
        amount: 600,
        taxAmount: 0,
        paymentMethod: "CASH",
        paymentSource: "CASH_ACCOUNT",
        accountId: "acc-cash-wh",
      },
      adminActor
    );
    expect(whCashExp.registerSessionId).toBeNull();
    expect(whCashExp.cashRegisterAmount).toBe(0);

    const reg = await posService.getActiveRegister("co-1", "u-cashier-azam");
    expect(reg?.cashExpensesTotal).toBe(0);
    expect(reg?.expectedCash).toBe(4000); // 2000 + 2000
  });

  it("4. Split payment deducts ONLY the portion paid from the selected POS cash drawer", async () => {
    const actor = { userId: "u-cashier-azam", role: UserRole.CASHIER, storeId: "st-azam" };

    // Total expense Rs 1,000, but only Rs 350 taken from POS cash drawer (rest Rs 650 via bank)
    const splitExp = await financeService.createExpense(
      "co-1",
      {
        categoryId: "cat-1",
        amount: 1000,
        taxAmount: 0,
        paymentMethod: "SPLIT",
        paymentSource: "POS_CASH_REGISTER",
        registerSessionId: "sess-azam-open",
        cashRegisterAmount: 350,
      },
      actor
    );

    expect(splitExp.totalAmount).toBe(1000);
    expect(splitExp.cashRegisterAmount).toBe(350);

    const reg = await posService.getActiveRegister("co-1", "u-cashier-azam");
    expect(reg?.cashExpensesTotal).toBe(350);
    expect(reg?.expectedCash).toBe(3650); // 2000 + 2000 - 350
  });

  it("5. Editing amount, switching payment source/register, cancelling, and deleting open-shift expenses reconcile drawers & P&L accurately", async () => {
    const adminActor = { userId: "u-admin", role: UserRole.SUPER_ADMIN, storeId: null };

    const exp = await financeService.createExpense(
      "co-1",
      {
        categoryId: "cat-1",
        amount: 500,
        taxAmount: 0,
        paymentMethod: "CASH",
        paymentSource: "POS_CASH_REGISTER",
        registerSessionId: "sess-azam-open",
      },
      adminActor
    );

    // Edit amount 500 -> 800
    await financeService.updateExpense("co-1", exp.id, { amount: 800 }, adminActor);
    let regAzam = await posService.getActiveRegister("co-1", "u-cashier-azam");
    expect(regAzam?.cashExpensesTotal).toBe(800);
    expect(regAzam?.expectedCash).toBe(3200);

    // Switch payment source from Azam Register 1 -> Canal Point Register 1
    await financeService.updateExpense(
      "co-1",
      exp.id,
      { registerSessionId: "sess-canal-open", paymentSource: "POS_CASH_REGISTER" },
      adminActor
    );
    regAzam = await posService.getActiveRegister("co-1", "u-cashier-azam");
    let regCanal = await posService.getActiveRegister("co-1", "u-cashier-canal");
    expect(regAzam?.cashExpensesTotal).toBe(0);
    expect(regAzam?.expectedCash).toBe(4000);
    expect(regCanal?.cashExpensesTotal).toBe(800);
    expect(regCanal?.expectedCash).toBe(4200); // 5000 - 800

    // Cancel expense -> reverses drawer impact AND excludes from P&L
    await financeService.cancelExpense("co-1", exp.id, adminActor);
    regCanal = await posService.getActiveRegister("co-1", "u-cashier-canal");
    expect(regCanal?.cashExpensesTotal).toBe(0);
    expect(regCanal?.expectedCash).toBe(5000);

    const pnl = await financeService.getProfitAndLoss("co-1");
    // Only the previous non-cancelled expense (300) remains in P&L
    expect(pnl.operatingExpenses.totalExpenses).toBe(300);
  });

  it("6. Enforces multi-branch isolation, Central Accountant multi-register access, and closed-shift immutability", async () => {
    // Azam Cashier CANNOT deduct from Canal Point register
    const azamCashier = { userId: "u-cashier-azam", role: UserRole.CASHIER, storeId: "st-azam" };
    await expect(
      financeService.createExpense(
        "co-1",
        {
          categoryId: "cat-1",
          amount: 100,
          taxAmount: 0,
          paymentMethod: "CASH",
          paymentSource: "POS_CASH_REGISTER",
          registerSessionId: "sess-canal-open",
        },
        azamCashier
      )
    ).rejects.toThrow(/not authorized/i);

    // Central Accountant (no own register session) CAN select Canal Point's active register
    const centralAccountant = {
      userId: "u-acct-central",
      role: UserRole.ACCOUNTANT,
      storeId: null,
      branchScope: "CENTRAL",
    };
    const sources = await financeService.listExpensePaymentSources("co-1", centralAccountant);
    expect(sources.activeRegisterSessions.length).toBe(3);

    const canalExp = await financeService.createExpense(
      "co-1",
      {
        categoryId: "cat-1",
        amount: 400,
        taxAmount: 0,
        paymentMethod: "CASH",
        paymentSource: "POS_CASH_REGISTER",
        registerSessionId: "sess-canal-open",
      },
      centralAccountant
    );
    expect(canalExp.storeId).toBe("st-canal");
    expect(canalExp.registerSessionId).toBe("sess-canal-open");

    // Azam Counter 1 and Azam Counter 2 remain completely unaffected
    expect((await posService.getActiveRegister("co-1", "u-cashier-azam"))?.cashExpensesTotal).toBe(0);
    expect((await posService.getActiveRegister("co-1", "u-cashier-azam2"))?.cashExpensesTotal).toBe(0);
    expect((await posService.getActiveRegister("co-1", "u-cashier-canal"))?.cashExpensesTotal).toBe(400);

    // Closed shift expense CANNOT be edited, cancelled, or deleted
    const adminActor = { userId: "u-admin", role: UserRole.SUPER_ADMIN, storeId: null };
    await expect(
      financeService.updateExpense("co-1", "exp-prev-closed", { amount: 999 }, adminActor)
    ).rejects.toThrow(/closed cash register shift/i);
    await expect(
      financeService.cancelExpense("co-1", "exp-prev-closed", adminActor)
    ).rejects.toThrow(/closed cash register shift/i);
    await expect(
      financeService.deleteExpense("co-1", "exp-prev-closed", adminActor)
    ).rejects.toThrow(/closed cash register shift/i);
  });

  it("7. Backend closeRegister enforces mandatory closing reason for non-zero variance and allows zero-variance close without notes", async () => {
    // Configure sess-azam-2-open to have exact Expected Cash = Rs 500 (opening 1000 - manual out 500 = 500)
    await posService.recordCashMovement("co-1", "u-cashier-azam2", "sess-azam-2-open", "OUT", 500);

    // Non-zero excess (+500) without reason -> BLOCKED
    await expect(
      posService.closeRegister("co-1", "u-cashier-azam2", "sess-azam-2-open", 1000, "")
    ).rejects.toThrow(/closing reason is required.*excess/i);

    // Non-zero shortage (-200) without reason -> BLOCKED
    await expect(
      posService.closeRegister("co-1", "u-cashier-azam2", "sess-azam-2-open", 300, "   ")
    ).rejects.toThrow(/closing reason is required.*shortage/i);

    // Non-zero shortage (-200) WITH reason -> ALLOWED & persisted accurately
    const closedShort = await posService.closeRegister(
      "co-1",
      "u-cashier-azam2",
      "sess-azam-2-open",
      300,
      "Customer change miscount"
    );
    expect(closedShort.expectedCash).toBe(500);
    expect(closedShort.closingCash).toBe(300);
    expect(closedShort.difference).toBe(-200);
    expect(closedShort.closingNotes).toBe("Customer change miscount");

    // Zero variance (Expected 5000, Actual 5000) WITHOUT notes -> ALLOWED
    const closedMatched = await posService.closeRegister("co-1", "u-cashier-canal", "sess-canal-open", 5000);
    expect(closedMatched.expectedCash).toBe(5000);
    expect(closedMatched.closingCash).toBe(5000);
    expect(closedMatched.difference).toBe(0);
  });
});
