import { prisma } from "@dreamspos/database";
import { ProductCreateInput } from "@dreamspos/shared";
import { BadRequestError, NotFoundError } from "../../utils/errors";
import { resolveWarehouseForStore } from "../../utils/branchScope";
import { computeCashierDiscountMeta } from "../pos/posDiscountProtection";
import { assertProductSellingPriceNotBelowCost } from "../../utils/minSellingPrice";

export class ProductService {
  async list(companyId: string, options: { page?: number; limit?: number; search?: string; categoryId?: string; brandId?: string; season?: string; gender?: string; storeId?: string; warehouseId?: string; inStockOnly?: boolean; viewerRole?: string }) {
    const isCashierViewer = String(options.viewerRole || "").toUpperCase() === "CASHIER";
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;
    const inStockOnly = Boolean(options.inStockOnly);

    // Resolve branch-specific warehouse BEFORE querying so inStockOnly pagination is exact
    let scopedWarehouseId: string | null = options.warehouseId || null;
    if (!scopedWarehouseId && options.storeId) {
      const resolvedWh = await resolveWarehouseForStore(prisma, companyId, options.storeId);
      scopedWarehouseId = resolvedWh?.id || "__UNCONFIGURED_BRANCH_WAREHOUSE__";
    }

    if (inStockOnly && scopedWarehouseId === "__UNCONFIGURED_BRANCH_WAREHOUSE__") {
      return {
        items: [],
        meta: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      };
    }

    const where: any = { companyId, isActive: true };

    if (options.search) {
      where.OR = [
        { name: { contains: options.search } },
        { sku: { contains: options.search } },
        { barcode: { contains: options.search } },
        { articleCode: { contains: options.search } },
        { variants: { some: { OR: [{ sku: { contains: options.search } }, { barcode: { contains: options.search } }] } } }
      ];
    }
    if (options.categoryId && options.categoryId !== "all") {
      where.categoryId = options.categoryId;
    }
    if (options.brandId && options.brandId !== "all") {
      where.brandId = options.brandId;
    }
    if (options.season && options.season !== "all") {
      where.season = options.season;
    }
    if (options.gender && options.gender !== "all") {
      where.gender = options.gender;
    }

    // When POS requests inStockOnly for a store/warehouse, pre-filter at DB level to products with positive stock in that store
    if (inStockOnly) {
      const stockFilter: any = scopedWarehouseId
        ? {
            OR: [
              { stockBalances: { some: { warehouseId: scopedWarehouseId, quantity: { gt: 0 } } } },
              { variants: { some: { isActive: true, stockQty: { gt: 0 } } } },
            ],
          }
        : {
            OR: [
              { stockBalances: { some: { quantity: { gt: 0 } } } },
              { variants: { some: { isActive: true, stockQty: { gt: 0 } } } },
            ],
          };
      where.AND = Array.isArray(where.AND) ? [...where.AND, stockFilter] : [stockFilter];
    }

    const [products, rawTotal] = await Promise.all([
      prisma.product.findMany({
        where,
        ...(inStockOnly ? {} : { skip, take: limit }),
        include: {
          category: true,
          unit: true,
          brand: true,
          variants: { where: { isActive: true } },
          stockBalances: true
        },
        orderBy: { createdAt: "desc" }
      }),
      inStockOnly ? Promise.resolve(0) : prisma.product.count({ where })
    ]);

    // Look up recorded product creators from AuditLog (company-scoped via productIds)
    const productIds = products.map(p => p.id);
    const creatorMap = new Map<string, { id: string; name: string; avatar: string | null }>();
    if (productIds.length > 0 && prisma.auditLog?.findMany) {
      try {
        const logs = await prisma.auditLog.findMany({
          where: {
            entityType: "PRODUCT",
            action: "PRODUCT_CREATE",
            entityId: { in: productIds }
          },
          include: {
            user: { select: { id: true, name: true, avatar: true, companyId: true } }
          },
          orderBy: { createdAt: "asc" }
        });
        for (const log of logs) {
          if (log.entityId && log.user && log.user.companyId === companyId && !creatorMap.has(log.entityId)) {
            creatorMap.set(log.entityId, {
              id: log.user.id,
              name: log.user.name,
              avatar: log.user.avatar || null
            });
          }
        }
      } catch {
        // Non-blocking: if audit log lookup fails, leave createdBy as null rather than breaking product listing
      }
    }

    const mappedItems = products.map(p => {
      const calcAvailable = (b: any) => Math.max(0, Number(b.quantity || 0) - Number(b.reservedQuantity || 0));
      const consolidatedPhysicalStock = p.stockBalances.reduce((sum, b) => sum + Number(b.quantity || 0), 0);
      const consolidatedReservedStock = p.stockBalances.reduce((sum, b) => sum + Number((b as any).reservedQuantity || 0), 0);
      const consolidatedWarehouseStock = p.stockBalances.reduce((sum, b) => sum + calcAvailable(b), 0);
      const scopedBalances = scopedWarehouseId
        ? p.stockBalances.filter((b) => b.warehouseId === scopedWarehouseId)
        : p.stockBalances;
      const warehousePhysicalStock = scopedBalances.reduce((sum, b) => sum + Number(b.quantity || 0), 0);
      const warehouseReservedStock = scopedBalances.reduce((sum, b) => sum + Number((b as any).reservedQuantity || 0), 0);
      const warehouseStock = scopedBalances.reduce((sum, b) => sum + calcAvailable(b), 0);
      const variantStock = p.variants.reduce((sum, v) => sum + Number(v.stockQty), 0);
      // Authoritative available sellable stock excludes active Sales Order reservations
      const totalStock = p.variants.length > 0 ? variantStock : warehouseStock;
      const creator = creatorMap.get(p.id) || null;

      let parsedImages: string[] = [];
      if (p.images) {
        try {
          parsedImages = JSON.parse(p.images);
        } catch {
          parsedImages = [p.images];
        }
      } else if (p.image) {
        parsedImages = [p.image];
      }

      const baseDiscountMeta = computeCashierDiscountMeta(p.sellingPrice, p.costPrice);

      return {
        id: p.id,
        name: p.name,
        sku: p.sku,
        articleCode: p.articleCode,
        season: p.season,
        fabric: p.fabric,
        gender: p.gender,
        barcode: p.barcode,
        categoryId: p.categoryId,
        categoryName: p.category?.name || "Apparel",
        brandId: p.brandId,
        brandName: p.brand?.name || "",
        unitName: p.unit?.shortName || "Pc",
        ...(isCashierViewer ? {} : { costPrice: Number(p.costPrice) }),
        sellingPrice: Number(p.sellingPrice),
        maxDiscountPerPiece: baseDiscountMeta.maxDiscountPerPiece,
        hasValidCostPrice: baseDiscountMeta.hasValidCostPrice,
        taxRate: Number(p.taxRate),
        taxType: p.taxType,
        alertQuantity: p.alertQuantity,
        stockQuantity: totalStock,
        physicalStockQuantity: p.variants.length > 0 ? variantStock : warehousePhysicalStock,
        reservedQuantity: p.variants.length > 0 ? 0 : warehouseReservedStock,
        consolidatedStockQuantity: p.variants.length > 0 ? variantStock : consolidatedWarehouseStock,
        consolidatedPhysicalStockQuantity: p.variants.length > 0 ? variantStock : consolidatedPhysicalStock,
        consolidatedReservedQuantity: p.variants.length > 0 ? 0 : consolidatedReservedStock,
        scopedWarehouseId: scopedWarehouseId && scopedWarehouseId !== "__UNCONFIGURED_BRANCH_WAREHOUSE__" ? scopedWarehouseId : null,
        image: p.image,
        images: parsedImages,
        variants: p.variants.map(v => {
          const variantSelling = Number(p.sellingPrice) + Number(v.priceDiff);
          const variantCost = v.costPrice !== null && v.costPrice !== undefined ? Number(v.costPrice) : Number(p.costPrice);
          const variantDiscountMeta = computeCashierDiscountMeta(variantSelling, variantCost);
          return {
            id: v.id,
            size: v.size,
            color: v.color,
            sku: v.sku,
            barcode: v.barcode,
            ...(isCashierViewer ? {} : { costPrice: variantCost }),
            price: variantSelling,
            priceDiff: Number(v.priceDiff),
            maxDiscountPerPiece: variantDiscountMeta.maxDiscountPerPiece,
            hasValidCostPrice: variantDiscountMeta.hasValidCostPrice,
            stockQty: Number(v.stockQty),
            image: v.image
          };
        }),
        isActive: p.isActive,
        createdBy: creator,
        createdAt: p.createdAt.toISOString()
      };
    });

    const filteredItems = inStockOnly
      ? mappedItems.filter((item) => Number(item.stockQuantity || 0) > 0)
      : mappedItems;
    const total = inStockOnly ? filteredItems.length : rawTotal;
    const items = inStockOnly ? filteredItems.slice(skip, skip + limit) : filteredItems;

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

  async findByBarcode(companyId: string, barcode: string, viewerRole?: string, storeId?: string) {
    const isCashierViewer = String(viewerRole || "").toUpperCase() === "CASHIER";
    let scopedWarehouseId: string | null = null;
    if (storeId) {
      const resolvedWh = await resolveWarehouseForStore(prisma, companyId, storeId);
      scopedWarehouseId = resolvedWh?.id || "__UNCONFIGURED_BRANCH_WAREHOUSE__";
    }
    // 1. Check if barcode belongs to a specific variant (clothing size/color)
    const variant = await prisma.productVariant.findFirst({
      where: {
        OR: [{ barcode }, { sku: barcode }],
        isActive: true,
        product: { companyId }
      },
      include: {
        product: {
          include: { category: true, unit: true, variants: { where: { isActive: true } } }
        }
      }
    });

    if (variant) {
      const variantSelling = Number(variant.product.sellingPrice) + Number(variant.priceDiff);
      const variantCost = variant.costPrice !== null && variant.costPrice !== undefined ? Number(variant.costPrice) : Number(variant.product.costPrice);
      const variantMeta = computeCashierDiscountMeta(variantSelling, variantCost);
      return {
        id: variant.product.id,
        variantId: variant.id,
        name: `${variant.product.name} (${variant.color} - ${variant.size})`,
        baseName: variant.product.name,
        articleCode: variant.product.articleCode,
        season: variant.product.season,
        fabric: variant.product.fabric,
        size: variant.size,
        color: variant.color,
        sku: variant.sku,
        barcode: variant.barcode,
        categoryId: variant.product.categoryId,
        categoryName: variant.product.category?.name || "Apparel",
        unitName: variant.product.unit?.shortName || "Pc",
        ...(isCashierViewer ? {} : { costPrice: variantCost }),
        sellingPrice: variantSelling,
        maxDiscountPerPiece: variantMeta.maxDiscountPerPiece,
        hasValidCostPrice: variantMeta.hasValidCostPrice,
        taxRate: Number(variant.product.taxRate),
        taxType: variant.product.taxType,
        stockQuantity: Number(variant.stockQty),
        image: variant.image || variant.product.image,
        variants: variant.product.variants.map(v => {
          const vSelling = Number(variant.product.sellingPrice) + Number(v.priceDiff);
          const vCost = v.costPrice !== null && v.costPrice !== undefined ? Number(v.costPrice) : Number(variant.product.costPrice);
          const vMeta = computeCashierDiscountMeta(vSelling, vCost);
          return {
            id: v.id,
            size: v.size,
            color: v.color,
            sku: v.sku,
            barcode: v.barcode,
            price: vSelling,
            maxDiscountPerPiece: vMeta.maxDiscountPerPiece,
            hasValidCostPrice: vMeta.hasValidCostPrice,
            stockQty: Number(v.stockQty)
          };
        })
      };
    }

    // 2. Otherwise check base product barcode
    const product = await prisma.product.findFirst({
      where: {
        companyId,
        OR: [{ barcode }, { sku: barcode }],
        isActive: true
      },
      include: {
        category: true,
        unit: true,
        variants: { where: { isActive: true } },
        stockBalances: true
      }
    });

    if (!product) return null;

    const calcAvailable = (b: any) => Math.max(0, Number(b.quantity || 0) - Number(b.reservedQuantity || 0));
    const scopedBalances = scopedWarehouseId
      ? product.stockBalances.filter((b) => b.warehouseId === scopedWarehouseId)
      : product.stockBalances;
    const warehouseStock = scopedBalances.reduce((sum, b) => sum + calcAvailable(b), 0);
    const variantStock = product.variants.reduce((sum, v) => sum + Number(v.stockQty), 0);
    const totalStock = product.variants.length > 0 ? variantStock : warehouseStock;
    const baseMeta = computeCashierDiscountMeta(product.sellingPrice, product.costPrice);

    return {
      id: product.id,
      variantId: null,
      name: product.name,
      baseName: product.name,
      articleCode: product.articleCode,
      season: product.season,
      fabric: product.fabric,
      size: null,
      color: null,
      sku: product.sku,
      barcode: product.barcode,
      categoryId: product.categoryId,
      categoryName: product.category?.name || "Apparel",
      unitName: product.unit?.shortName || "Pc",
      ...(isCashierViewer ? {} : { costPrice: Number(product.costPrice) }),
      sellingPrice: Number(product.sellingPrice),
      maxDiscountPerPiece: baseMeta.maxDiscountPerPiece,
      hasValidCostPrice: baseMeta.hasValidCostPrice,
      taxRate: Number(product.taxRate),
      taxType: product.taxType,
      stockQuantity: totalStock,
      inStockAtStore: totalStock > 0,
      scopedStoreId: storeId || null,
      image: product.image,
      variants: product.variants.map(v => {
        const vSelling = Number(product.sellingPrice) + Number(v.priceDiff);
        const vCost = v.costPrice !== null && v.costPrice !== undefined ? Number(v.costPrice) : Number(product.costPrice);
        const vMeta = computeCashierDiscountMeta(vSelling, vCost);
        return {
          id: v.id,
          size: v.size,
          color: v.color,
          sku: v.sku,
          barcode: v.barcode,
          price: vSelling,
          maxDiscountPerPiece: vMeta.maxDiscountPerPiece,
          hasValidCostPrice: vMeta.hasValidCostPrice,
          stockQty: Number(v.stockQty)
        };
      })
    };
  }

  async getExpired(companyId: string) {
    const products = await prisma.product.findMany({
      where: {
        companyId,
        isActive: true,
        expiryDate: { not: null }
      },
      orderBy: { expiryDate: "asc" },
      include: { category: true, brand: true }
    });
    return products.map(p => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      categoryName: p.category?.name || "",
      brandName: p.brand?.name || "",
      manufacturedDate: p.manufacturedDate ? p.manufacturedDate.toISOString() : null,
      expiryDate: p.expiryDate ? p.expiryDate.toISOString() : null,
      isExpired: p.expiryDate ? p.expiryDate <= new Date() : false
    }));
  }

  private async resolveOpeningStockState(
    db: any,
    companyId: string,
    productId: string,
    stockBalances: Array<{ warehouseId: string; quantity: any }>,
    activeVariantsCount: number
  ): Promise<{
    openingStock: number | null;
    currentStock: number;
    openingStockEditable: boolean;
    openingStockReason: string | null;
    openingStockWarehouseId: string | null;
  }> {
    const warehouseStock = Number(
      stockBalances.reduce((sum, b) => sum + Number(b.quantity), 0).toFixed(4)
    );

    const movements: Array<{
      warehouseId: string;
      quantity: any;
      referenceType: string | null;
    }> = db.stockMovement?.findMany
      ? await db.stockMovement.findMany({
          where: { productId },
          select: {
            warehouseId: true,
            quantity: true,
            referenceType: true
          },
          orderBy: { createdAt: "asc" }
        })
      : [];

    const openingMovements = movements.filter(
      m => m.referenceType === "OPENING_STOCK" || m.referenceType === "OPENING_STOCK_CORRECTION"
    );

    if (activeVariantsCount > 0) {
      const openingSum =
        openingMovements.length > 0
          ? Number(openingMovements.reduce((sum, m) => sum + Number(m.quantity), 0).toFixed(4))
          : null;
      return {
        openingStock: openingSum,
        currentStock: warehouseStock,
        openingStockEditable: false,
        openingStockReason: "Opening stock cannot be edited directly for products with active variants.",
        openingStockWarehouseId: null
      };
    }

    if (openingMovements.length > 0) {
      const effectiveOpening = Number(
        openingMovements.reduce((sum, m) => sum + Number(m.quantity), 0).toFixed(4)
      );
      const distinctWarehouses = Array.from(new Set(openingMovements.map(m => m.warehouseId)));
      if (distinctWarehouses.length > 1) {
        return {
          openingStock: effectiveOpening,
          currentStock: warehouseStock,
          openingStockEditable: false,
          openingStockReason:
            "Opening stock spans multiple warehouses and must be adjusted per warehouse via Stock Adjustment.",
          openingStockWarehouseId: null
        };
      }

      return {
        openingStock: effectiveOpening,
        currentStock: warehouseStock,
        openingStockEditable: true,
        openingStockReason: null,
        openingStockWarehouseId: distinctWarehouses[0]
      };
    }

    // No explicit OPENING_STOCK / OPENING_STOCK_CORRECTION movements exist.
    // If all current warehouse stock is fully accounted for by recorded movements (including 0 stock with 0 movements),
    // the original opening stock is unambiguously 0.
    const sumAllMovements = Number(
      movements.reduce((sum, m) => sum + Number(m.quantity), 0).toFixed(4)
    );
    if (Math.abs(warehouseStock - sumAllMovements) < 0.0001) {
      const primaryWarehouse = db.warehouse?.findFirst
        ? await db.warehouse.findFirst({
            where: { companyId },
            orderBy: { createdAt: "asc" },
            select: { id: true }
          })
        : null;

      if (!primaryWarehouse) {
        return {
          openingStock: 0,
          currentStock: warehouseStock,
          openingStockEditable: false,
          openingStockReason: "No warehouse is configured for this company.",
          openingStockWarehouseId: null
        };
      }

      return {
        openingStock: 0,
        currentStock: warehouseStock,
        openingStockEditable: true,
        openingStockReason: null,
        openingStockWarehouseId: primaryWarehouse.id
      };
    }

    // Legacy product with untracked starting stock: do not invent a value or treat current stock as opening stock.
    return {
      openingStock: null,
      currentStock: warehouseStock,
      openingStockEditable: false,
      openingStockReason:
        "Original opening stock history is unavailable for this legacy product. Use Stock Adjustment to modify current stock.",
      openingStockWarehouseId: null
    };
  }

  async getById(companyId: string, id: string, viewerRole?: string) {
    const isCashierViewer = String(viewerRole || "").toUpperCase() === "CASHIER";
    const product = await prisma.product.findFirst({
      where: { id, companyId, isActive: true },
      include: {
        category: true,
        unit: true,
        brand: true,
        variants: { where: { isActive: true } },
        stockBalances: true
      }
    });

    if (!product) return null;

    const openingState = await this.resolveOpeningStockState(
      prisma,
      companyId,
      product.id,
      product.stockBalances,
      product.variants.length
    );

    const variantStock = product.variants.reduce((sum, v) => sum + Number(v.stockQty), 0);
    const totalCurrentStock = product.variants.length > 0 ? variantStock : openingState.currentStock;

    let parsedImages: string[] = [];
    if (product.images) {
      try {
        parsedImages = JSON.parse(product.images);
      } catch {
        parsedImages = [product.images];
      }
    } else if (product.image) {
      parsedImages = [product.image];
    }

    const baseMeta = computeCashierDiscountMeta(product.sellingPrice, product.costPrice);
    const { costPrice: _rawCostPrice, ...productWithoutCost } = product as any;

    return {
      ...(isCashierViewer ? productWithoutCost : product),
      ...(isCashierViewer ? {} : { costPrice: Number(product.costPrice) }),
      sellingPrice: Number(product.sellingPrice),
      maxDiscountPerPiece: baseMeta.maxDiscountPerPiece,
      hasValidCostPrice: baseMeta.hasValidCostPrice,
      taxRate: Number(product.taxRate),
      openingStock: openingState.openingStock,
      openingStockEditable: openingState.openingStockEditable,
      openingStockReason: openingState.openingStockReason,
      currentStock: totalCurrentStock,
      images: parsedImages,
      variants: product.variants.map(v => {
        const vSelling = Number(product.sellingPrice) + Number(v.priceDiff);
        const vCost = v.costPrice !== null && v.costPrice !== undefined ? Number(v.costPrice) : Number(product.costPrice);
        const vMeta = computeCashierDiscountMeta(vSelling, vCost);
        const { costPrice: _vRawCost, ...variantWithoutCost } = v as any;
        return {
          ...(isCashierViewer ? variantWithoutCost : v),
          ...(isCashierViewer ? {} : { costPrice: vCost }),
          priceDiff: Number(v.priceDiff),
          maxDiscountPerPiece: vMeta.maxDiscountPerPiece,
          hasValidCostPrice: vMeta.hasValidCostPrice,
          stockQty: Number(v.stockQty)
        };
      })
    };
  }

  async create(companyId: string, input: ProductCreateInput, userId?: string) {
    // Global minimum selling price protection (applies to ALL roles including Admin & Super Admin)
    assertProductSellingPriceNotBelowCost(input.sellingPrice, input.costPrice, input.name);
    if (input.variants && input.variants.length > 0) {
      for (const variant of input.variants) {
        const variantSelling = Number(input.sellingPrice) + Number(variant.priceDiff || 0);
        const variantCost = variant.costPrice !== undefined ? variant.costPrice : input.costPrice;
        assertProductSellingPriceNotBelowCost(
          variantSelling,
          variantCost,
          `${input.name} (${variant.color || ""} / ${variant.size || ""})`
        );
      }
    }

    return await prisma.$transaction(async tx => {
      const imagesJson = input.images ? JSON.stringify(input.images) : input.image ? JSON.stringify([input.image]) : null;

      const product = await tx.product.create({
        data: {
          companyId,
          name: input.name,
          sku: input.sku,
          articleCode: input.articleCode,
          season: input.season,
          fabric: input.fabric,
          gender: input.gender,
          barcode: input.barcode,
          categoryId: input.categoryId,
          brandId: input.brandId,
          unitId: input.unitId,
          costPrice: input.costPrice,
          sellingPrice: input.sellingPrice,
          taxRate: input.taxRate,
          taxType: input.taxType,
          alertQuantity: input.alertQuantity,
          description: input.description,
          image: input.image,
          images: imagesJson
        }
      });

      // If clothing size/color variants are provided, create them
      let openingTotalQty = 0;
      if (input.variants && input.variants.length > 0) {
        for (const variant of input.variants) {
          const vStock = Math.max(0, Number(variant.stockQty || 0));
          openingTotalQty += vStock;
          await tx.productVariant.create({
            data: {
              productId: product.id,
              size: variant.size,
              color: variant.color,
              sku: variant.sku,
              barcode: variant.barcode || variant.sku,
              costPrice: variant.costPrice !== undefined ? variant.costPrice : input.costPrice,
              priceDiff: variant.priceDiff || 0,
              stockQty: vStock,
              image: variant.image || input.image
            }
          });
        }
      } else if ((input as any).openingStock !== undefined || (input as any).stockQuantity !== undefined) {
        openingTotalQty = Math.max(0, Number((input as any).openingStock ?? (input as any).stockQuantity ?? 0));
      }

      // Persist authoritative warehouse StockBalance (and opening movement) for the company's primary warehouse
      const primaryWarehouse = await tx.warehouse.findFirst({
        where: { companyId },
        orderBy: { createdAt: "asc" }
      });

      if (primaryWarehouse) {
        await tx.stockBalance.upsert({
          where: {
            productId_warehouseId: {
              productId: product.id,
              warehouseId: primaryWarehouse.id
            }
          },
          create: {
            productId: product.id,
            warehouseId: primaryWarehouse.id,
            quantity: openingTotalQty
          },
          update: {
            quantity: openingTotalQty
          }
        });

        if (openingTotalQty > 0) {
          await tx.stockMovement.create({
            data: {
              productId: product.id,
              warehouseId: primaryWarehouse.id,
              type: "ADJUSTMENT_ADD",
              quantity: openingTotalQty,
              referenceType: "OPENING_STOCK",
              referenceId: product.id,
              notes: "Opening stock recorded on product creation"
            }
          });
        }
      }

      if (userId && (tx as any).auditLog?.create) {
        await (tx as any).auditLog.create({
          data: {
            userId,
            action: "PRODUCT_CREATE",
            entityType: "PRODUCT",
            entityId: product.id,
            newValues: JSON.stringify({ sku: product.sku, name: product.name })
          }
        });
      }

      return product;
    });
  }

  async update(companyId: string, id: string, input: Partial<ProductCreateInput>, userId?: string) {
    return await prisma.$transaction(async tx => {
      // Acquire InnoDB row-level write lock BEFORE any non-locking SELECT when modifying openingStock.
      // In MySQL REPEATABLE READ, acquiring FOR UPDATE first ensures concurrent opening stock edits
      // block until the prior transaction commits and then read a fresh committed snapshot (preventing
      // stale reads, lost updates, and duplicate OPENING_STOCK_CORRECTION movements).
      if (input.openingStock !== undefined && typeof (tx as any).$queryRaw === "function") {
        await (tx as any)
          .$queryRaw`SELECT id FROM products WHERE id = ${id} AND company_id = ${companyId} FOR UPDATE`;
      }

      const existing = await tx.product.findFirst({
        where: { id, companyId }
      });
      if (!existing) {
        throw new NotFoundError("Product not found");
      }

      // Global minimum selling price protection (applies to ALL roles including Admin & Super Admin)
      if (input.sellingPrice !== undefined || input.costPrice !== undefined) {
        const nextSelling =
          input.sellingPrice !== undefined ? input.sellingPrice : Number(existing.sellingPrice);
        const nextCost =
          input.costPrice !== undefined ? input.costPrice : Number(existing.costPrice);
        assertProductSellingPriceNotBelowCost(nextSelling, nextCost, input.name ?? existing.name);
      }

      const updateData: any = {};
      if (input.name !== undefined) updateData.name = input.name;
      if (input.sku !== undefined) updateData.sku = input.sku;
      if (input.articleCode !== undefined) updateData.articleCode = input.articleCode;
      if (input.season !== undefined) updateData.season = input.season;
      if (input.fabric !== undefined) updateData.fabric = input.fabric;
      if (input.gender !== undefined) updateData.gender = input.gender;
      if (input.barcode !== undefined) updateData.barcode = input.barcode;
      if (input.categoryId !== undefined) updateData.categoryId = input.categoryId;
      if (input.brandId !== undefined) updateData.brandId = input.brandId;
      if (input.unitId !== undefined) updateData.unitId = input.unitId;
      if (input.costPrice !== undefined) updateData.costPrice = input.costPrice;
      if (input.sellingPrice !== undefined) updateData.sellingPrice = input.sellingPrice;
      if (input.taxRate !== undefined) updateData.taxRate = input.taxRate;
      if (input.taxType !== undefined) updateData.taxType = input.taxType;
      if (input.alertQuantity !== undefined) updateData.alertQuantity = input.alertQuantity;
      if (input.description !== undefined) updateData.description = input.description;
      if (input.image !== undefined) updateData.image = input.image;
      if (input.images !== undefined) updateData.images = JSON.stringify(input.images);

      const updated = await tx.product.update({
        where: { id },
        data: updateData
      });

      // Handle Opening Stock update safely via difference-based stock movement (never overwrites current stock)
      if (input.openingStock !== undefined) {
        const parsedOpening =
          typeof input.openingStock === "number" ? input.openingStock : Number(input.openingStock);
        if (
          input.openingStock === null ||
          (typeof input.openingStock === "string" && String(input.openingStock).trim() === "") ||
          !Number.isFinite(parsedOpening) ||
          !Number.isInteger(parsedOpening) ||
          parsedOpening < 0
        ) {
          throw new BadRequestError("Opening stock must be a non-negative whole number.");
        }

        const [stockBalances, activeVariantsCount] = await Promise.all([
          tx.stockBalance.findMany({
            where: { productId: id },
            select: { warehouseId: true, quantity: true }
          }),
          tx.productVariant.count({
            where: { productId: id, isActive: true }
          })
        ]);

        const openingState = await this.resolveOpeningStockState(
          tx,
          companyId,
          id,
          stockBalances,
          activeVariantsCount
        );

        if (!openingState.openingStockEditable || openingState.openingStock === null || !openingState.openingStockWarehouseId) {
          throw new BadRequestError(
            openingState.openingStockReason ||
              "Opening stock cannot be updated for this product."
          );
        }

        const diff = parsedOpening - openingState.openingStock;
        if (diff !== 0) {
          const targetWarehouseId = openingState.openingStockWarehouseId;
          // Lock the target stock_balances row (current read) to serialize with concurrent POS sales
          // or stock adjustments on the same product + warehouse and prevent negative-inventory races.
          let currentWarehouseQty: number;
          if (typeof (tx as any).$queryRaw === "function") {
            const lockedRows: Array<{ quantity: any }> = await (tx as any)
              .$queryRaw`SELECT quantity FROM stock_balances WHERE product_id = ${id} AND warehouse_id = ${targetWarehouseId} FOR UPDATE`;
            currentWarehouseQty =
              Array.isArray(lockedRows) && lockedRows.length > 0
                ? Number(lockedRows[0].quantity)
                : 0;
          } else {
            const warehouseBalance = stockBalances.find(b => b.warehouseId === targetWarehouseId);
            currentWarehouseQty = warehouseBalance ? Number(warehouseBalance.quantity) : 0;
          }
          const resultingWarehouseQty = currentWarehouseQty + diff;

          if (resultingWarehouseQty < 0) {
            throw new BadRequestError(
              `Cannot reduce opening stock by ${Math.abs(diff)}: current stock is ${currentWarehouseQty}, which would result in negative inventory (${resultingWarehouseQty}).`
            );
          }

          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: id,
                warehouseId: targetWarehouseId
              }
            },
            create: {
              productId: id,
              warehouseId: targetWarehouseId,
              quantity: resultingWarehouseQty
            },
            update: {
              quantity:
                diff > 0
                  ? { increment: diff }
                  : { decrement: Math.abs(diff) }
            }
          });

          await tx.stockMovement.create({
            data: {
              productId: id,
              warehouseId: targetWarehouseId,
              type: diff > 0 ? "ADJUSTMENT_ADD" : "ADJUSTMENT_SUB",
              quantity: diff,
              referenceType: "OPENING_STOCK_CORRECTION",
              referenceId: id,
              notes: `Opening stock updated from ${openingState.openingStock} to ${parsedOpening} (${diff > 0 ? `+${diff}` : diff})`
            }
          });

          if (userId && (tx as any).auditLog?.create) {
            await (tx as any).auditLog.create({
              data: {
                userId,
                action: "PRODUCT_OPENING_STOCK_UPDATE",
                entityType: "PRODUCT",
                entityId: id,
                oldValues: JSON.stringify({
                  openingStock: openingState.openingStock,
                  warehouseStock: currentWarehouseQty
                }),
                newValues: JSON.stringify({
                  openingStock: parsedOpening,
                  difference: diff,
                  warehouseStock: resultingWarehouseQty,
                  warehouseId: targetWarehouseId
                })
              }
            });
          }
        }
      }

      // Upsert variants if provided
      if (input.variants && input.variants.length > 0) {
        for (const variant of input.variants) {
          if (variant.id) {
            await tx.productVariant.update({
              where: { id: variant.id },
              data: {
                size: variant.size,
                color: variant.color,
                sku: variant.sku,
                barcode: variant.barcode || variant.sku,
                costPrice: variant.costPrice,
                priceDiff: variant.priceDiff || 0,
                stockQty: variant.stockQty,
                image: variant.image
              }
            });
          } else {
            await tx.productVariant.create({
              data: {
                productId: id,
                size: variant.size,
                color: variant.color,
                sku: variant.sku,
                barcode: variant.barcode || variant.sku,
                costPrice: variant.costPrice !== undefined ? variant.costPrice : updated.costPrice,
                priceDiff: variant.priceDiff || 0,
                stockQty: variant.stockQty || 0,
                image: variant.image || updated.image
              }
            });
          }
        }

        // Keep primary warehouse StockBalance aligned with total active variant stock
        const primaryWarehouse = await tx.warehouse.findFirst({
          where: { companyId },
          orderBy: { createdAt: "asc" }
        });
        if (primaryWarehouse) {
          const allActiveVariants = await tx.productVariant.findMany({
            where: { productId: id, isActive: true },
            select: { stockQty: true }
          });
          const syncedQty = allActiveVariants.reduce((sum, v) => sum + Number(v.stockQty), 0);
          await tx.stockBalance.upsert({
            where: {
              productId_warehouseId: {
                productId: id,
                warehouseId: primaryWarehouse.id
              }
            },
            create: {
              productId: id,
              warehouseId: primaryWarehouse.id,
              quantity: syncedQty
            },
            update: {
              quantity: syncedQty
            }
          });
        }
      }

      return updated;
    });
  }

  async delete(companyId: string, id: string) {
    return await prisma.$transaction(async tx => {
      const existing = await tx.product.findFirst({
        where: { id, companyId },
        select: { id: true, name: true, isActive: true }
      });
      if (!existing) {
        throw new NotFoundError("Product not found for your company.");
      }

      // Check all dependent transaction tables to prevent breaking historical records
      const [
        saleItems,
        salesReturnItems,
        purchaseItems,
        purchaseReturnItems,
        stockMovements,
        stockAdjustmentItems,
        stockTransferItems
      ] = await Promise.all([
        tx.saleItem.count({ where: { productId: id } }),
        tx.salesReturnItem.count({ where: { productId: id } }),
        tx.purchaseItem.count({ where: { productId: id } }),
        tx.purchaseReturnItem.count({ where: { productId: id } }),
        tx.stockMovement.count({ where: { productId: id } }),
        tx.stockAdjustmentItem.count({ where: { productId: id } }),
        tx.stockTransferItem.count({ where: { productId: id } })
      ]);

      const totalReferences =
        saleItems +
        salesReturnItems +
        purchaseItems +
        purchaseReturnItems +
        stockMovements +
        stockAdjustmentItems +
        stockTransferItems;

      if (totalReferences > 0) {
        await tx.productVariant.updateMany({
          where: { productId: id },
          data: { isActive: false }
        });
        await tx.product.update({
          where: { id },
          data: { isActive: false }
        });
        return {
          action: "ARCHIVED" as const,
          id: existing.id,
          name: existing.name,
          message: `"${existing.name}" has existing transaction history and was safely archived.`
        };
      }

      // Safe permanent deletion only when product has zero dependent transaction history
      await tx.stockBalance.deleteMany({ where: { productId: id } });
      await tx.productVariant.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });

      return {
        action: "DELETED" as const,
        id: existing.id,
        name: existing.name,
        message: `"${existing.name}" was permanently deleted.`
      };
    });
  }

  async getBarcodeLabels(companyId: string, productIds?: string[]) {
    const where: any = { companyId, isActive: true };
    if (productIds && productIds.length > 0) {
      where.id = { in: productIds };
    }

    const products = await prisma.product.findMany({
      where,
      include: {
        category: true,
        brand: true,
        variants: { where: { isActive: true } }
      }
    });

    const labels: Array<{
      productId: string;
      productName: string;
      articleCode: string;
      brand: string;
      size: string;
      color: string;
      sku: string;
      barcode: string;
      price: number;
      currency: string;
    }> = [];

    for (const p of products) {
      const brandName = p.brand?.name || "";
      const baseArticle = p.articleCode || p.sku;

      if (p.variants && p.variants.length > 0) {
        for (const v of p.variants) {
          labels.push({
            productId: p.id,
            productName: p.name,
            articleCode: baseArticle,
            brand: brandName,
            size: v.size,
            color: v.color,
            sku: v.sku,
            barcode: v.barcode || v.sku,
            price: Number(p.sellingPrice) + Number(v.priceDiff),
            currency: "PKR"
          });
        }
      } else {
        labels.push({
          productId: p.id,
          productName: p.name,
          articleCode: baseArticle,
          brand: brandName,
          size: "Standard",
          color: "Standard",
          sku: p.sku,
          barcode: p.barcode || p.sku,
          price: Number(p.sellingPrice),
          currency: "PKR"
        });
      }
    }

    return labels;
  }

  async exportProducts(
    companyId: string,
    filters: { search?: string; categoryId?: string; brandId?: string } = {}
  ) {
    const where: any = { companyId, isActive: true };
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { name: { contains: q } },
        { sku: { contains: q } },
        { barcode: { contains: q } },
        { articleCode: { contains: q } },
        { variants: { some: { OR: [{ sku: { contains: q } }, { barcode: { contains: q } }] } } }
      ];
    }
    if (filters.categoryId && filters.categoryId !== "ALL" && filters.categoryId !== "all") {
      where.categoryId = filters.categoryId;
    }
    if (filters.brandId && filters.brandId !== "ALL" && filters.brandId !== "all") {
      where.brandId = filters.brandId;
    }

    const products = await prisma.product.findMany({
      where,
      include: {
        category: true,
        brand: true,
        unit: true,
        variants: { where: { isActive: true } },
        stockBalances: true
      },
      orderBy: { createdAt: "desc" }
    });

    return products.map(p => {
      const warehouseStock = p.stockBalances.reduce((acc, b) => acc + Number(b.quantity), 0);
      const variantStock = p.variants.reduce((acc, v) => acc + Number(v.stockQty), 0);
      const totalStock = p.variants.length > 0 ? variantStock : warehouseStock;
      const status = !p.isActive
        ? "Inactive"
        : totalStock <= 0
          ? "Out of Stock"
          : totalStock <= p.alertQuantity
            ? "Low Stock"
            : "Active";

      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        articleCode: p.articleCode || "",
        barcode: p.barcode || "",
        category: p.category?.name || "",
        brand: p.brand?.name || "",
        season: p.season || "",
        fabric: p.fabric || "",
        gender: p.gender || "",
        unit: p.unit?.shortName || "Pc",
        costPrice: Number(p.costPrice),
        sellingPrice: Number(p.sellingPrice),
        taxRate: Number(p.taxRate),
        taxType: p.taxType,
        alertQuantity: p.alertQuantity,
        variantsCount: p.variants.length,
        totalStock,
        status
      };
    });
  }

  async importProducts(companyId: string, items: any[], userId?: string) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestError("At least one product row is required for import.");
    }
    if (items.length > 500) {
      throw new BadRequestError("Maximum 500 products can be imported in a single batch.");
    }

    const primaryWarehouse = await prisma.warehouse.findFirst({
      where: { companyId },
      orderBy: { createdAt: "asc" }
    });

    let imported = 0;
    let skipped = 0;
    const errors: Array<{ row: number; sku?: string; message: string }> = [];
    const seenSkus = new Set<string>();

    for (let idx = 0; idx < items.length; idx++) {
      const rowNum = idx + 1;
      const item = items[idx] || {};
      const name = String(item.name || "").trim();
      const sku = String(item.sku || "").trim();
      const sellingPrice = Number(item.sellingPrice);
      const costPrice = item.costPrice !== undefined && item.costPrice !== "" ? Number(item.costPrice) : 0;
      const openingStock = item.stockQty !== undefined && item.stockQty !== "" ? Number(item.stockQty) : 0;
      const taxRate = item.taxRate !== undefined && item.taxRate !== "" ? Number(item.taxRate) : 0;
      const alertQuantity = item.alertQuantity !== undefined && item.alertQuantity !== "" ? Number(item.alertQuantity) : 10;

      if (name.length < 2) {
        errors.push({ row: rowNum, sku, message: "Product name must be at least 2 characters." });
        continue;
      }
      if (sku.length < 2) {
        errors.push({ row: rowNum, sku, message: "SKU is required (minimum 2 characters)." });
        continue;
      }
      if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
        errors.push({ row: rowNum, sku, message: "Selling price must be a valid non-negative number." });
        continue;
      }
      if (!Number.isFinite(costPrice) || costPrice < 0) {
        errors.push({ row: rowNum, sku, message: "Cost price must be a valid non-negative number." });
        continue;
      }
      if (!Number.isFinite(openingStock) || openingStock < 0) {
        errors.push({ row: rowNum, sku, message: "Opening stock must be a valid non-negative number." });
        continue;
      }

      const skuKey = sku.toLowerCase();
      if (seenSkus.has(skuKey)) {
        skipped++;
        continue;
      }
      seenSkus.add(skuKey);

      const existingSku = await prisma.product.findFirst({ where: { sku } });
      if (existingSku) {
        skipped++;
        continue;
      }

      try {
        await prisma.$transaction(async tx => {
          const categoryName = String(item.category || "").trim() || "General";
          let category = await tx.category.findFirst({ where: { name: categoryName } });
          if (!category) {
            const suffix = `${Date.now().toString().slice(-4)}${idx}`;
            category = await tx.category.create({
              data: {
                name: categoryName,
                code: `${categoryName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "CAT"}-${suffix}`,
                slug: `${categoryName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${suffix}`
              }
            });
          }

          let brandId: string | null = null;
          const brandName = String(item.brand || "").trim();
          if (brandName) {
            let brand = await tx.brand.findFirst({ where: { name: brandName } });
            if (!brand) {
              brand = await tx.brand.create({ data: { name: brandName } });
            }
            brandId = brand.id;
          }

          const unitName = String(item.unit || "").trim() || "Pc";
          let unit = await tx.unit.findFirst({
            where: { OR: [{ shortName: unitName }, { name: unitName }] }
          });
          if (!unit) {
            unit = await tx.unit.create({
              data: { name: unitName, shortName: unitName.slice(0, 10) }
            });
          }

          const barcodeVal = String(item.barcode || "").trim() || null;
          const product = await tx.product.create({
            data: {
              companyId,
              name,
              sku,
              articleCode: String(item.articleCode || "").trim() || null,
              season: String(item.season || "").trim() || null,
              fabric: String(item.fabric || "").trim() || null,
              gender: String(item.gender || "").trim() || null,
              barcode: barcodeVal,
              categoryId: category.id,
              brandId,
              unitId: unit.id,
              costPrice,
              sellingPrice,
              taxRate: Number.isFinite(taxRate) ? taxRate : 0,
              alertQuantity: Number.isFinite(alertQuantity) ? Math.max(0, Math.floor(alertQuantity)) : 10
            }
          });

          const size = String(item.size || "").trim();
          const color = String(item.color || "").trim();
          if (size || color) {
            const varSize = size || "Standard";
            const varColor = color || "Standard";
            const varSku = `${sku}-${varSize}-${varColor.slice(0, 3).toUpperCase()}`;
            await tx.productVariant.create({
              data: {
                productId: product.id,
                size: varSize,
                color: varColor,
                sku: varSku,
                barcode: varSku,
                costPrice,
                priceDiff: 0,
                stockQty: openingStock
              }
            });
          }

          if (primaryWarehouse) {
            await tx.stockBalance.upsert({
              where: {
                productId_warehouseId: { productId: product.id, warehouseId: primaryWarehouse.id }
              },
              create: {
                productId: product.id,
                warehouseId: primaryWarehouse.id,
                quantity: openingStock
              },
              update: {
                quantity: openingStock
              }
            });

            if (openingStock > 0) {
              await tx.stockMovement.create({
                data: {
                  productId: product.id,
                  warehouseId: primaryWarehouse.id,
                  type: "ADJUSTMENT_ADD",
                  quantity: openingStock,
                  referenceType: "OPENING_STOCK",
                  referenceId: product.id,
                  notes: "Opening stock recorded via product import"
                }
              });
            }
          }

          if (userId && (tx as any).auditLog?.create) {
            await (tx as any).auditLog.create({
              data: {
                userId,
                action: "PRODUCT_CREATE",
                entityType: "PRODUCT",
                entityId: product.id,
                newValues: JSON.stringify({ sku: product.sku, name: product.name, source: "IMPORT" })
              }
            });
          }
        });
        imported++;
      } catch (err: any) {
        errors.push({ row: rowNum, sku, message: err?.message || "Failed to import row." });
      }
    }

    return { imported, skipped, errors };
  }
}

export const productService = new ProductService();
