import { Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { PosCheckoutSchema } from "@dreamspos/shared";
import { saleService } from "./sale.service";
import { posService } from "../pos/pos.service";
import { parseKarachiDateRange } from "../finance/finance.service";
import { resolveAndValidateSaleDate } from "../../utils/saleDate";
import {
  isMultiBranchRole,
  resolveAuthorizedStoreScope,
  resolveReadOnlyStoreScope,
} from "../../utils/branchScope";

export class SaleController {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const {
        channel,
        customerId,
        storeId,
        status,
        paymentStatus,
        search,
        date,
        fromDate,
        toDate,
        startDate,
        endDate,
        sortBy,
        exportAll,
        page,
        limit
      } = req.query;

      const rawStoreId = typeof storeId === "string" ? storeId.trim() : "";
      const requestedStoreId = rawStoreId && rawStoreId.toUpperCase() !== "ALL" ? rawStoreId : undefined;

      const effectiveStoreId = resolveReadOnlyStoreScope(
        req.user!.role,
        req.user!.storeId,
        requestedStoreId,
        "Forbidden: You cannot view sales for another store/branch.",
        req.user!.branchScope
      );

      const where: any = { companyId };
      if (effectiveStoreId) {
        where.storeId = effectiveStoreId;
      }
      if (channel && String(channel).trim() && String(channel).trim().toUpperCase() !== "ALL") {
        where.channel = String(channel).trim().toUpperCase();
      }
      if (customerId && String(customerId).trim() && String(customerId).trim().toUpperCase() !== "ALL") {
        const cid = String(customerId).trim();
        where.customerId = cid === "WALK_IN" ? null : cid;
      }
      if (status && String(status).trim() && String(status).trim().toUpperCase() !== "ALL") {
        const reqStatus = String(status).trim().toUpperCase();
        if (reqStatus === "ARCHIVED") {
          const isGenuineSa =
            String(req.user!.role || "").toUpperCase() === "SUPER_ADMIN" &&
            req.user!.isSystemRole === true;
          where.status = isGenuineSa ? "ARCHIVED" : "__NONE__";
        } else {
          where.status = reqStatus;
        }
      } else {
        // Hide archived sales from default active Sales List while preserving full history
        where.status = { not: "ARCHIVED" };
      }
      if (paymentStatus && String(paymentStatus).trim() && String(paymentStatus).trim().toUpperCase() !== "ALL") {
        const rawPs = String(paymentStatus).trim().toUpperCase();
        where.paymentStatus = rawPs === "UNPAID" ? "DUE" : rawPs;
      }

      // Server-side Asia/Karachi date range filtering on business transaction date (saleDate)
      const effectiveFrom = (fromDate || startDate || date) as string | undefined;
      const effectiveTo = (toDate || endDate || date) as string | undefined;
      const dateRange = parseKarachiDateRange(effectiveFrom, effectiveTo);
      if (dateRange.gte || dateRange.lte) {
        where.saleDate = {
          ...(dateRange.gte ? { gte: dateRange.gte } : {}),
          ...(dateRange.lte ? { lte: dateRange.lte } : {}),
        };
      }

      if (search && String(search).trim()) {
        const q = String(search).trim();
        where.OR = [
          { invoiceNumber: { contains: q } },
          { notes: { contains: q } },
          { customer: { name: { contains: q } } },
          { customer: { phone: { contains: q } } },
          { cashier: { name: { contains: q } } }
        ];
      }

      const isExportAll = String(exportAll || "").toLowerCase() === "true";
      const pageNum = isExportAll ? 1 : Math.max(1, parseInt(String(page || "1"), 10) || 1);
      const maxTake = isExportAll ? 5000 : 500;
      const take = isExportAll
        ? 5000
        : Math.min(maxTake, Math.max(1, parseInt(String(limit || "200"), 10) || 200));
      const skip = (pageNum - 1) * take;
      const sortDir = String(sortBy || "").toUpperCase() === "OLDEST" ? "asc" : "desc";

      const [sales, total] = await Promise.all([
        prisma.sale.findMany({
          where,
          skip,
          take,
          orderBy: [{ saleDate: sortDir }, { createdAt: sortDir }],
          include: {
            store: { select: { id: true, name: true, code: true, address: true, phone: true, whatsapp: true } },
            customer: true,
            cashier: {
              select: { id: true, name: true, email: true, avatar: true }
            },
            registerSession: {
              select: { id: true, status: true, register: { select: { id: true, name: true, terminalId: true } } }
            },
            items: { include: { product: true, variant: true } },
            payments: true,
            returns: { include: { items: true } }
          }
        }),
        prisma.sale.count({ where })
      ]);

      res.status(200).json({
        success: true,
        data: sales,
        meta: {
          total,
          page: pageNum,
          limit: take,
          totalPages: Math.ceil(total / take),
          fromDate: dateRange.fromDate || null,
          toDate: dateRange.toDate || null,
          timezone: "Asia/Karachi",
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async getCreateSaleContext(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const roleUpper = String(req.user!.role || "").trim().toUpperCase();
      const genuineSuperAdmin = roleUpper === "SUPER_ADMIN" && req.user!.isSystemRole === true;

      if (genuineSuperAdmin) {
        const [stores, warehouses] = await Promise.all([
          prisma.store.findMany({
            where: { companyId, isActive: true },
            select: { id: true, name: true, code: true },
            orderBy: { name: "asc" },
          }),
          prisma.warehouse.findMany({
            where: { companyId, isActive: true },
            select: { id: true, name: true, code: true, storeId: true },
            orderBy: { name: "asc" },
          }),
        ]);
        res.status(200).json({
          success: true,
          data: {
            isUnrestricted: true,
            stores,
            warehouses,
            configError: stores.length === 0 ? "No active store found for your company." : null,
          },
        });
        return;
      }

      // Non-Super-Admin: resolve authoritative assigned storeId from DB (never trust frontend)
      const dbUser =
        typeof prisma.user?.findFirst === "function"
          ? await prisma.user.findFirst({
              where: { id: userId, companyId },
              select: { storeId: true },
            })
          : null;
      const assignedStoreId = String(dbUser?.storeId || req.user!.storeId || "").trim();

      if (!assignedStoreId) {
        res.status(200).json({
          success: true,
          data: {
            isUnrestricted: false,
            stores: [],
            warehouses: [],
            configError:
              "Your account has not been assigned an authorized branch. Please contact your administrator.",
          },
        });
        return;
      }

      const [stores, warehouses] = await Promise.all([
        prisma.store.findMany({
          where: { id: assignedStoreId, companyId, isActive: true },
          select: { id: true, name: true, code: true },
        }),
        prisma.warehouse.findMany({
          where: { companyId, isActive: true, storeId: assignedStoreId },
          select: { id: true, name: true, code: true, storeId: true },
          orderBy: { name: "asc" },
        }),
      ]);

      let configError: string | null = null;
      if (stores.length === 0) {
        configError = "Your assigned branch is inactive or not found. Please contact your administrator.";
      } else if (warehouses.length === 0) {
        configError =
          "No authorized inventory warehouse is configured for your assigned branch. Please contact your administrator.";
      }

      res.status(200).json({
        success: true,
        data: {
          isUnrestricted: false,
          stores,
          warehouses,
          configError,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async createSale(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const cashierId = req.user!.id;
      const requestedChannel =
        typeof req.body?.channel === "string" ? req.body.channel.trim().toUpperCase() : "ONLINE";
      const roleUpper = String(req.user!.role || "").trim().toUpperCase();
      const genuineSuperAdmin = roleUpper === "SUPER_ADMIN" && req.user!.isSystemRole === true;

      let storeId: string | undefined;
      if (genuineSuperAdmin) {
        storeId = req.body?.storeId || req.user!.storeId || undefined;
        if (!storeId) {
          const defaultStore = await prisma.store.findFirst({
            where: { companyId, isActive: true },
            select: { id: true },
          });
          if (!defaultStore) {
            res.status(400).json({ success: false, message: "No active store found for your company." });
            return;
          }
          storeId = defaultStore.id;
        }
      } else {
        // Strict branch isolation for ALL non-Super-Admin roles (Cashier, Normal Admin, Store Manager, custom roles)
        const assignedStoreId = String(req.user!.storeId || "").trim();
        if (!assignedStoreId) {
          res.status(403).json({
            success: false,
            message:
              "Your account has not been assigned an authorized branch. Please contact your administrator.",
          });
          return;
        }
        const reqStoreId = typeof req.body?.storeId === "string" ? req.body.storeId.trim() : "";
        if (reqStoreId && reqStoreId !== assignedStoreId) {
          res.status(403).json({
            success: false,
            message: "Forbidden: You cannot create sales for another store/branch.",
          });
          return;
        }
        storeId = assignedStoreId;
      }

      const parsed = PosCheckoutSchema.parse({
        ...req.body,
        storeId,
        channel: requestedChannel
      });

      const resolvedSaleDate = await resolveAndValidateSaleDate(parsed.saleDate, {
        companyId,
        role: req.user!.role,
        userId: cashierId,
        channel: requestedChannel,
      });

      if (requestedChannel === "POS") {
        // Reuse authoritative POS checkout (enforces open cash register session)
        const result = await posService.checkout(companyId, cashierId, parsed, req.user!.role);
        res.status(201).json({ success: true, data: result });
        return;
      }

      const warehouseId =
        typeof req.body?.warehouseId === "string" && req.body.warehouseId.trim()
          ? req.body.warehouseId.trim()
          : undefined;
      const result = await saleService.createOnlineSale(
        companyId,
        storeId,
        cashierId,
        parsed,
        warehouseId,
        req.user!.role,
        resolvedSaleDate,
        genuineSuperAdmin
      );
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async voidSale(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const saleId = String(req.params.id);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

      if (!reason || reason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A clear cancellation/void reason (at least 3 characters) is required."
        });
        return;
      }

      const warehouseId =
        typeof req.body?.warehouseId === "string" && req.body.warehouseId.trim()
          ? req.body.warehouseId.trim()
          : undefined;
      const result = await saleService.voidSale(
        companyId,
        saleId,
        reason,
        userId,
        req.user!.role,
        req.user!.storeId,
        warehouseId
      );
      res.status(200).json({
        success: true,
        message: result.message,
        data: result.sale
      });
    } catch (err) {
      next(err);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = req.params.id as string;

      const sale = await prisma.sale.findFirst({
        where: { id, companyId },
        include: {
          customer: true,
          cashier: {
            select: { id: true, name: true, email: true, avatar: true }
          },
          store: {
            select: {
              id: true,
              name: true,
              code: true,
              address: true,
              phone: true,
              whatsapp: true,
              invoiceSetting: true,
            }
          },
          registerSession: {
            select: { id: true, status: true }
          },
          items: { include: { product: true, variant: true } },
          payments: true,
          returns: { include: { items: true } }
        }
      });

      if (!sale) {
        res.status(404).json({ success: false, message: "Sale record not found" });
        return;
      }

      const authorizedStore = resolveReadOnlyStoreScope(
        req.user!.role,
        req.user!.storeId,
        sale.storeId,
        "Forbidden: You cannot access sales from another store/branch."
      );
      if (authorizedStore && sale.storeId !== authorizedStore) {
        res.status(403).json({ success: false, message: "Forbidden: You cannot access sales from another store/branch." });
        return;
      }

      res.status(200).json({ success: true, data: sale });
    } catch (err) {
      next(err);
    }
  }

  async listReturns(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const {
        customerId,
        status,
        paymentStatus,
        refundMethod,
        search,
        fromDate,
        toDate,
        startDate,
        endDate,
        sortBy,
        exportAll,
        page,
        limit,
      } = req.query;

      const where: any = { companyId };
      const scopedReturnStore = resolveReadOnlyStoreScope(
        req.user!.role,
        req.user!.storeId,
        typeof req.query.storeId === "string" ? req.query.storeId : undefined,
        "Forbidden: You cannot access returns from another store/branch.",
        req.user!.branchScope
      );
      if (scopedReturnStore) {
        where.storeId = scopedReturnStore;
      }

      if (status && String(status).trim() && String(status).trim().toUpperCase() !== "ALL") {
        where.status = String(status).trim().toUpperCase();
      }
      if (refundMethod && String(refundMethod).trim() && String(refundMethod).trim().toUpperCase() !== "ALL") {
        where.refundMethod = String(refundMethod).trim().toUpperCase();
      }
      if (paymentStatus && String(paymentStatus).trim() && String(paymentStatus).trim().toUpperCase() !== "ALL") {
        const ps = String(paymentStatus).trim().toUpperCase();
        if (ps === "PAID") {
          where.status = "COMPLETED";
        } else if (ps === "UNPAID" || ps === "PENDING") {
          where.status = "PENDING";
        } else if (ps === "REVERSED" || ps === "CANCELLED") {
          where.status = ps;
        }
      }
      if (customerId && String(customerId).trim() && String(customerId).trim().toUpperCase() !== "ALL") {
        const cid = String(customerId).trim();
        where.sale = cid === "WALK_IN" ? { customerId: null } : { customerId: cid };
      }

      // Server-side Asia/Karachi date range filtering on actual sales return transaction date (createdAt)
      const effectiveFrom = (fromDate || startDate) as string | undefined;
      const effectiveTo = (toDate || endDate) as string | undefined;
      const dateRange = parseKarachiDateRange(effectiveFrom, effectiveTo);
      if (dateRange.gte || dateRange.lte) {
        where.createdAt = {
          ...(dateRange.gte ? { gte: dateRange.gte } : {}),
          ...(dateRange.lte ? { lte: dateRange.lte } : {}),
        };
      }

      if (search && String(search).trim()) {
        const q = String(search).trim();
        where.OR = [
          { returnNumber: { contains: q } },
          { reason: { contains: q } },
          { sale: { invoiceNumber: { contains: q } } },
          { sale: { customer: { name: { contains: q } } } },
          { sale: { customer: { phone: { contains: q } } } },
          { items: { some: { product: { name: { contains: q } } } } },
          { items: { some: { product: { sku: { contains: q } } } } }
        ];
      }

      const isExportAll = String(exportAll || "").toLowerCase() === "true";
      const pageNum = isExportAll ? 1 : Math.max(1, parseInt(String(page || "1"), 10) || 1);
      const take = isExportAll
        ? 5000
        : Math.min(500, Math.max(1, parseInt(String(limit || "200"), 10) || 200));
      const skip = (pageNum - 1) * take;

      const sortKey = String(sortBy || "NEWEST").trim().toUpperCase();
      const orderBy: any =
        sortKey === "OLDEST"
          ? { createdAt: "asc" }
          : sortKey === "AMOUNT_ASC" || sortKey === "ASCENDING"
            ? { refundAmount: "asc" }
            : sortKey === "AMOUNT_DESC" || sortKey === "DESCENDING"
              ? { refundAmount: "desc" }
              : { createdAt: "desc" };

      const [returns, total, agg] = await Promise.all([
        prisma.salesReturn.findMany({
          where,
          skip,
          take,
          orderBy,
          include: {
            store: { select: { id: true, name: true } },
            sale: {
              include: {
                customer: true,
                cashier: { select: { id: true, name: true, email: true, avatar: true } },
                registerSession: { select: { id: true, status: true } }
              }
            },
            items: {
              include: {
                product: true,
                saleItem: { include: { variant: true } }
              }
            }
          }
        }),
        prisma.salesReturn.count({ where }),
        prisma.salesReturn.aggregate({
          where,
          _sum: { refundAmount: true },
        }),
      ]);

      const returnIds = returns.map((r) => r.id);
      const auditMap = new Map<string, { createdBy?: any; reversedBy?: any; logs: any[] }>();
      if (returnIds.length > 0 && prisma.auditLog?.findMany) {
        const logs = await prisma.auditLog.findMany({
          where: { entityType: "SALES_RETURN", entityId: { in: returnIds } },
          include: { user: { select: { id: true, name: true, email: true } } },
          orderBy: { createdAt: "asc" }
        });
        for (const log of logs) {
          if (!log.entityId) continue;
          const entry = auditMap.get(log.entityId) || { logs: [] };
          entry.logs.push({
            id: log.id,
            action: log.action,
            createdAt: log.createdAt,
            user: log.user || null
          });
          if (log.action === "SALES_RETURN_CREATED" && !entry.createdBy && log.user) {
            entry.createdBy = log.user;
          }
          if (
            (log.action === "SALES_RETURN_REVERSED" || log.action === "SALES_RETURN_CANCELLED") &&
            log.user
          ) {
            entry.reversedBy = log.user;
          }
          auditMap.set(log.entityId, entry);
        }
      }

      const enriched = returns.map((r) => {
        const audit = auditMap.get(r.id);
        return {
          ...r,
          createdBy: audit?.createdBy || null,
          reversedBy: audit?.reversedBy || null,
          auditLogs: audit?.logs || []
        };
      });

      res.status(200).json({
        success: true,
        data: enriched,
        meta: {
          total,
          page: pageNum,
          limit: take,
          totalPages: Math.ceil(total / take),
          totalRefundAmount: Number(agg._sum?.refundAmount || 0),
          fromDate: dateRange.fromDate || null,
          toDate: dateRange.toDate || null,
          timezone: "Asia/Karachi",
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async getReturnById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const id = String(req.params.id);

      const ret = await prisma.salesReturn.findFirst({
        where: { id, companyId },
        include: {
          store: { select: { id: true, name: true } },
          sale: {
            include: {
              customer: true,
              cashier: { select: { id: true, name: true, email: true, avatar: true } },
              registerSession: { select: { id: true, status: true } }
            }
          },
          items: {
            include: {
              product: true,
              saleItem: { include: { variant: true } }
            }
          }
        }
      });

      if (!ret) {
        res.status(404).json({ success: false, message: "Sales return record not found." });
        return;
      }

      const authorizedStore = resolveReadOnlyStoreScope(
        req.user!.role,
        req.user!.storeId,
        ret.storeId,
        "Forbidden: You cannot access returns from another store/branch."
      );
      if (authorizedStore && ret.storeId !== authorizedStore) {
        res.status(403).json({ success: false, message: "Forbidden: You cannot access returns from another store/branch." });
        return;
      }

      const logs = prisma.auditLog?.findMany
        ? await prisma.auditLog.findMany({
            where: { entityType: "SALES_RETURN", entityId: ret.id },
            include: { user: { select: { id: true, name: true, email: true } } },
            orderBy: { createdAt: "asc" }
          })
        : [];
      const createdLog = logs.find((l) => l.action === "SALES_RETURN_CREATED");
      const reversedLog = logs.find(
        (l) => l.action === "SALES_RETURN_REVERSED" || l.action === "SALES_RETURN_CANCELLED"
      );

      res.status(200).json({
        success: true,
        data: {
          ...ret,
          createdBy: createdLog?.user || null,
          reversedBy: reversedLog?.user || null,
          auditLogs: logs
        }
      });
    } catch (err) {
      next(err);
    }
  }

  async processReturn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const roleUpper = String(req.user!.role || "").trim().toUpperCase();
      const genuineSuperAdmin = roleUpper === "SUPER_ADMIN" && req.user!.isSystemRole === true;

      let storeId = "";
      if (genuineSuperAdmin) {
        storeId = req.body?.storeId || req.user!.storeId || "";
      } else {
        const assignedStoreId = String(req.user!.storeId || "").trim();
        if (!assignedStoreId) {
          res.status(403).json({
            success: false,
            message:
              "Forbidden: Your account has not been assigned an authorized branch. Please contact your administrator.",
          });
          return;
        }
        const reqStoreId = typeof req.body?.storeId === "string" ? req.body.storeId.trim() : "";
        if (reqStoreId && reqStoreId !== assignedStoreId) {
          res.status(403).json({
            success: false,
            message: "Forbidden: You cannot process returns for another store/branch.",
          });
          return;
        }
        storeId = assignedStoreId;
      }
      const cashierId = req.user!.id;

      const result = await saleService.processReturn(
        companyId,
        storeId,
        req.body,
        cashierId,
        req.user!.role,
        genuineSuperAdmin
      );
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async reverseReturn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const userId = req.user!.id;
      const returnId = String(req.params.id);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

      if (!reason || reason.length < 3) {
        res.status(400).json({
          success: false,
          message: "A clear cancellation/reversal reason (at least 3 characters) is required."
        });
        return;
      }

      const result = await saleService.reverseReturn(companyId, returnId, reason, userId);
      res.status(200).json({
        success: true,
        message: result.message,
        data: result.salesReturn
      });
    } catch (err) {
      next(err);
    }
  }

  async processExchange(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const companyId = req.user!.companyId;
      const storeId = isMultiBranchRole(req.user!.role)
        ? req.user!.storeId || req.body?.storeId || null
        : resolveAuthorizedStoreScope(
            req.user!.role,
            req.user!.storeId,
            req.body?.storeId,
            "Forbidden: You cannot process exchanges for another store/branch.",
            req.user!.branchScope
          ) || null;

      if (req.body?.originalSaleId && Array.isArray(req.body?.returnItems) && Array.isArray(req.body?.replacementItems)) {
        const result = await saleService.processProductExchange(
          companyId,
          storeId,
          req.user!.id,
          req.user!.role as any,
          req.body
        );
        res.status(201).json({ success: true, data: result });
        return;
      }

      const result = await saleService.processExchange(companyId, storeId || "", req.body);
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
}

export const saleController = new SaleController();
