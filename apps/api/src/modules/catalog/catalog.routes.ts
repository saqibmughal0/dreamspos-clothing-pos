import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { authenticate, requireRoles } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";
import {
  aggregatePhysicalStockByWarehouse,
  ensureDedicatedStoreInventoryLocation,
  formatRegisterDisplay,
  INTERNAL_STORE_WAREHOUSE_PREFIX,
  isInternalStoreWarehouse,
} from "../../utils/branchScope";

export const catalogRouter = Router();
catalogRouter.use(authenticate);

const writeRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.INVENTORY,
  UserRole.INVENTORY_CLERK,
  UserRole.WAREHOUSE_STAFF
];

// --- CATEGORIES ---
catalogRouter.get("/categories", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: any = {};
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { slug: { contains: search } },
        { code: { contains: search } }
      ];
    }

    const items = await prisma.category.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: {
            products: { where: { companyId, isActive: true } },
            subCategories: true
          }
        }
      }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/categories", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, code, slug, isActive } = req.body;
    if (!name || !String(name).trim()) {
      res.status(400).json({ success: false, message: "Category name is required" });
      return;
    }
    const cleanName = String(name).trim();
    const cleanCode = code ? String(code).trim().toUpperCase() : cleanName.slice(0, 4).toUpperCase() + "-" + Date.now().toString().slice(-4);
    const cleanSlug = slug ? String(slug).trim().toLowerCase() : cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Date.now().toString().slice(-4);
    const created = await prisma.category.create({
      data: { name: cleanName, code: cleanCode, slug: cleanSlug, isActive: isActive !== false }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

catalogRouter.put("/categories/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, code, slug, isActive } = req.body;
    const updated = await prisma.category.update({
      where: { id: String(req.params.id) },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(code !== undefined ? { code: String(code).trim().toUpperCase() } : {}),
        ...(slug !== undefined ? { slug: String(slug).trim().toLowerCase() } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

catalogRouter.delete("/categories/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;

    const category = await prisma.category.findUnique({
      where: { id },
      select: { id: true, name: true }
    });
    if (!category) {
      res.status(404).json({ success: false, message: "Category not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts, subCategoriesCount] = await Promise.all([
      prisma.product.count({ where: { categoryId: id, companyId } }),
      prisma.product.count({ where: { categoryId: id, companyId: { not: companyId } } }),
      prisma.subCategory.count({ where: { categoryId: id } })
    ]);

    if (otherCompanyProducts > 0) {
      res.status(403).json({
        success: false,
        message: "Cannot delete this category because it is referenced by another company's products."
      });
      return;
    }

    if (ownProducts > 0 || subCategoriesCount > 0) {
      const reasons: string[] = [];
      if (ownProducts > 0) reasons.push(`${ownProducts} product(s)`);
      if (subCategoriesCount > 0) reasons.push(`${subCategoriesCount} subcategory(ies)`);
      res.status(409).json({
        success: false,
        message: `Cannot delete "${category.name}" because it is linked to ${reasons.join(" and ")}. Reassign those records first or deactivate the category instead.`,
        details: {
          productsCount: ownProducts,
          subCategoriesCount
        }
      });
      return;
    }

    await prisma.category.delete({ where: { id } });
    res.json({
      success: true,
      message: `Category "${category.name}" deleted successfully.`
    });
  } catch (err) { next(err); }
});

// --- SUBCATEGORIES ---
catalogRouter.get("/subcategories", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const categoryId = typeof req.query.categoryId === "string" ? req.query.categoryId.trim() : "";

    const where: any = {
      NOT: {
        category: {
          products: {
            some: { companyId: { not: companyId } },
            none: { companyId }
          }
        }
      }
    };

    if (categoryId) {
      where.categoryId = categoryId;
    }

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { code: { contains: search } },
        { description: { contains: search } },
        { category: { name: { contains: search } } }
      ];
    }

    const items = await prisma.subCategory.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        category: {
          select: {
            id: true,
            name: true,
            isActive: true,
            _count: {
              select: {
                products: { where: { companyId, isActive: true } }
              }
            }
          }
        }
      }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/subcategories", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { categoryId, name, code, description } = req.body;
    const cleanCategoryId = categoryId ? String(categoryId).trim() : "";
    const cleanName = name ? String(name).trim() : "";
    const cleanCode = code ? String(code).trim().toUpperCase() : "";
    const cleanDescription =
      description !== undefined && description !== null && String(description).trim() !== ""
        ? String(description).trim()
        : null;

    if (!cleanCategoryId || !cleanName) {
      res.status(400).json({ success: false, message: "Parent category and sub-category name are required." });
      return;
    }
    if (cleanName.length > 120) {
      res.status(400).json({ success: false, message: "Sub-category name must be 120 characters or fewer." });
      return;
    }
    if (cleanCode.length > 50) {
      res.status(400).json({ success: false, message: "Category code must be 50 characters or fewer." });
      return;
    }

    const parentCategory = await prisma.category.findUnique({
      where: { id: cleanCategoryId },
      select: { id: true, name: true }
    });
    if (!parentCategory) {
      res.status(404).json({ success: false, message: "Selected parent category was not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts] = await Promise.all([
      prisma.product.count({ where: { categoryId: cleanCategoryId, companyId } }),
      prisma.product.count({ where: { categoryId: cleanCategoryId, companyId: { not: companyId } } })
    ]);
    if (otherCompanyProducts > 0 && ownProducts === 0) {
      res.status(403).json({
        success: false,
        message: "Cannot create a sub-category under a parent category owned by another company."
      });
      return;
    }

    const finalCode =
      cleanCode ||
      cleanName.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase().padEnd(2, "S") +
        "-" +
        Date.now().toString().slice(-3);

    const created = await prisma.subCategory.create({
      data: {
        categoryId: cleanCategoryId,
        name: cleanName,
        code: finalCode,
        description: cleanDescription
      },
      include: { category: { select: { id: true, name: true, isActive: true } } }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A sub-category with this code or name already exists." });
      return;
    }
    if (err?.code === "P2003") {
      res.status(400).json({ success: false, message: "Invalid parent category reference." });
      return;
    }
    next(err);
  }
});

catalogRouter.put("/subcategories/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;
    const { categoryId, name, code, description } = req.body;

    const existing = await prisma.subCategory.findUnique({
      where: { id },
      select: { id: true, categoryId: true, name: true }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Sub-category not found." });
      return;
    }

    const [existingOwnProducts, existingOtherProducts] = await Promise.all([
      prisma.product.count({ where: { categoryId: existing.categoryId, companyId } }),
      prisma.product.count({ where: { categoryId: existing.categoryId, companyId: { not: companyId } } })
    ]);
    if (existingOtherProducts > 0 && existingOwnProducts === 0) {
      res.status(403).json({
        success: false,
        message: "Cannot modify a sub-category belonging to another company's category."
      });
      return;
    }

    if (name !== undefined && !String(name).trim()) {
      res.status(400).json({ success: false, message: "Sub-category name cannot be empty." });
      return;
    }

    let nextCategoryId: string | undefined;
    if (categoryId !== undefined) {
      const cleanCategoryId = String(categoryId).trim();
      if (!cleanCategoryId) {
        res.status(400).json({ success: false, message: "Parent category is required." });
        return;
      }
      const parentCategory = await prisma.category.findUnique({
        where: { id: cleanCategoryId },
        select: { id: true }
      });
      if (!parentCategory) {
        res.status(404).json({ success: false, message: "Selected parent category was not found." });
        return;
      }
      const [targetOwnProducts, targetOtherProducts] = await Promise.all([
        prisma.product.count({ where: { categoryId: cleanCategoryId, companyId } }),
        prisma.product.count({ where: { categoryId: cleanCategoryId, companyId: { not: companyId } } })
      ]);
      if (targetOtherProducts > 0 && targetOwnProducts === 0) {
        res.status(403).json({
          success: false,
          message: "Cannot move sub-category to a parent category owned by another company."
        });
        return;
      }
      nextCategoryId = cleanCategoryId;
    }

    const updated = await prisma.subCategory.update({
      where: { id },
      data: {
        ...(nextCategoryId !== undefined ? { categoryId: nextCategoryId } : {}),
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(code !== undefined ? { code: String(code).trim().toUpperCase() } : {}),
        ...(description !== undefined
          ? { description: description !== null && String(description).trim() !== "" ? String(description).trim() : null }
          : {})
      },
      include: { category: { select: { id: true, name: true, isActive: true } } }
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A sub-category with this code or name already exists." });
      return;
    }
    if (err?.code === "P2003") {
      res.status(400).json({ success: false, message: "Invalid parent category reference." });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Sub-category not found." });
      return;
    }
    next(err);
  }
});

catalogRouter.delete("/subcategories/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;

    const subCategory = await prisma.subCategory.findUnique({
      where: { id },
      include: { category: { select: { id: true, name: true } } }
    });
    if (!subCategory) {
      res.status(404).json({ success: false, message: "Sub-category not found." });
      return;
    }

    const otherCompanyProducts = await prisma.product.count({
      where: { categoryId: subCategory.categoryId, companyId: { not: companyId } }
    });
    if (otherCompanyProducts > 0) {
      res.status(403).json({
        success: false,
        message: "Cannot delete this sub-category because its parent category is referenced by another company's products."
      });
      return;
    }

    await prisma.subCategory.delete({ where: { id } });
    res.json({
      success: true,
      message: `Sub-category "${subCategory.name}" deleted successfully.`
    });
  } catch (err: any) {
    if (err?.code === "P2003") {
      res.status(409).json({
        success: false,
        message: "Cannot delete this sub-category because it is referenced by existing products or business records."
      });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Sub-category not found." });
      return;
    }
    next(err);
  }
});

