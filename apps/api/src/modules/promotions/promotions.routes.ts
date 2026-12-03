import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";
import { roundMoney } from "../../utils/decimal";

export const promotionsRouter = Router();
promotionsRouter.use(authenticate);

const promoWriteRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER];

export function computeCouponStatus(
  coupon: {
    isActive: boolean;
    maxUses: number | null;
    usedCount: number;
    validFrom?: Date | null;
    validUntil: Date | null;
  },
  timeZone = "Asia/Karachi"
): "Active" | "Inactive" | "Expired" | "Usage Limit Reached" | "Not Yet Active" {
  if (!coupon.isActive) return "Inactive";
  if (coupon.maxUses !== null && coupon.maxUses !== undefined && coupon.usedCount >= coupon.maxUses) {
    return "Usage Limit Reached";
  }
  const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  if (coupon.validFrom) {
    const validFromStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(coupon.validFrom));
    if (validFromStr > todayStr) {
      return "Not Yet Active";
    }
  }
  if (coupon.validUntil) {
    const validUntilStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(coupon.validUntil));
    if (validUntilStr < todayStr) {
      return "Expired";
    }
  }
  return "Active";
}

export function evaluateCouponForSubtotal(
  coupon: {
    id: string;
    name: string;
    code: string;
    type: string;
    value: any;
    minPurchase?: any;
    maxUses: number | null;
    usedCount: number;
    validFrom?: Date | null;
    validUntil: Date | null;
    isActive: boolean;
  },
  subtotal: number,
  timeZone = "Asia/Karachi"
):
  | {
      valid: true;
      id: string;
      name: string;
      code: string;
      type: string;
      value: number;
      minPurchase: number;
      discountAmount: number;
      effectiveStatus: "Active";
    }
  | { valid: false; message: string; status: string } {
  const status = computeCouponStatus(coupon, timeZone);
  if (status !== "Active") {
    return { valid: false, status, message: `Coupon cannot be redeemed (${status}).` };
  }

  const cleanSubtotal = Math.max(0, roundMoney(Number(subtotal || 0)));
  const minPurchase = Math.max(0, roundMoney(Number(coupon.minPurchase || 0)));
  if (cleanSubtotal <= 0) {
    return { valid: false, status: "EmptyCart", message: "Add at least one item to the cart before applying a coupon." };
  }
  if (cleanSubtotal < minPurchase) {
    return {
      valid: false,
      status: "MinPurchaseNotMet",
      message: `Minimum purchase of Rs ${minPurchase} is required for this coupon.`,
    };
  }

  const numericValue = Number(coupon.value || 0);
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return { valid: false, status: "InvalidValue", message: "Coupon discount value is invalid." };
  }

  const normalizedType = String(coupon.type || "PERCENTAGE").toUpperCase();
  const rawDiscount =
    normalizedType === "FIXED"
      ? roundMoney(numericValue)
      : roundMoney((cleanSubtotal * numericValue) / 100);

  // Strictly clamp between 0 and subtotal so total can never increase or go negative
  const discountAmount = Math.max(0, Math.min(cleanSubtotal, roundMoney(rawDiscount)));

  return {
    valid: true,
    id: coupon.id,
    name: coupon.name,
    code: coupon.code,
    type: normalizedType,
    value: numericValue,
    minPurchase,
    discountAmount,
    effectiveStatus: "Active",
  };
}

