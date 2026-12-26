import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { stockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";
import { inventoryService } from "../src/modules/inventory/inventory.service";

describe("Stock Count / Audit — Warehouse & Store Location Selection, RBAC & Adjustment Posting", () => {
  const companyId = "comp-cnt-1";
  const whMain = "wh-main-cnt";
  const storeAzam = "st-azam-cnt";
  const storeCanal = "st-canal-cnt";
  const whAzam = "wh-azam-inv";
  const prod1 = "prod-cnt-1";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Creates a Store stock count by resolving its linked inventory warehouse, calculates shortage, and displays Store location label", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({
      id: storeAzam,
      name: "Azam Market",
      code: "ST-01",
      isActive: true,
    } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      {
        id: whAzam,
        companyId,
        storeId: storeAzam,
        name: "Azam Market Store Inventory",
        code: "STR-INV-01",
        isActive: true,
      } as any,
    ]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: prod1, name: "Ladies Kurta", sku: "SKU-01", articleCode: "ART-01", costPrice: 1000, unit: { shortName: "Pcs", allowDecimal: false } } as any,
    ]);
    vi.spyOn(prisma.stockBalance, "findMany").mockResolvedValue([
      { productId: prod1, warehouseId: whAzam, quantity: 50 } as any,
    ]);
    const adjSpy = vi.spyOn(inventoryService, "createAdjustment");
    const createSpy = vi.spyOn(prisma.stockCount, "create").mockImplementation(async ({ data }: any) => ({
      id: "cnt-store-1",
      ...data,
      createdAt: new Date("2026-12-24T09:00:00.000Z"),
      warehouse: {
        id: whAzam,
        name: "Azam Market Store Inventory",
        code: "STR-INV-01",
        storeId: storeAzam,
        store: { id: storeAzam, name: "Azam Market", code: "ST-01" },
      },
      items: data.items.create.map((it: any, idx: number) => ({
        id: `ci-${idx}`,
        ...it,
        product: { id: prod1, name: "Ladies Kurta", sku: "SKU-01", articleCode: "ART-01", unit: { shortName: "Pcs" } },
      })),
    }) as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud-cnt-1" } as any);

    const res = await stockLifecycleService.createStockCount(
      companyId,
      {
        locationType: "STORE",
        storeId: storeAzam,
        countType: "SELECTED",
        notes: "Azam Market physical audit",
        items: [{ productId: prod1, physicalQty: 47, remarks: "3 missing" }],
      },
      "u-inv-central",
      { id: "u-inv-central", role: UserRole.INVENTORY, storeId: null, branchScope: "CENTRAL" }
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(res.warehouseId).toBe(whAzam);
    expect(res.locationType).toBe("STORE");
    expect(res.locationName).toBe("Azam Market");
    expect(res.locationLabel).toBe("Azam Market (Store)");
    expect(res.status).toBe("DRAFT");
    expect(res.items[0].systemQty).toBe(50);
    expect(res.items[0].physicalQty).toBe(47);
    expect(res.items[0].shortageQty).toBe(3);
    expect(res.items[0].excessQty).toBe(0);
    // Saving draft must NOT post stock adjustments
    expect(adjSpy).not.toHaveBeenCalled();
  });

  it("2. Rejects creating a Store stock count when the store has no active linked inventory warehouse", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({
      id: storeCanal,
      name: "Canal Point",
      code: "ST-02",
      isActive: true,
    } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([] as any);

    await expect(
      stockLifecycleService.createStockCount(
        companyId,
        {
          locationType: "STORE",
          storeId: storeCanal,
          items: [{ productId: prod1, physicalQty: 10 }],
        },
        "u-sa",
        { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null }
      )
    ).rejects.toThrow(/no active linked inventory warehouse/i);
  });

  it("3. Enforces branch RBAC: blocks store-assigned user from auditing another branch or Main Warehouse (403)", async () => {
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValue({
      id: whMain,
      companyId,
      storeId: null,
      name: "Main Warehouse",
      code: "WH-01",
      isActive: true,
      store: null,
    } as any);

    await expect(
      stockLifecycleService.createStockCount(
        companyId,
        {
          locationType: "WAREHOUSE",
          warehouseId: whMain,
          items: [{ productId: prod1, physicalQty: 20 }],
        },
        "u-cash-azam",
        { id: "u-cash-azam", role: UserRole.CASHIER, storeId: storeAzam, branchScope: "SINGLE_STORE" }
      )
    ).rejects.toThrow(/not authorized to create a stock count/i);
  });

  it("4. Approving a Store stock count posts variance strictly to the store's linked warehouse and blocks double-posting (409)", async () => {
    const draftCount = {
      id: "cnt-store-1",
      companyId,
      auditNumber: "AUD-20261224-1001",
      warehouseId: whAzam,
      countType: "SELECTED",
      status: "SUBMITTED",
      baselineAt: new Date("2026-12-24T08:00:00.000Z"),
      notes: "Audit",
      warehouse: {
        id: whAzam,
        name: "Azam Market Store Inventory",
        code: "STR-INV-01",
        storeId: storeAzam,
        store: { id: storeAzam, name: "Azam Market", code: "ST-01" },
      },
      items: [
        {
          id: "ci-1",
          productId: prod1,
          systemQty: 50,
          physicalQty: 47,
          shortageQty: 3,
          excessQty: 0,
          variance: -3,
          product: { id: prod1, name: "Ladies Kurta", costPrice: 1000 },
        },
      ],
    };

    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValue(draftCount as any);
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([] as any);
    const adjSpy = vi.spyOn(inventoryService, "createAdjustment").mockResolvedValue({ id: "adj-1" } as any);
    vi.spyOn(prisma.stockCount, "update").mockResolvedValue({
      ...draftCount,
      status: "ADJUSTMENT_POSTED",
      linkedAdjustmentId: "adj-1",
      approvedAt: new Date(),
    } as any);

    const approved = await stockLifecycleService.approveStockCount(
      companyId,
      "cnt-store-1",
      "u-sa",
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null }
    );

    expect(adjSpy).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        warehouseId: whAzam,
        type: "PHYSICAL_COUNT",
        items: [expect.objectContaining({ productId: prod1, type: "SUBTRACT", quantity: 3 })],
      }),
      "u-sa"
    );
    expect(approved.status).toBe("ADJUSTMENT_POSTED");
    expect(approved.locationLabel).toBe("Azam Market (Store)");

    // Second approval must fail with 409
    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValue({
      ...draftCount,
      status: "ADJUSTMENT_POSTED",
    } as any);
    await expect(
      stockLifecycleService.approveStockCount(companyId, "cnt-store-1", "u-sa", {
        id: "u-sa",
        role: UserRole.SUPER_ADMIN,
        storeId: null,
      })
    ).rejects.toThrow(/already been approved/i);
  });

  it("4. listStockCounts applies Asia/Karachi From/To date range filters on createdAt, rejects invalid ranges, and preserves branch RBAC", async () => {
    const findManySpy = vi.spyOn(prisma.stockCount, "findMany").mockResolvedValue([] as any);
    const countSpy = vi.spyOn(prisma.stockCount, "count").mockResolvedValue(0 as any);

    await stockLifecycleService.listStockCounts(
      companyId,
      { search: "Azam", fromDate: "2026-12-20", toDate: "2026-12-25" },
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null }
    );

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId,
          createdAt: {
            gte: new Date("2026-12-20T00:00:00.000+05:00"),
            lte: new Date("2026-12-25T23:59:59.999+05:00"),
          },
          OR: [
            { auditNumber: { contains: "Azam" } },
            { warehouse: { name: { contains: "Azam" } } },
            { warehouse: { store: { name: { contains: "Azam" } } } },
          ],
        }),
      })
    );
    expect(countSpy).toHaveBeenCalled();

    // Branch-assigned user retains storeId restriction alongside date range
    await stockLifecycleService.listStockCounts(
      companyId,
      { fromDate: "2026-12-25", toDate: "2026-12-25" },
      { id: "u-sm", role: UserRole.STORE_MANAGER, storeId: storeAzam }
    );
    expect(findManySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          warehouse: expect.objectContaining({ storeId: storeAzam }),
        }),
      })
    );

    // Invalid range: From > To rejects with 400
    await expect(
      stockLifecycleService.listStockCounts(
        companyId,
        { fromDate: "2026-12-26", toDate: "2026-12-25" },
        { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null }
      )
    ).rejects.toThrow(/From Date cannot be later than To Date/i);
  });
});
