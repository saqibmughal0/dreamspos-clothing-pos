import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const billerRouter = Router();
billerRouter.use(authenticate);
billerRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.ACCOUNTANT,
  ])
);

const writeRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

billerRouter.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = req.query.search ? String(req.query.search).trim() : "";
    const status = String(req.query.status || "ALL").trim().toUpperCase();

    const where: any = { companyId };
    if (status === "ACTIVE") {
      where.isActive = true;
    } else if (status === "INACTIVE") {
      where.isActive = false;
    }

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { companyName: { contains: search } },
        { email: { contains: search } },
        { phone: { contains: search } },
        { taxNumber: { contains: search } },
      ];
    }

    const items = await prisma.biller.findMany({
      where,
      orderBy: { createdAt: "asc" },
    });

    const mapped = items.map((b, idx) => ({
      ...b,
      code: `BL-${String(idx + 1).padStart(3, "0")}`,
    }));

    res.json({ success: true, data: { items: mapped } });
  } catch (err) {
    next(err);
  }
});

billerRouter.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid biller ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const biller = await prisma.biller.findFirst({
      where: { id, companyId },
    });
    if (!biller) {
      res.status(404).json({ success: false, message: "Biller not found" });
      return;
    }
    res.json({ success: true, data: biller });
  } catch (err) {
    next(err);
  }
});

billerRouter.post("/", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, companyName, email, phone, address, city, country, taxNumber, isActive } = req.body || {};

    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName || trimmedName.length < 2) {
      res.status(400).json({ success: false, message: "Biller name must be at least 2 characters." });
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

    const created = await prisma.biller.create({
      data: {
        companyId,
        name: trimmedName,
        companyName: companyName ? String(companyName).trim() || null : null,
        email: trimmedEmail || null,
        phone: phone ? String(phone).trim() || null : null,
        address: address ? String(address).trim() || null : null,
        city: city ? String(city).trim() || null : null,
        country: country ? String(country).trim() || "Pakistan" : "Pakistan",
        taxNumber: taxNumber ? String(taxNumber).trim() || null : null,
        isActive: isActive !== false,
      },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

billerRouter.put("/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid biller ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.biller.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Biller not found" });
      return;
    }

    const { name, companyName, email, phone, address, city, country, taxNumber, isActive } = req.body || {};

    if (name !== undefined) {
      const trimmedName = String(name).trim();
      if (!trimmedName || trimmedName.length < 2) {
        res.status(400).json({ success: false, message: "Biller name must be at least 2 characters." });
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

    const updated = await prisma.biller.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(companyName !== undefined ? { companyName: companyName ? String(companyName).trim() || null : null } : {}),
        ...(email !== undefined ? { email: email ? String(email).trim() || null : null } : {}),
        ...(phone !== undefined ? { phone: phone ? String(phone).trim() || null : null } : {}),
        ...(address !== undefined ? { address: address ? String(address).trim() || null : null } : {}),
        ...(city !== undefined ? { city: city ? String(city).trim() || null : null } : {}),
        ...(country !== undefined ? { country: country ? String(country).trim() || "Pakistan" : "Pakistan" } : {}),
        ...(taxNumber !== undefined ? { taxNumber: taxNumber ? String(taxNumber).trim() || null : null } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

billerRouter.delete(
  "/:id",
  requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        res.status(400).json({ success: false, message: "Invalid biller ID." });
        return;
      }
      const companyId = req.user!.companyId;
      const existing = await prisma.biller.findFirst({ where: { id, companyId } });
      if (!existing) {
        res.status(404).json({ success: false, message: "Biller not found" });
        return;
      }

      const mode = String(req.query.mode || "delete").toLowerCase();
      if (mode === "deactivate") {
        const deactivated = await prisma.biller.update({
          where: { id: existing.id },
          data: { isActive: false },
        });
        res.json({
          success: true,
          message: "Biller deactivated",
          data: { deactivated: true, biller: deactivated },
        });
        return;
      }

      await prisma.biller.delete({ where: { id: existing.id } });
      res.json({
        success: true,
        message: "Biller deleted",
        data: { deleted: true, name: existing.name },
      });
    } catch (err) {
      next(err);
    }
  }
);
