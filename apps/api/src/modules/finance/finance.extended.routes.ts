import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";
import { parseKarachiDateRange } from "./finance.service";
import { isCentralAccountantUser } from "../../utils/branchScope";

export const financeExtendedRouter = Router();
const financeRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.ACCOUNTANT,
];

// --- INCOME CATEGORIES ---
financeExtendedRouter.get("/income-categories", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = String(req.query.search || "").trim().toLowerCase();
    const items = await prisma.incomeCategory.findMany({
      where: { companyId },
      include: { _count: { select: { incomes: true } } },
      orderBy: { name: "asc" }
    });
    let mapped = items.map(c => ({
      id: c.id,
      companyId: c.companyId,
      name: c.name,
      code: c.code,
      description: c.description,
      createdAt: c.createdAt.toISOString(),
      incomeCount: c._count.incomes
    }));
    if (search) {
      mapped = mapped.filter(
        c =>
          c.name.toLowerCase().includes(search) ||
          (c.code || "").toLowerCase().includes(search)
      );
    }
    res.json({ success: true, data: { items: mapped } });
  } catch (err) { next(err); }
});

financeExtendedRouter.get("/income-categories/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);
    const cat = await prisma.incomeCategory.findFirst({
      where: { id, companyId },
      include: { _count: { select: { incomes: true } } }
    });
    if (!cat) {
      res.status(404).json({ success: false, message: "Income category not found" });
      return;
    }
    res.json({
      success: true,
      data: {
        id: cat.id,
        name: cat.name,
        code: cat.code,
        description: cat.description,
        createdAt: cat.createdAt.toISOString(),
        incomeCount: cat._count.incomes
      }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.post("/income-categories", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, description } = req.body;
    const trimmedName = String(name || "").trim();
    if (!trimmedName || trimmedName.length < 2) {
      res.status(400).json({ success: false, message: "Income category name must be at least 2 characters." });
      return;
    }
    // Duplicate name check
    const dupName = await prisma.incomeCategory.findFirst({ where: { companyId, name: trimmedName } });
    if (dupName) {
      res.status(409).json({ success: false, message: "This category name already exists." });
      return;
    }
    const trimmedCode = code ? String(code).trim().toUpperCase() : "";
    if (trimmedCode) {
      const dupCode = await prisma.incomeCategory.findFirst({ where: { companyId, code: trimmedCode } });
      if (dupCode) {
        res.status(409).json({ success: false, message: "Category code is already in use." });
        return;
      }
    }
    const autoCode = trimmedCode || (trimmedName.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "INC") + "-" + Date.now().toString().slice(-4);
    const created = await prisma.incomeCategory.create({
      data: {
        companyId,
        name: trimmedName,
        code: autoCode,
        description: description ? String(description).trim() || null : null
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

financeExtendedRouter.put("/income-categories/:id", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);
    const existing = await prisma.incomeCategory.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Income category not found" });
      return;
    }
    const { name, code, description } = req.body;
    const trimmedName = String(name || "").trim();
    if (!trimmedName || trimmedName.length < 2) {
      res.status(400).json({ success: false, message: "Income category name must be at least 2 characters." });
      return;
    }
    // Duplicate name check (excluding self)
    const dupName = await prisma.incomeCategory.findFirst({ where: { companyId, name: trimmedName, NOT: { id } } });
    if (dupName) {
      res.status(409).json({ success: false, message: "This category name already exists." });
      return;
    }
    const trimmedCode = code ? String(code).trim().toUpperCase() : "";
    if (trimmedCode) {
      const dupCode = await prisma.incomeCategory.findFirst({ where: { companyId, code: trimmedCode, NOT: { id } } });
      if (dupCode) {
        res.status(409).json({ success: false, message: "Category code is already in use." });
        return;
      }
    }
    const updated = await prisma.incomeCategory.update({
      where: { id: existing.id },
      data: {
        name: trimmedName,
        code: trimmedCode || existing.code,
        description: description !== undefined ? (String(description).trim() || null) : existing.description
      }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

financeExtendedRouter.delete("/income-categories/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);
    const existing = await prisma.incomeCategory.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Income category not found" });
      return;
    }
    const linkedCount = await prisma.income.count({ where: { categoryId: existing.id } });
    if (linkedCount > 0) {
      res.status(400).json({
        success: false,
        message: `Cannot delete '${existing.name}' because it is linked to ${linkedCount} existing income record${linkedCount !== 1 ? "s" : ""}.`
      });
      return;
    }
    await prisma.incomeCategory.delete({ where: { id: existing.id } });
    res.json({ success: true, data: { deleted: true, name: existing.name } });
  } catch (err) { next(err); }
});

// --- INCOMES ---
financeExtendedRouter.get("/incomes", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = String(req.query.search || "").trim().toLowerCase();
    const items = await prisma.income.findMany({
      where: { companyId },
      include: { category: true },
      orderBy: { date: "desc" }
    });

    const incomeIds = items.map(i => i.id);
    const postedIds = new Set<string>();
    if (incomeIds.length > 0 && prisma.journalEntry?.findMany) {
      const entries = await prisma.journalEntry.findMany({
        where: { companyId, referenceType: "INCOME", referenceId: { in: incomeIds } },
        select: { referenceId: true }
      });
      for (const je of entries) {
        if (je.referenceId) postedIds.add(je.referenceId);
      }
    }

    let mapped = items.map(i => ({
      id: i.id,
      incomeNumber: i.incomeNumber,
      categoryId: i.categoryId,
      categoryName: i.category?.name || "",
      amount: Number(i.amount),
      paymentMethod: i.paymentMethod,
      referenceNumber: i.referenceNumber,
      date: i.date.toISOString(),
      notes: i.notes,
      isPosted: postedIds.has(i.id),
      createdAt: i.createdAt.toISOString()
    }));

    if (search) {
      mapped = mapped.filter(
        i =>
          i.incomeNumber.toLowerCase().includes(search) ||
          (i.referenceNumber || "").toLowerCase().includes(search) ||
          i.categoryName.toLowerCase().includes(search) ||
          (i.notes || "").toLowerCase().includes(search) ||
          String(i.amount).includes(search)
      );
    }

    res.json({
      success: true,
      data: { items: mapped }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.get("/incomes/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.income.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { category: true }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Income record not found" });
      return;
    }
    let isPosted = false;
    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "INCOME", referenceId: existing.id },
        select: { id: true }
      });
      isPosted = Boolean(je);
    }
    res.json({
      success: true,
      data: {
        id: existing.id,
        incomeNumber: existing.incomeNumber,
        categoryId: existing.categoryId,
        categoryName: existing.category?.name || "",
        amount: Number(existing.amount),
        paymentMethod: existing.paymentMethod,
        referenceNumber: existing.referenceNumber,
        date: existing.date.toISOString(),
        notes: existing.notes,
        isPosted,
        createdAt: existing.createdAt.toISOString()
      }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.post("/incomes", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { categoryId, amount, paymentMethod, referenceNumber, date, notes } = req.body;
    const numAmt = Number(amount);
    if (!categoryId || !Number.isFinite(numAmt) || numAmt <= 0) {
      res.status(400).json({ success: false, message: "Category and positive amount are required" });
      return;
    }
    const category = await prisma.incomeCategory.findFirst({
      where: { id: String(categoryId), companyId }
    });
    if (!category) {
      res.status(404).json({ success: false, message: "Selected income category was not found for your company" });
      return;
    }
    const created = await prisma.income.create({
      data: {
        companyId,
        categoryId: String(categoryId),
        incomeNumber: `INC-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`,
        amount: numAmt,
        paymentMethod: paymentMethod || "CASH",
        referenceNumber: referenceNumber || null,
        date: date ? new Date(date) : new Date(),
        notes: notes || null
      },
      include: { category: true }
    });
    res.status(201).json({
      success: true,
      data: { ...created, amount: Number(created.amount), categoryName: created.category?.name || "" }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.put("/incomes/:id", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);
    const existing = await prisma.income.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Income record not found" });
      return;
    }
    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "INCOME", referenceId: id },
        select: { id: true }
      });
      if (je) {
        res.status(400).json({
          success: false,
          message: "Cannot edit an income record that has already been posted to a journal entry."
        });
        return;
      }
    }

    const { categoryId, amount, paymentMethod, referenceNumber, date, notes } = req.body;
    if (categoryId) {
      const cat = await prisma.incomeCategory.findFirst({ where: { id: String(categoryId), companyId } });
      if (!cat) {
        res.status(404).json({ success: false, message: "Selected income category was not found for your company" });
        return;
      }
    }
    if (amount !== undefined && (!Number.isFinite(Number(amount)) || Number(amount) <= 0)) {
      res.status(400).json({ success: false, message: "Amount must be greater than 0" });
      return;
    }

    const updated = await prisma.income.update({
      where: { id: existing.id },
      data: {
        categoryId: categoryId ? String(categoryId) : existing.categoryId,
        amount: amount !== undefined ? Number(amount) : existing.amount,
        paymentMethod: paymentMethod ?? existing.paymentMethod,
        referenceNumber: referenceNumber !== undefined ? referenceNumber : existing.referenceNumber,
        date: date ? new Date(date) : existing.date,
        notes: notes !== undefined ? notes : existing.notes
      },
      include: { category: true }
    });
    res.json({
      success: true,
      data: { ...updated, amount: Number(updated.amount), categoryName: updated.category?.name || "" }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.delete("/incomes/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);
    const existing = await prisma.income.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Income record not found" });
      return;
    }
    if (prisma.journalEntry?.findFirst) {
      const je = await prisma.journalEntry.findFirst({
        where: { companyId, referenceType: "INCOME", referenceId: id },
        select: { id: true }
      });
      if (je) {
        res.status(400).json({
          success: false,
          message: "Cannot delete an income record with posted journal entries."
        });
        return;
      }
    }
    await prisma.income.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Income deleted", data: { deleted: true, incomeNumber: existing.incomeNumber } });
  } catch (err) { next(err); }
});