// --- BRANDS ---
catalogRouter.get("/brands", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: any = {
      NOT: {
        products: {
          some: { companyId: { not: companyId } },
          none: { companyId }
        }
      }
    };

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { description: { contains: search } }
      ];
    }

    const items = await prisma.brand.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: {
            products: { where: { companyId, isActive: true } }
          }
        }
      }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/brands", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, description } = req.body;
    const cleanName = name ? String(name).trim() : "";
    const cleanDescription =
      description !== undefined && description !== null && String(description).trim() !== ""
        ? String(description).trim()
        : null;

    if (!cleanName) {
      res.status(400).json({ success: false, message: "Brand name is required." });
      return;
    }
    if (cleanName.length > 120) {
      res.status(400).json({ success: false, message: "Brand name must be 120 characters or fewer." });
      return;
    }

    const created = await prisma.brand.create({
      data: { name: cleanName, description: cleanDescription }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A brand with this name already exists." });
      return;
    }
    next(err);
  }
});

catalogRouter.put("/brands/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;
    const { name, description } = req.body;

    const existing = await prisma.brand.findUnique({
      where: { id },
      select: { id: true, name: true }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Brand not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts] = await Promise.all([
      prisma.product.count({ where: { brandId: id, companyId } }),
      prisma.product.count({ where: { brandId: id, companyId: { not: companyId } } })
    ]);
    if (otherCompanyProducts > 0 && ownProducts === 0) {
      res.status(403).json({
        success: false,
        message: "Cannot modify a brand belonging to another company."
      });
      return;
    }

    if (name !== undefined && !String(name).trim()) {
      res.status(400).json({ success: false, message: "Brand name cannot be empty." });
      return;
    }

    const updated = await prisma.brand.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(description !== undefined
          ? { description: description !== null && String(description).trim() !== "" ? String(description).trim() : null }
          : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A brand with this name already exists." });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Brand not found." });
      return;
    }
    next(err);
  }
});

