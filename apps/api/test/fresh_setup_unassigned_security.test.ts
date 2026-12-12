import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";
import { prisma } from "@dreamspos/database";
import {
  resolveAuthorizedStoreScope,
  UNASSIGNED_STORE_SETUP_MESSAGE,
} from "../src/utils/branchScope";
import { PosService } from "../src/modules/pos/pos.service";
import { SalesOrderService } from "../src/modules/sales/salesOrder.service";

describe("Fresh-Setup Zero-Store & Unassigned-User Security Verification", () => {
  const posService = new PosService();
  const salesOrderService = new SalesOrderService();
  const companyId = "comp-fresh-1";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Unassigned Super Admin / Admin retains full multi-branch setup access when storeId is null", () => {
    expect(resolveAuthorizedStoreScope(UserRole.SUPER_ADMIN, null, undefined)).toBeUndefined();
    expect(resolveAuthorizedStoreScope(UserRole.SUPER_ADMIN, null, "store-new-1")).toBe("store-new-1");
    expect(resolveAuthorizedStoreScope(UserRole.ADMIN, null, undefined)).toBeUndefined();
  });

  it("2. Unassigned Cashier fails closed with exact setup guidance instead of omitting store filters", () => {
    expect(() =>
      resolveAuthorizedStoreScope(UserRole.CASHIER, null, undefined)
    ).toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);

    expect(() =>
      resolveAuthorizedStoreScope(UserRole.CASHIER, null, "store-other")
    ).toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);

    expect(() =>
      resolveAuthorizedStoreScope(UserRole.STORE_MANAGER, undefined, undefined)
    ).toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);
  });

  it("3. Zero-store installation: getRegisterContext returns clean empty stores for Super Admin and setup guidance for unassigned Cashier", async () => {
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.store, "findMany").mockResolvedValue([]);
    vi.spyOn(prisma.setting, "findFirst").mockResolvedValue(null);

    const adminCtx = await posService.getRegisterContext({
      companyId,
      userId: "user-sa",
      role: UserRole.SUPER_ADMIN,
      userStoreId: null,
    });
    expect(adminCtx.isMultiBranch).toBe(true);
    expect(adminCtx.eligibleStores).toEqual([]);
    expect(adminCtx.configurationError).toBeNull();
    expect(adminCtx.activeSession).toBeNull();

    const cashierCtx = await posService.getRegisterContext({
      companyId,
      userId: "user-csh",
      role: UserRole.CASHIER,
      userStoreId: null,
    });
    expect(cashierCtx.isMultiBranch).toBe(false);
    expect(cashierCtx.eligibleStores).toEqual([]);
    expect(cashierCtx.configurationError).toBe(UNASSIGNED_STORE_SETUP_MESSAGE);
  });

  it("4. Unassigned Cashier is blocked from reading latest receipts, single receipts, or company-wide sales summaries", async () => {
    vi.spyOn(prisma.cashRegisterSession, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.sale, "findFirst").mockResolvedValue({
      id: "sale-1",
      companyId,
      storeId: "store-other",
    } as any);

    await expect(
      posService.getLatestReceiptData({
        companyId,
        userId: "user-csh",
        role: UserRole.CASHIER,
        userStoreId: null,
      })
    ).rejects.toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);

    await expect(
      posService.getReceiptData("sale-1", companyId, {
        role: UserRole.CASHIER,
        userStoreId: null,
      })
    ).rejects.toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);

    await expect(
      posService.getTodaySalesSummary({
        companyId,
        userId: "user-csh",
        role: UserRole.CASHIER,
        userStoreId: null,
      })
    ).rejects.toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);
  });

  it("5. Unassigned Cashier is blocked from listing or creating Sales Orders across branches", async () => {
    await expect(
      salesOrderService.listOrders(companyId, { role: UserRole.CASHIER, userStoreId: null })
    ).rejects.toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);

    await expect(
      salesOrderService.createOrder(
        companyId,
        "user-csh",
        { role: UserRole.CASHIER, userStoreId: null },
        {
          storeId: "store-1",
          warehouseId: "wh-1",
          items: [{ productId: "prod-1", orderedQty: 1 }],
        }
      )
    ).rejects.toThrow(UNASSIGNED_STORE_SETUP_MESSAGE);
  });

  it("6. Safe branch assignment after setup: assigned Cashier resolves strictly to their new store and rejects other stores", () => {
    expect(resolveAuthorizedStoreScope(UserRole.CASHIER, "store-canal", undefined)).toBe("store-canal");
    expect(resolveAuthorizedStoreScope(UserRole.CASHIER, "store-canal", "store-canal")).toBe("store-canal");
    expect(() =>
      resolveAuthorizedStoreScope(UserRole.CASHIER, "store-canal", "store-azam")
    ).toThrow(/another store\/branch/i);
  });
});