// --- MONEY TRANSFERS ---
financeExtendedRouter.get("/money-transfers", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const [transfers, accounts] = await Promise.all([
      prisma.moneyTransfer.findMany({ where: { companyId }, orderBy: { date: "desc" } }),
      prisma.account.findMany({ where: { companyId } })
    ]);
    const accMap = new Map(accounts.map(a => [a.id, `${a.name} (${a.accountNumber})`]));
    res.json({
      success: true,
      data: {
        items: transfers.map(t => ({
          id: t.id,
          referenceNumber: t.referenceNumber,
          fromAccountId: t.fromAccountId,
          fromAccountName: accMap.get(t.fromAccountId) || t.fromAccountId,
          toAccountId: t.toAccountId,
          toAccountName: accMap.get(t.toAccountId) || t.toAccountId,
          amount: Number(t.amount),
          date: t.date.toISOString(),
          notes: t.notes
        }))
      }
    });
  } catch (err) { next(err); }
});

financeExtendedRouter.post("/money-transfers", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { fromAccountId, toAccountId, amount, date, notes } = req.body;
    const amt = Number(amount || 0);
    if (!fromAccountId || !toAccountId || fromAccountId === toAccountId || amt <= 0) {
      res.status(400).json({ success: false, message: "Distinct source/destination accounts and positive amount are required" });
      return;
    }
    const result = await prisma.$transaction(async (tx) => {
      const fromAcc = await tx.account.findFirst({ where: { id: fromAccountId, companyId } });
      const toAcc = await tx.account.findFirst({ where: { id: toAccountId, companyId } });
      if (!fromAcc || !toAcc) throw new Error("Source or destination account not found");

      await tx.account.update({ where: { id: fromAcc.id }, data: { balance: { decrement: amt } } });
      await tx.account.update({ where: { id: toAcc.id }, data: { balance: { increment: amt } } });

      return await tx.moneyTransfer.create({
        data: {
          companyId,
          fromAccountId,
          toAccountId,
          referenceNumber: "TRF-" + Date.now().toString().slice(-6),
          amount: amt,
          date: date ? new Date(date) : new Date(),
          notes: notes || null
        }
      });
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) { next(err); }
});

