import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";
import {
  MIN_SELLING_PRICE_ERROR,
  assertProductSellingPriceNotBelowCost,
  assertLinesNotBelowCostPrice,
} from "../src/utils/minSellingPrice";
import { resolveReportDateBounds } from "../src/modules/reports/reports.muazzam.routes";
import { resolveAuthorizedStoreScope } from "../src/utils/branchScope";
import { ProductService } from "../src/modules/products/product.service";

describe("Muazzam SB Reports Upgrade & Global Minimum Selling Price Protection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. Global Minimum Selling Price Protection (All Roles)", () => {
    it("allows selling price equal to cost price (Cost 800, Selling 1000, Disc 200 -> Rs 800)", () => {
      expect(() => assertProductSellingPriceNotBelowCost(800, 800, "Kurta")).not.toThrow();
      expect(() =>
        assertLinesNotBelowCostPrice(
          [{ productName: "Kurta", quantity: 1, unitPrice: 1000, unitCostPrice: 800, lineDiscount: 200 }],
          0
        )
      ).not.toThrow();
    });

    it("blocks selling price below cost price (Cost 800, Selling 1000, Disc 201 -> Rs 799) with exact client message", () => {
      expect(() => assertProductSellingPriceNotBelowCost(799, 800, "Kurta")).toThrow(
        MIN_SELLING_PRICE_ERROR
      );
      expect(() =>
        assertLinesNotBelowCostPrice(
          [{ productName: "Kurta", quantity: 1, unitPrice: 1000, unitCostPrice: 800, lineDiscount: 201 }],
          0
        )
      ).toThrow(MIN_SELLING_PRICE_ERROR);
    });

    it("validates each product individually when overall discount is allocated proportionally", () => {
      // Item A: Selling 1000, Cost 800 (max margin 200). Item B: Selling 2000, Cost 1000 (max margin 1000).
      // Subtotal = 3000. Overall discount = 601 -> Item A share = (1000/3000)*601 = 200.33 -> effective price 799.67 < 800 -> BLOCKED
      // even though combined invoice profit is still positive!
      expect(() =>
        assertLinesNotBelowCostPrice(
          [
            { productName: "Kurta A", quantity: 1, unitPrice: 1000, unitCostPrice: 800, lineDiscount: 0 },
            { productName: "Shawl B", quantity: 1, unitPrice: 2000, unitCostPrice: 1000, lineDiscount: 0 },
          ],
          601
        )
      ).toThrow(MIN_SELLING_PRICE_ERROR);

      // Overall discount = 600 -> Item A share = 200 -> effective price 800 == cost -> ALLOWED
      expect(() =>
        assertLinesNotBelowCostPrice(
          [
            { productName: "Kurta A", quantity: 1, unitPrice: 1000, unitCostPrice: 800, lineDiscount: 0 },
            { productName: "Shawl B", quantity: 1, unitPrice: 2000, unitCostPrice: 1000, lineDiscount: 0 },
          ],
          600
        )
      ).not.toThrow();
    });

    it("blocks missing or zero cost price safely", () => {
      expect(() => assertProductSellingPriceNotBelowCost(1000, 0, "Kurta")).toThrow(
        /Cost price is missing or invalid/i
      );
      expect(() =>
        assertLinesNotBelowCostPrice(
          [{ productName: "Kurta", quantity: 1, unitPrice: 1000, unitCostPrice: null, lineDiscount: 0 }],
          0
        )
      ).toThrow(/Cost price is missing or invalid/i);
    });

    it("blocks ProductService.create when sellingPrice < costPrice (for ALL roles)", async () => {
      const service = new ProductService();
      await expect(
        service.create("comp-1", {
          name: "Below Cost Kurta",
          sku: "SKU-BC-1",
          costPrice: 800,
          sellingPrice: 799,
          taxRate: 0,
          taxType: "EXCLUSIVE",
          alertQuantity: 5,
        } as any)
      ).rejects.toThrow(MIN_SELLING_PRICE_ERROR);
    });
  });

  describe("2. Asia/Karachi Report Date Bounds (Daily / Weekly / Monthly / Custom / All)", () => {
    it("computes valid PKT start/end ISO boundaries for DAILY, WEEKLY, MONTHLY, CUSTOM, ALL", () => {
      const daily = resolveReportDateBounds({ period: "DAILY" });
      expect(daily.period).toBe("DAILY");
      expect(daily.start).toBeInstanceOf(Date);
      expect(daily.end).toBeInstanceOf(Date);
      expect(daily.startDateStr).toBe(daily.endDateStr);

      const weekly = resolveReportDateBounds({ period: "WEEKLY" });
      expect(weekly.period).toBe("WEEKLY");
      expect(weekly.start!.getTime()).toBeLessThan(weekly.end!.getTime());

      const monthly = resolveReportDateBounds({ period: "MONTHLY" });
      expect(monthly.period).toBe("MONTHLY");
      expect(monthly.startDateStr?.endsWith("-01")).toBe(true);

      const custom = resolveReportDateBounds({
        period: "CUSTOM",
        startDate: "2026-12-01",
        endDate: "2026-12-17",
      });
      expect(custom.startDateStr).toBe("2026-12-01");
      expect(custom.endDateStr).toBe("2026-12-17");
      expect(custom.start!.toISOString()).toBe("2026-11-30T19:00:00.000Z"); // 00:00:00+05:00
      expect(custom.end!.toISOString()).toBe("2026-12-17T18:59:59.999Z"); // 23:59:59.999+05:00

      const all = resolveReportDateBounds({ period: "ALL" });
      expect(all.start).toBeUndefined();
      expect(all.end).toBeUndefined();
    });
  });

  describe("3. Multi-Store Isolation for Reports", () => {
    it("blocks CASHIER from querying another store's report data with 403", () => {
      expect(() =>
        resolveAuthorizedStoreScope(
          UserRole.CASHIER,
          "store-canal",
          "store-azam",
          "Forbidden: You cannot view sales reports for another store/branch."
        )
      ).toThrow(/Forbidden/i);

      // Cashier requesting own store or omitted store resolves strictly to assigned store
      expect(resolveAuthorizedStoreScope(UserRole.CASHIER, "store-canal", undefined)).toBe("store-canal");
      expect(resolveAuthorizedStoreScope(UserRole.CASHIER, "store-canal", "store-canal")).toBe("store-canal");

      // Admin/Super Admin can view All Stores (undefined) or any specific store
      expect(resolveAuthorizedStoreScope(UserRole.ADMIN, null, undefined)).toBeUndefined();
      expect(resolveAuthorizedStoreScope(UserRole.SUPER_ADMIN, null, "store-azam")).toBe("store-azam");
    });
  });

  describe("4. Payment Report Handler Prisma Query Field Verification", () => {
    it("queries Payment using createdAt (never paidAt) and computes summary, method breakdown, and status breakdown", async () => {
      const { prisma } = await import("@dreamspos/database");
      const { reportsMuazzamRouter } = await import("../src/modules/reports/reports.muazzam.routes");

      const paymentSpy = vi.spyOn(prisma.payment, "findMany").mockResolvedValue([
        {
          id: "pay-1",
          saleId: "sale-1",
          method: "CASH",
          amount: 2500 as any,
          referenceNumber: "REF-1",
          createdAt: new Date("2026-12-17T10:00:00Z"),
          sale: {
            invoiceNumber: "INV-001",
            totalAmount: 2500,
            dueAmount: 0,
            paymentStatus: "PAID",
            store: { id: "st-1", name: "Canal Point" },
            customer: { id: "c-1", name: "Ali", phone: "0300" },
            cashier: { id: "u-1", name: "Cashier 1", email: "c@test.com" },
            registerSession: { register: { id: "r-1", name: "REG 01" } },
          },
        } as any,
      ]);
      vi.spyOn(prisma.customerPayment, "findMany").mockResolvedValue([]);
      vi.spyOn(prisma.salesReturn, "findMany").mockResolvedValue([]);
      vi.spyOn(prisma.sale, "findMany").mockResolvedValue([
        { id: "sale-1", totalAmount: 2500, paidAmount: 2500, dueAmount: 0, paymentStatus: "PAID" } as any,
      ]);
      vi.spyOn(prisma.store, "findMany").mockResolvedValue([{ id: "st-1", name: "Canal Point" } as any]);
      vi.spyOn(prisma.customer, "findMany").mockResolvedValue([]);
      vi.spyOn(prisma.user, "findMany").mockResolvedValue([]);
      vi.spyOn(prisma.cashRegister, "findMany").mockResolvedValue([]);
      vi.spyOn(prisma.company, "findUnique").mockResolvedValue({ name: "M. Bilal Collection" } as any);
      vi.spyOn(prisma.setting, "findMany").mockResolvedValue([]);

      const paymentLayer: any = (reportsMuazzamRouter as any).stack.find(
        (l: any) => l.route?.path === "/payments" && l.route?.methods?.get
      );
      expect(paymentLayer).toBeTruthy();
      const handler = paymentLayer.route.stack[paymentLayer.route.stack.length - 1].handle;

      const jsonSpy = vi.fn();
      const nextSpy = vi.fn();
      await handler(
        {
          user: { id: "admin-1", companyId: "comp-1", role: UserRole.SUPER_ADMIN, storeId: null },
          query: { period: "MONTHLY" },
        } as any,
        { json: jsonSpy } as any,
        nextSpy
      );

      expect(nextSpy).not.toHaveBeenCalled();
      expect(paymentSpy).toHaveBeenCalledTimes(1);
      const passedWhere = (paymentSpy.mock.calls[0][0] as any).where;
      expect(passedWhere.createdAt).toBeDefined();
      expect(passedWhere.paidAt).toBeUndefined();

      expect(jsonSpy).toHaveBeenCalledTimes(1);
      const body = jsonSpy.mock.calls[0][0];
      expect(body.success).toBe(true);
      expect(body.data.summary.totalPaymentsReceived).toBe(2500);
      expect(body.data.summary.netPaymentsReceived).toBe(2500);
      expect(body.data.paymentMethodBreakdown).toEqual([{ method: "CASH", count: 1, amount: 2500 }]);
      expect(body.data.rows).toHaveLength(1);
    });
  });
});