catalogRouter.delete("/brands/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;

    const brand = await prisma.brand.findUnique({
      where: { id },
      select: { id: true, name: true }
    });
    if (!brand) {
      res.status(404).json({ success: false, message: "Brand not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts] = await Promise.all([
      prisma.product.count({ where: { brandId: id, companyId } }),
      prisma.product.count({ where: { brandId: id, companyId: { not: companyId } } })
    ]);

    if (otherCompanyProducts > 0) {
      res.status(403).json({
        success: false,
        message: "Cannot delete this brand because it is referenced by another company's products."
      });
      return;
    }

    if (ownProducts > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot delete "${brand.name}" because it is linked to ${ownProducts} product(s). Reassign or update those products first.`,
        details: { productsCount: ownProducts }
      });
      return;
    }

    await prisma.brand.delete({ where: { id } });
    res.json({
      success: true,
      message: `Brand "${brand.name}" deleted successfully.`
    });
  } catch (err: any) {
    if (err?.code === "P2003") {
      res.status(409).json({
        success: false,
        message: "Cannot delete this brand because it is referenced by existing products or business records."
      });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Brand not found." });
      return;
    }
    next(err);
  }
});

// --- UNITS ---
catalogRouter.get("/units", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: any = {
      NOT: {
        products: {
          some: { companyId: { not: companyId } },
          none: { companyId }
        }
      }
    };

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { shortName: { contains: search } }
      ];
    }

    const items = await prisma.unit.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: {
            products: { where: { companyId, isActive: true } }
          }
        }
      }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/units", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, shortName, allowDecimal } = req.body;
    const cleanName = name ? String(name).trim() : "";
    const cleanShortName = shortName ? String(shortName).trim() : "";

    if (!cleanName || !cleanShortName) {
      res.status(400).json({ success: false, message: "Unit name and short name are required." });
      return;
    }
    if (cleanName.length > 100) {
      res.status(400).json({ success: false, message: "Unit name must be 100 characters or fewer." });
      return;
    }
    if (cleanShortName.length > 30) {
      res.status(400).json({ success: false, message: "Short name must be 30 characters or fewer." });
      return;
    }

    const created = await prisma.unit.create({
      data: {
        name: cleanName,
        shortName: cleanShortName,
        allowDecimal: Boolean(allowDecimal)
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A unit with this name already exists." });
      return;
    }
    next(err);
  }
});

catalogRouter.put("/units/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;
    const { name, shortName, allowDecimal } = req.body;

    const existing = await prisma.unit.findUnique({
      where: { id },
      select: { id: true, name: true }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Unit not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts] = await Promise.all([
      prisma.product.count({ where: { unitId: id, companyId } }),
      prisma.product.count({ where: { unitId: id, companyId: { not: companyId } } })
    ]);
    if (otherCompanyProducts > 0 && ownProducts === 0) {
      res.status(403).json({
        success: false,
        message: "Cannot modify a unit belonging to another company."
      });
      return;
    }

    if (name !== undefined && !String(name).trim()) {
      res.status(400).json({ success: false, message: "Unit name cannot be empty." });
      return;
    }
    if (shortName !== undefined && !String(shortName).trim()) {
      res.status(400).json({ success: false, message: "Short name cannot be empty." });
      return;
    }

    const updated = await prisma.unit.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(shortName !== undefined ? { shortName: String(shortName).trim() } : {}),
        ...(allowDecimal !== undefined ? { allowDecimal: Boolean(allowDecimal) } : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A unit with this name already exists." });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Unit not found." });
      return;
    }
    next(err);
  }
});

catalogRouter.delete("/units/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    const companyId = req.user!.companyId;

    const unit = await prisma.unit.findUnique({
      where: { id },
      select: { id: true, name: true, shortName: true }
    });
    if (!unit) {
      res.status(404).json({ success: false, message: "Unit not found." });
      return;
    }

    const [ownProducts, otherCompanyProducts] = await Promise.all([
      prisma.product.count({ where: { unitId: id, companyId } }),
      prisma.product.count({ where: { unitId: id, companyId: { not: companyId } } })
    ]);

    if (otherCompanyProducts > 0) {
      res.status(403).json({
        success: false,
        message: "Cannot delete this unit because it is referenced by another company's products."
      });
      return;
    }

    if (ownProducts > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot delete this unit because it is currently used by ${ownProducts} existing product(s). Reassign or update those products first.`,
        details: { productsCount: ownProducts }
      });
      return;
    }

    await prisma.unit.delete({ where: { id } });
    res.json({
      success: true,
      message: `Unit "${unit.name}" (${unit.shortName}) deleted successfully.`
    });
  } catch (err: any) {
    if (err?.code === "P2003") {
      res.status(409).json({
        success: false,
        message: "Cannot delete this unit because it is currently used by existing products."
      });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Unit not found." });
      return;
    }
    next(err);
  }
});

