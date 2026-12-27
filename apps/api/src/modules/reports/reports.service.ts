import { prisma } from "@dreamspos/database";
import { AppError } from "../../utils/errors";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseReportDateBound(val: string, boundary: "start" | "end"): Date {
  const trimmed = String(val).trim();
  if (DATE_ONLY_RE.test(trimmed)) {
    const suffix = boundary === "start" ? "T00:00:00.000+05:00" : "T23:59:59.999+05:00";
    return new Date(`${trimmed}${suffix}`);
  }
  return new Date(trimmed);
}

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export class ReportsService {
  /**
   * 1. Sales Report with Date Range (Asia/Karachi), Store, Product & Cashier Filters
   */
  async getSalesReport(companyId: string, options: {
    startDate?: string;
    endDate?: string;
    storeId?: string;
    productId?: string;
    cashierId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    let startBound: Date | undefined;
    let endBound: Date | undefined;
    if (options.startDate) {
      startBound = parseReportDateBound(options.startDate, "start");
      if (Number.isNaN(startBound.getTime())) {
        throw new AppError(400, "Invalid start date.");
      }
    }
    if (options.endDate) {
      endBound = parseReportDateBound(options.endDate, "end");
      if (Number.isNaN(endBound.getTime())) {
        throw new AppError(400, "Invalid end date.");
      }
    }
    if (startBound && endBound && startBound.getTime() > endBound.getTime()) {
      throw new AppError(400, "Start date cannot be after end date.");
    }

    const storeId = options.storeId ? String(options.storeId).trim() : undefined;
    const productId = options.productId ? String(options.productId).trim() : undefined;
    const cashierId = options.cashierId ? String(options.cashierId).trim() : undefined;

    const where: any = { companyId, status: "COMPLETED" };
    if (startBound || endBound) {
      where.saleDate = {};
      if (startBound) where.saleDate.gte = startBound;
      if (endBound) where.saleDate.lte = endBound;
    }
    if (storeId) where.storeId = storeId;
    if (cashierId) where.cashierId = cashierId;
    if (productId) {
      where.items = { some: { productId } };
    }

    const [matchingSales, storesList, productsList] = await Promise.all([
      prisma.sale.findMany({
        where,
        include: {
          customer: true,
          cashier: true,
          store: true,
          payments: true,
          items: {
            include: {
              product: {
                include: {
                  category: true,
                  brand: true,
                  variants: true,
                  stockBalances: true,
                },
              },
              variant: true,
            },
          },
        },
        orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
      }),
      prisma.store.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true, isActive: true },
        orderBy: { name: "asc" },
      }),
      prisma.product.findMany({
        where: { companyId },
        select: { id: true, name: true, sku: true, articleCode: true, isActive: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const total = matchingSales.length;
    const pagedSales = matchingSales.slice(skip, skip + limit);

    let totalSales = 0;
    let totalPaid = 0;
    let totalUnpaid = 0;
    let totalDiscount = 0;
    let totalTax = 0;

    const productMap = new Map<string, {
      id: string;
      productName: string;
      sku: string;
      articleCode: string | null;
      category: string;
      brand: string;
      image: string | null;
      isActive: boolean;
      soldQty: number;
      soldAmount: number;
      instockQty: number;
    }>();

    for (const s of matchingSales) {
      const saleTotal = Number(s.totalAmount || 0);
      const salePaid = Number(s.paidAmount || 0);
      const saleDue = Number(s.dueAmount || 0);
      const saleDiscount = Number(s.discountAmount || 0);
      const saleTax = Number(s.taxAmount || 0);

      let matchedLineTotal = 0;
      for (const item of s.items) {
        if (productId && item.productId !== productId) continue;
        const p = item.product;
        const qty = Number(item.quantity || 0);
        const lineAmt = Number(item.totalPrice || 0);
        matchedLineTotal += lineAmt;

        if (p) {
          if (!productMap.has(p.id)) {
            const vStock = (p.variants || []).reduce((sum, v) => sum + Number(v.stockQty || 0), 0);
            const wStock = (p.stockBalances || []).reduce((sum, b) => sum + Number(b.quantity || 0), 0);
            productMap.set(p.id, {
              id: p.id,
              productName: p.name,
              sku: p.sku,
              articleCode: p.articleCode || null,
              category: p.category?.name || "—",
              brand: p.brand?.name || "—",
              image: p.image || null,
              isActive: p.isActive !== false,
              soldQty: 0,
              soldAmount: 0,
              instockQty: (p.variants || []).length > 0 ? vStock : wStock,
            });
          }
          const entry = productMap.get(p.id)!;
          entry.soldQty += qty;
          entry.soldAmount = roundMoney(entry.soldAmount + lineAmt);
        }
      }

      if (productId) {
        const ratio = saleTotal > 0 ? matchedLineTotal / saleTotal : 0;
        totalSales = roundMoney(totalSales + matchedLineTotal);
        totalPaid = roundMoney(totalPaid + salePaid * ratio);
        totalUnpaid = roundMoney(totalUnpaid + saleDue * ratio);
        totalDiscount = roundMoney(totalDiscount + saleDiscount * ratio);
        totalTax = roundMoney(totalTax + saleTax * ratio);
      } else {
        totalSales = roundMoney(totalSales + saleTotal);
        totalPaid = roundMoney(totalPaid + salePaid);
        totalUnpaid = roundMoney(totalUnpaid + saleDue);
        totalDiscount = roundMoney(totalDiscount + saleDiscount);
        totalTax = roundMoney(totalTax + saleTax);
      }
    }

    const productRows = Array.from(productMap.values()).sort(
      (a, b) => b.soldAmount - a.soldAmount || a.productName.localeCompare(b.productName)
    );

    return {
      summary: {
        totalSales,
        totalPaid,
        totalUnpaid,
        overdue: 0, // Sale model has no dueDate column; unpaid balances are tracked in totalUnpaid
        totalDiscount,
        totalTax,
        ordersCount: total,
      },
      productRows,
      filterOptions: {
        stores: storesList,
        products: productsList,
      },
      items: pagedSales.map(s => ({
        id: s.id,
        invoiceNumber: s.invoiceNumber,
        storeName: s.store?.name || "—",
        channel: s.channel,
        paymentStatus: s.paymentStatus,
        customerName: s.customer?.name || "Walk-in Customer",
        cashierName: s.cashier?.name || "—",
        paymentMethods: s.payments.map(p => p.method).join(", "),
        subtotal: Number(s.subtotal),
        discountAmount: Number(s.discountAmount),
        taxAmount: Number(s.taxAmount),
        totalAmount: Number(s.totalAmount),
        paidAmount: Number(s.paidAmount),
        dueAmount: Number(s.dueAmount),
        itemsCount: s.items.length,
        saleDate: (s.saleDate || s.createdAt).toISOString(),
        createdAt: s.createdAt.toISOString(),
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * 2. Returns and Exchanges Report
   */
  async getReturnsReport(companyId: string, options: {
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    const where: any = { companyId, status: "COMPLETED" };
    if (options.startDate || options.endDate) {
      where.createdAt = {};
      if (options.startDate) where.createdAt.gte = new Date(options.startDate);
      if (options.endDate) where.createdAt.lte = new Date(options.endDate);
    }

    const [returns, total, aggregate] = await Promise.all([
      prisma.salesReturn.findMany({
        where,
        skip,
        take: limit,
        include: {
          sale: { include: { customer: true } },
          items: { include: { product: true } }
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.salesReturn.count({ where }),
      prisma.salesReturn.aggregate({
        where,
        _sum: { refundAmount: true }
      })
    ]);

    return {
      summary: {
        totalRefundAmount: Number(aggregate._sum.refundAmount || 0),
        returnsCount: total
      },
      items: returns.map(r => ({
        id: r.id,
        returnNumber: r.returnNumber,
        invoiceNumber: r.sale.invoiceNumber,
        customerName: r.sale.customer?.name || "Walk-in Customer",
        refundAmount: Number(r.refundAmount),
        refundMethod: r.refundMethod,
        reason: r.reason,
        itemsCount: r.items.length,
        createdAt: r.createdAt.toISOString()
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
   * 3a. Inventory Report (Current Stock from StockBalance with Category, Product, Unit & Asia/Karachi Date Filters)
   */
  async getInventoryReport(companyId: string, options: {
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    productId?: string;
    unitId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(200, Math.max(1, options.limit || 50));

    let startBound: Date | undefined;
    let endBound: Date | undefined;
    if (options.startDate) {
      startBound = parseReportDateBound(options.startDate, "start");
      if (Number.isNaN(startBound.getTime())) {
        throw new AppError(400, "Invalid start date.");
      }
    }
    if (options.endDate) {
      endBound = parseReportDateBound(options.endDate, "end");
      if (Number.isNaN(endBound.getTime())) {
        throw new AppError(400, "Invalid end date.");
      }
    }
    if (startBound && endBound && startBound.getTime() > endBound.getTime()) {
      throw new AppError(400, "Start date cannot be after end date.");
    }

    const categoryId = options.categoryId ? String(options.categoryId).trim() : undefined;
    const productId = options.productId ? String(options.productId).trim() : undefined;
    const unitId = options.unitId ? String(options.unitId).trim() : undefined;

    const allCompanyProducts = await prisma.product.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        sku: true,
        articleCode: true,
        isActive: true,
        categoryId: true,
        unitId: true,
        category: { select: { id: true, name: true } },
        unit: { select: { id: true, name: true, shortName: true } },
      },
      orderBy: { name: "asc" },
    });

    const categoryMap = new Map<string, { id: string; name: string }>();
    const unitMap = new Map<string, { id: string; name: string; shortName: string }>();
    for (const p of allCompanyProducts) {
      if (p.category && !categoryMap.has(p.category.id)) {
        categoryMap.set(p.category.id, { id: p.category.id, name: p.category.name });
      }
      if (p.unit && !unitMap.has(p.unit.id)) {
        unitMap.set(p.unit.id, {
          id: p.unit.id,
          name: p.unit.name,
          shortName: p.unit.shortName,
        });
      }
    }

    const where: any = { companyId };
    if (categoryId) where.categoryId = categoryId;
    if (productId) where.id = productId;
    if (unitId) where.unitId = unitId;

    if (startBound || endBound) {
      const dateRangeCond: any = {};
      if (startBound) dateRangeCond.gte = startBound;
      if (endBound) dateRangeCond.lte = endBound;

      if (startBound && endBound) {
        where.AND = [
          { createdAt: { lte: endBound } },
          {
            OR: [
              { createdAt: dateRangeCond },
              { stockMovements: { some: { createdAt: dateRangeCond } } },
              { saleItems: { some: { sale: { createdAt: dateRangeCond } } } },
              { purchaseItems: { some: { purchase: { createdAt: dateRangeCond } } } },
            ],
          },
        ];
      } else if (endBound) {
        where.createdAt = { lte: endBound };
      } else if (startBound) {
        where.OR = [
          { createdAt: { gte: startBound } },
          { stockMovements: { some: { createdAt: { gte: startBound } } } },
          { saleItems: { some: { sale: { createdAt: { gte: startBound } } } } },
          { purchaseItems: { some: { purchase: { createdAt: { gte: startBound } } } } },
        ];
      }
    }

    const matchingProducts = await prisma.product.findMany({
      where,
      include: {
        category: true,
        brand: true,
        unit: true,
        variants: true,
        stockBalances: true,
      },
      orderBy: { name: "asc" },
    });

    const roundQty = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
    let totalUnitsInStock = 0;
    let activeProducts = 0;
    let archivedProducts = 0;

    const mappedItems = matchingProducts.map((p) => {
      const warehouseStock = (p.stockBalances || []).reduce(
        (sum, b) => sum + Number(b.quantity || 0),
        0
      );
      const variantStock = (p.variants || []).reduce(
        (sum, v) => sum + Number(v.stockQty || 0),
        0
      );
      const instockQty = roundQty(
        (p.stockBalances || []).length > 0 ? warehouseStock : variantStock
      );

      totalUnitsInStock = roundQty(totalUnitsInStock + instockQty);
      if (p.isActive !== false) activeProducts += 1;
      else archivedProducts += 1;

      return {
        id: p.id,
        productName: p.name,
        sku: p.sku,
        articleCode: p.articleCode || null,
        image: p.image || null,
        isActive: p.isActive !== false,
        categoryId: p.categoryId,
        category: p.category?.name || "—",
        brand: p.brand?.name || "—",
        unitId: p.unitId,
        unit: p.unit?.shortName || p.unit?.name || "—",
        unitName: p.unit?.name || "—",
        instockQty,
        warehouseStock: roundQty(warehouseStock),
        variantStock: roundQty(variantStock),
      };
    });

    const dateSemanticsNote =
      startBound || endBound
        ? "Instock Qty displays authoritative Current Stock from StockBalance. Historical as-of-date stock cannot be reconstructed because legacy products lack opening-stock movement entries."
        : null;

    return {
      summary: {
        totalProducts: mappedItems.length,
        activeProducts,
        archivedProducts,
        totalUnitsInStock,
      },
      items: mappedItems,
      filterOptions: {
        categories: Array.from(categoryMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
        units: Array.from(unitMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
        products: allCompanyProducts.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          articleCode: p.articleCode || null,
          categoryId: p.categoryId,
          unitId: p.unitId,
          isActive: p.isActive !== false,
        })),
        dateSemanticsNote,
      },
      meta: {
        total: mappedItems.length,
        page,
        limit,
        totalPages: Math.ceil(mappedItems.length / limit),
      },
    };
  }

  /**
   * 3. Inventory Aging Report
   * Groups clothing products into aging buckets (0-30 days, 31-60 days, 61-90 days, 90+ days)
   */
  async getInventoryAgingReport(companyId: string) {
    const products = await prisma.product.findMany({
      where: { companyId, isActive: true },
      include: {
        category: true,
        variants: { where: { isActive: true } },
        stockBalances: true
      }
    });

    const now = new Date();
    const buckets = {
      under30Days: { count: 0, units: 0, costValue: 0 },
      days31to60: { count: 0, units: 0, costValue: 0 },
      days61to90: { count: 0, units: 0, costValue: 0 },
      over90Days: { count: 0, units: 0, costValue: 0 }
    };

    const items = products.map(p => {
      const vStock = p.variants.reduce((sum, v) => sum + Number(v.stockQty), 0);
      const wStock = p.stockBalances.reduce((sum, b) => sum + Number(b.quantity), 0);
      const units = Math.max(vStock, wStock);

      const daysOld = Math.floor((now.getTime() - p.createdAt.getTime()) / (1000 * 60 * 60 * 24));
      const costValue = units * Number(p.costPrice);

      let bucketName = "0-30 days";
      if (daysOld <= 30) {
        buckets.under30Days.count++;
        buckets.under30Days.units += units;
        buckets.under30Days.costValue += costValue;
        bucketName = "0-30 days";
      } else if (daysOld <= 60) {
        buckets.days31to60.count++;
        buckets.days31to60.units += units;
        buckets.days31to60.costValue += costValue;
        bucketName = "31-60 days";
      } else if (daysOld <= 90) {
        buckets.days61to90.count++;
        buckets.days61to90.units += units;
        buckets.days61to90.costValue += costValue;
        bucketName = "61-90 days";
      } else {
        buckets.over90Days.count++;
        buckets.over90Days.units += units;
        buckets.over90Days.costValue += costValue;
        bucketName = "90+ days (Stagnant)";
      }

      return {
        id: p.id,
        name: p.name,
        articleCode: p.articleCode || p.sku,
        category: p.category.name,
        season: p.season || "SS26",
        units,
        costPrice: Number(p.costPrice),
        sellingPrice: Number(p.sellingPrice),
        costValue: Number(costValue.toFixed(2)),
        daysOld,
        bucket: bucketName
      };
    });

    return {
      summary: buckets,
      items: items.sort((a, b) => b.daysOld - a.daysOld)
    };
  }

  /**
   * 4. Sell-Through Rate Report
   * Essential retail metric: % of inventory sold vs total inventory received
   */
  async getSellThroughRateReport(companyId: string) {
    const products = await prisma.product.findMany({
      where: { companyId, isActive: true },
      include: {
        category: true,
        variants: { where: { isActive: true } },
        saleItems: { select: { quantity: true } }
      }
    });

    const report = products.map(p => {
      const unitsSold = p.saleItems.reduce((acc, si) => acc + Number(si.quantity), 0);
      const remainingStock = p.variants.reduce((acc, v) => acc + Number(v.stockQty), 0);
      const totalInventory = unitsSold + remainingStock;

      const sellThroughRate = totalInventory > 0 ? (unitsSold / totalInventory) * 100 : 0;

      let velocity = "High";
      if (sellThroughRate < 30) velocity = "Slow Mover";
      else if (sellThroughRate < 60) velocity = "Steady";

      return {
        id: p.id,
        name: p.name,
        articleCode: p.articleCode || p.sku,
        category: p.category.name,
        season: p.season || "SS26",
        unitsSold,
        remainingStock,
        totalInventory,
        sellThroughRate: Number(sellThroughRate.toFixed(1)),
        velocity
      };
    });

    return report.sort((a, b) => b.sellThroughRate - a.sellThroughRate);
  }

  /**
   * 5. Purchases Report (Product-level aggregation with Asia/Karachi dates, Store/Warehouse, Product & Return handling)
   */
  async getPurchasesReport(companyId: string, options: {
    startDate?: string;
    endDate?: string;
    storeId?: string;
    productId?: string;
    supplierId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(100, Math.max(1, options.limit || 20));
    const skip = (page - 1) * limit;

    let startBound: Date | undefined;
    let endBound: Date | undefined;
    if (options.startDate) {
      startBound = parseReportDateBound(options.startDate, "start");
      if (Number.isNaN(startBound.getTime())) {
        throw new AppError(400, "Invalid start date.");
      }
    }
    if (options.endDate) {
      endBound = parseReportDateBound(options.endDate, "end");
      if (Number.isNaN(endBound.getTime())) {
        throw new AppError(400, "Invalid end date.");
      }
    }
    if (startBound && endBound && startBound.getTime() > endBound.getTime()) {
      throw new AppError(400, "Start date cannot be after end date.");
    }

    const storeId = options.storeId ? String(options.storeId).trim() : undefined;
    const productId = options.productId ? String(options.productId).trim() : undefined;
    const supplierId = options.supplierId ? String(options.supplierId).trim() : undefined;

    const [storesList, warehousesList, productsList] = await Promise.all([
      prisma.store.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true, isActive: true },
        orderBy: { name: "asc" },
      }),
      prisma.warehouse.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
      }),
      prisma.product.findMany({
        where: { companyId },
        select: { id: true, name: true, sku: true, articleCode: true, isActive: true },
        orderBy: { name: "asc" },
      }),
    ]);

    let matchedWarehouseIds: string[] | undefined;
    let storeMappingNote: string | null = null;
    if (storeId) {
      const selectedStore = storesList.find((s) => s.id === storeId);
      if (!selectedStore) {
        throw new AppError(404, "Store not found for this company.");
      }
      const storeCode = (selectedStore.code || "").trim().toLowerCase();
      const storeName = (selectedStore.name || "").trim().toLowerCase();
      const matched = warehousesList.filter((w) => {
        const wCode = (w.code || "").trim().toLowerCase();
        const wName = (w.name || "").trim().toLowerCase();
        return (storeCode && wCode && wCode === storeCode) || (storeName && wName && wName === storeName);
      });
      matchedWarehouseIds = matched.map((w) => w.id);
      if (matchedWarehouseIds.length === 0) {
        storeMappingNote = `Purchases are recorded by Warehouse. No warehouse is linked to store "${selectedStore.name}".`;
      }
    }

    const where: any = {
      companyId,
      status: { in: ["RECEIVED", "PARTIALLY_RECEIVED"] },
    };
    if (startBound || endBound) {
      where.createdAt = {};
      if (startBound) where.createdAt.gte = startBound;
      if (endBound) where.createdAt.lte = endBound;
    }
    if (matchedWarehouseIds !== undefined) {
      where.warehouseId = { in: matchedWarehouseIds };
    }
    if (supplierId) where.supplierId = supplierId;
    if (productId) {
      where.items = { some: { productId } };
    }

    const matchingPurchases = await prisma.purchase.findMany({
      where,
      include: {
        supplier: true,
        warehouse: true,
        items: {
          include: {
            product: {
              include: {
                category: true,
                brand: true,
                stockBalances: true,
              },
            },
            variant: true,
            returnItems: {
              include: {
                purchaseReturn: {
                  select: { status: true },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const total = matchingPurchases.length;
    const pagedPurchases = matchingPurchases.slice(skip, skip + limit);

    const roundQty = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

    let totalOrderedQty = 0;
    let totalReceivedQty = 0;
    let totalReturnedQty = 0;
    let totalPurchasedQty = 0;
    let totalPurchaseAmount = 0;
    let totalPaid = 0;
    let totalDue = 0;

    const productMap = new Map<string, {
      id: string;
      productName: string;
      sku: string;
      articleCode: string | null;
      category: string;
      brand: string;
      image: string | null;
      isActive: boolean;
      suppliersSet: Set<string>;
      orderedQty: number;
      receivedQty: number;
      returnedQty: number;
      purchasedQty: number;
      purchaseAmount: number;
      instockQty: number;
    }>();

    for (const p of matchingPurchases) {
      const pTotal = Number(p.totalAmount || 0);
      const pPaid = Number(p.paidAmount || 0);
      const pDue = Math.max(0, roundMoney(pTotal - pPaid));

      let purchaseNetMatchedAmt = 0;
      for (const item of p.items) {
        if (productId && item.productId !== productId) continue;

        const orderedQty = Number(item.quantity || 0);
        const receivedQty = Number(item.receivedQty || 0);
        if (receivedQty <= 0) continue;

        const itemTotalCost = Number(item.totalCost || 0);
        const unitCost = Number(item.unitCost || 0);
        const receivedCost =
          orderedQty > 0
            ? roundMoney(itemTotalCost * (receivedQty / orderedQty))
            : roundMoney(receivedQty * unitCost);

        const activeReturnItems = (item.returnItems || []).filter(
          (ri) => ri.purchaseReturn?.status !== "CANCELLED"
        );
        const returnedQty = activeReturnItems.reduce(
          (sum, ri) => sum + Number(ri.quantity || 0),
          0
        );
        const returnedAmt = activeReturnItems.reduce(
          (sum, ri) => sum + Number(ri.totalAmount || 0),
          0
        );

        const netQty = Math.max(0, roundQty(receivedQty - returnedQty));
        const netAmt = Math.max(0, roundMoney(receivedCost - returnedAmt));
        purchaseNetMatchedAmt = roundMoney(purchaseNetMatchedAmt + netAmt);

        totalOrderedQty = roundQty(totalOrderedQty + orderedQty);
        totalReceivedQty = roundQty(totalReceivedQty + receivedQty);
        totalReturnedQty = roundQty(totalReturnedQty + returnedQty);
        totalPurchasedQty = roundQty(totalPurchasedQty + netQty);
        totalPurchaseAmount = roundMoney(totalPurchaseAmount + netAmt);

        const prod = item.product;
        if (prod) {
          if (!productMap.has(prod.id)) {
            const balances = (prod.stockBalances || []).filter((b) =>
              matchedWarehouseIds ? matchedWarehouseIds.includes(b.warehouseId) : true
            );
            const currentStock = roundQty(
              balances.reduce((sum, b) => sum + Number(b.quantity || 0), 0)
            );
            productMap.set(prod.id, {
              id: prod.id,
              productName: prod.name,
              sku: prod.sku,
              articleCode: prod.articleCode || null,
              category: prod.category?.name || "—",
              brand: prod.brand?.name || "—",
              image: prod.image || null,
              isActive: prod.isActive !== false,
              suppliersSet: new Set<string>(),
              orderedQty: 0,
              receivedQty: 0,
              returnedQty: 0,
              purchasedQty: 0,
              purchaseAmount: 0,
              instockQty: currentStock,
            });
          }
          const entry = productMap.get(prod.id)!;
          if (p.supplier?.name) entry.suppliersSet.add(p.supplier.name);
          entry.orderedQty = roundQty(entry.orderedQty + orderedQty);
          entry.receivedQty = roundQty(entry.receivedQty + receivedQty);
          entry.returnedQty = roundQty(entry.returnedQty + returnedQty);
          entry.purchasedQty = roundQty(entry.purchasedQty + netQty);
          entry.purchaseAmount = roundMoney(entry.purchaseAmount + netAmt);
        }
      }

      if (productId) {
        const ratio = pTotal > 0 ? Math.min(1, purchaseNetMatchedAmt / pTotal) : 0;
        totalPaid = roundMoney(totalPaid + pPaid * ratio);
        totalDue = roundMoney(totalDue + pDue * ratio);
      } else {
        totalPaid = roundMoney(totalPaid + pPaid);
        totalDue = roundMoney(totalDue + pDue);
      }
    }

    const productRows = Array.from(productMap.values())
      .map(({ suppliersSet, ...rest }) => ({
        ...rest,
        supplierName: suppliersSet.size > 0 ? Array.from(suppliersSet).join(", ") : "—",
      }))
      .sort((a, b) => b.purchaseAmount - a.purchaseAmount || a.productName.localeCompare(b.productName));

    return {
      summary: {
        totalSpend: totalPurchaseAmount,
        totalPurchaseAmount,
        totalPaid,
        totalDue,
        totalOrderedQty,
        totalReceivedQty,
        totalReturnedQty,
        totalPurchasedQty,
        purchasesCount: total,
      },
      productRows,
      filterOptions: {
        stores: storesList,
        warehouses: warehousesList,
        products: productsList,
        storeMappingNote,
      },
      items: pagedPurchases.map((p) => ({
        id: p.id,
        purchaseNumber: p.purchaseNumber,
        supplierName: p.supplier.name,
        warehouseName: p.warehouse.name,
        totalAmount: Number(p.totalAmount),
        paidAmount: Number(p.paidAmount),
        status: p.status,
        paymentStatus: p.paymentStatus,
        createdAt: p.createdAt.toISOString(),
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * 6. Supplier Performance Report
   */
  async getSupplierPerformanceReport(companyId: string) {
    const suppliers = await prisma.supplier.findMany({
      where: { companyId },
      include: {
        purchases: {
          include: { items: true, returns: true }
        },
        returns: true
      }
    });

    return suppliers.map(s => {
      let totalOrderedQty = 0;
      let totalReceivedQty = 0;
      let totalPurchaseSpend = 0;

      for (const p of s.purchases) {
        totalPurchaseSpend += Number(p.totalAmount);
        for (const item of p.items) {
          totalOrderedQty += Number(item.quantity);
          totalReceivedQty += Number(item.receivedQty);
        }
      }

      const totalReturnsAmount = s.returns.reduce((sum, r) => sum + Number(r.refundAmount), 0);
      const fulfillmentRate = totalOrderedQty > 0 ? (totalReceivedQty / totalOrderedQty) * 100 : 100;
      const defectRate = totalPurchaseSpend > 0 ? (totalReturnsAmount / totalPurchaseSpend) * 100 : 0;

      return {
        id: s.id,
        supplierName: s.name,
        email: s.email,
        phone: s.phone,
        totalOrders: s.purchases.length,
        totalSpend: Number(totalPurchaseSpend.toFixed(2)),
        currentBalance: Number(s.currentBalance),
        totalReturnsAmount: Number(totalReturnsAmount.toFixed(2)),
        fulfillmentRate: Number(fulfillmentRate.toFixed(1)),
        defectReturnRate: Number(defectRate.toFixed(1)),
        rating: defectRate < 2 ? "A+ Preferred" : defectRate < 5 ? "B Standard" : "Under Review"
      };
    });
  }

  /**
   * 7. Operating Expenses Report
   */
  /**
   * 7. Expenses Report (Asia/Karachi dates, Category, Payment Method & Status Filters)
   */
  async getExpensesReport(companyId: string, options: {
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    paymentMethod?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.min(1000, Math.max(1, options.limit || 200));
    const skip = (page - 1) * limit;

    let startBound: Date | undefined;
    let endBound: Date | undefined;
    if (options.startDate) {
      startBound = parseReportDateBound(options.startDate, "start");
      if (Number.isNaN(startBound.getTime())) {
        throw new AppError(400, "Invalid start date.");
      }
    }
    if (options.endDate) {
      endBound = parseReportDateBound(options.endDate, "end");
      if (Number.isNaN(endBound.getTime())) {
        throw new AppError(400, "Invalid end date.");
      }
    }
    if (startBound && endBound && startBound.getTime() > endBound.getTime()) {
      throw new AppError(400, "Start date cannot be after end date.");
    }

    const categoryId = options.categoryId ? String(options.categoryId).trim() : undefined;
    const paymentMethod = options.paymentMethod ? String(options.paymentMethod).trim() : undefined;
    const statusFilter = options.status ? String(options.status).trim() : undefined;

    const [categoriesList, distinctMethods] = await Promise.all([
      prisma.expenseCategory.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
      }),
      prisma.expense.findMany({
        where: { companyId },
        select: { paymentMethod: true },
        distinct: ["paymentMethod"],
      }),
    ]);

    const methodLabels: Record<string, string> = {
      CASH: "Cash",
      BANK_TRANSFER: "Bank Transfer",
      CARD: "Card",
    };
    const methodSet = new Map<string, { value: string; label: string }>([
      ["CASH", { value: "CASH", label: "Cash" }],
      ["BANK_TRANSFER", { value: "BANK_TRANSFER", label: "Bank Transfer" }],
      ["CARD", { value: "CARD", label: "Card" }],
    ]);
    for (const row of distinctMethods) {
      const m = (row.paymentMethod || "").trim();
      if (m && !methodSet.has(m)) {
        methodSet.set(m, { value: m, label: methodLabels[m] || m });
      }
    }

    const filterOptions = {
      categories: categoriesList,
      paymentMethods: Array.from(methodSet.values()),
      statuses: [{ value: "Recorded", label: "Recorded" }],
    };

    if (statusFilter && statusFilter.toLowerCase() !== "recorded") {
      return {
        summary: {
          totalExpenses: 0,
          baseAmount: 0,
          taxAmount: 0,
          expenseCount: 0,
        },
        items: [],
        filterOptions,
        meta: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      };
    }

    const where: any = { companyId };
    if (startBound || endBound) {
      where.date = {};
      if (startBound) where.date.gte = startBound;
      if (endBound) where.date.lte = endBound;
    }
    if (categoryId) where.categoryId = categoryId;
    if (paymentMethod) where.paymentMethod = paymentMethod;

    const [expenses, total, aggregate] = await Promise.all([
      prisma.expense.findMany({
        where,
        skip,
        take: limit,
        include: { category: true },
        orderBy: { date: "desc" },
      }),
      prisma.expense.count({ where }),
      prisma.expense.aggregate({
        where,
        _sum: { amount: true, taxAmount: true },
      }),
    ]);

    const baseAmount = roundMoney(Number(aggregate._sum.amount || 0));
    const taxAmount = roundMoney(Number(aggregate._sum.taxAmount || 0));
    const totalAmount = roundMoney(baseAmount + taxAmount);

    return {
      summary: {
        totalExpenses: totalAmount,
        baseAmount,
        taxAmount,
        expenseCount: total,
      },
      items: expenses.map((e) => {
        const amt = Number(e.amount || 0);
        const tax = Number(e.taxAmount || 0);
        return {
          id: e.id,
          expenseNumber: e.expenseNumber,
          categoryId: e.categoryId,
          categoryName: e.category?.name || "—",
          description: e.notes || e.referenceNumber || "—",
          amount: amt,
          taxAmount: tax,
          totalAmount: roundMoney(amt + tax),
          paymentMethod: e.paymentMethod || "—",
          referenceNumber: e.referenceNumber || null,
          date: e.date.toISOString(),
          notes: e.notes || null,
          status: "Recorded",
        };
      }),
      filterOptions,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * 7b. Annual Report (12-month Asia/Karachi financial summary by Year & Store)
   */
  async getAnnualReport(companyId: string, options: {
    year?: number;
    storeId?: string;
  }) {
    const karachiNow = new Date(Date.now() + 5 * 60 * 60 * 1000);
    const currentKarachiYear = karachiNow.getUTCFullYear();
    const year = options.year !== undefined ? options.year : currentKarachiYear;

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new AppError(400, "Invalid reporting year. Please choose a year between 2000 and 2100.");
    }

    const yearStart = new Date(`${year}-01-01T00:00:00.000+05:00`);
    const yearEnd = new Date(`${year}-12-31T23:59:59.999+05:00`);

    const storeId = options.storeId ? String(options.storeId).trim() : undefined;

    const [storesList, warehousesList] = await Promise.all([
      prisma.store.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true, isActive: true },
        orderBy: { name: "asc" },
      }),
      prisma.warehouse.findMany({
        where: { companyId },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
      }),
    ]);

    let selectedStore: { id: string; name: string; code: string } | null = null;
    let matchedWarehouseIds: string[] | undefined;
    const notes: string[] = [];

    if (storeId) {
      const found = storesList.find((s) => s.id === storeId);
      if (!found) {
        throw new AppError(404, "Store not found for this company.");
      }
      selectedStore = found;

      const storeCode = (found.code || "").trim().toLowerCase();
      const storeName = (found.name || "").trim().toLowerCase();
      const matched = warehousesList.filter((w) => {
        const wCode = (w.code || "").trim().toLowerCase();
        const wName = (w.name || "").trim().toLowerCase();
        return (storeCode && wCode && wCode === storeCode) || (storeName && wName && wName === storeName);
      });
      matchedWarehouseIds = matched.map((w) => w.id);

      if (matchedWarehouseIds.length === 0) {
        notes.push(
          `Purchases are recorded by Warehouse; no warehouse is linked to store "${found.name}" (Purchases show Rs 0.00).`
        );
      }
      notes.push(
        "Expenses and Other Income are recorded at company level without store attribution, so they are excluded from single-store views (select All Stores to include them)."
      );
    }

    const [sales, salesReturns, purchases, purchaseReturns, expenses, incomes] = await Promise.all([
      prisma.sale.findMany({
        where: {
          companyId,
          status: "COMPLETED",
          ...(storeId ? { storeId } : {}),
          saleDate: { gte: yearStart, lte: yearEnd },
        },
        select: { totalAmount: true, saleDate: true, createdAt: true },
      }),
      prisma.salesReturn.findMany({
        where: {
          companyId,
          status: "COMPLETED",
          ...(storeId ? { storeId } : {}),
          createdAt: { gte: yearStart, lte: yearEnd },
        },
        select: { refundAmount: true, createdAt: true },
      }),
      prisma.purchase.findMany({
        where: {
          companyId,
          status: { in: ["RECEIVED", "PARTIALLY_RECEIVED"] },
          ...(matchedWarehouseIds !== undefined ? { warehouseId: { in: matchedWarehouseIds } } : {}),
          createdAt: { gte: yearStart, lte: yearEnd },
        },
        select: { totalAmount: true, createdAt: true },
      }),
      prisma.purchaseReturn.findMany({
        where: {
          companyId,
          status: { not: "CANCELLED" },
          ...(matchedWarehouseIds !== undefined ? { warehouseId: { in: matchedWarehouseIds } } : {}),
          createdAt: { gte: yearStart, lte: yearEnd },
        },
        select: { refundAmount: true, createdAt: true },
      }),
      storeId
        ? Promise.resolve([] as Array<{ amount: any; taxAmount: any; date: Date }>)
        : prisma.expense.findMany({
            where: {
              companyId,
              date: { gte: yearStart, lte: yearEnd },
            },
            select: { amount: true, taxAmount: true, date: true },
          }),
      storeId
        ? Promise.resolve([] as Array<{ amount: any; date: Date }>)
        : prisma.income.findMany({
            where: {
              companyId,
              date: { gte: yearStart, lte: yearEnd },
            },
            select: { amount: true, date: true },
          }),
    ]);

    const MONTH_NAMES = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];

    const buckets = MONTH_NAMES.map((name, idx) => ({
      monthIndex: idx + 1,
      month: name,
      grossSales: 0,
      salesReturns: 0,
      sales: 0,
      grossPurchases: 0,
      purchaseReturns: 0,
      purchases: 0,
      expenses: 0,
      otherIncome: 0,
      indicativeBalance: 0,
    }));

    const karachiMonthIdx = (dt: Date) =>
      new Date(dt.getTime() + 5 * 60 * 60 * 1000).getUTCMonth();

    for (const s of sales) {
      const m = karachiMonthIdx(s.saleDate || s.createdAt);
      buckets[m].grossSales = roundMoney(buckets[m].grossSales + Number(s.totalAmount || 0));
    }
    for (const sr of salesReturns) {
      const m = karachiMonthIdx(sr.createdAt);
      buckets[m].salesReturns = roundMoney(buckets[m].salesReturns + Number(sr.refundAmount || 0));
    }
    for (const p of purchases) {
      const m = karachiMonthIdx(p.createdAt);
      buckets[m].grossPurchases = roundMoney(
        buckets[m].grossPurchases + Number(p.totalAmount || 0)
      );
    }
    for (const pr of purchaseReturns) {
      const m = karachiMonthIdx(pr.createdAt);
      buckets[m].purchaseReturns = roundMoney(
        buckets[m].purchaseReturns + Number(pr.refundAmount || 0)
      );
    }
    for (const ex of expenses) {
      const m = karachiMonthIdx(ex.date);
      const amt = Number(ex.amount || 0) + Number(ex.taxAmount || 0);
      buckets[m].expenses = roundMoney(buckets[m].expenses + amt);
    }
    for (const inc of incomes) {
      const m = karachiMonthIdx(inc.date);
      buckets[m].otherIncome = roundMoney(buckets[m].otherIncome + Number(inc.amount || 0));
    }

    const totals = {
      grossSales: 0,
      salesReturns: 0,
      sales: 0,
      grossPurchases: 0,
      purchaseReturns: 0,
      purchases: 0,
      expenses: 0,
      otherIncome: 0,
      indicativeBalance: 0,
    };

    for (const b of buckets) {
      b.sales = roundMoney(b.grossSales - b.salesReturns);
      b.purchases = roundMoney(b.grossPurchases - b.purchaseReturns);
      b.indicativeBalance = roundMoney(b.sales - b.purchases - b.expenses + b.otherIncome);

      totals.grossSales = roundMoney(totals.grossSales + b.grossSales);
      totals.salesReturns = roundMoney(totals.salesReturns + b.salesReturns);
      totals.sales = roundMoney(totals.sales + b.sales);
      totals.grossPurchases = roundMoney(totals.grossPurchases + b.grossPurchases);
      totals.purchaseReturns = roundMoney(totals.purchaseReturns + b.purchaseReturns);
      totals.purchases = roundMoney(totals.purchases + b.purchases);
      totals.expenses = roundMoney(totals.expenses + b.expenses);
      totals.otherIncome = roundMoney(totals.otherIncome + b.otherIncome);
      totals.indicativeBalance = roundMoney(totals.indicativeBalance + b.indicativeBalance);
    }

    const yearsSet = new Set<number>([
      currentKarachiYear,
      currentKarachiYear - 1,
      currentKarachiYear - 2,
      year,
    ]);
    const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

    return {
      year,
      periodLabel: `01 January ${year} – 31 December ${year}`,
      store: selectedStore
        ? { id: selectedStore.id, name: selectedStore.name }
        : { id: "", name: "All Stores" },
      basisNote:
        "Transaction/accrual basis (Asia/Karachi). Sales = Completed POS & Online Sales minus Completed Sales Returns. Purchases = Received/Partial Purchases minus Non-Cancelled Purchase Returns. Indicative Balance = Net Sales − Purchases − Expenses + Other Income (not accounting Net Profit, since Purchases are not COGS).",
      storeAttributionNote: notes.length ? notes.join(" ") : null,
      months: buckets,
      totals,
      filterOptions: {
        stores: storesList,
        years: availableYears,
      },
    };
  }

  /**
   * 8. Export Report to CSV / JSON
   */
  async exportReport(companyId: string, reportType: string): Promise<string> {
    if (reportType === "sales") {
      const data = await this.getSalesReport(companyId, { limit: 1000 });
      const headers = "Invoice Number,Customer,Cashier,Payment Method,Subtotal,Discount,Tax,Total,Date\n";
      const rows = data.items.map(i =>
        `"${i.invoiceNumber}","${i.customerName}","${i.cashierName}","${i.paymentMethods}",${i.subtotal},${i.discountAmount},${i.taxAmount},${i.totalAmount},"${i.createdAt}"`
      ).join("\n");
      return headers + rows;
    }

    if (reportType === "inventory-aging") {
      const data = await this.getInventoryAgingReport(companyId);
      const headers = "Article Code,Name,Category,Season,Units,Cost Price,Selling Price,Cost Value,Days Old,Bucket\n";
      const rows = data.items.map(i =>
        `"${i.articleCode}","${i.name}","${i.category}","${i.season}",${i.units},${i.costPrice},${i.sellingPrice},${i.costValue},${i.daysOld},"${i.bucket}"`
      ).join("\n");
      return headers + rows;
    }

    if (reportType === "sell-through") {
      const data = await this.getSellThroughRateReport(companyId);
      const headers = "Article Code,Name,Category,Season,Units Sold,Remaining Stock,Total Inventory,Sell-Through %,Velocity\n";
      const rows = data.map(i =>
        `"${i.articleCode}","${i.name}","${i.category}","${i.season}",${i.unitsSold},${i.remainingStock},${i.totalInventory},${i.sellThroughRate}%,"${i.velocity}"`
      ).join("\n");
      return headers + rows;
    }

    throw new Error(`Unsupported report type for export: ${reportType}`);
  }
}

export const reportsService = new ReportsService();
