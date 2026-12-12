import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { StockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";
import { stockNotificationsService } from "../src/modules/inventory/stockNotifications.service";
import { inventoryService } from "../src/modules/inventory/inventory.service";

describe("Multi-Branch Stock Lifecycle: Draft, Dispatch, In-Transit, Receiving, Audits, Damaged & Notifications", () => {
  const service = new StockLifecycleService();
  const companyId = "11111111-1111-4111-8111-111111111111";
  const mainWhId = "22222222-2222-4222-8222-222222222201";
  const azamWhId = "22222222-2222-4222-8222-222222222202";
  const productId = "33333333-3333-4333-8333-333333333301";
  const transferId = "44444444-4444-4444-8444-444444444401";
  const transferItemId = "55555555-5555-4555-8555-555555555501";
  const userId = "66666666-6666-4666-8666-666666666601";

  const mockProduct = {
    id: productId,
    companyId,
    name: "Silk Kurta",
    articleCode: "ART-2026-01",
    sku: "KRT-001",
    costPrice: 1000,
    unit: { shortName: "Pcs", allowDecimal: false },
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Draft transfer creation validates whole-number Pcs and does NOT deduct physical inventory", async () => {
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce({ id: mainWhId, name: "Main Warehouse" } as any)
      .mockResolvedValueOnce({ id: azamWhId, name: "Azam Market" } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([mockProduct] as any);
    const balanceUpdateSpy = vi.spyOn(prisma.stockBalance, "updateMany");
    vi.spyOn(prisma.stockTransfer, "create").mockResolvedValueOnce({
      id: transferId,
      transferNumber: "ST-20261211-1001",
      fromWarehouseId: mainWhId,
      toWarehouseId: azamWhId,
      fromWarehouse: { name: "Main Warehouse" },
      toWarehouse: { name: "Azam Market" },
      status: "DRAFT",
      items: [{ id: transferItemId, productId, quantity: 500, dispatchedQty: 0, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
      createdAt: new Date(),
    } as any);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValueOnce({} as any);

    const draft = await service.createDraftTransfer(
      companyId,
      { fromWarehouseId: mainWhId, toWarehouseId: azamWhId, items: [{ productId, quantity: 500 }] },
      userId
    );

    expect(draft.status).toBe("DRAFT");
    expect(draft.pendingQty).toBe(0);
    expect(balanceUpdateSpy).not.toHaveBeenCalled();
  });

  it("2. Rejects fractional quantities for Piece/Pcs products", async () => {
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce({ id: mainWhId, name: "Main Warehouse" } as any)
      .mockResolvedValueOnce({ id: azamWhId, name: "Azam Market" } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([mockProduct] as any);

    await expect(
      service.createDraftTransfer(
        companyId,
        { fromWarehouseId: mainWhId, toWarehouseId: azamWhId, items: [{ productId, quantity: 2.5 }] },
        userId
      )
    ).rejects.toThrow(/Whole-number quantities are required/i);
  });

  it("3. Dispatch deducts source stock ONCE, enters IN_TRANSIT (never adds destination stock yet), and dispatches post-commit notification", async () => {
    const deductSpy = vi.fn().mockResolvedValue({ count: 1 });
    const destUpsertSpy = vi.fn();
    const movementSpy = vi.fn().mockResolvedValue({});
    const notifSpy = vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValueOnce();

    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: transferId,
          transferNumber: "ST-20261211-1001",
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          fromWarehouse: { name: "Main Warehouse" },
          toWarehouse: { name: "Azam Market" },
          status: "DRAFT",
          items: [{ id: transferItemId, productId, quantity: 500, product: mockProduct }],
        }),
        update: vi.fn().mockResolvedValue({
          id: transferId,
          transferNumber: "ST-20261211-1001",
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          fromWarehouse: { name: "Main Warehouse" },
          toWarehouse: { name: "Azam Market" },
          status: "IN_TRANSIT",
          dispatchedAt: new Date(),
          items: [{ id: transferItemId, productId, quantity: 500, dispatchedQty: 500, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
          receipts: [],
          createdAt: new Date(),
        }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 1000 }),
        updateMany: deductSpy,
        upsert: destUpsertSpy,
      },
      stockTransferItem: { update: vi.fn().mockResolvedValue({}) },
      stockMovement: { create: movementSpy },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await service.dispatchTransfer(companyId, transferId, userId);

    expect(res.status).toBe("IN_TRANSIT");
    expect(res.pendingQty).toBe(500);
    expect(deductSpy).toHaveBeenCalledTimes(1);
    expect(destUpsertSpy).not.toHaveBeenCalled();
    expect(movementSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: "TRANSFER_DISPATCH", quantity: -500, previousQuantity: 1000, resultingQuantity: 500 }),
      })
    );
    expect(notifSpy).toHaveBeenCalledWith(expect.objectContaining({ eventType: "STOCK_DISPATCHED" }));
  });

  it("4. Stock Receiving (500 dispatched, 495 actual, 3 damaged) => +492 destination sellable, +3 DamagedStock, 5 unresolved in-transit", async () => {
    const destUpsertSpy = vi.fn().mockResolvedValue({});
    const damagedCreateSpy = vi.fn().mockResolvedValue({});
    const sourceDeductSpy = vi.fn();
    vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValueOnce();

    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: transferId,
          transferNumber: "ST-20261211-1001",
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          fromWarehouse: { name: "Main Warehouse" },
          toWarehouse: { name: "Azam Market" },
          status: "IN_TRANSIT",
          items: [{ id: transferItemId, productId, quantity: 500, dispatchedQty: 500, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
        }),
        update: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: transferId,
          transferNumber: "ST-20261211-1001",
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          fromWarehouse: { name: "Main Warehouse" },
          toWarehouse: { name: "Azam Market" },
          status: data.status,
          items: [{ id: transferItemId, productId, quantity: 500, dispatchedQty: 500, receivedSellableQty: 492, receivedDamagedQty: 3, missingResolvedQty: 0, product: mockProduct }],
          receipts: [],
          createdAt: new Date(),
        })),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 200 }),
        upsert: destUpsertSpy,
        updateMany: sourceDeductSpy,
      },
      damagedStock: { create: damagedCreateSpy },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      stockTransferItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          { id: transferItemId, productId, quantity: 500, dispatchedQty: 500, receivedSellableQty: 492, receivedDamagedQty: 3, missingResolvedQty: 0 },
        ]),
      },
      stockTransferReceipt: {
        create: vi.fn().mockResolvedValue({ id: "rcv-1", receiptNumber: "RCV-1", hasDiscrepancy: true }),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await service.receiveTransfer(
      companyId,
      transferId,
      { items: [{ transferItemId, actualReceivedQty: 495, damagedQty: 3, damageReason: "Transport Damage" }] },
      userId
    );

    expect(destUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { increment: 492 } },
      })
    );
    expect(damagedCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ quantity: 3, remainingQty: 3, source: "STOCK_RECEIVING" }),
      })
    );
    expect(sourceDeductSpy).not.toHaveBeenCalled(); // Never deduct source a second time!
    expect(res.transfer.status).toBe("RECEIVING_DISCREPANCY");
    expect(res.transfer.pendingQty).toBe(5);
  });

  it("5. Rejects over-receiving beyond remaining dispatched quantity", async () => {
    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue({
          id: transferId,
          transferNumber: "ST-1",
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          fromWarehouse: { name: "Main" },
          toWarehouse: { name: "Azam" },
          status: "PARTIALLY_RECEIVED",
          items: [{ id: transferItemId, productId, quantity: 500, dispatchedQty: 500, receivedSellableQty: 495, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    await expect(
      service.receiveTransfer(companyId, transferId, { items: [{ transferItemId, actualReceivedQty: 10, damagedQty: 0 }] }, userId)
    ).rejects.toThrow(/exceeds remaining pending dispatched quantity \(5\)/i);
  });

  it("6. Stock Count Approval reconciles concurrent POS sales since baselineAt and posts via existing inventoryService.createAdjustment", async () => {
    // Baseline systemQty = 200; concurrent sale of -10 happened after baselineAt => expectedNow = 190
    // Physical count = 185 => net variance = -5 (NOT -15!)
    vi.spyOn(prisma.stockCount, "findFirst").mockResolvedValueOnce({
      id: "cnt-1",
      auditNumber: "AUD-1",
      warehouseId: mainWhId,
      warehouse: { name: "Main Warehouse" },
      status: "SUBMITTED",
      baselineAt: new Date("2026-12-11T10:00:00Z"),
      items: [{ id: "ci-1", productId, systemQty: 200, physicalQty: 185, product: mockProduct }],
    } as any);
    vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValueOnce([
      { productId, quantity: -10 },
    ] as any);
    const adjSpy = vi.spyOn(inventoryService, "createAdjustment").mockResolvedValueOnce({ id: "adj-1" } as any);
    vi.spyOn(prisma.stockCount, "update").mockResolvedValueOnce({
      id: "cnt-1",
      auditNumber: "AUD-1",
      warehouseId: mainWhId,
      warehouse: { name: "Main Warehouse" },
      status: "ADJUSTMENT_POSTED",
      linkedAdjustmentId: "adj-1",
      items: [],
    } as any);
    vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValueOnce();

    const approved = await service.approveStockCount(companyId, "cnt-1", userId);

    expect(approved.status).toBe("ADJUSTMENT_POSTED");
    expect(adjSpy).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        warehouseId: mainWhId,
        type: "PHYSICAL_COUNT",
        items: [{ productId, type: "SUBTRACT", quantity: 5, unitCost: 1000 }],
      }),
      userId
    );
  });

  it("7. Damaged Stock Write-Off deducts damaged remainingQty WITHOUT deducting sellable StockBalance a second time", async () => {
    const sellableUpsertSpy = vi.fn();
    const dmgUpdateSpy = vi.fn().mockResolvedValue({ id: "dmg-1", remainingQty: 0, resolutionStatus: "WRITTEN_OFF" });
    const tx: any = {
      damagedStock: {
        findFirst: vi.fn().mockResolvedValue({
          id: "dmg-1",
          damageNumber: "DMG-001",
          warehouseId: azamWhId,
          productId,
          quantity: 3,
          remainingQty: 3,
          product: mockProduct,
        }),
        update: dmgUpdateSpy,
      },
      stockBalance: { upsert: sellableUpsertSpy },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));

    const res = await service.resolveDamagedStock(
      companyId,
      "dmg-1",
      { action: "WRITE_OFF", quantity: 3, remarks: "Confirmed irreparable water damage" },
      userId
    );

    expect(res.resolutionStatus).toBe("WRITTEN_OFF");
    expect(sellableUpsertSpy).not.toHaveBeenCalled();
  });
});