// --- COUPONS ---
promotionsRouter.get("/coupons", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const searchQuery = String(req.query.search || "").trim().toLowerCase();
    const items = await prisma.coupon.findMany({ where: { companyId }, orderBy: { createdAt: "desc" } });
    const tz = "Asia/Karachi";

    let mapped = items.map(c => ({
      ...c,
      value: Number(c.value),
      minPurchase: Number(c.minPurchase),
      effectiveStatus: computeCouponStatus(c, tz),
    }));

    if (searchQuery) {
      mapped = mapped.filter(
        c => c.name.toLowerCase().includes(searchQuery) || c.code.toLowerCase().includes(searchQuery)
      );
    }

    res.json({
      success: true,
      data: {
        items: mapped
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/coupons/validate", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const code = String(req.body?.code || "").trim().toUpperCase();
    const subtotal = Number(req.body?.subtotal || 0);
    if (!code) {
      res.status(400).json({ success: false, message: "Coupon code is required" });
      return;
    }
    const coupon = await prisma.coupon.findFirst({ where: { companyId, code } });
    if (!coupon) {
      res.status(404).json({ success: false, message: "Coupon code not found" });
      return;
    }
    const evaluation = evaluateCouponForSubtotal(coupon, subtotal, "Asia/Karachi");
    if (!evaluation.valid) {
      res.status(400).json({ success: false, message: evaluation.message });
      return;
    }
    res.json({
      success: true,
      data: {
        id: evaluation.id,
        name: evaluation.name,
        code: evaluation.code,
        type: evaluation.type,
        value: evaluation.value,
        minPurchase: evaluation.minPurchase,
        discountAmount: evaluation.discountAmount,
        effectiveStatus: evaluation.effectiveStatus
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/coupons", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, type, value, minPurchase, maxUses, validFrom, validUntil, description, isActive } = req.body;
    if (!name || !code || value === undefined) {
      res.status(400).json({ success: false, message: "Coupon name, code, and value are required" });
      return;
    }
    const normalizedCode = String(code).trim().toUpperCase();
    const normalizedType = type === "FIXED" ? "FIXED" : "PERCENTAGE";
    const numValue = Number(value);
    const numMinPurchase = Number(minPurchase || 0);
    const numMaxUses = maxUses !== undefined && maxUses !== null && maxUses !== "" ? Number(maxUses) : null;

    if (!Number.isFinite(numValue) || numValue <= 0) {
      res.status(400).json({ success: false, message: "Discount value must be greater than 0" });
      return;
    }
    if (normalizedType === "PERCENTAGE" && numValue > 100) {
      res.status(400).json({ success: false, message: "Percentage discount cannot exceed 100%" });
      return;
    }
    if (numMinPurchase < 0) {
      res.status(400).json({ success: false, message: "Minimum purchase cannot be negative" });
      return;
    }
    if (numMaxUses !== null && (!Number.isInteger(numMaxUses) || numMaxUses <= 0)) {
      res.status(400).json({ success: false, message: "Usage limit must be a positive whole number" });
      return;
    }
    if (validUntil && Number.isNaN(new Date(validUntil).getTime())) {
      res.status(400).json({ success: false, message: "Invalid expiry date" });
      return;
    }

    const existingCode = await prisma.coupon.findFirst({
      where: { companyId, code: normalizedCode },
      select: { id: true }
    });
    if (existingCode) {
      res.status(409).json({ success: false, message: `Coupon code "${normalizedCode}" already exists` });
      return;
    }

    const created = await prisma.coupon.create({
      data: {
        companyId,
        name: String(name).trim(),
        code: normalizedCode,
        type: normalizedType,
        value: numValue,
        minPurchase: numMinPurchase,
        maxUses: numMaxUses,
        validFrom: validFrom ? new Date(validFrom) : null,
        validUntil: validUntil ? new Date(validUntil) : null,
        description: description || null,
        isActive: isActive !== false
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

promotionsRouter.put("/coupons/:id", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.coupon.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Coupon not found" }); return; }
    const { name, code, type, value, minPurchase, maxUses, validUntil, description, isActive } = req.body;
    const updated = await prisma.coupon.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(code !== undefined ? { code: String(code).trim().toUpperCase() } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(value !== undefined ? { value: Number(value) } : {}),
        ...(minPurchase !== undefined ? { minPurchase: Number(minPurchase) } : {}),
        ...(maxUses !== undefined ? { maxUses: maxUses ? Number(maxUses) : null } : {}),
        ...(validUntil !== undefined ? { validUntil: validUntil ? new Date(validUntil) : null } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

promotionsRouter.delete("/coupons/:id", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.coupon.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Coupon not found" }); return; }

    if (existing.usedCount > 0) {
      await prisma.coupon.update({
        where: { id: existing.id },
        data: { isActive: false }
      });
      res.json({
        success: true,
        archived: true,
        message: "Coupon has existing usage history and was deactivated instead of deleted."
      });
      return;
    }

    await prisma.coupon.delete({ where: { id: existing.id } });
    res.json({ success: true, archived: false, message: "Coupon deleted" });
  } catch (err) { next(err); }
});

export function computeGiftCardStatus(
  card: { status: string; currentBalance: any; expiryDate: Date | null },
  timeZone = "Asia/Karachi"
): "ACTIVE" | "EXPIRED" | "REVOKED" | "EXHAUSTED" | "INACTIVE" {
  const raw = String(card.status || "ACTIVE").toUpperCase();
  if (raw === "REVOKED" || raw === "INACTIVE") return raw as "REVOKED" | "INACTIVE";
  if (Number(card.currentBalance || 0) <= 0) return "EXHAUSTED";
  if (card.expiryDate) {
    const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
    const expiryStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(card.expiryDate));
    if (expiryStr < todayStr) {
      return "EXPIRED";
    }
  }
  return "ACTIVE";
}

// --- GIFT CARDS ---
promotionsRouter.get("/gift-cards", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const searchQuery = String(req.query.search || "").trim().toLowerCase();
    const [cards, customers] = await Promise.all([
      prisma.giftCard.findMany({ where: { companyId }, orderBy: { createdAt: "desc" } }),
      prisma.customer.findMany({ where: { companyId }, select: { id: true, name: true } })
    ]);
    const custMap = new Map(customers.map(c => [c.id, c.name]));
    let mapped = cards.map(g => {
      const effectiveStatus = computeGiftCardStatus(g);
      return {
        ...g,
        customerName: g.customerId ? (custMap.get(g.customerId) || "Walk-in Customer") : "Walk-in Customer",
        initialBalance: Number(g.initialBalance),
        currentBalance: Number(g.currentBalance),
        effectiveStatus,
        status: effectiveStatus,
      };
    });

    if (searchQuery) {
      mapped = mapped.filter(
        g =>
          g.cardNumber.toLowerCase().includes(searchQuery) ||
          g.customerName.toLowerCase().includes(searchQuery)
      );
    }

    res.json({
      success: true,
      data: {
        items: mapped
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/gift-cards/validate", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const cardNumber = String(req.body?.cardNumber || "").trim().toUpperCase();
    const amount = Number(req.body?.amount || 0);
    if (!cardNumber) {
      res.status(400).json({ success: false, message: "Gift card number is required" });
      return;
    }
    const card = await prisma.giftCard.findFirst({ where: { companyId, cardNumber } });
    if (!card) {
      res.status(404).json({ success: false, message: "Gift card not found" });
      return;
    }
    const status = computeGiftCardStatus(card);
    if (status !== "ACTIVE") {
      res.status(400).json({ success: false, message: `Gift card cannot be redeemed (${status}).` });
      return;
    }
    const balance = Number(card.currentBalance || 0);
    if (amount > 0 && amount > balance) {
      res.status(400).json({
        success: false,
        message: `Insufficient gift card balance. Available: Rs ${balance.toFixed(2)}, Requested: Rs ${amount.toFixed(2)}.`
      });
      return;
    }
    res.json({
      success: true,
      data: {
        id: card.id,
        cardNumber: card.cardNumber,
        currentBalance: balance,
        status
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/gift-cards", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { cardNumber, customerId, initialBalance, expiryDate, status } = req.body;
    const bal = Number(initialBalance || 0);
    if (!cardNumber || !Number.isFinite(bal) || bal <= 0) {
      res.status(400).json({ success: false, message: "Card number and positive initial balance are required" });
      return;
    }
    if (expiryDate && Number.isNaN(new Date(expiryDate).getTime())) {
      res.status(400).json({ success: false, message: "Invalid expiry date" });
      return;
    }
    const normalizedCardNumber = String(cardNumber).trim().toUpperCase();
    const existingCard = await prisma.giftCard.findFirst({
      where: { companyId, cardNumber: normalizedCardNumber },
      select: { id: true }
    });
    if (existingCard) {
      res.status(409).json({ success: false, message: `Gift card "${normalizedCardNumber}" already exists` });
      return;
    }

    const created = await prisma.giftCard.create({
      data: {
        companyId,
        customerId: customerId || null,
        cardNumber: normalizedCardNumber,
        initialBalance: bal,
        currentBalance: bal,
        expiryDate: expiryDate ? new Date(expiryDate) : null,
        status: status || "ACTIVE"
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

promotionsRouter.delete("/gift-cards/:id", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.giftCard.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Gift card not found" }); return; }

    if (String(existing.status || "").toUpperCase() === "REVOKED") {
      res.status(400).json({ success: false, message: "Gift card is already revoked" });
      return;
    }

    const hasRedemptionHistory = Number(existing.currentBalance) < Number(existing.initialBalance);
    const reason = String(req.body?.reason || "").trim();
    if (hasRedemptionHistory || reason) {
      await prisma.giftCard.update({
        where: { id: existing.id },
        data: { status: "REVOKED" }
      });
      res.json({
        success: true,
        archived: true,
        message: hasRedemptionHistory
          ? "Gift card has redemption history and was revoked instead of deleted to preserve accounting records."
          : "Gift card revoked."
      });
      return;
    }

    await prisma.giftCard.delete({ where: { id: existing.id } });
    res.json({ success: true, archived: false, message: "Gift card deleted" });
  } catch (err) { next(err); }
});

// --- DISCOUNT PLANS ---
export function computeDiscountPlanStatus(plan: { isActive: boolean }): "Active" | "Inactive" {
  return plan.isActive ? "Active" : "Inactive";
}

const VALID_TARGET_CUSTOMERS = ["ALL", "WHOLESALE", "SUPER_WHOLESALE", "RETAIL", "VIP"] as const;

promotionsRouter.get("/discount-plans", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const searchQuery = String(req.query.search || "").trim().toLowerCase();
    let items = await prisma.discountPlan.findMany({ where: { companyId }, orderBy: { createdAt: "desc" } });
    if (searchQuery) {
      items = items.filter(
        p => p.name.toLowerCase().includes(searchQuery) ||
             p.targetCustomers.toLowerCase().includes(searchQuery)
      );
    }
    const mapped = items.map(p => ({ ...p, effectiveStatus: computeDiscountPlanStatus(p) }));
    res.json({ success: true, data: { items: mapped } });
  } catch (err) { next(err); }
});

promotionsRouter.post("/discount-plans", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, targetCustomers, isActive } = req.body;
    if (!name || !String(name).trim()) {
      res.status(400).json({ success: false, message: "Plan name is required" }); return;
    }
    const normalizedTarget = (targetCustomers || "ALL")
      .toString()
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    if (!VALID_TARGET_CUSTOMERS.includes(normalizedTarget as typeof VALID_TARGET_CUSTOMERS[number])) {
      res.status(400).json({ success: false, message: `targetCustomers must be one of: ${VALID_TARGET_CUSTOMERS.join(", ")}` }); return;
    }
    const dup = await prisma.discountPlan.findFirst({ where: { companyId, name: String(name).trim() } });
    if (dup) { res.status(409).json({ success: false, message: "A discount plan with this name already exists" }); return; }
    const created = await prisma.discountPlan.create({
      data: { companyId, name: String(name).trim(), targetCustomers: normalizedTarget, isActive: isActive !== false }
    });
    res.status(201).json({ success: true, data: { ...created, effectiveStatus: computeDiscountPlanStatus(created) } });
  } catch (err) { next(err); }
});

promotionsRouter.delete("/discount-plans/:id", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.discountPlan.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Discount plan not found" }); return; }
    // Safe delete: deactivate instead of hard-delete if linked discounts exist
    const linkedCount = await prisma.discount.count({ where: { planId: existing.id } });
    if (linkedCount > 0) {
      const deactivated = await prisma.discountPlan.update({
        where: { id: existing.id },
        data: { isActive: false }
      });
      res.json({ success: true, message: `Discount plan deactivated (has ${linkedCount} linked discount(s))`, data: deactivated, deactivated: true });
    } else {
      await prisma.discountPlan.delete({ where: { id: existing.id } });
      res.json({ success: true, message: "Discount plan deleted", deleted: true });
    }
  } catch (err) { next(err); }
});

// --- DISCOUNTS ---
export function computeDiscountStatus(
  discount: { isActive: boolean; validFrom?: Date | null; validUntil?: Date | null },
  timeZone = "Asia/Karachi"
): "Active" | "Inactive" | "Expired" | "Scheduled" {
  if (!discount.isActive) return "Inactive";
  const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  if (discount.validFrom) {
    const validFromStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(discount.validFrom));
    if (validFromStr > todayStr) return "Scheduled";
  }
  if (discount.validUntil) {
    const validUntilStr = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(discount.validUntil));
    if (validUntilStr < todayStr) return "Expired";
  }
  return "Active";
}

promotionsRouter.get("/discounts", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const searchQuery = String(req.query.search || "").trim().toLowerCase();
    const tz = "Asia/Karachi";
    const items = await prisma.discount.findMany({
      where: { companyId },
      include: { plan: { select: { id: true, name: true, isActive: true } } },
      orderBy: { createdAt: "desc" }
    });
    let mapped = items.map(d => ({
      ...d,
      value: Number(d.value),
      effectiveStatus: computeDiscountStatus(d, tz),
    }));
    if (searchQuery) {
      mapped = mapped.filter(
        d =>
          d.name.toLowerCase().includes(searchQuery) ||
          (d.plan?.name || "").toLowerCase().includes(searchQuery)
      );
    }
    res.json({
      success: true,
      data: {
        items: mapped
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/discounts", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, planId, type, value, validFrom, validUntil, isActive } = req.body;
    const trimmedName = String(name || "").trim();
    if (!trimmedName || value === undefined || value === null || value === "") {
      res.status(400).json({ success: false, message: "Discount name and value are required" });
      return;
    }
    const numValue = Number(value);
    if (!Number.isFinite(numValue) || numValue <= 0) {
      res.status(400).json({ success: false, message: "Discount value must be greater than 0" });
      return;
    }
    const normalizedType = type === "FIXED" ? "FIXED" : "PERCENTAGE";
    if (normalizedType === "PERCENTAGE" && numValue > 100) {
      res.status(400).json({ success: false, message: "Percentage discount cannot exceed 100%" });
      return;
    }
    const parsedFrom = validFrom ? new Date(validFrom) : null;
    const parsedUntil = validUntil ? new Date(validUntil) : null;
    if (parsedFrom && parsedUntil && parsedUntil < parsedFrom) {
      res.status(400).json({ success: false, message: "Valid Until date cannot be before Valid From date" });
      return;
    }
    if (planId) {
      const plan = await prisma.discountPlan.findFirst({ where: { id: String(planId), companyId } });
      if (!plan) {
        res.status(404).json({ success: false, message: "Selected discount plan not found for this company" });
        return;
      }
    }
    const dup = await prisma.discount.findFirst({ where: { companyId, name: trimmedName } });
    if (dup) {
      res.status(409).json({ success: false, message: "A discount with this name already exists" });
      return;
    }
    const created = await prisma.discount.create({
      data: {
        companyId,
        planId: planId ? String(planId) : null,
        name: trimmedName,
        type: normalizedType,
        value: numValue,
        validFrom: parsedFrom,
        validUntil: parsedUntil,
        isActive: isActive !== false
      },
      include: { plan: { select: { id: true, name: true, isActive: true } } },
    });
    res.status(201).json({
      success: true,
      data: {
        ...created,
        value: Number(created.value),
        effectiveStatus: computeDiscountStatus(created, "Asia/Karachi"),
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.post("/discounts/validate", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { discountId, subtotal } = req.body;
    if (!discountId) {
      res.status(400).json({ success: false, message: "discountId is required" });
      return;
    }
    const discount = await prisma.discount.findFirst({
      where: { id: String(discountId), companyId },
      include: { plan: { select: { id: true, name: true, isActive: true } } },
    });
    if (!discount) {
      res.status(404).json({ success: false, message: "Discount not found" });
      return;
    }
    const status = computeDiscountStatus(discount, "Asia/Karachi");
    if (status !== "Active") {
      res.status(400).json({ success: false, message: `Discount is ${status} and cannot be applied` });
      return;
    }
    if (discount.plan && !discount.plan.isActive) {
      res.status(400).json({ success: false, message: "Linked discount plan is inactive" });
      return;
    }
    const baseAmount = Math.max(0, Number(subtotal || 0));
    const val = Number(discount.value);
    const discountAmount = discount.type === "PERCENTAGE"
      ? Math.min(baseAmount, Number(((baseAmount * val) / 100).toFixed(2)))
      : Math.min(baseAmount, val);
    res.json({
      success: true,
      data: {
        discountId: discount.id,
        name: discount.name,
        type: discount.type,
        value: val,
        discountAmount,
        effectiveStatus: status,
      }
    });
  } catch (err) { next(err); }
});

promotionsRouter.delete("/discounts/:id", requireRoles(promoWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.discount.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Discount not found" }); return; }
    // Safe delete: if linked to a DiscountPlan and still active, deactivate instead of destructive delete
    if (existing.planId && existing.isActive) {
      const deactivated = await prisma.discount.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
      res.json({
        success: true,
        message: "Discount deactivated (linked to a discount plan)",
        data: deactivated,
        deactivated: true,
      });
    } else {
      await prisma.discount.delete({ where: { id: existing.id } });
      res.json({ success: true, message: "Discount deleted", deleted: true });
    }
  } catch (err) { next(err); }
});
