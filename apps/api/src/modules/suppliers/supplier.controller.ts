import { Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SupplierController {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { search, page, limit, status } = req.query;

      const pageNum = Math.max(1, page ? parseInt(page as string, 10) : 1);
      const limitNum = Math.min(1000, Math.max(1, limit ? parseInt(limit as string, 10) : 50));
      const skip = (pageNum - 1) * limitNum;

      const statusFilter = String(status || "ALL").trim().toUpperCase();
      // Until an additive `isActive` migration is approved, all persisted Supplier records are Active
      if (statusFilter === "INACTIVE") {
        res.status(200).json({
          success: true,
          data: {
            items: [],
            meta: { total: 0, page: pageNum, limit: limitNum, totalPages: 0 },
          },
        });
        return;
      }

      const where: any = { companyId };
      const trimmedSearch = typeof search === "string" ? search.trim() : "";
      if (trimmedSearch) {
        where.OR = [
          { name: { contains: trimmedSearch } },
          { email: { contains: trimmedSearch } },
          { phone: { contains: trimmedSearch } },
          { taxNumber: { contains: trimmedSearch } },
        ];
      }

      const [suppliers, total] = await Promise.all([
        prisma.supplier.findMany({
          where,
          skip,
          take: limitNum,
          include: {
            purchases: { select: { id: true, totalAmount: true } },
            _count: { select: { returns: true, payments: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
        prisma.supplier.count({ where }),
      ]);

      const items = suppliers.map((s, idx) => {
        const totalPurchases = s.purchases.reduce((sum, p) => sum + Number(p.totalAmount), 0);
        const seq = skip + idx + 1;
        return {
          id: s.id,
          code: `SU${String(seq).padStart(3, "0")}`,
          name: s.name,
          email: s.email,
          phone: s.phone,
          address: s.address,
          country: "Pakistan",
          isActive: true,
          taxNumber: s.taxNumber,
          openingBalance: Number(s.openingBalance),
          currentBalance: Number(s.currentBalance),
          totalPurchases,
          totalOrders: s.purchases.length,
          returnsCount: s._count?.returns ?? 0,
          paymentsCount: s._count?.payments ?? 0,
          createdAt: s.createdAt.toISOString(),
        };
      });

      res.status(200).json({
        success: true,
        data: {
          items,
          meta: {
            total,
            page: pageNum,
            limit: limitNum,
            totalPages: Math.ceil(total / limitNum),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        res.status(400).json({ success: false, message: "Invalid supplier ID." });
        return;
      }

      const companyId = req.user!.companyId;
      const supplier = await prisma.supplier.findFirst({
        where: { id, companyId },
        include: {
          purchases: {
            include: {
              items: { include: { product: true, variant: true } },
              returns: true,
              payments: true,
            },
            orderBy: { createdAt: "desc" },
          },
          payments: {
            orderBy: { createdAt: "desc" },
          },
          _count: {
            select: { returns: true, payments: true },
          },
        },
      });

      if (!supplier) {
        res.status(404).json({ success: false, message: "Supplier not found" });
        return;
      }

      const totalPurchases = supplier.purchases.reduce((sum, p) => sum + Number(p.totalAmount), 0);
      const totalPaid = supplier.purchases.reduce((sum, p) => sum + Number(p.paidAmount), 0);

      res.status(200).json({
        success: true,
        data: {
          id: supplier.id,
          name: supplier.name,
          email: supplier.email,
          phone: supplier.phone,
          address: supplier.address,
          country: "Pakistan",
          isActive: true,
          taxNumber: supplier.taxNumber,
          openingBalance: Number(supplier.openingBalance),
          currentBalance: Number(supplier.currentBalance),
          totalPurchases,
          totalPaid,
          totalOrders: supplier.purchases.length,
          returnsCount: supplier._count?.returns ?? 0,
          paymentsCount: supplier._count?.payments ?? supplier.payments.length,
          createdAt: supplier.createdAt.toISOString(),
          purchases: supplier.purchases.map((p) => ({
            id: p.id,
            purchaseNumber: p.purchaseNumber,
            totalAmount: Number(p.totalAmount),
            paidAmount: Number(p.paidAmount),
            status: p.status,
            paymentStatus: p.paymentStatus,
            itemsCount: p.items.length,
            createdAt: p.createdAt.toISOString(),
          })),
          payments: supplier.payments.map((py) => ({
            id: py.id,
            paymentNumber: py.paymentNumber,
            amount: Number(py.amount),
            paymentMethod: py.paymentMethod,
            referenceNumber: py.referenceNumber,
            createdAt: py.createdAt.toISOString(),
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { name, email, phone, address, taxNumber, openingBalance } = req.body || {};

      const trimmedName = typeof name === "string" ? name.trim() : "";
      if (!trimmedName || trimmedName.length < 2) {
        res.status(400).json({ success: false, message: "Supplier name must be at least 2 characters." });
        return;
      }

      const trimmedEmail = email ? String(email).trim() : "";
      if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
        res.status(400).json({ success: false, message: "Please provide a valid email address." });
        return;
      }

      const trimmedPhone = phone ? String(phone).trim() : "";
      if (trimmedPhone && !PHONE_RE.test(trimmedPhone)) {
        res.status(400).json({ success: false, message: "Please provide a valid phone number (7-20 digits)." });
        return;
      }

      const parsedOpening = openingBalance !== undefined && openingBalance !== "" ? Number(openingBalance) : 0;
      if (Number.isNaN(parsedOpening) || parsedOpening < 0) {
        res.status(400).json({ success: false, message: "Opening balance must be 0 or greater." });
        return;
      }

      const supplier = await prisma.supplier.create({
        data: {
          companyId,
          name: trimmedName,
          email: trimmedEmail || null,
          phone: trimmedPhone || null,
          address: address ? String(address).trim() || null : null,
          taxNumber: taxNumber ? String(taxNumber).trim() || null : null,
          openingBalance: parsedOpening,
          currentBalance: parsedOpening,
        },
      });

      res.status(201).json({ success: true, data: supplier });
    } catch (err) {
      next(err);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        res.status(400).json({ success: false, message: "Invalid supplier ID." });
        return;
      }

      const companyId = req.user!.companyId;
      const existing = await prisma.supplier.findFirst({ where: { id, companyId } });
      if (!existing) {
        res.status(404).json({ success: false, message: "Supplier not found" });
        return;
      }

      const { name, email, phone, address, taxNumber } = req.body || {};

      if (name !== undefined) {
        const trimmedName = String(name).trim();
        if (!trimmedName || trimmedName.length < 2) {
          res.status(400).json({ success: false, message: "Supplier name must be at least 2 characters." });
          return;
        }
      }

      if (email !== undefined && email !== null && String(email).trim() !== "") {
        if (!EMAIL_RE.test(String(email).trim())) {
          res.status(400).json({ success: false, message: "Please provide a valid email address." });
          return;
        }
      }

      if (phone !== undefined && phone !== null && String(phone).trim() !== "") {
        if (!PHONE_RE.test(String(phone).trim())) {
          res.status(400).json({ success: false, message: "Please provide a valid phone number (7-20 digits)." });
          return;
        }
      }

      const supplier = await prisma.supplier.update({
        where: { id: existing.id },
        data: {
          ...(name !== undefined ? { name: String(name).trim() } : {}),
          ...(email !== undefined ? { email: email ? String(email).trim() || null : null } : {}),
          ...(phone !== undefined ? { phone: phone ? String(phone).trim() || null : null } : {}),
          ...(address !== undefined ? { address: address ? String(address).trim() || null : null } : {}),
          ...(taxNumber !== undefined ? { taxNumber: taxNumber ? String(taxNumber).trim() || null : null } : {}),
        },
      });

      res.status(200).json({ success: true, data: supplier });
    } catch (err) {
      next(err);
    }
  }

  async delete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        res.status(400).json({ success: false, message: "Invalid supplier ID." });
        return;
      }

      const companyId = req.user!.companyId;
      const existing = await prisma.supplier.findFirst({
        where: { id, companyId },
        include: {
          _count: {
            select: { purchases: true, returns: true, payments: true },
          },
        },
      });

      if (!existing) {
        res.status(404).json({ success: false, message: "Supplier not found" });
        return;
      }

      const purchasesCount = existing._count?.purchases ?? 0;
      const returnsCount = existing._count?.returns ?? 0;
      const paymentsCount = existing._count?.payments ?? 0;
      const hasBalance = Number(existing.currentBalance || 0) !== 0;

      if (purchasesCount > 0 || returnsCount > 0 || paymentsCount > 0 || hasBalance) {
        const reasons: string[] = [];
        if (purchasesCount > 0) reasons.push(`${purchasesCount} purchase(s)`);
        if (returnsCount > 0) reasons.push(`${returnsCount} purchase return(s)`);
        if (paymentsCount > 0) reasons.push(`${paymentsCount} payment(s)`);
        if (hasBalance) reasons.push(`a non-zero balance (Rs ${Number(existing.currentBalance).toFixed(2)})`);

        res.status(409).json({
          success: false,
          message: `Cannot delete supplier "${existing.name}" because it has ${reasons.join(", ")}. Historical purchase records must be preserved.`,
        });
        return;
      }

      await prisma.supplier.delete({ where: { id: existing.id } });
      res.status(200).json({
        success: true,
        message: "Supplier deleted successfully",
        data: { deleted: true, name: existing.name },
      });
    } catch (err) {
      next(err);
    }
  }
}

export const supplierController = new SupplierController();