// --- STORES (Company Scoped) ---
catalogRouter.get("/stores", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const stores = await prisma.store.findMany({
      where: { companyId },
      include: {
        registers: {
          where: { isActive: true },
          select: { id: true, name: true, terminalId: true, isActive: true },
          orderBy: { createdAt: "asc" },
        },
        warehouses: {
          select: { id: true, name: true, code: true, isActive: true },
          orderBy: { name: "asc" },
        },
      },
      orderBy: { name: "asc" }
    });

    const allLinkedWarehouseIds = stores.flatMap((s: any) =>
      Array.isArray(s.warehouses) ? s.warehouses.map((w: any) => w.id) : []
    );
    const stockByWarehouse = await aggregatePhysicalStockByWarehouse(
      prisma,
      companyId,
      allLinkedWarehouseIds
    );

    const items = stores.map((s: any) => {
      const linked = Array.isArray(s.warehouses) ? s.warehouses : [];
      let totalStock = 0;
      for (const w of linked) {
        totalStock += stockByWarehouse.get(w.id) ?? 0;
      }
      totalStock = Math.round(totalStock * 10000) / 10000;
      return {
        ...s,
        isActive: s.isActive !== false,
        totalStock,
        linkedWarehouseCount: linked.length,
        hasInventoryLocation: linked.some((w: any) => w.isActive !== false),
      };
    });

    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

// --- CASH REGISTERS (Company & Store Scoped) ---
function normalizeRegisterTerminalId(rawCode?: string, fallback?: string): string {
  const cleaned = String(rawCode || "").trim().toUpperCase();
  if (!cleaned) return fallback || `REG-${Date.now().toString().slice(-2)}`;
  if (/^\d+$/.test(cleaned)) {
    const padded = cleaned.length === 1 ? cleaned.padStart(2, "0") : cleaned;
    return `REG-${padded}`;
  }
  return cleaned;
}

catalogRouter.get("/registers", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const requestedStoreId = typeof req.query.storeId === "string" ? req.query.storeId.trim() : "";
    const isAdmin = req.user!.role === UserRole.SUPER_ADMIN || req.user!.role === UserRole.ADMIN;
    if (!isAdmin && !req.user!.storeId) {
      res.json({ success: true, data: { items: [] } });
      return;
    }
    const effectiveStoreId = isAdmin ? requestedStoreId || undefined : req.user!.storeId || undefined;

    if (!isAdmin && requestedStoreId && req.user!.storeId && requestedStoreId !== req.user!.storeId) {
      res.status(403).json({ success: false, message: "Forbidden: You cannot view registers for another branch." });
      return;
    }

    const rawItems = await prisma.cashRegister.findMany({
      where: {
        store: {
          companyId,
          ...(effectiveStoreId ? { id: effectiveStoreId } : {}),
        },
      },
      include: {
        store: { select: { id: true, name: true, code: true, isActive: true } },
        _count: { select: { sessions: true } },
        sessions: {
          where: { status: "OPEN" },
          select: { id: true, openedAt: true, user: { select: { id: true, name: true } } },
          take: 1,
        },
      },
      orderBy: [{ store: { name: "asc" } }, { createdAt: "asc" }],
    });

    const items = rawItems.map((reg) => {
      const display = formatRegisterDisplay(reg);
      const openSession = reg.sessions?.[0] || null;
      return {
        id: reg.id,
        storeId: reg.storeId,
        storeName: reg.store?.name || "",
        storeCode: reg.store?.code || "",
        name: reg.name,
        terminalId: reg.terminalId,
        registerNumber: display.registerNumber,
        registerReference: display.registerReference,
        isActive: reg.isActive,
        sessionsCount: reg._count?.sessions || 0,
        hasOpenSession: Boolean(openSession),
        openSessionCashier: openSession?.user?.name || null,
        createdAt: reg.createdAt,
      };
    });

    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/registers", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { storeId, name, terminalId, registerCode, isActive } = req.body;
    if (!storeId || !name || !String(name).trim()) {
      res.status(400).json({ success: false, message: "Store and register name are required." });
      return;
    }
    const store = await prisma.store.findFirst({ where: { id: String(storeId), companyId } });
    if (!store) {
      res.status(404).json({ success: false, message: "Store not found for this company." });
      return;
    }
    const cleanTerminal = normalizeRegisterTerminalId(registerCode ?? terminalId);
    const duplicate = await prisma.cashRegister.findFirst({
      where: { storeId: store.id, terminalId: cleanTerminal },
    });
    if (duplicate) {
      res.status(409).json({
        success: false,
        message: `Register code "${cleanTerminal}" already exists for branch "${store.name}".`,
      });
      return;
    }
    const created = await prisma.cashRegister.create({
      data: {
        storeId: store.id,
        name: String(name).trim(),
        terminalId: cleanTerminal,
        isActive: isActive !== false,
      },
      include: { store: { select: { id: true, name: true, code: true } } },
    });
    res.status(201).json({
      success: true,
      data: { ...created, ...formatRegisterDisplay(created) },
    });
  } catch (err) { next(err); }
});