// Safe reversal for posted Money Transfers (prevents duplicate reversals, updates both balances atomically)
financeExtendedRouter.post("/money-transfers/:id/reverse", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 3) {
      res.status(400).json({ success: false, message: "A mandatory reversal reason (at least 3 characters) is required." });
      return;
    }
    const id = String(req.params.id);
    const original = await prisma.moneyTransfer.findFirst({ where: { id, companyId } });
    if (!original) {
      res.status(404).json({ success: false, message: "Money transfer record not found." });
      return;
    }
    if (String(original.referenceNumber || "").startsWith("REV-TRF-")) {
      res.status(409).json({ success: false, message: "A reversal transfer cannot be reversed again." });
      return;
    }
    const alreadyReversed = await prisma.auditLog.findFirst({
      where: { entityType: "MONEY_TRANSFER", entityId: original.id, action: "MONEY_TRANSFER_REVERSED" },
      select: { id: true },
    });
    if (alreadyReversed) {
      res.status(409).json({ success: false, message: "This money transfer has already been reversed." });
      return;
    }
    const amt = Number(original.amount);
    const reversal = await prisma.$transaction(async (tx) => {
      await tx.account.update({ where: { id: original.toAccountId }, data: { balance: { decrement: amt } } });
      await tx.account.update({ where: { id: original.fromAccountId }, data: { balance: { increment: amt } } });
      const rev = await tx.moneyTransfer.create({
        data: {
          companyId,
          fromAccountId: original.toAccountId,
          toAccountId: original.fromAccountId,
          referenceNumber: `REV-${original.referenceNumber}`,
          amount: amt,
          date: new Date(),
          notes: `Reversal of ${original.referenceNumber}: ${reason}`,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: "MONEY_TRANSFER_REVERSED",
          entityType: "MONEY_TRANSFER",
          entityId: original.id,
          oldValues: JSON.stringify({ referenceNumber: original.referenceNumber, amount: amt }),
          newValues: JSON.stringify({ reversalId: rev.id, reversalRef: rev.referenceNumber, reason }),
        },
      });
      return rev;
    });
    res.status(200).json({ success: true, message: `Money transfer ${original.referenceNumber} reversed safely.`, data: reversal });
  } catch (err) { next(err); }
});

