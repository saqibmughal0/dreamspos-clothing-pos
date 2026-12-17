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

  it("8. Draft Stock Transfer snapshots product sellingPrice into unitPrice, validates non-negative price, and does NOT deduct stock", async () => {
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce({ id: mainWhId, name: "Main Warehouse", code: "WH-MAIN", isActive: true, storeId: null, store: null } as any)
      .mockResolvedValueOnce({ id: azamWhId, name: "Azam Market WH", code: "WH-AZAM", isActive: true, storeId: null, store: null } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([
      { ...mockProduct, sellingPrice: 7500, costPrice: 4000 },
    ] as any);
    const createSpy = vi.spyOn(prisma.stockTransfer, "create").mockResolvedValueOnce({
      id: "trf-snap-1",
      transferNumber: "ST-20261216-1234",
      status: "DRAFT",
      fromWarehouseId: mainWhId,
      toWarehouseId: azamWhId,
      fromWarehouse: { id: mainWhId, name: "Main Warehouse", store: null },
      toWarehouse: { id: azamWhId, name: "Azam Market WH", store: null },
      items: [
        {
          id: "ti-snap-1",
          productId,
          quantity: 10,
          unitCost: 4000,
          unitPrice: 7500,
          product: { ...mockProduct, sellingPrice: 7500 },
        },
      ],
    } as any);
    const balanceUpdateSpy = vi.spyOn(prisma.stockBalance, "updateMany");
    vi.spyOn(prisma.auditLog, "create").mockResolvedValueOnce({} as any);

    const draft = await service.createDraftTransfer(
      companyId,
      {
        fromWarehouseId: mainWhId,
        toWarehouseId: azamWhId,
        shippingCharge: 500,
        notes: "Seasonal restock",
        items: [{ productId, quantity: 10 }],
      },
      userId
    );

    expect(draft.status).toBe("DRAFT");
    expect(balanceUpdateSpy).not.toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          items: {
            create: [
              expect.objectContaining({
                productId,
                quantity: 10,
                unitCost: 4000,
                unitPrice: 7500,
              }),
            ],
          },
        }),
      })
    );

    // Reject negative unitPrice
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce({ id: mainWhId, name: "Main Warehouse", code: "WH-MAIN", isActive: true, storeId: null, store: null } as any)
      .mockResolvedValueOnce({ id: azamWhId, name: "Azam Market WH", code: "WH-AZAM", isActive: true, storeId: null, store: null } as any);
    vi.spyOn(prisma.product, "findMany").mockResolvedValueOnce([
      { ...mockProduct, sellingPrice: 7500, costPrice: 4000 },
    ] as any);

    await expect(
      service.createDraftTransfer(
        companyId,
        {
          fromWarehouseId: mainWhId,
          toWarehouseId: azamWhId,
          items: [{ productId, quantity: 10, unitPrice: -50 }],
        },
        userId
      )
    ).rejects.toThrow(/non-negative/i);
  });

  it("9. listTransfers preserves historical unitPrice snapshot and returns null for legacy records without recorded price", async () => {
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValueOnce([
      {
        id: "trf-hist-1",
        transferNumber: "ST-HIST-001",
        fromWarehouseId: mainWhId,
        toWarehouseId: azamWhId,
        fromWarehouse: { id: mainWhId, name: "Main Warehouse", code: "WH-MAIN", storeId: null, store: null },
        toWarehouse: { id: azamWhId, name: "Azam WH", code: "WH-AZAM", storeId: null, store: null },
        shippingCharge: 250,
        status: "COMPLETED",
        notes: null,
        dispatchedAt: new Date("2026-12-10T10:00:00Z"),
        completedAt: new Date("2026-12-10T12:00:00Z"),
        createdAt: new Date("2026-12-10T09:00:00Z"),
        items: [
          {
            id: "item-with-snap",
            productId: "p-1",
            variantId: null,
            quantity: 10,
            unitCost: 4000,
            unitPrice: 7500,
            subtotal: 40000,
            product: { id: "p-1", name: "Suit A", sku: "SKU-1", articleCode: "AD6123", sellingPrice: 9900 },
            variant: null,
          },
          {
            id: "item-legacy-null",
            productId: "p-2",
            variantId: null,
            quantity: 5,
            unitCost: 2000,
            unitPrice: null,
            subtotal: 10000,
            product: { id: "p-2", name: "Suit B", sku: "SKU-2", articleCode: "AD6124", sellingPrice: 8500 },
            variant: null,
          },
          {
            id: "item-zero-price",
            productId: "p-3",
            variantId: null,
            quantity: 2,
            unitCost: 0,
            unitPrice: 0,
            subtotal: 0,
            product: { id: "p-3", name: "Promo Sample", sku: "SKU-3", articleCode: "AD6125", sellingPrice: 500 },
            variant: null,
          },
        ],
      },
    ] as any);
    vi.spyOn(prisma.stockTransfer, "count").mockResolvedValueOnce(1);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([]);

    const result = await inventoryService.listTransfers(companyId, { page: 1, limit: 20 });
    expect(result.items).toHaveLength(1);
    // Recorded snapshot remains 7500 even though current product sellingPrice changed to 9900
    expect(result.items[0].items[0].unitPrice).toBe(7500);
    expect(result.items[0].items[0].currentSellingPrice).toBe(9900);
    // Historical record without recorded price stays null on unitPrice, while returning display-only currentSellingPrice
    expect(result.items[0].items[1].unitPrice).toBeNull();
    expect(result.items[0].items[1].currentSellingPrice).toBe(8500);
    // Valid zero price snapshot is preserved as 0 (not treated as missing)
    expect(result.items[0].items[2].unitPrice).toBe(0);
  });

  it("10. Destination-based Cashier receiving blocks sender, unrelated, and unassigned cashiers; allows destination cashier and records authenticated receiver identity + audit log", async () => {
    const canalToAzam = {
      id: transferId,
      companyId,
      transferNumber: "ST-CANAL-TO-AZAM-100",
      status: "IN_TRANSIT",
      fromWarehouseId: "wh-canal",
      toWarehouseId: "wh-azam",
      fromWarehouse: { id: "wh-canal", name: "Canal Point WH", storeId: "store-canal", store: { id: "store-canal", name: "Canal Point" } },
      toWarehouse: { id: "wh-azam", name: "Azam Market WH", storeId: "store-azam", store: { id: "store-azam", name: "Azam Market" } },
      items: [{ id: transferItemId, productId, quantity: 100, dispatchedQty: 100, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
    };

    // 10a. Sending cashier (Canal Point) blocked from receiving outgoing transfer
    const txSender: any = { stockTransfer: { findFirst: vi.fn().mockResolvedValue(canalToAzam) } };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txSender));
    await expect(
      service.receiveTransfer(
        companyId,
        transferId,
        { items: [{ transferItemId, actualReceivedQty: 100 }] },
        "cashier-canal",
        { id: "cashier-canal", role: "CASHIER", storeId: "store-canal", name: "Canal Cashier" }
      )
    ).rejects.toThrow(/outside your assigned store/i);

    // 10b. Unrelated third-store cashier blocked
    const txThird: any = { stockTransfer: { findFirst: vi.fn().mockResolvedValue(canalToAzam) } };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txThird));
    await expect(
      service.receiveTransfer(
        companyId,
        transferId,
        { items: [{ transferItemId, actualReceivedQty: 100 }] },
        "cashier-gulberg",
        { id: "cashier-gulberg", role: "CASHIER", storeId: "store-gulberg", name: "Gulberg Cashier" }
      )
    ).rejects.toThrow(/outside your assigned store/i);

    // 10c. Unassigned cashier blocked
    const txUnassigned: any = { stockTransfer: { findFirst: vi.fn().mockResolvedValue(canalToAzam) } };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txUnassigned));
    await expect(
      service.receiveTransfer(
        companyId,
        transferId,
        { items: [{ transferItemId, actualReceivedQty: 100 }] },
        "cashier-no-store",
        { id: "cashier-no-store", role: "CASHIER", storeId: null, name: "Unassigned Cashier" }
      )
    ).rejects.toThrow(/assigned/i);

    // 10d. Destination cashier (Azam Market) succeeds: +100 to Azam Market (200 -> 300), receiver name & audit log recorded
    const balanceUpsertSpy = vi.fn().mockResolvedValue({});
    const receiptCreateSpy = vi.fn().mockResolvedValue({ id: "rcv-azam-1", receiptNumber: "RCV-100", items: [] });
    const auditCreateSpy = vi.fn().mockResolvedValue({});
    const txDest: any = {
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue(canalToAzam),
        update: vi.fn().mockResolvedValue({ ...canalToAzam, status: "COMPLETED", receipts: [] }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 200 }),
        upsert: balanceUpsertSpy,
      },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      stockTransferItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          { id: transferItemId, productId, quantity: 100, dispatchedQty: 100, receivedSellableQty: 100, receivedDamagedQty: 0, missingResolvedQty: 0 },
        ]),
      },
      stockTransferReceipt: { create: receiptCreateSpy },
      auditLog: { create: auditCreateSpy },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txDest));
    vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValueOnce();

    const received = await service.receiveTransfer(
      companyId,
      transferId,
      { items: [{ transferItemId, actualReceivedQty: 100 }] },
      "cashier-azam",
      { id: "cashier-azam", role: "CASHIER", storeId: "store-azam", name: "Bilal Azam Cashier" }
    );

    expect(received.transfer.status).toBe("COMPLETED");
    expect(balanceUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ warehouseId: "wh-azam", quantity: 100 }),
        update: { quantity: { increment: 100 } },
      })
    );
    expect(receiptCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          receivedById: "cashier-azam",
          receivedByName: "Bilal Azam Cashier",
        }),
      })
    );
    expect(auditCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "STOCK_TRANSFER_RECEIVED",
          userId: "cashier-azam",
        }),
      })
    );
  });

  it("11. Resolve Missing enforces destination-store authorization for CASHIER (blocks sender & unrelated cashier; allows destination cashier and records audit log)", async () => {
    const canalToAzam = {
      id: transferId,
      companyId,
      transferNumber: "ST-CANAL-TO-AZAM-100",
      status: "RECEIVING_DISCREPANCY",
      fromWarehouseId: "wh-canal",
      toWarehouseId: "wh-azam",
      fromWarehouse: { id: "wh-canal", name: "Canal Point WH", storeId: "store-canal", store: { id: "store-canal", name: "Canal Point" } },
      toWarehouse: { id: "wh-azam", name: "Azam Market WH", storeId: "store-azam", store: { id: "store-azam", name: "Azam Market" } },
      items: [{ id: transferItemId, productId, quantity: 100, dispatchedQty: 100, receivedSellableQty: 95, receivedDamagedQty: 0, missingResolvedQty: 0, product: mockProduct }],
    };

    // Sending cashier blocked from resolving missing on destination's behalf
    const txSender: any = { stockTransfer: { findFirst: vi.fn().mockResolvedValue(canalToAzam) } };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txSender));
    await expect(
      service.resolveTransferDiscrepancy(
        companyId,
        transferId,
        { resolutionType: "APPROVED_LOSS_WRITEOFF", remarks: "Attempt by sender" },
        "cashier-canal",
        { id: "cashier-canal", role: "CASHIER", storeId: "store-canal", name: "Canal Cashier" }
      )
    ).rejects.toThrow(/another store/i);

    // Destination cashier succeeds
    const auditSpy = vi.fn().mockResolvedValue({});
    const txDest: any = {
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue(canalToAzam),
        update: vi.fn().mockResolvedValue({ ...canalToAzam, status: "COMPLETED", receipts: [] }),
      },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      stockTransferItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          { id: transferItemId, productId, quantity: 100, dispatchedQty: 100, receivedSellableQty: 95, receivedDamagedQty: 0, missingResolvedQty: 5 },
        ]),
      },
      stockTransferReceipt: { updateMany: vi.fn().mockResolvedValue({}) },
      auditLog: { create: auditSpy },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txDest));

    const resolved = await service.resolveTransferDiscrepancy(
      companyId,
      transferId,
      { resolutionType: "APPROVED_LOSS_WRITEOFF", remarks: "Confirmed 5 pcs short" },
      "cashier-azam",
      { id: "cashier-azam", role: "CASHIER", storeId: "store-azam", name: "Bilal Azam Cashier" }
    );

    expect(resolved.status).toBe("COMPLETED");
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "STOCK_TRANSFER_DISCREPANCY_RESOLVED",
          userId: "cashier-azam",
        }),
      })
    );
  });

  it("12. Canal Point -> Azam Market (1,000 Pcs): receive 950 + confirm 50 missing adds 950 to destination, creates UNRESOLVED MissingStockCase(50), and sets In-Transit pendingQty to 0 (no double counting)", async () => {
    const canalToAzam1000 = {
      id: transferId,
      companyId,
      transferNumber: "ST-CANAL-AZAM-1000",
      status: "IN_TRANSIT",
      fromWarehouseId: "wh-canal",
      toWarehouseId: "wh-azam",
      fromWarehouse: { id: "wh-canal", name: "Canal Point WH", storeId: "store-canal", store: { id: "store-canal", name: "Canal Point" } },
      toWarehouse: { id: "wh-azam", name: "Azam Market WH", storeId: "store-azam", store: { id: "store-azam", name: "Azam Market" } },
      items: [
        {
          id: transferItemId,
          productId,
          quantity: 1000,
          dispatchedQty: 1000,
          receivedSellableQty: 0,
          receivedDamagedQty: 0,
          missingReportedQty: 0,
          missingResolvedQty: 0,
          product: mockProduct,
        },
      ],
    };

    const balanceUpsertSpy = vi.fn().mockResolvedValue({});
    const missingCaseCreateSpy = vi.fn().mockResolvedValue({
      id: "mis-50",
      caseNumber: "MIS-20261217-1001-1",
      missingQty: 50,
      status: "UNRESOLVED",
    });
    const txReceive: any = {
      stockTransfer: {
        findFirst: vi.fn().mockResolvedValue(canalToAzam1000),
        update: vi.fn().mockResolvedValue({
          ...canalToAzam1000,
          status: "RECEIVING_DISCREPANCY",
          items: [
            {
              ...canalToAzam1000.items[0],
              receivedSellableQty: 950,
              missingReportedQty: 50,
            },
          ],
          receipts: [],
        }),
      },
      stockBalance: {
        findUnique: vi.fn().mockResolvedValue({ quantity: 0 }),
        upsert: balanceUpsertSpy,
      },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      stockTransferItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          {
            id: transferItemId,
            productId,
            quantity: 1000,
            dispatchedQty: 1000,
            receivedSellableQty: 950,
            receivedDamagedQty: 0,
            missingReportedQty: 50,
            missingResolvedQty: 0,
          },
        ]),
      },
      stockTransferReceipt: { create: vi.fn().mockResolvedValue({ id: "rcv-950", receiptNumber: "RCV-950", items: [] }) },
      missingStockCase: { create: missingCaseCreateSpy },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txReceive));
    vi.spyOn(stockNotificationsService, "dispatchPostCommit").mockResolvedValueOnce();

    const res = await service.receiveTransfer(
      companyId,
      transferId,
      {
        confirmMissing: true,
        items: [{ transferItemId, actualReceivedQty: 950, missingQty: 50, confirmMissing: true, remarks: "2 boxes missing" }],
      },
      "cashier-azam",
      { id: "cashier-azam", role: "CASHIER", storeId: "store-azam", name: "Azam Cashier" }
    );

    // 950 added to Azam Market sellable stock
    expect(balanceUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ warehouseId: "wh-azam", quantity: 950 }),
        update: { quantity: { increment: 950 } },
      })
    );
    // 50 recorded in MissingStockCase as UNRESOLVED
    expect(missingCaseCreateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          transferredQty: 1000,
          receivedQty: 950,
          missingQty: 50,
          status: "UNRESOLVED",
        }),
      })
    );
    // In-Transit pendingQty is 0 (no double counting with Missing Stock!)
    expect(res.transfer.pendingQty).toBe(0);
    expect(res.missingCases).toHaveLength(1);
  });

  it("13. Missing Stock resolution enforces role/destination rules (blocks sender cashier & blocks cashier write-off; supports partial UNRESOLVED -> PARTIALLY_RESOLVED -> RESOLVED)", async () => {
    const missingRecord = {
      id: "mis-50",
      caseNumber: "MIS-050",
      companyId,
      transferId,
      transferItemId,
      productId,
      fromWarehouseId: "wh-canal",
      toWarehouseId: "wh-azam",
      fromWarehouse: { id: "wh-canal", storeId: "store-canal", store: { id: "store-canal", name: "Canal Point" } },
      toWarehouse: { id: "wh-azam", storeId: "store-azam", store: { id: "store-azam", name: "Azam Market" } },
      missingQty: 50,
      resolvedQty: 0,
      status: "UNRESOLVED",
      transfer: { transferNumber: "ST-CANAL-AZAM-1000" },
      product: mockProduct,
    };

    // 13a. Destination cashier CANNOT approve inventory write-off (CONFIRMED_STOCK_LOSS)
    await expect(
      service.resolveMissingStockCase(
        companyId,
        "mis-50",
        { resolutionType: "CONFIRMED_STOCK_LOSS", resolvedQty: 50, remarks: "Write off", confirmed: true },
        "cashier-azam",
        { id: "cashier-azam", role: "CASHIER", storeId: "store-azam", name: "Azam Cashier" }
      )
    ).rejects.toThrow(/not authorized to approve inventory write-offs/i);

    // 13b. Sending cashier CANNOT resolve on behalf of destination store
    const txSender: any = { missingStockCase: { findFirst: vi.fn().mockResolvedValue(missingRecord) } };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txSender));
    await expect(
      service.resolveMissingStockCase(
        companyId,
        "mis-50",
        { resolutionType: "FOUND_AT_DESTINATION", resolvedQty: 20, remarks: "Sender attempt", confirmed: true },
        "cashier-canal",
        { id: "cashier-canal", role: "CASHIER", storeId: "store-canal", name: "Canal Cashier" }
      )
    ).rejects.toThrow(/another store/i);

    // 13c. Destination cashier partially resolves 20 of 50 via FOUND_AT_DESTINATION -> PARTIALLY_RESOLVED & +20 to Azam Market
    const balanceUpsertSpy = vi.fn().mockResolvedValue({});
    const caseUpdateSpy = vi.fn().mockResolvedValue({ id: "mis-50", resolvedQty: 20, status: "PARTIALLY_RESOLVED" });
    const txPartial: any = {
      missingStockCase: { findFirst: vi.fn().mockResolvedValue(missingRecord), update: caseUpdateSpy },
      stockBalance: { findUnique: vi.fn().mockResolvedValue({ quantity: 950 }), upsert: balanceUpsertSpy },
      stockMovement: { create: vi.fn().mockResolvedValue({}) },
      stockTransferItem: {
        update: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([
          { id: transferItemId, quantity: 1000, dispatchedQty: 1000, receivedSellableQty: 950, receivedDamagedQty: 0, missingReportedQty: 50, missingResolvedQty: 20 },
        ]),
      },
      stockTransfer: { update: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(txPartial));

    const partial = await service.resolveMissingStockCase(
      companyId,
      "mis-50",
      { resolutionType: "FOUND_AT_DESTINATION", resolvedQty: 20, remarks: "Found 20 pcs in back room", confirmed: true },
      "cashier-azam",
      { id: "cashier-azam", role: "CASHIER", storeId: "store-azam", name: "Azam Cashier" }
    );

    expect(partial.status).toBe("PARTIALLY_RESOLVED");
    expect(balanceUpsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { increment: 20 } },
      })
    );
  });
});
