import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { errorHandler } from "../src/middleware/errorHandler";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { role: UserRole; userId?: string; storeId?: string | null; branchScope?: string | null }
) {
  const token = jwt.sign(
    {
      id: opts.userId || "viewer-user-1",
      companyId: "comp-1",
      storeId: opts.storeId !== undefined ? opts.storeId : null,
      branchScope: opts.branchScope || "SINGLE_STORE",
      role: opts.role,
      email: opts.role === UserRole.SUPER_ADMIN ? "hmsaqibmughal@gmail.com" : "viewer@test.local",
    },
    config.jwt.secret
  );
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: { authorization: `Bearer ${token}` },
      body: {},
      query: {},
      params: {},
    };
    const res: any = new EventEmitter();
    res.statusCode = 200;
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data: any) => {
      resolve({ status: res.statusCode, body: data });
      return res;
    };
    router.handle(req, res, (err: any) => {
      if (err) {
        errorHandler(err, req, res, () => {
          resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Stock Receiving Slip API — Read-Only, Authentic Receiver Identity, Partial Batches & RBAC", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const buildMockTransfer = (overrides: any = {}) => ({
    id: "tr-100",
    companyId: "comp-1",
    transferNumber: "TRF-2026-0100",
    status: "PARTIALLY_RECEIVED",
    fromWarehouseId: "wh-main",
    toWarehouseId: "wh-azam",
    fromWarehouse: { id: "wh-main", name: "Main Warehouse", storeId: null, store: null },
    toWarehouse: { id: "wh-azam", name: "Azam Market Store Inventory", storeId: "st-azam", store: { id: "st-azam", name: "Azam Market", code: "AZM" } },
    shippingCharge: 0,
    notes: "Urgent winter stock",
    dispatchedAt: new Date("2026-12-19T08:00:00Z"),
    completedAt: null,
    createdAt: new Date("2026-12-19T07:30:00Z"),
    items: [
      {
        id: "ti-1",
        productId: "prod-1",
        quantity: 100,
        dispatchedQty: 100,
        receivedSellableQty: 80,
        receivedDamagedQty: 5,
        missingReportedQty: 5,
        missingResolvedQty: 0,
        unitCost: 1200,
        subtotal: 120000,
        product: { id: "prod-1", name: "Embroidered Lawn", articleCode: "AD1920", sku: "SKU-AD1920", unit: { shortName: "Pcs" } },
      },
    ],
    receipts: [
      {
        id: "rcp-1",
        receiptNumber: "RCV-2026-0001",
        receivedById: "user-zeeshan",
        receivedByName: "M. Zeeshan",
        resolvedById: null,
        resolvedAt: null,
        hasDiscrepancy: true,
        discrepancyStatus: "PENDING",
        discrepancyResolution: null,
        notes: "Batch 1 checked at gate",
        createdAt: new Date("2026-12-19T10:15:00Z"),
        items: [
          {
            id: "ri-1",
            transferItemId: "ti-1",
            productId: "prod-1",
            actualReceivedQty: 55,
            damagedQty: 5,
            acceptedSellableQty: 50,
            missingQty: 5,
            remarks: "5 damaged in transit",
            product: { id: "prod-1", name: "Embroidered Lawn", articleCode: "AD1920", sku: "SKU-AD1920", unit: { shortName: "Pcs" } },
            transferItem: { dispatchedQty: 100, quantity: 100 },
          },
        ],
      },
      {
        id: "rcp-2",
        receiptNumber: "RCV-2026-0002",
        receivedById: "user-bilal",
        receivedByName: "Bilal Staff",
        resolvedById: null,
        resolvedAt: null,
        hasDiscrepancy: false,
        discrepancyStatus: "NONE",
        discrepancyResolution: null,
        notes: "Batch 2 received clean",
        createdAt: new Date("2026-12-19T14:30:00Z"),
        items: [
          {
            id: "ri-2",
            transferItemId: "ti-1",
            productId: "prod-1",
            actualReceivedQty: 30,
            damagedQty: 0,
            acceptedSellableQty: 30,
            missingQty: 0,
            remarks: "",
            product: { id: "prod-1", name: "Embroidered Lawn", articleCode: "AD1920", sku: "SKU-AD1920", unit: { shortName: "Pcs" } },
            transferItem: { dispatchedQty: 100, quantity: 100 },
          },
        ],
      },
    ],
    ...overrides,
  });

  it("1. Preserves original Transferred By & separate Received By identities across multiple partial batches even when reprinted by Super Admin", async () => {
    vi.spyOn(prisma.stockTransfer, "findFirst").mockResolvedValueOnce(buildMockTransfer() as any);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([
      {
        action: "STOCK_TRANSFER_DRAFT_CREATED",
        userId: "user-saqib",
        newValues: JSON.stringify({
          fromLocationType: "WAREHOUSE",
          toLocationType: "STORE",
          toStoreId: "st-azam",
          toStoreName: "Azam Market",
        }),
      },
      {
        action: "STOCK_TRANSFER_DISPATCHED",
        userId: "user-saqib",
        newValues: null,
      },
    ] as any);
    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([
      { id: "user-saqib", name: "Saqib Mughal", branchScope: "SINGLE_STORE", role: { name: "SUPER_ADMIN" }, store: null },
      { id: "user-zeeshan", name: "M. Zeeshan", branchScope: "SINGLE_STORE", role: { name: "CASHIER" }, store: { name: "Azam Market" } },
      { id: "user-bilal", name: "Bilal Staff", branchScope: "CENTRAL", role: { name: "INVENTORY" }, store: null },
    ] as any);

    const res = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.SUPER_ADMIN,
      userId: "another-admin-printing",
    });

    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.transferNumber).toBe("TRF-2026-0100");
    expect(data.fromLocationType).toBe("WAREHOUSE");
    expect(data.toLocationType).toBe("STORE");
    expect(data.toLocationName).toBe("Azam Market");
    expect(data.transferredByName).toBe("Saqib Mughal");
    expect(data.receiptCount).toBe(2);

    // Batch 1 preserves M. Zeeshan (Cashier, Azam Market) — NOT the printing Super Admin
    expect(data.receipts[0].receiptNumber).toBe("RCV-2026-0001");
    expect(data.receipts[0].receivedByName).toBe("M. Zeeshan");
    expect(data.receipts[0].receivedByRole).toBe("CASHIER");
    expect(data.receipts[0].receivingLocation).toBe("Azam Market");
    expect(data.receipts[0].verifiedByName).toBeNull();
    expect(data.receipts[0].summary.totalReceivedQty).toBe(50);
    expect(data.receipts[0].summary.totalDamagedQty).toBe(5);
    expect(data.receipts[0].summary.totalMissingQty).toBe(5);
    expect(data.receipts[0].summary.totalPendingQty).toBe(10);

    // Batch 2 preserves Bilal Staff (Central Inventory)
    expect(data.receipts[1].receiptNumber).toBe("RCV-2026-0002");
    expect(data.receipts[1].receivedByName).toBe("Bilal Staff");
    expect(data.receipts[1].receivedByRole).toBe("INVENTORY");
    expect(data.receipts[1].receivingLocation).toBe("Central (All Stores)");
    expect(data.receipts[1].summary.totalReceivedQty).toBe(30);

    // Ensure zero financial cost/price fields leaked on receipt items
    expect(data.receipts[0].items[0].unitCost).toBeUndefined();
    expect(data.receipts[0].items[0].subtotal).toBeUndefined();
  });

  it("2. Displays 'Not Recorded' for legacy receipts with no receiver identity and returns 404 when transfer has zero receipts", async () => {
    // Legacy receipt without receivedById or receivedByName
    vi.spyOn(prisma.stockTransfer, "findFirst").mockResolvedValueOnce(
      buildMockTransfer({
        receipts: [
          {
            id: "rcp-legacy",
            receiptNumber: "RCV-LEGACY-1",
            receivedById: null,
            receivedByName: null,
            resolvedById: null,
            resolvedAt: null,
            hasDiscrepancy: false,
            discrepancyStatus: "NONE",
            discrepancyResolution: null,
            notes: "",
            createdAt: new Date("2026-12-01T10:00:00Z"),
            items: [],
          },
        ],
      }) as any
    );
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([] as any);

    const legacyRes = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.INVENTORY,
      branchScope: "CENTRAL",
    });
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.body.data.transferredByName).toBe("Not Recorded");
    expect(legacyRes.body.data.receipts[0].receivedByName).toBe("Not Recorded");

    // Unreceived transfer -> 404
    vi.spyOn(prisma.stockTransfer, "findFirst").mockResolvedValueOnce(
      buildMockTransfer({ receipts: [] }) as any
    );
    const noReceiptRes = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.SUPER_ADMIN,
    });
    expect(noReceiptRes.status).toBe(404);
  });

  it("3. Enforces branch isolation: blocks unauthorized Cashier (403) and Accountant (403), allows destination Cashier and Central Inventory (200)", async () => {
    // Accountant -> 403 at inventoryRouter level
    const acctRes = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.ACCOUNTANT,
      branchScope: "CENTRAL",
    });
    expect(acctRes.status).toBe(403);

    // Unrelated branch Cashier (Canal Point trying to view Azam Market transfer) -> 403
    vi.spyOn(prisma.stockTransfer, "findFirst").mockResolvedValueOnce(buildMockTransfer() as any);
    const wrongCashierRes = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.CASHIER,
      storeId: "st-canal",
    });
    expect(wrongCashierRes.status).toBe(403);

    // Authorized destination Cashier (Azam Market) -> 200
    vi.spyOn(prisma.stockTransfer, "findFirst").mockResolvedValueOnce(buildMockTransfer() as any);
    vi.spyOn(prisma.auditLog, "findMany").mockResolvedValueOnce([] as any);
    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([] as any);
    const okCashierRes = await runRouter(inventoryRouter, "GET", "/receiving/tr-100/slip", {
      role: UserRole.CASHIER,
      storeId: "st-azam",
    });
    expect(okCashierRes.status).toBe(200);
  });
});