catalogRouter.put("/registers/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.cashRegister.findFirst({
      where: { id: String(req.params.id), store: { companyId } },
      include: {
        sessions: { where: { status: "OPEN" }, select: { id: true }, take: 1 },
        _count: { select: { sessions: true } },
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Cash register not found." });
      return;
    }
    const { storeId, name, terminalId, registerCode, isActive } = req.body;
    const hasOpenSession = (existing.sessions || []).length > 0;

    if (hasOpenSession && (isActive === false || (storeId && storeId !== existing.storeId))) {
      res.status(409).json({
        success: false,
        message: "Cannot deactivate or move a cash register while an active shift is open. Close the open shift first.",
      });
      return;
    }

    const nextStoreId = storeId !== undefined ? String(storeId) : existing.storeId;
    if (nextStoreId !== existing.storeId) {
      if ((existing._count?.sessions || 0) > 0) {
        res.status(409).json({
          success: false,
          message: "Cannot reassign a cash register with historical shifts to a different store. Create a new register for the other branch instead.",
        });
        return;
      }
      const targetStore = await prisma.store.findFirst({ where: { id: nextStoreId, companyId } });
      if (!targetStore) {
        res.status(404).json({ success: false, message: "Target store not found for this company." });
        return;
      }
    }

    const nextTerminal =
      registerCode !== undefined || terminalId !== undefined
        ? normalizeRegisterTerminalId(registerCode ?? terminalId, existing.terminalId)
        : existing.terminalId;

    if (nextTerminal !== existing.terminalId || nextStoreId !== existing.storeId) {
      const dup = await prisma.cashRegister.findFirst({
        where: { storeId: nextStoreId, terminalId: nextTerminal, id: { not: existing.id } },
      });
      if (dup) {
        res.status(409).json({
          success: false,
          message: `Register code "${nextTerminal}" is already used in this branch.`,
        });
        return;
      }
    }

    const updated = await prisma.cashRegister.update({
      where: { id: existing.id },
      data: {
        storeId: nextStoreId,
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        terminalId: nextTerminal,
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
      include: { store: { select: { id: true, name: true, code: true } } },
    });
    res.json({
      success: true,
      data: { ...updated, ...formatRegisterDisplay(updated) },
    });
  } catch (err) { next(err); }
});

catalogRouter.delete("/registers/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.cashRegister.findFirst({
      where: { id: String(req.params.id), store: { companyId } },
      include: { _count: { select: { sessions: true } } },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Cash register not found." });
      return;
    }
    if ((existing._count?.sessions || 0) > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete a cash register that has historical shift/transaction records. Deactivate it instead.",
      });
      return;
    }
    await prisma.cashRegister.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Cash register deleted successfully." });
  } catch (err) { next(err); }
});

catalogRouter.post("/stores", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, address, phone, whatsapp, isActive } = req.body;
    if (!name || !String(name).trim()) {
      res.status(400).json({ success: false, message: "Store name is required" });
      return;
    }

    const cleanName = String(name).trim();
    const cleanCode = code ? String(code).trim().toUpperCase() : "STR-" + Date.now().toString().slice(-4);
    const cleanAddress = typeof address === "string" && address.trim() ? address.trim() : null;
    const cleanPhone = typeof phone === "string" && phone.trim() ? phone.trim() : null;
    const cleanWhatsapp = typeof whatsapp === "string" && whatsapp.trim() ? whatsapp.trim() : null;
    const activeFlag = isActive !== false;

    const { created, inventoryLocation } = await prisma.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          companyId,
          name: cleanName,
          code: cleanCode,
          address: cleanAddress,
          phone: cleanPhone,
          whatsapp: cleanWhatsapp,
          isActive: activeFlag,
        },
      });
      const ensured = await ensureDedicatedStoreInventoryLocation(tx, companyId, store);
      return { created: store, inventoryLocation: ensured.warehouse };
    });

    res.status(201).json({
      success: true,
      data: {
        ...created,
        totalStock: 0,
        linkedWarehouseCount: 1,
        hasInventoryLocation: activeFlag,
        inventoryLocation: {
          id: inventoryLocation.id,
          name: inventoryLocation.name,
          code: inventoryLocation.code,
          storeId: inventoryLocation.storeId,
          isActive: inventoryLocation.isActive !== false,
          isInternalStoreLocation: true,
          totalStock: 0,
        },
      },
    });
  } catch (err) { next(err); }
});

// Authorized repair / configuration endpoint for existing stores without a dedicated inventory location
catalogRouter.post("/stores/configure-inventory", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const stores = await prisma.store.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
    });

    let configuredCount = 0;
    let alreadyConfiguredCount = 0;
    const results: Array<{
      storeId: string;
      storeName: string;
      created: boolean;
      warehouseId: string;
      warehouseCode: string;
    }> = [];

    for (const store of stores) {
      const ensured = await ensureDedicatedStoreInventoryLocation(prisma, companyId, store);
      if (ensured.created) {
        configuredCount += 1;
      } else {
        alreadyConfiguredCount += 1;
      }
      results.push({
        storeId: store.id,
        storeName: store.name,
        created: ensured.created,
        warehouseId: ensured.warehouse.id,
        warehouseCode: ensured.warehouse.code,
      });
    }

    res.status(200).json({
      success: true,
      message:
        configuredCount > 0
          ? `Configured dedicated inventory location(s) for ${configuredCount} store(s).`
          : "All stores already have an active inventory location configured.",
      data: {
        configuredCount,
        alreadyConfiguredCount,
        results,
      },
    });
  } catch (err) { next(err); }
});