// Core system Chart of Accounts numbers protected from deletion
const PROTECTED_SYSTEM_ACCOUNT_NUMBERS = new Set([
  "1000", "1001", "1010", "1100", "1200",
  "2000", "2100", "2200", "3000",
  "4000", "4100", "4200", "5000", "5100", "5200",
]);

// Bank / Chart of Accounts management (Create, Edit, Safe Delete)
financeExtendedRouter.post("/accounts", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, accountNumber, type } = req.body;
    if (!name || !String(name).trim() || !type) {
      res.status(400).json({ success: false, message: "Account name and type are required." });
      return;
    }
    const cleanAccNo = String(accountNumber || code || `ACC-${Date.now().toString().slice(-5)}`).trim().toUpperCase();
    const existing = await prisma.account.findFirst({ where: { companyId, accountNumber: cleanAccNo } });
    if (existing) {
      res.status(409).json({ success: false, message: `An account with number "${cleanAccNo}" already exists.` });
      return;
    }
    const created = await prisma.account.create({
      data: {
        companyId,
        name: String(name).trim(),
        type: String(type).trim().toUpperCase(),
        accountNumber: cleanAccNo,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "ACCOUNT_CREATED",
        entityType: "ACCOUNT",
        entityId: created.id,
        newValues: JSON.stringify({ accountNumber: created.accountNumber, name: created.name, type: created.type }),
      },
    }).catch(() => {});
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

financeExtendedRouter.put("/accounts/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.account.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Account not found." }); return; }
    const { name, accountNumber } = req.body;
    const nextAccNo = accountNumber !== undefined && String(accountNumber).trim() ? String(accountNumber).trim() : undefined;
    const updated = await prisma.account.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined && String(name).trim() ? { name: String(name).trim() } : {}),
        ...(nextAccNo ? { accountNumber: nextAccNo } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "ACCOUNT_UPDATED",
        entityType: "ACCOUNT",
        entityId: updated.id,
        oldValues: JSON.stringify({ name: existing.name, accountNumber: existing.accountNumber }),
        newValues: JSON.stringify({ name: updated.name, accountNumber: updated.accountNumber }),
      },
    }).catch(() => {});
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

