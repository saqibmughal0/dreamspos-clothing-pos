import { Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_RE = /^\+?[\d\s()-]{7,20}$/;

export const CUSTOMER_TYPES = ["SUPER_WHOLESALE", "WHOLESALE", "WALK_IN"] as const;
export type CustomerTypeValue = (typeof CUSTOMER_TYPES)[number];

const CUSTOMER_TYPE_ALIASES: Record<string, CustomerTypeValue> = {
  SUPER_WHOLESALE: "SUPER_WHOLESALE",
  "SUPER WHOLESALE": "SUPER_WHOLESALE",
  WHOLESALE: "WHOLESALE",
  WALK_IN: "WALK_IN",
  "WALK-IN": "WALK_IN",
  "WALK-IN CUSTOMER": "WALK_IN",
  "WALK IN CUSTOMER": "WALK_IN",
  WALK_IN_CUSTOMER: "WALK_IN",
};

function normalizeCustomerType(val: unknown): CustomerTypeValue | null {
  if (val === undefined || val === null || String(val).trim() === "") return null;
  const key = String(val).trim().toUpperCase().replace(/\s+/g, " ");
  return CUSTOMER_TYPE_ALIASES[key] || null;
}

function normalizePhone(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function isValidPhone(phone: string): boolean {
  if (!PHONE_CHARS_RE.test(phone)) return false;
  const digitsOnly = phone.replace(/\D/g, "");
  // Pakistani mobile (03XXXXXXXXX = 11 digits, +923XXXXXXXXX = 12 digits) or international (7-15 digits)
  if (digitsOnly.startsWith("03")) return digitsOnly.length === 11;
  if (digitsOnly.startsWith("923")) return digitsOnly.length === 12;
  return digitsOnly.length >= 7 && digitsOnly.length <= 15;
}

export class CustomerController {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { search, page, limit, status, customerType } = req.query;

      const pageNum = Math.max(1, page ? parseInt(page as string, 10) : 1);
      const limitNum = Math.min(1000, Math.max(1, limit ? parseInt(limit as string, 10) : 50));
      const skip = (pageNum - 1) * limitNum;

      const statusFilter = String(status || "ALL").trim().toUpperCase();
      // Until an additive `isActive` migration is approved, all persisted Customer records are Active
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

      const rawTypeFilter = String(customerType || "ALL").trim();
      const typeFilter = rawTypeFilter.toUpperCase() === "ALL" ? null : normalizeCustomerType(rawTypeFilter);
      if (rawTypeFilter.toUpperCase() !== "ALL" && !typeFilter) {
        res.status(400).json({
          success: false,
          message: "Customer type filter must be Super Wholesale, Wholesale, or Walk-in Customer.",
        });
        return;
      }

      const where: any = { companyId };
      if (typeFilter) {
        where.customerType = typeFilter;
      }
      const trimmedSearch = typeof search === "string" ? search.trim() : "";
      if (trimmedSearch) {
        where.OR = [
          { name: { contains: trimmedSearch } },
          { email: { contains: trimmedSearch } },
          { phone: { contains: trimmedSearch } },
          { taxNumber: { contains: trimmedSearch } },
        ];
      }

      const [customers, total] = await Promise.all([
        prisma.customer.findMany({
          where,
          skip,
          take: limitNum,
          include: {
            sales: { select: { id: true, totalAmount: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
        prisma.customer.count({ where }),
      ]);

      const items = customers.map((c, idx) => {
        const totalPurchases = c.sales.reduce((sum, s) => sum + Number(s.totalAmount), 0);
        const seq = skip + idx + 1;
        return {
          id: c.id,
          code: `CU${String(seq).padStart(3, "0")}`,
          name: c.name,
          customerType: c.customerType || null,
          email: c.email,
          phone: c.phone,
          address: c.address,
          country: "Pakistan",
          isActive: true,
          taxNumber: c.taxNumber,
          loyaltyPoints: c.loyaltyPoints,
          loyaltyTier: c.loyaltyTier,
          creditLimit: Number(c.creditLimit),
          openingBalance: Number(c.openingBalance),
          currentBalance: Number(c.currentBalance),
          totalPurchases,
          totalOrders: c.sales.length,
          createdAt: c.createdAt.toISOString(),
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
      const companyId = req.user!.companyId;
      const id = String(req.params.id);

      const customer = await prisma.customer.findFirst({
        where: { id, companyId },
        include: {
          sales: {
            include: {
              items: { include: { product: true, variant: true } },
              returns: true,
              payments: true,
            },
            orderBy: { createdAt: "desc" },
            take: 20,
          },
        },
      });

      if (!customer) {
        res.status(404).json({ success: false, message: "Customer not found" });
        return;
      }

      const [quotationsCount, giftCardsCount] = await Promise.all([
        prisma.quotation?.count ? prisma.quotation.count({ where: { companyId, customerId: customer.id } }) : 0,
        prisma.giftCard?.count ? prisma.giftCard.count({ where: { companyId, customerId: customer.id } }) : 0,
      ]);

      const totalPurchases = customer.sales.reduce((sum, s) => sum + Number(s.totalAmount), 0);
      const totalPaid = customer.sales.reduce((sum, s) => sum + Number(s.paidAmount), 0);
      const outstandingBalance = totalPurchases - totalPaid;

      res.status(200).json({
        success: true,
        data: {
          id: customer.id,
          name: customer.name,
          customerType: customer.customerType || null,
          email: customer.email,
          phone: customer.phone,
          address: customer.address,
          country: "Pakistan",
          isActive: true,
          taxNumber: customer.taxNumber,
          loyaltyPoints: customer.loyaltyPoints,
          loyaltyTier: customer.loyaltyTier,
          creditLimit: Number(customer.creditLimit),
          openingBalance: Number(customer.openingBalance),
          currentBalance: Number(customer.currentBalance),
          totalPurchases,
          totalPaid,
          outstandingBalance,
          totalOrders: customer.sales.length,
          quotationsCount,
          giftCardsCount,
          createdAt: customer.createdAt.toISOString(),
          salesHistory: customer.sales.map((s) => ({
            id: s.id,
            invoiceNumber: s.invoiceNumber,
            totalAmount: Number(s.totalAmount),
            paidAmount: Number(s.paidAmount),
            dueAmount: Number(s.dueAmount),
            status: s.status,
            paymentStatus: s.paymentStatus,
            itemsCount: s.items.length,
            returnsCount: s.returns.length,
            createdAt: s.createdAt.toISOString(),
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
      const { name, customerType, email, phone, address, taxNumber, creditLimit, openingBalance } = req.body;

      const trimmedName = String(name || "").trim();
      if (!trimmedName || trimmedName.length < 2) {
        res.status(400).json({ success: false, message: "Customer name must be at least 2 characters." });
        return;
      }

      if (customerType === undefined || customerType === null || String(customerType).trim() === "") {
        res.status(400).json({
          success: false,
          message: "Please select a customer type.",
        });
        return;
      }
      const resolvedCustomerType = normalizeCustomerType(customerType);
      if (!resolvedCustomerType) {
        res.status(400).json({
          success: false,
          message: "Customer type must be Super Wholesale, Wholesale, or Walk-in Customer.",
        });
        return;
      }

      const trimmedEmail = email ? String(email).trim() : "";
      if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
        res.status(400).json({ success: false, message: "Please provide a valid email address." });
        return;
      }

      const trimmedPhone = normalizePhone(phone);
      if (!trimmedPhone) {
        res.status(400).json({ success: false, message: "Phone number is required." });
        return;
      }
      if (!isValidPhone(trimmedPhone)) {
        res.status(400).json({
          success: false,
          message: "Please enter a valid phone number (e.g. 03001234567, +923001234567, or international format).",
        });
        return;
      }

      const numCredit = creditLimit !== undefined && creditLimit !== "" ? Number(creditLimit) : 0;
      const numOpening = openingBalance !== undefined && openingBalance !== "" ? Number(openingBalance) : 0;
      if (!Number.isFinite(numCredit) || numCredit < 0) {
        res.status(400).json({ success: false, message: "Credit limit cannot be negative." });
        return;
      }

      const customer = await prisma.customer.create({
        data: {
          companyId,
          name: trimmedName,
          customerType: resolvedCustomerType,
          email: trimmedEmail || null,
          phone: trimmedPhone,
          address: address ? String(address).trim() || null : null,
          taxNumber: taxNumber ? String(taxNumber).trim() || null : null,
          creditLimit: numCredit,
          openingBalance: numOpening,
          currentBalance: numOpening,
          loyaltyPoints: 0,
          loyaltyTier: "BRONZE",
        },
      });

      res.status(201).json({
        success: true,
        data: customer,
      });
    } catch (err) {
      next(err);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = String(req.params.id);

      const existing = await prisma.customer.findFirst({ where: { id, companyId } });
      if (!existing) {
        res.status(404).json({ success: false, message: "Customer not found" });
        return;
      }

      const { name, customerType, email, phone, address, taxNumber, creditLimit } = req.body;

      const trimmedName = name !== undefined ? String(name).trim() : existing.name;
      if (!trimmedName || trimmedName.length < 2) {
        res.status(400).json({ success: false, message: "Customer name must be at least 2 characters." });
        return;
      }

      let resolvedCustomerTypeInput: CustomerTypeValue | undefined;
      if (customerType !== undefined && customerType !== null && String(customerType).trim() !== "") {
        const normalizedType = normalizeCustomerType(customerType);
        if (!normalizedType) {
          res.status(400).json({
            success: false,
            message: "Customer type must be Super Wholesale, Wholesale, or Walk-in Customer.",
          });
          return;
        }
        resolvedCustomerTypeInput = normalizedType;
      }

      const trimmedEmail = email !== undefined ? (email ? String(email).trim() : null) : existing.email;
      if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
        res.status(400).json({ success: false, message: "Please provide a valid email address." });
        return;
      }

      let nextPhone = existing.phone;
      if (phone !== undefined) {
        const normalizedPhone = normalizePhone(phone);
        if (!normalizedPhone) {
          if (existing.phone) {
            res.status(400).json({ success: false, message: "Phone number is required." });
            return;
          }
          nextPhone = null;
        } else {
          if (!isValidPhone(normalizedPhone)) {
            res.status(400).json({
              success: false,
              message: "Please enter a valid phone number (e.g. 03001234567, +923001234567, or international format).",
            });
            return;
          }
          nextPhone = normalizedPhone;
        }
      }

      const numCredit =
        creditLimit !== undefined && creditLimit !== "" ? Number(creditLimit) : Number(existing.creditLimit);
      if (!Number.isFinite(numCredit) || numCredit < 0) {
        res.status(400).json({ success: false, message: "Credit limit cannot be negative." });
        return;
      }

      const customer = await prisma.customer.update({
        where: { id: existing.id },
        data: {
          name: trimmedName,
          ...(resolvedCustomerTypeInput ? { customerType: resolvedCustomerTypeInput } : {}),
          email: trimmedEmail,
          phone: nextPhone,
          address: address !== undefined ? (address ? String(address).trim() : null) : existing.address,
          taxNumber: taxNumber !== undefined ? (taxNumber ? String(taxNumber).trim() : null) : existing.taxNumber,
          creditLimit: numCredit,
        },
      });

      res.status(200).json({
        success: true,
        data: customer,
      });
    } catch (err) {
      next(err);
    }
  }

  async delete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = String(req.params.id);

      const existing = await prisma.customer.findFirst({ where: { id, companyId } });
      if (!existing) {
        res.status(404).json({ success: false, message: "Customer not found" });
        return;
      }

      if (existing.name.trim().toLowerCase() === "walk-in customer") {
        res.status(400).json({
          success: false,
          message: "The legacy Walk-in Customer record is protected and cannot be deleted.",
        });
        return;
      }

      const [salesCount, quotationsCount, giftCardsCount] = await Promise.all([
        prisma.sale.count({ where: { companyId, customerId: existing.id } }),
        prisma.quotation?.count ? prisma.quotation.count({ where: { companyId, customerId: existing.id } }) : 0,
        prisma.giftCard?.count ? prisma.giftCard.count({ where: { companyId, customerId: existing.id } }) : 0,
      ]);

      const totalLinked = salesCount + quotationsCount + giftCardsCount;
      if (totalLinked > 0) {
        res.status(400).json({
          success: false,
          message: `Cannot delete '${existing.name}' because it is linked to ${salesCount} sale(s), ${quotationsCount} quotation(s), and ${giftCardsCount} gift card(s).`,
        });
        return;
      }

      await prisma.customer.delete({ where: { id: existing.id } });
      res.status(200).json({
        success: true,
        message: "Customer deleted successfully",
        data: { deleted: true, name: existing.name },
      });
    } catch (err) {
      next(err);
    }
  }
}

export const customerController = new CustomerController();