catalogRouter.post("/stores/:id/configure-inventory", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const storeId = String(req.params.id);
    if (req.user!.role === UserRole.STORE_MANAGER && req.user!.storeId && req.user!.storeId !== storeId) {
      res.status(403).json({
        success: false,
        message: "Forbidden: You can only configure inventory for your assigned store.",
      });
      return;
    }

    const store = await prisma.store.findFirst({
      where: { id: storeId, companyId },
    });
    if (!store) {
      res.status(404).json({ success: false, message: "Store not found." });
      return;
    }

    const ensured = await ensureDedicatedStoreInventoryLocation(prisma, companyId, store);
    res.status(ensured.created ? 201 : 200).json({
      success: true,
      message: ensured.created
        ? `Dedicated inventory location "${ensured.warehouse.name}" configured for store "${store.name}".`
        : `Store "${store.name}" already has an active inventory location ("${ensured.warehouse.name}").`,
      data: {
        storeId: store.id,
        storeName: store.name,
        created: ensured.created,
        warehouse: {
          ...ensured.warehouse,
          storeName: store.name,
          isInternalStoreLocation: isInternalStoreWarehouse(ensured.warehouse),
          totalStock: 0,
        },
      },
    });
  } catch (err) { next(err); }
});

catalogRouter.put("/stores/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.store.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Store not found" });
      return;
    }
    const { name, code, address, phone, whatsapp, isActive } = req.body;
    // Block deactivating a store while an active cash register shift is open
    if (existing.isActive !== false && isActive === false && prisma.cashRegisterSession?.count) {
      const openShifts = await prisma.cashRegisterSession.count({
        where: { status: "OPEN", register: { storeId: existing.id } },
      });
      if (openShifts > 0) {
        res.status(409).json({
          success: false,
          message: `Cannot deactivate store "${existing.name}" while ${openShifts} active cash register shift(s) are open. Close open shift(s) first.`,
        });
        return;
      }
    }
    const updated = await prisma.store.update({
      where: { id: String(req.params.id) },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(code !== undefined ? { code: String(code).trim().toUpperCase() } : {}),
        ...(address !== undefined ? { address: typeof address === "string" && address.trim() ? address.trim() : null } : {}),
        ...(phone !== undefined ? { phone: typeof phone === "string" && phone.trim() ? phone.trim() : null } : {}),
        ...(whatsapp !== undefined ? { whatsapp: typeof whatsapp === "string" && whatsapp.trim() ? whatsapp.trim() : null } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {})
      }
    });

    // Keep dedicated internal store inventory location status/default name synchronized
    if ((isActive !== undefined || name !== undefined) && typeof prisma.warehouse?.updateMany === "function") {
      try {
        if (isActive !== undefined) {
          await prisma.warehouse.updateMany({
            where: {
              companyId,
              storeId: existing.id,
              code: { startsWith: INTERNAL_STORE_WAREHOUSE_PREFIX },
            },
            data: { isActive: Boolean(isActive) },
          });
        }
        if (name !== undefined && String(name).trim() !== existing.name) {
          await prisma.warehouse.updateMany({
            where: {
              companyId,
              storeId: existing.id,
              code: { startsWith: INTERNAL_STORE_WAREHOUSE_PREFIX },
              name: `${existing.name} Store Inventory`,
            },
            data: { name: `${String(name).trim()} Store Inventory` },
          });
        }
      } catch {
        // Non-fatal sync
      }
    }

    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