financeExtendedRouter.delete("/accounts/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.account.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { _count: { select: { journalLines: true } } },
    });
    if (!existing) { res.status(404).json({ success: false, message: "Account not found." }); return; }
    if (PROTECTED_SYSTEM_ACCOUNT_NUMBERS.has(String(existing.accountNumber || "").trim())) {
      res.status(409).json({ success: false, message: "Core system Chart of Accounts entries are protected and cannot be deleted." });
      return;
    }
    const balance = Number(existing.balance || 0);
    const journalCount = existing._count?.journalLines || 0;
    if (Math.abs(balance) > 0.005 || journalCount > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot delete account "${existing.name}" because it has ${journalCount} posted journal line(s) or a non-zero balance (Rs ${balance.toFixed(2)}).`,
      });
      return;
    }
    await prisma.account.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "ACCOUNT_DELETED",
        entityType: "ACCOUNT",
        entityId: existing.id,
        oldValues: JSON.stringify({ accountNumber: existing.accountNumber, name: existing.name }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Account permanently deleted." });
  } catch (err) { next(err); }
});

// Super Admin exclusive: Safe balanced reversal of a posted Journal Entry
financeExtendedRouter.post("/journal-entries/:id/reverse", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 3) {
      res.status(400).json({ success: false, message: "A mandatory reversal reason (at least 3 characters) is required." });
      return;
    }
    const existing = await prisma.journalEntry.findFirst({
      where: { id: String(req.params.id), companyId },
      include: { lines: { include: { account: true } } },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Journal entry not found." });
      return;
    }
    if (String(existing.entryNumber || "").startsWith("REV-")) {
      res.status(409).json({ success: false, message: "A reversal journal entry cannot be reversed again." });
      return;
    }
    const alreadyReversed = await prisma.auditLog.findFirst({
      where: { entityType: "JOURNAL_ENTRY", entityId: existing.id, action: "JOURNAL_ENTRY_REVERSED" },
      select: { id: true },
    });
    if (alreadyReversed) {
      res.status(409).json({ success: false, message: "This journal entry has already been reversed." });
      return;
    }

    const reversal = await prisma.$transaction(async (tx) => {
      const reversedLines = existing.lines.map((l) => ({
        accountId: l.accountId,
        type: String(l.type).toUpperCase() === "DEBIT" ? "CREDIT" : "DEBIT",
        amount: Number(l.amount),
        description: `Reversal of ${existing.entryNumber}: ${reason}`,
      }));

      for (const rl of reversedLines) {
        const lineAcc = existing.lines.find((x) => x.accountId === rl.accountId)?.account;
        const isDebitNormal = ["ASSET", "EXPENSE"].includes(String(lineAcc?.type || "").toUpperCase());
        const delta =
          (isDebitNormal && rl.type === "DEBIT") || (!isDebitNormal && rl.type === "CREDIT")
            ? rl.amount
            : -rl.amount;
        await tx.account.update({
          where: { id: rl.accountId },
          data: { balance: { increment: delta } },
        });
      }

      const rev = await tx.journalEntry.create({
        data: {
          companyId,
          entryNumber: `REV-${existing.entryNumber}-${Date.now().toString().slice(-4)}`,
          referenceType: "JOURNAL_REVERSAL",
          referenceId: existing.id,
          date: new Date(),
          description: `Reversal of ${existing.entryNumber}: ${reason}`,
          lines: { create: reversedLines },
        },
        include: { lines: true },
      });

      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: "JOURNAL_ENTRY_REVERSED",
          entityType: "JOURNAL_ENTRY",
          entityId: existing.id,
          oldValues: JSON.stringify({ entryNumber: existing.entryNumber }),
          newValues: JSON.stringify({ reversalId: rev.id, reversalNumber: rev.entryNumber, reason }),
        },
      });
      return rev;
    });

    res.status(200).json({ success: true, message: `Journal entry ${existing.entryNumber} reversed safely.`, data: reversal });
  } catch (err) { next(err); }
});

// --- BALANCE SHEET ---
financeExtendedRouter.get("/balance-sheet", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const accounts = await prisma.account.findMany({ where: { companyId }, orderBy: { accountNumber: "asc" } });
    const items = accounts.map(a => ({
      id: a.id,
      name: a.name,
      accountNumber: a.accountNumber,
      type: a.type,
      balance: Number(a.balance || 0),
      credit: a.type === "LIABILITY" || a.type === "EQUITY" || a.type === "REVENUE" ? Number(a.balance || 0) : 0,
      debit: a.type === "ASSET" || a.type === "EXPENSE" ? Number(a.balance || 0) : 0
    }));
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

// --- TRIAL BALANCE ---
financeExtendedRouter.get("/trial-balance", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const accounts = await prisma.account.findMany({ where: { companyId }, orderBy: { accountNumber: "asc" } });
    const items = accounts.map(a => {
      const bal = Number(a.balance || 0);
      const isDebitNormal = a.type === "ASSET" || a.type === "EXPENSE";
      return {
        id: a.id,
        accountNumber: a.accountNumber,
        name: a.name,
        type: a.type,
        debit: isDebitNormal ? Math.max(0, bal) : Math.max(0, -bal),
        credit: !isDebitNormal ? Math.max(0, bal) : Math.max(0, -bal)
      };
    });
    const totalDebit = items.reduce((s, x) => s + x.debit, 0);
    const totalCredit = items.reduce((s, x) => s + x.credit, 0);
    res.json({ success: true, data: { items, totalDebit, totalCredit } });
  } catch (err) { next(err); }
});

// --- CASH FLOW ---
financeExtendedRouter.get("/cash-flow", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const [sales, incomes, purchases, expenses] = await Promise.all([
      prisma.sale.findMany({ where: { companyId, status: "COMPLETED" }, take: 25, orderBy: { createdAt: "desc" } }),
      prisma.income.findMany({ where: { companyId }, take: 25, orderBy: { date: "desc" }, include: { category: true } }),
      prisma.purchase.findMany({ where: { companyId, status: "RECEIVED" }, take: 25, orderBy: { createdAt: "desc" } }),
      prisma.expense.findMany({ where: { companyId }, take: 25, orderBy: { date: "desc" }, include: { category: true } })
    ]);
    const rows = [
      ...sales.map(s => ({ id: `s-${s.id}`, date: s.createdAt.toISOString(), account: s.invoiceNumber, description: "Sale Revenue", credit: Number(s.paidAmount || s.totalAmount), debit: 0, paymentMethod: "POS" })),
      ...incomes.map(i => ({ id: `i-${i.id}`, date: i.date.toISOString(), account: i.incomeNumber, description: i.category?.name || "Other Income", credit: Number(i.amount), debit: 0, paymentMethod: i.paymentMethod })),
      ...purchases.map(p => ({ id: `p-${p.id}`, date: p.createdAt.toISOString(), account: p.purchaseNumber, description: "Stock Purchase", credit: 0, debit: Number(p.paidAmount || p.totalAmount), paymentMethod: "SUPPLIER" })),
      ...expenses.map(e => ({ id: `e-${e.id}`, date: e.date.toISOString(), account: e.expenseNumber, description: e.category?.name || "Expense", credit: 0, debit: Number(e.amount) + Number(e.taxAmount || 0), paymentMethod: e.paymentMethod }))
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    res.json({ success: true, data: { items: rows } });
  } catch (err) { next(err); }
});

// --- ACCOUNT STATEMENT ---
financeExtendedRouter.get("/account-statement", requireRoles(financeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const role = req.user!.role;
    const userStoreId = req.user!.storeId || null;
    const branchScope = req.user!.branchScope || null;
    const isMultiBranch =
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN ||
      isCentralAccountantUser(role, branchScope);

    const fromDateRaw = (req.query.fromDate || req.query.startDate) as string | undefined;
    const toDateRaw = (req.query.toDate || req.query.endDate) as string | undefined;
    const searchRaw = String(req.query.search || "").trim().toLowerCase();
    const categoryRaw = String(req.query.category || "").trim();
    const paymentStatusRaw = String(req.query.paymentStatus || "").trim().toUpperCase();
    const typeRaw = String(req.query.type || req.query.transactionType || "").trim().toUpperCase();

    const dateRange = parseKarachiDateRange(fromDateRaw, toDateRaw);
    const hasDateFilter = Boolean(dateRange.gte || dateRange.lte);
    const dateBound = hasDateFilter
      ? {
          ...(dateRange.gte ? { gte: dateRange.gte } : {}),
          ...(dateRange.lte ? { lte: dateRange.lte } : {}),
        }
      : undefined;

    const saleWhere: any = {
      companyId,
      status: "COMPLETED",
      ...(dateBound ? { createdAt: dateBound } : {}),
      ...(!isMultiBranch && userStoreId ? { storeId: userStoreId } : {}),
    };
    const expenseWhere: any = {
      companyId,
      status: { not: "CANCELLED" },
      ...(dateBound ? { date: dateBound } : {}),
      ...(!isMultiBranch && userStoreId ? { storeId: userStoreId } : {}),
    };
    const transferWhere: any = {
      companyId,
      ...(dateBound ? { date: dateBound } : {}),
    };

    const [sales, expenses, transfers, expenseCategories, incomeCategories] = await Promise.all([
      prisma.sale.findMany({ where: saleWhere, orderBy: { createdAt: "desc" } }),
      prisma.expense.findMany({ where: expenseWhere, orderBy: { date: "desc" }, include: { category: true } }),
      isMultiBranch
        ? prisma.moneyTransfer.findMany({ where: transferWhere, orderBy: { date: "desc" } })
        : Promise.resolve([]),
      prisma.expenseCategory.findMany({
        where: { companyId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.incomeCategory?.findMany
        ? prisma.incomeCategory.findMany({
            where: { companyId },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          }).catch(() => [])
        : Promise.resolve([]),
    ]);

    const deriveSalePaymentStatus = (s: any): "PAID" | "PARTIAL" | "UNPAID" => {
      const raw = String(s.paymentStatus || "").trim().toUpperCase();
      if (raw === "PAID" || raw === "PARTIAL" || raw === "UNPAID") return raw;
      const due = Number(s.dueAmount || 0);
      const paid = Number(s.paidAmount || 0);
      if (due <= 0) return "PAID";
      if (paid > 0) return "PARTIAL";
      return "UNPAID";
    };

    const deriveExpensePaymentStatus = (e: any): "PAID" | "UNPAID" => {
      return String(e.paymentMethod || "").trim().toUpperCase() === "UNPAID" ? "UNPAID" : "PAID";
    };

    const allItems = [
      ...sales.map(s => ({
        id: `s-${s.id}`,
        reference: s.invoiceNumber,
        date: s.createdAt.toISOString(),
        category: "Sales",
        description: `Invoice ${s.invoiceNumber}`,
        amount: Number(s.totalAmount),
        type: "CREDIT",
        paymentStatus: deriveSalePaymentStatus(s),
      })),
      ...expenses.map(e => ({
        id: `e-${e.id}`,
        reference: e.expenseNumber,
        date: e.date.toISOString(),
        category: e.category?.name || "Expense",
        description: e.notes || "Expense",
        amount: Number(e.amount) + Number(e.taxAmount || 0),
        type: "DEBIT",
        paymentStatus: deriveExpensePaymentStatus(e),
      })),
      ...transfers.map(t => ({
        id: `t-${t.id}`,
        reference: t.referenceNumber,
        date: t.date.toISOString(),
        category: "Transfer",
        description: t.notes || "Account Transfer",
        amount: Number(t.amount),
        type: "TRANSFER",
        paymentStatus: "NOT_APPLICABLE",
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    // Build dynamic category options grouped by transaction source (preserving historical categories)
    const expCatNames = Array.from(
      new Set([
        ...expenseCategories.map(c => c.name),
        ...expenses.map(e => e.category?.name).filter((n): n is string => Boolean(n)),
      ])
    ).sort((a, b) => a.localeCompare(b));
    const incCatNames = Array.from(new Set(incomeCategories.map((c: any) => c.name))).sort((a, b) =>
      a.localeCompare(b)
    );
    const transactionCategories = ["Sales", ...(isMultiBranch ? ["Transfer"] : [])];

    let items = allItems;
    if (categoryRaw && categoryRaw.toUpperCase() !== "ALL") {
      const catLower = categoryRaw.toLowerCase();
      items = items.filter(i => i.category.toLowerCase() === catLower);
    }
    if (paymentStatusRaw && paymentStatusRaw !== "ALL") {
      items = items.filter(i => i.paymentStatus === paymentStatusRaw);
    }
    if (typeRaw && typeRaw !== "ALL") {
      items = items.filter(i => i.type === typeRaw);
    }
    if (searchRaw) {
      items = items.filter(
        i =>
          i.reference.toLowerCase().includes(searchRaw) ||
          i.category.toLowerCase().includes(searchRaw) ||
          i.description.toLowerCase().includes(searchRaw)
      );
    }

    const totalCredits = items.filter(i => i.type === "CREDIT").reduce((sum, i) => sum + i.amount, 0);
    const totalDebits = items.filter(i => i.type === "DEBIT").reduce((sum, i) => sum + i.amount, 0);
    const totalTransfers = items.filter(i => i.type === "TRANSFER").reduce((sum, i) => sum + i.amount, 0);

    res.json({
      success: true,
      data: {
        items,
        filterOptions: {
          categories: {
            transactions: transactionCategories,
            expenseCategories: expCatNames,
            incomeCategories: incCatNames,
          },
        },
        meta: {
          total: items.length,
          fromDate: dateRange.fromDate || null,
          toDate: dateRange.toDate || null,
          timezone: "Asia/Karachi",
        },
        summary: {
          totalCredits,
          totalDebits,
          totalTransfers,
          netAmount: totalCredits - totalDebits,
        },
      },
    });
  } catch (err) { next(err); }
});
