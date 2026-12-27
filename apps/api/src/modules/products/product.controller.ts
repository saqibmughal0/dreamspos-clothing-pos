import { Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { productService } from "./product.service";
import { storageService } from "../storage/storage.service";
import { isMultiBranchInventoryActor, resolveAuthorizedStoreScope } from "../../utils/branchScope";
import { branchPricingAccessService } from "../settings/branchPricingAccess.service";
import { tryNormalizePricingCategory } from "../../utils/customerPricing";

export class ProductController {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const { page, limit, search, categoryId, brandId, season, gender, storeId, warehouseId, inStockOnly, customerCategory, customerId } = req.query;
      const multiBranch = isMultiBranchInventoryActor(req.user?.role, req.user?.branchScope);
      const requestedStoreId = typeof storeId === "string" && storeId.trim() ? storeId.trim() : undefined;
      const effectiveStoreId = req.user?.role
        ? resolveAuthorizedStoreScope(
            req.user.role,
            req.user.storeId,
            requestedStoreId,
            "Forbidden: You cannot access inventory for another store/branch.",
            req.user.branchScope
          )
        : requestedStoreId;

      const onlyInStock =
        inStockOnly === "true" || inStockOnly === "1" || inStockOnly === "yes";

      const requestedWarehouseId = typeof warehouseId === "string" && warehouseId.trim() ? warehouseId.trim() : undefined;
      if (requestedWarehouseId && req.user?.role && !multiBranch) {
        const wh = await prisma.warehouse.findFirst({
          where: { id: requestedWarehouseId, companyId },
          select: { id: true, storeId: true },
        });
        if (!wh || !effectiveStoreId || wh.storeId !== effectiveStoreId) {
          res.status(403).json({
            success: false,
            message: "Forbidden: You cannot view inventory for an unauthorized warehouse.",
          });
          return;
        }
      }

      const rawCustomerCategory = typeof customerCategory === "string" ? customerCategory.trim() : "";
      if (rawCustomerCategory && req.user?.role) {
        const parsedCat = tryNormalizePricingCategory(rawCustomerCategory);
        if (parsedCat) {
          await branchPricingAccessService.assertPricingCategoryAllowed(
            companyId,
            { id: req.user.id, role: req.user.role, storeId: req.user.storeId || null },
            effectiveStoreId || req.user.storeId || null,
            parsedCat
          );
        }
      }

      const result = await productService.list(companyId, {
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 10,
        search: search as string,
        categoryId: categoryId as string,
        brandId: brandId as string,
        season: season as string,
        gender: gender as string,
        storeId: effectiveStoreId,
        warehouseId: multiBranch && typeof warehouseId === "string" && warehouseId.trim() ? warehouseId.trim() : undefined,
        inStockOnly: onlyInStock,
        viewerRole: req.user?.role,
        customerCategory: typeof customerCategory === "string" ? customerCategory : undefined,
        customerId: typeof customerId === "string" ? customerId : undefined,
      });

      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getExpired(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const items = await productService.getExpired(companyId);
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const id = req.params.id as string;

      const product = await productService.getById(companyId, id, req.user?.role);
      if (!product) {
        res.status(404).json({ success: false, message: "Product not found" });
        return;
      }

      res.status(200).json({ success: true, data: product });
    } catch (err) {
      next(err);
    }
  }

  async findByBarcode(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const code = req.params.code as string;
      const requestedStoreId =
        typeof req.query.storeId === "string" && req.query.storeId.trim()
          ? req.query.storeId.trim()
          : undefined;
      const effectiveStoreId = req.user?.role
        ? resolveAuthorizedStoreScope(
            req.user.role,
            req.user.storeId,
            requestedStoreId,
            "Forbidden: You cannot scan or access inventory for another store/branch.",
            req.user.branchScope
          )
        : requestedStoreId;

      const product = await productService.findByBarcode(
        companyId,
        code,
        req.user?.role,
        effectiveStoreId,
        typeof req.query.customerCategory === "string" ? req.query.customerCategory : undefined,
        typeof req.query.customerId === "string" ? req.query.customerId : undefined
      );
      if (!product) {
        res.status(404).json({ success: false, message: "Product not found" });
        return;
      }

      res.status(200).json({ success: true, data: product });
    } catch (err) {
      next(err);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const product = await productService.create(companyId, req.body, req.user?.id);
      res.status(201).json({ success: true, data: product });
    } catch (err) {
      next(err);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const id = req.params.id as string;
      const product = await productService.update(companyId, id, req.body, req.user?.id);
      res.status(200).json({ success: true, data: product });
    } catch (err) {
      next(err);
    }
  }

  async getDeletePreview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const preview = await productService.getDeletePreview(companyId, id);
      res.status(200).json({ success: true, data: preview });
    } catch (err) {
      next(err);
    }
  }

  async delete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;
      const result = await productService.delete(companyId, id, req.user?.id);
      res.status(200).json({ success: true, data: result, message: result.message });
    } catch (err) {
      next(err);
    }
  }

  async getBarcodeLabels(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user?.companyId || "default-company-id";
      const productIds = req.query.productIds ? (req.query.productIds as string).split(",") : undefined;
      const labels = await productService.getBarcodeLabels(companyId, productIds);
      res.status(200).json({ success: true, data: labels });
    } catch (err) {
      next(err);
    }
  }

  async exportProducts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { search, categoryId, brandId } = req.query as Record<string, string | undefined>;
      const products = await productService.exportProducts(companyId, {
        search,
        categoryId,
        brandId
      });
      res.status(200).json({ success: true, data: products });
    } catch (err) {
      next(err);
    }
  }

  async importProducts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const { items } = req.body;
      if (!Array.isArray(items)) {
        res.status(400).json({ success: false, message: "Items must be an array" });
        return;
      }
      const result = await productService.importProducts(companyId, items, req.user?.id);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async uploadImage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.file) {
        res.status(400).json({ success: false, message: "No image file provided" });
        return;
      }
      const companyId = req.user?.companyId;
      if (!companyId) {
        res.status(401).json({ success: false, message: "Unauthorized: missing company context" });
        return;
      }
      const stored = await storageService.saveProductImage(
        companyId,
        req.file.buffer,
        req.file.originalname
      );
      res.status(200).json({
        success: true,
        data: {
          url: stored.url,
          provider: stored.provider,
          publicId: stored.publicId
        }
      });
    } catch (err) {
      next(err);
    }
  }
}

export const productController = new ProductController();