catalogRouter.delete("/stores/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.store.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Store not found" }); return; }

    const [openShifts, salesCount, registersCount, usersCount, warehousesCount] = await Promise.all([
      prisma.cashRegisterSession.count({ where: { status: "OPEN", register: { storeId: existing.id } } }),
      prisma.sale.count({ where: { storeId: existing.id } }),
      prisma.cashRegister.count({ where: { storeId: existing.id } }),
      prisma.user.count({ where: { storeId: existing.id, isActive: true } }),
      prisma.warehouse.count({ where: { storeId: existing.id } }),
    ]);

    if (openShifts > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot delete store "${existing.name}" while ${openShifts} cash register shift(s) are open. Close open shifts first.`,
      });
      return;
    }

    if (salesCount > 0 || registersCount > 0 || usersCount > 0 || warehousesCount > 0) {
      const deactivated = await prisma.store.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
      await prisma.auditLog.create({
        data: {
          userId: req.user!.id,
          action: "STORE_DEACTIVATED",
          entityType: "STORE",
          entityId: existing.id,
          newValues: JSON.stringify({
            reason: "Referenced by existing records; safely archived instead of permanently deleted.",
            dependencies: { salesCount, registersCount, usersCount, warehousesCount },
          }),
        },
      }).catch(() => {});
      res.json({
        success: true,
        message: `Store "${existing.name}" has linked records (${salesCount} sale(s), ${registersCount} register(s), ${usersCount} user(s), ${warehousesCount} warehouse(s)) and was safely deactivated instead of permanently deleted.`,
        data: deactivated,
      });
      return;
    }

    await prisma.store.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "STORE_DELETED",
        entityType: "STORE",
        entityId: existing.id,
        oldValues: JSON.stringify({ name: existing.name, code: existing.code }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Store permanently deleted" });
  } catch (err) { next(err); }
});

// --- WAREHOUSES (Company Scoped) ---
catalogRouter.get("/warehouses", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const warehouses = await prisma.warehouse.findMany({
      where: { companyId },
      include: {
        store: { select: { id: true, name: true, code: true, isActive: true } },
      },
      orderBy: { name: "asc" }
    });

    const warehouseIds = warehouses.map((w) => w.id);
    const stockByWarehouse = await aggregatePhysicalStockByWarehouse(prisma, companyId, warehouseIds);

    const items = warehouses.map((w: any) => {
      const internalStoreLocation = isInternalStoreWarehouse(w);
      return {
        ...w,
        storeId: w.storeId || null,
        storeName: w.store?.name || null,
        isActive: w.isActive !== false,
        isInternalStoreLocation: internalStoreLocation,
        locationKind: internalStoreLocation ? "STORE_INVENTORY" : "WAREHOUSE",
        totalStock: stockByWarehouse.get(w.id) ?? 0,
      };
    });

    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/warehouses", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, phone, email, address, isActive, storeId } = req.body;
    if (!name) {
      res.status(400).json({ success: false, message: "Warehouse name is required" });
      return;
    }
    let resolvedStoreId: string | null = null;
    if (storeId !== undefined && storeId !== null && String(storeId).trim() !== "") {
      const targetStore = await prisma.store.findFirst({
        where: { id: String(storeId).trim(), companyId },
        select: { id: true },
      });
      if (!targetStore) {
        res.status(404).json({ success: false, message: "Selected store was not found for your company." });
        return;
      }
      resolvedStoreId = targetStore.id;
    }
    const created = await prisma.warehouse.create({
      data: {
        companyId,
        storeId: resolvedStoreId,
        name: String(name).trim(),
        code: code ? String(code).trim().toUpperCase() : "WH-" + Date.now().toString().slice(-4),
        phone: phone || null,
        email: email || null,
        address: address || null,
        isActive: isActive !== false,
      }
    });
    res.status(201).json({ success: true, data: { ...created, totalStock: 0 } });
  } catch (err) { next(err); }
});

catalogRouter.put("/warehouses/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.warehouse.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Warehouse not found" });
      return;
    }
    const { name, code, phone, email, address, isActive, storeId } = req.body;
    let nextStoreIdUpdate: { storeId: string | null } | undefined = undefined;
    if (storeId !== undefined) {
      if (storeId === null || String(storeId).trim() === "") {
        nextStoreIdUpdate = { storeId: null };
      } else {
        const targetStore = await prisma.store.findFirst({
          where: { id: String(storeId).trim(), companyId },
          select: { id: true },
        });
        if (!targetStore) {
          res.status(404).json({ success: false, message: "Selected store was not found for your company." });
          return;
        }
        nextStoreIdUpdate = { storeId: targetStore.id };
      }
    }
    const updated = await prisma.warehouse.update({
      where: { id: String(req.params.id) },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(code !== undefined ? { code: String(code).trim().toUpperCase() } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
        ...(nextStoreIdUpdate || {}),
      }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

catalogRouter.delete("/warehouses/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.warehouse.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Warehouse not found" }); return; }

    const [stockCount, movementsCount, purchasesCount, transfersCount] = await Promise.all([
      prisma.stockBalance.count({ where: { warehouseId: existing.id, quantity: { gt: 0 } } }),
      prisma.stockMovement.count({ where: { warehouseId: existing.id } }),
      prisma.purchase.count({ where: { warehouseId: existing.id } }),
      prisma.stockTransfer.count({ where: { OR: [{ fromWarehouseId: existing.id }, { toWarehouseId: existing.id }] } }),
    ]);

    if (stockCount > 0) {
      res.status(409).json({
        success: false,
        message: `Cannot delete warehouse "${existing.name}" while ${stockCount} product(s) still hold stock balance. Transfer or adjust stock to zero first.`,
      });
      return;
    }

    if (movementsCount > 0 || purchasesCount > 0 || transfersCount > 0) {
      const deactivated = await prisma.warehouse.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
      await prisma.auditLog.create({
        data: {
          userId: req.user!.id,
          action: "WAREHOUSE_DEACTIVATED",
          entityType: "WAREHOUSE",
          entityId: existing.id,
          newValues: JSON.stringify({
            reason: "Referenced by historical stock/purchase/transfer records; safely deactivated.",
            dependencies: { movementsCount, purchasesCount, transfersCount },
          }),
        },
      }).catch(() => {});
      res.json({
        success: true,
        message: `Warehouse "${existing.name}" has historical records and was safely deactivated instead of permanently deleted.`,
        data: deactivated,
      });
      return;
    }

    await prisma.warehouse.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "WAREHOUSE_DELETED",
        entityType: "WAREHOUSE",
        entityId: existing.id,
        oldValues: JSON.stringify({ name: existing.name, code: existing.code }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Warehouse permanently deleted" });
  } catch (err) { next(err); }
});

// --- VARIANT ATTRIBUTES (Company Scoped) ---
function normalizeAttributeValues(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.map((v) => String(v))
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

catalogRouter.get("/variant-attributes", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: any = { companyId };
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { values: { contains: search } }
      ];
    }

    const items = await prisma.variantAttribute.findMany({
      where,
      orderBy: { name: "asc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/variant-attributes", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, values, isActive } = req.body;
    const cleanName = name ? String(name).trim() : "";
    const parsedValues = normalizeAttributeValues(values);

    if (!cleanName || parsedValues.length === 0) {
      res.status(400).json({ success: false, message: "Attribute name and at least one value are required." });
      return;
    }
    if (cleanName.length > 100) {
      res.status(400).json({ success: false, message: "Attribute name must be 100 characters or fewer." });
      return;
    }

    const duplicate = await prisma.variantAttribute.findFirst({
      where: { companyId, name: cleanName },
      select: { id: true }
    });
    if (duplicate) {
      res.status(409).json({ success: false, message: `Variant attribute "${cleanName}" already exists.` });
      return;
    }

    const created = await prisma.variantAttribute.create({
      data: {
        companyId,
        name: cleanName,
        values: parsedValues.join(", "),
        isActive: isActive !== false
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "A variant attribute with this name already exists." });
      return;
    }
    next(err);
  }
});

catalogRouter.put("/variant-attributes/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.variantAttribute.findFirst({
      where: { id: String(req.params.id), companyId }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Variant attribute not found." });
      return;
    }
    const { name, values, isActive } = req.body;

    let cleanName: string | undefined;
    if (name !== undefined) {
      cleanName = String(name).trim();
      if (!cleanName) {
        res.status(400).json({ success: false, message: "Attribute name cannot be empty." });
        return;
      }
      if (cleanName.length > 100) {
        res.status(400).json({ success: false, message: "Attribute name must be 100 characters or fewer." });
        return;
      }
      if (cleanName.toLowerCase() !== existing.name.toLowerCase()) {
        const duplicate = await prisma.variantAttribute.findFirst({
          where: { companyId, name: cleanName, id: { not: existing.id } },
          select: { id: true }
        });
        if (duplicate) {
          res.status(409).json({ success: false, message: `Variant attribute "${cleanName}" already exists.` });
          return;
        }
      }
    }

    let formattedValues: string | undefined;
    if (values !== undefined) {
      const parsedValues = normalizeAttributeValues(values);
      if (parsedValues.length === 0) {
        res.status(400).json({ success: false, message: "At least one attribute value is required." });
        return;
      }
      formattedValues = parsedValues.join(", ");
    }

    const updated = await prisma.variantAttribute.update({
      where: { id: existing.id },
      data: {
        ...(cleanName !== undefined ? { name: cleanName } : {}),
        ...(formattedValues !== undefined ? { values: formattedValues } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Variant attribute not found." });
      return;
    }
    next(err);
  }
});

catalogRouter.delete("/variant-attributes/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const id = String(req.params.id);

    const existing = await prisma.variantAttribute.findFirst({
      where: { id, companyId }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Variant attribute not found." });
      return;
    }

    // Dependency check: ProductVariant stores size/color strings and Product stores fabric/season/gender strings
    const parsedValues = normalizeAttributeValues(existing.values);
    if (parsedValues.length > 0) {
      const [matchingVariants, matchingProducts] = await Promise.all([
        prisma.productVariant.count({
          where: {
            product: { companyId },
            OR: [
              { size: { in: parsedValues } },
              { color: { in: parsedValues } }
            ]
          }
        }),
        prisma.product.count({
          where: {
            companyId,
            OR: [
              { fabric: { in: parsedValues } },
              { season: { in: parsedValues } },
              { gender: { in: parsedValues } }
            ]
          }
        })
      ]);

      if (matchingVariants > 0 || matchingProducts > 0) {
        const reasons: string[] = [];
        if (matchingVariants > 0) reasons.push(`${matchingVariants} product variant(s)`);
        if (matchingProducts > 0) reasons.push(`${matchingProducts} product(s)`);
        res.status(409).json({
          success: false,
          message: `Cannot delete variant attribute "${existing.name}" because its value(s) (${existing.values}) are referenced by ${reasons.join(" and ")}. You can deactivate it instead without affecting existing products or variants.`,
          details: { matchingVariants, matchingProducts }
        });
        return;
      }
    }

    await prisma.variantAttribute.delete({ where: { id: existing.id } });
    res.json({
      success: true,
      message: `Variant attribute "${existing.name}" deleted successfully.`
    });
  } catch (err: any) {
    if (err?.code === "P2003") {
      res.status(409).json({
        success: false,
        message: "Cannot delete this variant attribute because it is referenced by existing products or variants."
      });
      return;
    }
    if (err?.code === "P2025") {
      res.status(404).json({ success: false, message: "Variant attribute not found." });
      return;
    }
    next(err);
  }
});

// --- WARRANTIES (Company Scoped) ---
catalogRouter.get("/warranties", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.warranty.findMany({
      where: { companyId },
      orderBy: { name: "asc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

catalogRouter.post("/warranties", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, duration, durationUnit, description, isActive } = req.body;
    if (!name || duration === undefined) {
      res.status(400).json({ success: false, message: "Warranty name and duration are required" });
      return;
    }
    const created = await prisma.warranty.create({
      data: {
        companyId,
        name: String(name).trim(),
        duration: Number(duration),
        durationUnit: durationUnit ? String(durationUnit).trim() : "Months",
        description: description || null,
        isActive: isActive !== false
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

catalogRouter.put("/warranties/:id", requireRoles(writeRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.warranty.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Warranty not found" });
      return;
    }
    const { name, duration, durationUnit, description, isActive } = req.body;
    const updated = await prisma.warranty.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(duration !== undefined ? { duration: Number(duration) } : {}),
        ...(durationUnit !== undefined ? { durationUnit: String(durationUnit).trim() } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {})
      }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

catalogRouter.delete("/warranties/:id", requireRoles([UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.warranty.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Warranty not found" });
      return;
    }
    await prisma.warranty.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Warranty deleted" });
  } catch (err) { next(err); }
});
