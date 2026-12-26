import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { stockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";

describe("Stock Movement History — Server Filtering, Unit-Grouped Summary, RBAC & Historical Accuracy", () => {
  const companyId = "comp-smh-1";
  const storeAzam = "st-azam-1";
  const storeCanal = "st-canal-1";
  const whMain = "wh-main-1";
  const whAzam = "wh-azam-inv";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Returns unit-grouped summaries across full filtered dataset, store location labels, and null (not fabricated) missing historical fields", async () => {
    const sampleRows = [
      {
        id: "mv-1",
        productId: "p-1",
        warehouseId: whAzam,
        type: "TRANSFER_RECEIVE",
        quantity: 20,
        previousQuantity: 10,
        resultingQuantity: 30,
        stockBucket: "SELLABLE",
        referenceType: "STOCK_TRANSFER",
        referenceId: "trf-1",
        performedById: "u-1",
        notes: "Received from Main Warehouse",
        createdAt: new Date("2026-12-24T08:00:00.000Z"),
        product: {
          id: "p-1",
          name: "Ladies Kurta",
          articleCode: "ART-01",
          sku: "SKU-01",
          barcode: "BC-01",
          unit: { shortName: "Pcs" },
          category: { name: "Kurtas" },
          brand: { name: "M. Bilal" },
        },
        warehouse: {
          id: whAzam,
          name: "Azam Market Store Inventory",
          code: "STR-INV-01",
          storeId: storeAzam,
          store: { id: storeAzam, name: "Azam Market", code: "ST-01" },
        },
      },
      {
        id: "mv-2",
        productId: "p-2",
        warehouseId: whMain,
        type: "SALE",
        quantity: -5,
        previousQuantity: null,
        resultingQuantity: null,
        stockBucket: "SELLABLE",
        referenceType: "POS_SALE",
        referenceId: "sale-1",
        performedById: null,
        notes: null,
        createdAt: new Date("2026-12-24T07:00:00.000Z"),
        product: {
          id: "p-2",
          name: "Silk Fabric",
          articleCode: "ART-02",
          sku: "SKU-02",
          barcode: "BC-02",
          unit: { shortName: "Meters" },
          category: { name: "Fabrics" },
          brand: { name: "M. Bilal" },
        },
        warehouse: {
          id: whMain,
          name: "Main Warehouse",
          code: "WH-01",
          storeId: null,
          store: null,
        },
      },
    ];

    vi.spyOn(prisma.stockMovement, "findMany")
      .mockResolvedValueOnce(sampleRows as any)
      .mockResolvedValueOnce(
        [
          { type: "TRANSFER_RECEIVE", quantity: 20, product: { unit: { shortName: "Pcs" } } },
          { type: "SALE", quantity: -5, product: { unit: { shortName: "Meters" } } },
        ] as any
      );
    vi.spyOn(prisma.stockMovement, "count").mockResolvedValue(2);
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([
      { id: "u-1", name: "Saqib Mughal", email: "hmsaqibmughal@gmail.com" } as any,
    ]);

    const res = await stockLifecycleService.getEnhancedMovements(
      companyId,
      { page: 1, limit: 25 },
      { id: "u-1", role: UserRole.SUPER_ADMIN, storeId: null }
    );

    expect(res.items).toHaveLength(2);
    expect(res.items[0].locationType).toBe("STORE");
    expect(res.items[0].locationLabel).toBe("Azam Market (Store)");
    expect(res.items[0].performedBy).toBe("Saqib Mughal");

    // Historical unrecorded values must stay null / empty, NOT fabricated as 0 or "System"
    expect(res.items[1].locationType).toBe("WAREHOUSE");
    expect(res.items[1].locationLabel).toBe("Main Warehouse (Warehouse)");
    expect(res.items[1].previousQuantity).toBeNull();
    expect(res.items[1].resultingQuantity).toBeNull();
    expect(res.items[1].performedBy).toBeNull();
    expect(res.items[1].notes).toBe("");

    // Unit-grouped summary (never mixes Pcs and Meters)
    expect(res.summary.totalMovements).toBe(2);
    expect(res.summary.hasInternalTransfers).toBe(true);
    expect(res.summary.byUnit).toEqual([
      { unitName: "Pcs", totalIn: 20, totalOut: 0, netMovement: 20 },
      { unitName: "Meters", totalIn: 0, totalOut: 5, netMovement: -5 },
    ]);
  });

  it("2. Enforces branch RBAC: blocks single-store Cashier from querying another store's movements (403)", async () => {
    await expect(
      stockLifecycleService.getEnhancedMovements(
        companyId,
        { storeId: storeCanal },
        { id: "u-cash", role: UserRole.CASHIER, storeId: storeAzam, branchScope: "SINGLE_STORE" }
      )
    ).rejects.toThrow(/not authorized to view stock movements for another branch/i);
  });
});
