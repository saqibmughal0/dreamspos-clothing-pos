import { prisma } from "@dreamspos/database";
import {
  ExpenseCategoryCreateInput,
  ExpenseCreateInput,
  JournalEntryCreateInput,
  UserRole
} from "@dreamspos/shared";
import { AppError } from "../../utils/errors";
import { formatRegisterDisplay, isCentralAccountantUser } from "../../utils/branchScope";
import { roundMoney } from "../../utils/decimal";

export interface ExpenseActorScope {
  userId?: string;
  role?: UserRole;
  storeId?: string | null;
  branchScope?: string | null;
}

const NON_DRAWER_PAYMENT_METHODS = new Set([
  "BANK_TRANSFER",
  "CARD",
  "JAZZCASH",
  "EASYPAISA",
  "CHEQUE",
  "UNPAID"
]);

function isMultiBranchExpenseActor(actor?: ExpenseActorScope): boolean {
  if (!actor?.role) return true;
  if (actor.role === UserRole.SUPER_ADMIN || actor.role === UserRole.ADMIN) return true;
  return isCentralAccountantUser(actor.role, actor.branchScope);
}

function normalizeExpensePaymentMethod(raw?: string | null): string {
  const m = String(raw || "CASH").trim().toUpperCase();
  return m || "CASH";
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses YYYY-MM-DD date range bounds in Asia/Karachi (+05:00) timezone.
 * - Includes the entire To Date (up to 23:59:59.999+05:00).
 * - Rejects invalid formats or ranges where fromDate > toDate.
 */
export function parseKarachiDateRange(
  fromDateRaw?: string | null,
  toDateRaw?: string | null
): { gte?: Date; lte?: Date; fromDate?: string; toDate?: string } {
  const fromStr = typeof fromDateRaw === "string" ? fromDateRaw.trim() : "";
  const toStr = typeof toDateRaw === "string" ? toDateRaw.trim() : "";

  if (fromStr && !ISO_DATE_RE.test(fromStr)) {
    throw new AppError(400, "Invalid From Date format. Expected YYYY-MM-DD.");
  }
  if (toStr && !ISO_DATE_RE.test(toStr)) {
    throw new AppError(400, "Invalid To Date format. Expected YYYY-MM-DD.");
  }

  const gte = fromStr ? new Date(`${fromStr}T00:00:00.000+05:00`) : undefined;
  const lte = toStr ? new Date(`${toStr}T23:59:59.999+05:00`) : undefined;

  if (gte && Number.isNaN(gte.getTime())) {
    throw new AppError(400, "Invalid From Date.");
  }
  if (lte && Number.isNaN(lte.getTime())) {
    throw new AppError(400, "Invalid To Date.");
  }
  if (gte && lte && gte.getTime() > lte.getTime()) {
    throw new AppError(400, "From Date cannot be later than To Date.");
  }

  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
    ...(fromStr ? { fromDate: fromStr } : {}),
    ...(toStr ? { toDate: toStr } : {}),
  };
}

export class FinanceService {
  /**
   * Seed standard Chart of Accounts for clothing retail if not exists
   */
  async ensureChartOfAccounts(companyId: string) {
    const defaultAccounts = [
      { accountNumber: "1010", name: "Cash on Hand", type: "ASSET" },
      { accountNumber: "1020", name: "Main Bank Account", type: "ASSET" },
      { accountNumber: "1030", name: "Accounts Receivable", type: "ASSET" },
      { accountNumber: "1040", name: "Inventory Asset", type: "ASSET" },
      { accountNumber: "2010", name: "Accounts Payable", type: "LIABILITY" },
      { accountNumber: "3010", name: "Owner Equity", type: "EQUITY" },
      { accountNumber: "4010", name: "Garment Sales Revenue", type: "REVENUE" },
      { accountNumber: "4020", name: "Sales Returns & Allowances", type: "REVENUE" },
      { accountNumber: "5010", name: "Cost of Goods Sold (COGS)", type: "EXPENSE" },
      { accountNumber: "6010", name: "Store Rent", type: "EXPENSE" },
      { accountNumber: "6020", name: "Utilities & Electricity", type: "EXPENSE" },
      { accountNumber: "6030", name: "Packaging & Shopping Bags", type: "EXPENSE" },
      { accountNumber: "6040", name: "Alteration & Tailoring Costs", type: "EXPENSE" },
      { accountNumber: "6050", name: "Marketing & Social Media", type: "EXPENSE" }
    ];

    for (const acc of defaultAccounts) {
      const existing = await prisma.account.findFirst({
        where: { companyId, accountNumber: acc.accountNumber }
      });
      if (!existing) {
        await prisma.account.create({
          data: {
            companyId,
            accountNumber: acc.accountNumber,
            name: acc.name,
            type: acc.type,
            balance: 0
          }
        });
      }
    }
  }

  // --- Expense Categories ---
  async listExpenseCategories(
    companyId: string,
    options: { status?: string; dateFilter?: string; sortBy?: string; search?: string } = {}
  ) {
    const dateFilter = options.dateFilter || "all";
    const sortBy = options.sortBy || "asc";
    const search = (options.search || "").trim().toLowerCase();
    const statusFilter = (options.status || "").trim();

    const where: any = { companyId };
    if (dateFilter === "last7days" || dateFilter === "lastMonth") {
      const daysBack = dateFilter === "last7days" ? 6 : 29;
      const todayKarachiStr = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Karachi"
      }).format(new Date());
      const startDate = new Date(`${todayKarachiStr}T00:00:00+05:00`);
      startDate.setDate(startDate.getDate() - daysBack);
      where.createdAt = { gte: startDate };
    }

    const orderBy: any =
      sortBy === "newest"
        ? { createdAt: "desc" }
        : sortBy === "desc"
        ? { name: "desc" }
        : { name: "asc" };

    const categories = await prisma.expenseCategory.findMany({
      where,
      include: {
        _count: { select: { expenses: true } }
      },
      orderBy
    });

    let mapped = categories.map(c => ({
      ...c,
      status: "Active",
      expenseCount: c._count?.expenses ?? 0
    }));

    if (statusFilter && statusFilter !== "ALL") {
      mapped = mapped.filter(c => c.status === statusFilter);
    }

    if (search) {
      mapped = mapped.filter(
        c =>
          c.name.toLowerCase().includes(search) ||
          c.code.toLowerCase().includes(search) ||
          (c.description || "").toLowerCase().includes(search)
      );
    }

    return mapped;
  }

  async getExpenseCategoryById(companyId: string, id: string) {
    const cat = await prisma.expenseCategory.findFirst({
      where: { id, companyId },
      include: {
        _count: { select: { expenses: true } }
      }
    });
    if (!cat) return null;
    return {
      ...cat,
      status: "Active",
      expenseCount: cat._count?.expenses ?? 0
    };
  }

  async createExpenseCategory(companyId: string, input: ExpenseCategoryCreateInput) {
    const trimmedName = String(input.name || "").trim();
    if (trimmedName.length < 2) {
      throw new AppError(400, "Category name is required.");
    }

    const dupName = await prisma.expenseCategory.findFirst({
      where: { companyId, name: trimmedName }
    });
    if (dupName) {
      throw new AppError(409, "This category name already exists.");
    }

    const rawCode = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
    let finalCode = rawCode;

    if (finalCode) {
      if (finalCode.length < 2) {
        throw new AppError(400, "Please enter a valid category code (at least 2 characters).");
      }
      const dupCode = await prisma.expenseCategory.findFirst({
        where: { companyId, code: finalCode }
      });
      if (dupCode) {
        throw new AppError(409, "Category code is already in use.");
      }
    } else {
      const prefix =
        trimmedName
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 6)
          .toUpperCase() || "CAT";
      let candidate = `${prefix}-${Date.now().toString().slice(-4)}`;
      const existingCode = await prisma.expenseCategory.findFirst({
        where: { companyId, code: candidate }
      });
      if (existingCode) {
        candidate = `${prefix}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`;
      }
      finalCode = candidate;
    }

    const created = await prisma.expenseCategory.create({
      data: {
        companyId,
        name: trimmedName,
        code: finalCode,
        description: input.description?.trim() || null
      },
      include: {
        _count: { select: { expenses: true } }
      }
    });

    return {
      ...created,
      status: "Active",
      expenseCount: created._count?.expenses ?? 0
    };
  }

  async updateExpenseCategory(
    companyId: string,
    id: string,
    input: Partial<ExpenseCategoryCreateInput>
  ) {
    const existing = await prisma.expenseCategory.findFirst({
      where: { id, companyId }
    });
    if (!existing) {
      throw new AppError(404, "Expense category not found");
    }

    const nextName = input.name !== undefined ? String(input.name).trim() : existing.name;
    if (nextName.length < 2) {
      throw new AppError(400, "Category name is required.");
    }

    if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const dup = await prisma.expenseCategory.findFirst({
        where: { companyId, name: nextName, id: { not: existing.id } }
      });
      if (dup) {
        throw new AppError(409, "This category name already exists.");
      }
    }

    let nextCode = existing.code;
    if (input.code !== undefined && input.code !== null && String(input.code).trim() !== "") {
      const trimmedCode = String(input.code).trim().toUpperCase();
      if (trimmedCode.length < 2) {
        throw new AppError(400, "Please enter a valid category code (at least 2 characters).");
      }
      if (trimmedCode !== existing.code) {
        const dupCode = await prisma.expenseCategory.findFirst({
          where: { companyId, code: trimmedCode, id: { not: existing.id } }
        });
        if (dupCode) {
          throw new AppError(409, "Category code is already in use.");
        }
      }
      nextCode = trimmedCode;
    }

    const updated = await prisma.expenseCategory.update({
      where: { id: existing.id },
      data: {
        name: nextName,
        code: nextCode,
        description:
          input.description !== undefined
            ? input.description?.trim() || null
            : existing.description
      },
      include: {
        _count: { select: { expenses: true } }
      }
    });

    return {
      ...updated,
      status: "Active",
      expenseCount: updated._count?.expenses ?? 0
    };
  }

  async deleteExpenseCategory(companyId: string, id: string) {
    const existing = await prisma.expenseCategory.findFirst({
      where: { id, companyId }
    });
    if (!existing) {
      throw new AppError(404, "Expense category not found");
    }

    const linkedCount = await prisma.expense.count({
      where: { categoryId: existing.id }
    });
    if (linkedCount > 0) {
      throw new AppError(
        400,
        `Cannot delete "${existing.name}" because it is linked to ${linkedCount} existing expense(s). Deactivation requires an isActive schema migration.`
      );
    }

    await prisma.expenseCategory.delete({ where: { id: existing.id } });
    return { deleted: true, name: existing.name };
  }

  // --- Expense Payment Sources (Active POS Cash Registers + Cash Accounts) ---
  async listExpensePaymentSources(companyId: string, actor?: ExpenseActorScope) {
    await this.ensureChartOfAccounts(companyId);

    const multiBranch = isMultiBranchExpenseActor(actor);
    const storeFilter = !multiBranch && actor?.storeId ? { id: actor.storeId } : undefined;
    const canSeeRegisters = multiBranch || Boolean(actor?.storeId);

    const [openSessions, cashAccounts] = await Promise.all([
      canSeeRegisters
        ? prisma.cashRegisterSession.findMany({
            where: {
              status: "OPEN",
              register: {
                isActive: true,
                store: {
                  companyId,
                  isActive: true,
                  ...(storeFilter ? storeFilter : {})
                }
              }
            },
            include: {
              register: { include: { store: true } },
              user: { select: { id: true, name: true, email: true } }
            },
            orderBy: { openedAt: "desc" }
          })
        : Promise.resolve([]),
      prisma.account.findMany({
        where: { companyId, type: "ASSET" },
        orderBy: { accountNumber: "asc" }
      })
    ]);

    const activeRegisterSessions = openSessions.map((s) => {
      const regDisplay = formatRegisterDisplay(s.register);
      return {
        sessionId: s.id,
        registerId: s.registerId,
        storeId: s.register.storeId,
        storeName: s.register.store?.name || "",
        registerName: regDisplay.registerName,
        registerReference: regDisplay.registerReference,
        cashierId: s.userId,
        cashierName: s.user?.name || s.user?.email || "Cashier",
        openedAt: s.openedAt.toISOString(),
        label: `${s.register.store?.name || "Store"} — ${regDisplay.registerReference} (${s.user?.name || s.user?.email || "Cashier"})`
      };
    });

    const userActiveSession = actor?.userId
      ? activeRegisterSessions.find((s) => s.cashierId === actor.userId) || null
      : null;

    return {
      activeRegisterSessions,
      userActiveSessionId: userActiveSession?.sessionId || null,
      cashAccounts: cashAccounts.map((a) => ({
        id: a.id,
        accountNumber: a.accountNumber,
        name: a.name,
        type: a.type,
        balance: Number(a.balance)
      }))
    };
  }

  private async resolveExpensePaymentLinkageTx(
    tx: any,
    companyId: string,
    input: {
      amount: number;
      taxAmount: number;
      paymentMethod?: string | null;
      paymentSource?: string | null;
      storeId?: string | null;
      registerId?: string | null;
      registerSessionId?: string | null;
      accountId?: string | null;
      cashRegisterAmount?: number | null;
    },
    actor?: ExpenseActorScope
  ) {
    const paymentMethod = normalizeExpensePaymentMethod(input.paymentMethod);
    const totalExpense = roundMoney(Number(input.amount) + Number(input.taxAmount || 0));
    const requestedSource = input.paymentSource
      ? String(input.paymentSource).trim().toUpperCase()
      : null;

    // Non-drawer payment methods NEVER link to or deduct from any POS cash register drawer
    if (NON_DRAWER_PAYMENT_METHODS.has(paymentMethod)) {
      let validAccountId: string | null = null;
      if (input.accountId) {
        const acc = await tx.account.findFirst({
          where: { id: input.accountId, companyId },
          select: { id: true }
        });
        if (!acc) {
          throw new AppError(404, "Selected payment account was not found for your company.");
        }
        validAccountId = acc.id;
      }
      return {
        paymentMethod,
        paymentSource: paymentMethod === "UNPAID" ? "OTHER" : (validAccountId ? "CASH_ACCOUNT" : "OTHER"),
        storeId: input.storeId || actor?.storeId || null,
        registerId: null,
        registerSessionId: null,
        accountId: validAccountId,
        cashRegisterAmount: 0
      };
    }

    // CASH or SPLIT payment
    const isSplit = paymentMethod === "SPLIT";
    const wantsPosRegister = requestedSource === "POS_CASH_REGISTER";

    if (wantsPosRegister) {
      const multiBranch = isMultiBranchExpenseActor(actor);

      let targetSession: any = null;
      if (input.registerSessionId) {
        targetSession = await tx.cashRegisterSession.findFirst({
          where: {
            id: input.registerSessionId,
            register: { store: { companyId } }
          },
          include: { register: { include: { store: true } } }
        });
        if (!targetSession) {
          throw new AppError(404, "Selected cash register shift session was not found.");
        }
        if (targetSession.status !== "OPEN") {
          throw new AppError(
            400,
            "Selected cash register shift is already closed. Cash expenses can only be deducted from an active (OPEN) shift."
          );
        }
      } else if (input.registerId) {
        targetSession = await tx.cashRegisterSession.findFirst({
          where: {
            registerId: input.registerId,
            status: "OPEN",
            register: { store: { companyId } }
          },
          include: { register: { include: { store: true } } },
          orderBy: { openedAt: "desc" }
        });
        if (!targetSession) {
          throw new AppError(
            400,
            "The selected cash register does not have an active open shift. Open the register shift first or select another payment source."
          );
        }
      } else if (actor?.userId) {
        targetSession = await tx.cashRegisterSession.findFirst({
          where: {
            userId: actor.userId,
            status: "OPEN",
            register: { store: { companyId } }
          },
          include: { register: { include: { store: true } } },
          orderBy: { openedAt: "desc" }
        });
      }

      if (!targetSession) {
        throw new AppError(
          400,
          "Please select an active POS cash register shift or choose another cash account as the payment source."
        );
      }

      // Enforce multi-branch isolation
      if (!multiBranch) {
        if (!actor?.storeId || targetSession.register.storeId !== actor.storeId) {
          throw new AppError(
            403,
            "You are not authorized to deduct cash expenses from another store's cash register."
          );
        }
      }

      let drawerAmount = totalExpense;
      if (isSplit) {
        const rawSplitCash = Number(input.cashRegisterAmount ?? 0);
        if (!Number.isFinite(rawSplitCash) || rawSplitCash <= 0) {
          throw new AppError(
            400,
            "For split payments paid partially from a POS cash register, enter the positive cash amount taken from the drawer."
          );
        }
        if (roundMoney(rawSplitCash) > totalExpense) {
          throw new AppError(
            400,
            "Cash paid from the POS drawer cannot exceed the total expense amount."
          );
        }
        drawerAmount = roundMoney(rawSplitCash);
      }

      return {
        paymentMethod,
        paymentSource: "POS_CASH_REGISTER",
        storeId: targetSession.register.storeId,
        registerId: targetSession.registerId,
        registerSessionId: targetSession.id,
        accountId: null,
        cashRegisterAmount: drawerAmount
      };
    }

    // Paid from another cash account (Non-POS Drawer) or legacy/unspecified cash source -> NEVER auto-deduct from POS drawer
    let validAccountId: string | null = null;
    if (input.accountId) {
      const acc = await tx.account.findFirst({
        where: { id: input.accountId, companyId },
        select: { id: true }
      });
      if (!acc) {
        throw new AppError(404, "Selected cash account was not found for your company.");
      }
      validAccountId = acc.id;
    }

    return {
      paymentMethod,
      paymentSource: requestedSource === "OTHER" ? "OTHER" : "CASH_ACCOUNT",
      storeId: input.storeId || actor?.storeId || null,
      registerId: null,
      registerSessionId: null,
      accountId: validAccountId,
      cashRegisterAmount: 0
    };
  }

  private mapExpenseResponse(e: any, isPosted: boolean) {
    const amount = Number(e.amount);
    const taxAmount = Number(e.taxAmount);
    const cashRegisterAmount = Number(e.cashRegisterAmount || 0);
    const regDisplay = e.register ? formatRegisterDisplay(e.register) : null;
    const rawStatus = String(e.status || "RECORDED").toUpperCase();
    const displayStatus =
      rawStatus === "CANCELLED" ? "Cancelled" : isPosted ? "Posted" : "Recorded";

    return {
      id: e.id,
      expenseNumber: e.expenseNumber,
      categoryId: e.categoryId,
      categoryName: e.category?.name || "",
      storeId: e.storeId || null,
      storeName: e.store?.name || "",
      registerId: e.registerId || null,
      registerName: regDisplay?.registerName || "",
      registerReference: regDisplay?.registerReference || "",
      registerSessionId: e.registerSessionId || null,
      registerSessionStatus: e.registerSession?.status || null,
      accountId: e.accountId || null,
      accountName: e.account?.name || "",
      paymentSource: e.paymentSource || null,
      cashRegisterAmount,
      amount,
      taxAmount,
      totalAmount: roundMoney(amount + taxAmount),
      paymentMethod: e.paymentMethod,
      referenceNumber: e.referenceNumber,
      date: e.date instanceof Date ? e.date.toISOString() : e.date,
      notes: e.notes,
      isPosted,
      isCancelled: rawStatus === "CANCELLED",
      status: displayStatus,
      createdAt: e.createdAt instanceof Date ? e.createdAt.toISOString() : e.createdAt
    };
  }

  // --- Expenses ---
  async listExpenses(
    companyId: string,
    options: {
      categoryId?: string;
      status?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
      page?: number;
      limit?: number;
    },
    actor?: ExpenseActorScope
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(2000, Math.max(1, options.limit || 20));
    const search = (options.search || "").trim().toLowerCase();
    const statusFilter = (options.status || "").trim();

    const dateRange = parseKarachiDateRange(options.fromDate, options.toDate);
    const multiBranch = isMultiBranchExpenseActor(actor);

    const where: any = { companyId };
    if (options.categoryId && options.categoryId !== "ALL") {
      where.categoryId = options.categoryId;
    }
    if (dateRange.gte || dateRange.lte) {
      where.date = {
        ...(dateRange.gte ? { gte: dateRange.gte } : {}),
        ...(dateRange.lte ? { lte: dateRange.lte } : {}),
      };
    }
    // Enforce branch-level isolation for non-central / single-branch users
    if (!multiBranch && actor?.storeId) {
      where.storeId = actor.storeId;
    }

    const expenses = await prisma.expense.findMany({
      where,
      include: {
        category: true,
        store: true,
        register: true,
        registerSession: { select: { id: true, status: true } },
        account: { select: { id: true, name: true, accountNumber: true } }
      },
      orderBy: { date: "desc" }
    });

    // Check if any expenses have linked JournalEntries (posted to ledger)
    const expenseIds = expenses.map(e => e.id);
    const postedIds = new Set<string>();
    if (expenseIds.length > 0 && prisma.journalEntry?.findMany) {
      const entries = await prisma.journalEntry.findMany({
        where: {
          companyId,
          referenceType: "EXPENSE",
          referenceId: { in: expenseIds }
        },
        select: { referenceId: true }
      });
      for (const je of entries) {
        if (je.referenceId) postedIds.add(je.referenceId);
      }
    }

    let mapped = expenses.map(e => this.mapExpenseResponse(e, postedIds.has(e.id)));

    if (statusFilter && statusFilter !== "ALL") {
      mapped = mapped.filter(e => e.status === statusFilter);
    }

    if (search) {
      mapped = mapped.filter(
        e =>
          e.expenseNumber.toLowerCase().includes(search) ||
          (e.referenceNumber || "").toLowerCase().includes(search) ||
          e.categoryName.toLowerCase().includes(search) ||
          (e.storeName || "").toLowerCase().includes(search) ||
          (e.registerReference || "").toLowerCase().includes(search) ||
          (e.notes || "").toLowerCase().includes(search) ||
          String(e.totalAmount).includes(search) ||
          String(e.amount).includes(search)
      );
    }

    const total = mapped.length;
    const skip = (page - 1) * limit;
    const items = mapped.slice(skip, skip + limit);

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  async getExpenseById(companyId: string, id: string) {
    const e = await prisma.expense.findFirst({
      where: { id, companyId },
      include: {
        category: true,
        store: true,
        register: true,
        registerSession: { select: { id: true, status: true } },
        account: { select: { id: true, name: true, accountNumber: true } }
      }
    });
    if (!e) return null;

    let isPosted = false;
    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "EXPENSE", referenceId: e.id },
        select: { id: true }
      });
      isPosted = Boolean(je);
    }

    return this.mapExpenseResponse(e, isPosted);
  }

  async createExpense(companyId: string, input: ExpenseCreateInput, actor?: ExpenseActorScope) {
    const category = await prisma.expenseCategory.findFirst({
      where: { id: input.categoryId, companyId }
    });
    if (!category) {
      throw new AppError(404, "Selected expense category was not found for your company.");
    }
    if (!Number.isFinite(Number(input.amount)) || Number(input.amount) <= 0) {
      throw new AppError(400, "Expense amount must be greater than 0.");
    }
    if (input.taxAmount !== undefined && (!Number.isFinite(Number(input.taxAmount)) || Number(input.taxAmount) < 0)) {
      throw new AppError(400, "Tax amount cannot be negative.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const linkage = await this.resolveExpensePaymentLinkageTx(
        tx,
        companyId,
        {
          amount: Number(input.amount),
          taxAmount: Number(input.taxAmount || 0),
          paymentMethod: input.paymentMethod,
          paymentSource: (input as any).paymentSource,
          storeId: (input as any).storeId,
          registerId: (input as any).registerId,
          registerSessionId: (input as any).registerSessionId,
          accountId: (input as any).accountId,
          cashRegisterAmount: (input as any).cashRegisterAmount
        },
        actor
      );

      const expenseNumber = `EXP-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;

      return await tx.expense.create({
        data: {
          companyId,
          categoryId: input.categoryId,
          storeId: linkage.storeId,
          registerId: linkage.registerId,
          registerSessionId: linkage.registerSessionId,
          accountId: linkage.accountId,
          expenseNumber,
          amount: roundMoney(Number(input.amount)),
          taxAmount: roundMoney(Number(input.taxAmount || 0)),
          paymentMethod: linkage.paymentMethod,
          paymentSource: linkage.paymentSource,
          cashRegisterAmount: linkage.cashRegisterAmount,
          status: "RECORDED",
          referenceNumber: input.referenceNumber || null,
          date: input.date ? new Date(input.date) : new Date(),
          notes: input.notes || null
        },
        include: {
          category: true,
          store: true,
          register: true,
          registerSession: { select: { id: true, status: true } },
          account: { select: { id: true, name: true, accountNumber: true } }
        }
      });
    });

    return this.mapExpenseResponse(created, false);
  }

  async updateExpense(
    companyId: string,
    id: string,
    input: Partial<ExpenseCreateInput>,
    actor?: ExpenseActorScope
  ) {
    const existing = await prisma.expense.findFirst({
      where: { id, companyId },
      include: { registerSession: { select: { id: true, status: true } } }
    });
    if (!existing) {
      throw new AppError(404, "Expense not found");
    }

    if (String((existing as any).status || "RECORDED").toUpperCase() === "CANCELLED") {
      throw new AppError(400, "Cannot edit a cancelled expense.");
    }

    if (existing.registerSession?.status === "CLOSED") {
      throw new AppError(
        400,
        "Cannot edit an expense linked to a closed cash register shift. Please record an authorized adjustment or reversal entry to preserve historical shift reconciliation."
      );
    }

    const multiBranch = isMultiBranchExpenseActor(actor);
    if (!multiBranch && existing.storeId && actor?.storeId && existing.storeId !== actor.storeId) {
      throw new AppError(403, "You are not authorized to edit an expense belonging to another store.");
    }

    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "EXPENSE", referenceId: id },
        select: { id: true }
      });
      if (je) {
        throw new AppError(
          400,
          "Cannot edit an expense that is already posted to a journal entry. Reverse the journal entry first."
        );
      }
    }

    if (input.categoryId) {
      const cat = await prisma.expenseCategory.findFirst({
        where: { id: input.categoryId, companyId }
      });
      if (!cat) {
        throw new AppError(404, "Selected expense category was not found for your company.");
      }
    }
    if (input.amount !== undefined && (!Number.isFinite(Number(input.amount)) || Number(input.amount) <= 0)) {
      throw new AppError(400, "Expense amount must be greater than 0.");
    }
    if (input.taxAmount !== undefined && (!Number.isFinite(Number(input.taxAmount)) || Number(input.taxAmount) < 0)) {
      throw new AppError(400, "Tax amount cannot be negative.");
    }

    const nextAmount = input.amount !== undefined ? roundMoney(Number(input.amount)) : Number(existing.amount);
    const nextTax = input.taxAmount !== undefined ? roundMoney(Number(input.taxAmount)) : Number(existing.taxAmount);
    const nextPaymentMethod = input.paymentMethod !== undefined ? input.paymentMethod : existing.paymentMethod;
    const nextPaymentSource =
      (input as any).paymentSource !== undefined ? (input as any).paymentSource : existing.paymentSource;
    const nextRegisterSessionId =
      (input as any).registerSessionId !== undefined
        ? (input as any).registerSessionId
        : existing.registerSessionId;
    const nextRegisterId =
      (input as any).registerId !== undefined ? (input as any).registerId : existing.registerId;
    const nextAccountId =
      (input as any).accountId !== undefined ? (input as any).accountId : existing.accountId;
    const nextStoreId =
      (input as any).storeId !== undefined ? (input as any).storeId : existing.storeId;
    const nextCashRegisterAmount =
      (input as any).cashRegisterAmount !== undefined
        ? (input as any).cashRegisterAmount
        : Number(existing.cashRegisterAmount || 0);

    const updated = await prisma.$transaction(async (tx) => {
      const linkage = await this.resolveExpensePaymentLinkageTx(
        tx,
        companyId,
        {
          amount: nextAmount,
          taxAmount: nextTax,
          paymentMethod: nextPaymentMethod,
          paymentSource: nextPaymentSource,
          storeId: nextStoreId,
          registerId: nextRegisterId,
          registerSessionId: nextRegisterSessionId,
          accountId: nextAccountId,
          cashRegisterAmount: nextCashRegisterAmount
        },
        actor
      );

      return await tx.expense.update({
        where: { id: existing.id },
        data: {
          categoryId: input.categoryId ?? existing.categoryId,
          storeId: linkage.storeId,
          registerId: linkage.registerId,
          registerSessionId: linkage.registerSessionId,
          accountId: linkage.accountId,
          amount: nextAmount,
          taxAmount: nextTax,
          paymentMethod: linkage.paymentMethod,
          paymentSource: linkage.paymentSource,
          cashRegisterAmount: linkage.cashRegisterAmount,
          referenceNumber: input.referenceNumber !== undefined ? input.referenceNumber : existing.referenceNumber,
          date: input.date ? new Date(input.date) : existing.date,
          notes: input.notes !== undefined ? input.notes : existing.notes
        },
        include: {
          category: true,
          store: true,
          register: true,
          registerSession: { select: { id: true, status: true } },
          account: { select: { id: true, name: true, accountNumber: true } }
        }
      });
    });

    return this.mapExpenseResponse(updated, false);
  }

  async cancelExpense(companyId: string, id: string, actor?: ExpenseActorScope) {
    const existing = await prisma.expense.findFirst({
      where: { id, companyId },
      include: { registerSession: { select: { id: true, status: true } } }
    });
    if (!existing) {
      throw new AppError(404, "Expense not found");
    }

    if (String((existing as any).status || "RECORDED").toUpperCase() === "CANCELLED") {
      throw new AppError(400, "Expense is already cancelled.");
    }

    if (existing.registerSession?.status === "CLOSED") {
      throw new AppError(
        400,
        "Cannot cancel an expense linked to a closed cash register shift. Please record an authorized reversal entry to preserve historical shift reconciliation."
      );
    }

    const multiBranch = isMultiBranchExpenseActor(actor);
    if (!multiBranch && existing.storeId && actor?.storeId && existing.storeId !== actor.storeId) {
      throw new AppError(403, "You are not authorized to cancel an expense belonging to another store.");
    }

    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "EXPENSE", referenceId: id },
        select: { id: true }
      });
      if (je) {
        throw new AppError(
          400,
          "Cannot cancel an expense that is already posted to a journal entry. Reverse the journal entry first."
        );
      }
    }

    const updated = await prisma.expense.update({
      where: { id: existing.id },
      data: { status: "CANCELLED" },
      include: {
        category: true,
        store: true,
        register: true,
        registerSession: { select: { id: true, status: true } },
        account: { select: { id: true, name: true, accountNumber: true } }
      }
    });

    return this.mapExpenseResponse(updated, false);
  }

  async deleteExpense(companyId: string, id: string, actor?: ExpenseActorScope) {
    const existing = await prisma.expense.findFirst({
      where: { id, companyId },
      include: { registerSession: { select: { id: true, status: true } } }
    });
    if (!existing) {
      throw new AppError(404, "Expense not found");
    }

    if (existing.registerSession?.status === "CLOSED") {
      throw new AppError(
        400,
        "Cannot delete an expense linked to a closed cash register shift. Please record an authorized reversal entry to preserve historical shift reconciliation."
      );
    }

    const multiBranch = isMultiBranchExpenseActor(actor);
    if (!multiBranch && existing.storeId && actor?.storeId && existing.storeId !== actor.storeId) {
      throw new AppError(403, "You are not authorized to delete an expense belonging to another store.");
    }

    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "EXPENSE", referenceId: id },
        select: { id: true }
      });
      if (je) {
        throw new AppError(
          400,
          "Cannot delete an expense with posted journal entries. Reverse the journal entry first."
        );
      }
    }

    await prisma.expense.delete({ where: { id: existing.id } });
    return { deleted: true, expenseNumber: existing.expenseNumber };
  }

  // --- Accounts & General Ledger ---
  async listAccounts(companyId: string) {
    await this.ensureChartOfAccounts(companyId);

    const accounts = await prisma.account.findMany({
      where: { companyId },
      orderBy: { accountNumber: "asc" }
    });

    return accounts.map(a => ({
      id: a.id,
      accountNumber: a.accountNumber,
      name: a.name,
      type: a.type,
      balance: Number(a.balance),
      createdAt: a.createdAt.toISOString()
    }));
  }

  /**
   * Double-Entry Journal Entry
   * Strictly enforces sum(Debits) == sum(Credits)
   */
  async createJournalEntry(companyId: string, input: JournalEntryCreateInput) {
    let totalDebit = 0;
    let totalCredit = 0;

    for (const line of input.lines) {
      if (line.type === "DEBIT") totalDebit += line.amount;
      else if (line.type === "CREDIT") totalCredit += line.amount;
    }

    const diff = Math.abs(totalDebit - totalCredit);
    if (diff > 0.001) {
      throw new Error(`Double-entry unbalanced: Total Debits ($${totalDebit.toFixed(2)}) must equal Total Credits ($${totalCredit.toFixed(2)}). Variance: $${diff.toFixed(2)}`);
    }

    return await prisma.$transaction(async tx => {
      const entryNumber = `JE-${Date.now().toString().slice(-6)}`;

      const entry = await tx.journalEntry.create({
        data: {
          companyId,
          entryNumber,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          date: input.date ? new Date(input.date) : new Date(),
          description: input.description
        }
      });

      for (const line of input.lines) {
        await tx.journalLine.create({
          data: {
            journalEntryId: entry.id,
            accountId: line.accountId,
            type: line.type,
            amount: line.amount,
            description: line.description
          }
        });

        // Update account balance
        // For Assets & Expenses: Debit increases balance, Credit decreases balance.
        // For Liabilities, Equity & Revenues: Credit increases balance, Debit decreases balance.
        const acc = await tx.account.findUnique({ where: { id: line.accountId } });
        if (acc) {
          const isAssetOrExpense = acc.type === "ASSET" || acc.type === "EXPENSE";
          const delta = line.type === "DEBIT"
            ? (isAssetOrExpense ? line.amount : -line.amount)
            : (isAssetOrExpense ? -line.amount : line.amount);

          await tx.account.update({
            where: { id: line.accountId },
            data: { balance: { increment: delta } }
          });
        }
      }

      return entry;
    });
  }

  async listJournalEntries(companyId: string, options: { page?: number; limit?: number }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const [entries, total] = await Promise.all([
      prisma.journalEntry.findMany({
        where: { companyId },
        skip,
        take: limit,
        include: {
          lines: {
            include: { account: true }
          }
        },
        orderBy: { date: "desc" }
      }),
      prisma.journalEntry.count({ where: { companyId } })
    ]);

    return {
      items: entries.map(e => ({
        id: e.id,
        entryNumber: e.entryNumber,
        referenceType: e.referenceType,
        date: e.date.toISOString(),
        description: e.description,
        totalAmount: e.lines.filter(l => l.type === "DEBIT").reduce((acc, l) => acc + Number(l.amount), 0),
        lines: e.lines.map(l => ({
          id: l.id,
          accountNumber: l.account.accountNumber,
          accountName: l.account.name,
          type: l.type,
          amount: Number(l.amount),
          description: l.description
        }))
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  /**
   * Profit & Loss Statement (Income Statement)
   */
  async getProfitAndLoss(companyId: string) {
    // 1. Gross Revenue & Sales Returns
    const [sales, returns] = await Promise.all([
      prisma.sale.findMany({
        where: { companyId, status: "COMPLETED" },
        include: {
          items: {
            include: { product: true }
          }
        }
      }),
      prisma.salesReturn.findMany({
        where: { companyId, status: "COMPLETED" }
      })
    ]);

    const grossSales = sales.reduce((acc, s) => acc + Number(s.totalAmount), 0);
    const totalRefunds = returns.reduce((acc, r) => acc + Number(r.refundAmount), 0);
    const netRevenue = grossSales - totalRefunds;

    // 2. Cost of Goods Sold (COGS)
    let cogs = 0;
    for (const sale of sales) {
      for (const item of sale.items) {
        const unitCost = Number(item.product.costPrice || 0);
        cogs += Number(item.quantity) * unitCost;
      }
    }

    const grossProfit = netRevenue - cogs;
    const grossMargin = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : 0;

    // 3. Operating Expenses (exclude cancelled expenses)
    const expenses = await prisma.expense.findMany({
      where: { companyId, status: { not: "CANCELLED" } },
      include: { category: true }
    });

    const expenseCategoryMap: Record<string, number> = {};
    let totalExpenses = 0;

    for (const exp of expenses) {
      const cat = exp.category.name;
      const amt = Number(exp.amount) + Number(exp.taxAmount);
      expenseCategoryMap[cat] = (expenseCategoryMap[cat] || 0) + amt;
      totalExpenses += amt;
    }

    const netProfit = grossProfit - totalExpenses;
    const netMargin = netRevenue > 0 ? (netProfit / netRevenue) * 100 : 0;

    return {
      revenue: {
        grossSales,
        salesReturns: totalRefunds,
        netRevenue
      },
      costOfGoodsSold: {
        totalCOGS: cogs,
        grossProfit,
        grossMarginPercentage: Number(grossMargin.toFixed(2))
      },
      operatingExpenses: {
        totalExpenses,
        breakdown: Object.entries(expenseCategoryMap).map(([category, amount]) => ({
          category,
          amount
        }))
      },
      netProfit: {
        netProfit,
        netMarginPercentage: Number(netMargin.toFixed(2))
      }
    };
  }
}

export const financeService = new FinanceService();
