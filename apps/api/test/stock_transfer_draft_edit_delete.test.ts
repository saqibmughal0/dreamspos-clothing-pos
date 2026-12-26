import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { inventoryRouter } from "../src/modules/inventory/inventory.routes";
import { stockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";

function runRouter(
  router: any,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: any; query?: Record<string, string> } = {}
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url: path,
      originalUrl: path,
      path,
      headers: opts.headers || {},
      body: opts.body || {},
      query: opts.query || {},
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
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Stock Transfer DRAFT-Only Edit & Delete — Atomic Status Guard, RBAC & Audit Trail", () => {
  const companyId = "comp-draft-1";
  const whMain = "wh-main-1";
  const whBranchA = "wh-store-a";
  const whBranchB = "wh-store-b";
  const storeA = "store-a-1";
  const storeB = "store-b-1";
  const prod1 = "prod-1";
  const prod2 = "prod-2";
  const trfId = "trf-draft-100";

  const superAdminToken = jwt.sign(
    { id: "u-sa", companyId, storeId: null, role: UserRole.SUPER_ADMIN, email: "hmsaqibmughal@gmail.com" },
    config.jwt.secret
  );
  const accountantToken = jwt.sign(
    { id: "u-acc", companyId, storeId: null, branchScope: "CENTRAL", role: UserRole.ACCOUNTANT, email: "acc@test.local" },
    config.jwt.secret
  );
  const otherBranchCashierToken = jwt.sign(
    { id: "u-cash-b", companyId, storeId: storeB, branchScope: "SINGLE_STORE", role: UserRole.CASHIER, email: "cashb@test.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Updates a DRAFT transfer atomically (changing locations, items, quantities & notes) preserving ID/refNumber/createdAt, zero stock movement, and recording audit log", async () => {
    const originalCreatedAt = new Date("2026-12-20T08:00:00.000Z");

    vi.spyOn(prisma.warehouse, "findFirst").mockImplementation(async ({ where }: any) => {
      if (where?.id === whMain) {
        return { id: whMain, companyId, name: "Main Warehouse", code: "WH-MAIN", isActive: true, storeId: null, store: null } as any;
      }
      return null;
    });
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({
      id: storeA,
      name: "Azam Market",
      code: "AZM",
      isActive: true,
    } as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValue([
      { id: whBranchA, companyId, storeId: storeA, name: "Azam Market Store Inventory", code: "STR-INV-AZM", isActive: true } as any,
    ]);
    vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      { id: prod1, name: "Kurta A", sku: "SKU-1", costPrice: 1000, sellingPrice: 2000, unit: { shortName: "Pcs", allowDecimal: false } } as any,
      { id: prod2, name: "Suit B", sku: "SKU-2", costPrice: 1500, sellingPrice: 3000, unit: { shortName: "Pcs", allowDecimal: false } } as any,
    ]);

    const auditCreateMock = vi.fn().mockResolvedValue({ id: "audit-upd-1" });
    const stockBalanceSpy = vi.fn();
    const stockMovementCreateSpy = vi.fn();
    const deleteItemsMock = vi.fn().mockResolvedValue({ count: 1 });
    const updateTransferMock = vi.fn().mockResolvedValue({
      id: trfId,
      companyId,
      transferNumber: "ST-20261220-1234",
      status: "DRAFT",
      fromWarehouseId: whMain,
      toWarehouseId: whBranchA,
      shippingCharge: 250,
      notes: "Updated draft remarks",
      createdAt: originalCreatedAt,
      fromWarehouse: { id: whMain, name: "Main Warehouse", code: "WH-MAIN", store: null },
      toWarehouse: { id: whBranchA, name: "Azam Market Store Inventory", code: "STR-INV-AZM", store: { id: storeA, name: "Azam Market", code: "AZM" } },
      items: [
        { id: "ti-new-1", productId: prod1, quantity: 12, dispatchedQty: 0, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, unitCost: 1000, unitPrice: 2000, subtotal: 12000, product: { id: prod1, name: "Kurta A", sku: "SKU-1", unit: { shortName: "Pcs" } } },
        { id: "ti-new-2", productId: prod2, quantity: 5, dispatchedQty: 0, receivedSellableQty: 0, receivedDamagedQty: 0, missingResolvedQty: 0, unitCost: 1500, unitPrice: 3000, subtotal: 7500, product: { id: prod2, name: "Suit B", sku: "SKU-2", unit: { shortName: "Pcs" } } },
      ],
    });

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([{ id: trfId }]),
        stockTransfer: {
          findFirst: vi.fn().mockResolvedValue({
            id: trfId,
            companyId,
            transferNumber: "ST-20261220-1234",
            status: "DRAFT",
            fromWarehouseId: whBranchB,
            toWarehouseId: whMain,
            shippingCharge: 0,
            notes: "Initial draft",
            createdAt: originalCreatedAt,
            fromWarehouse: { id: whBranchB, storeId: storeB, store: { id: storeB, name: "Canal Point", isActive: true } },
            toWarehouse: { id: whMain, storeId: null, store: null },
            items: [{ id: "ti-old-1", productId: prod1, quantity: 4 }],
          }),
          update: updateTransferMock,
        },
        stockTransferItem: { deleteMany: deleteItemsMock },
        stockMovement: { count: vi.fn().mockResolvedValue(0), create: stockMovementCreateSpy },
        stockTransferReceipt: { count: vi.fn().mockResolvedValue(0) },
        missingStockCase: { count: vi.fn().mockResolvedValue(0) },
        stockBalance: { update: stockBalanceSpy, upsert: stockBalanceSpy },
        auditLog: { create: auditCreateMock },
      })
    );

    const res = await stockLifecycleService.updateDraftTransfer(
      companyId,
      trfId,
      {
        fromLocationType: "WAREHOUSE",
        fromWarehouseId: whMain,
        toLocationType: "STORE",
        toStoreId: storeA,
        shippingCharge: 250,
        notes: "Updated draft remarks",
        items: [
          { productId: prod1, quantity: 12, unitCost: 1000, unitPrice: 2000 },
          { productId: prod2, quantity: 5, unitCost: 1500, unitPrice: 3000 },
        ],
      },
      "u-sa",
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null, branchScope: "CENTRAL" }
    );

    expect(res.id).toBe(trfId);
    expect(res.transferNumber).toBe("ST-20261220-1234");
    expect(res.status).toBe("DRAFT");
    expect(res.createdAt).toBe(originalCreatedAt.toISOString());
    expect(res.updatedAt).toBeTruthy();
    expect(res.fromLocationType).toBe("WAREHOUSE");
    expect(res.toLocationType).toBe("STORE");
    expect(deleteItemsMock).toHaveBeenCalledWith({ where: { transferId: trfId } });
    expect(updateTransferMock).toHaveBeenCalledTimes(1);
    expect(stockBalanceSpy).not.toHaveBeenCalled();
    expect(stockMovementCreateSpy).not.toHaveBeenCalled();
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "u-sa",
          action: "STOCK_TRANSFER_DRAFT_UPDATED",
          entityType: "STOCK_TRANSFER",
          entityId: trfId,
        }),
      })
    );
  });

  it("2. Deletes a DRAFT transfer atomically with zero physical stock impact and writes STOCK_TRANSFER_DRAFT_DELETED audit log", async () => {
    const deleteItemsMock = vi.fn().mockResolvedValue({ count: 2 });
    const deleteTransferMock = vi.fn().mockResolvedValue({ id: trfId });
    const auditCreateMock = vi.fn().mockResolvedValue({ id: "audit-del-1" });
    const stockBalanceSpy = vi.fn();

    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([{ id: trfId }]),
        stockTransfer: {
          findFirst: vi.fn().mockResolvedValue({
            id: trfId,
            companyId,
            transferNumber: "ST-20261220-1234",
            status: "DRAFT",
            fromWarehouseId: whMain,
            toWarehouseId: whBranchA,
            fromWarehouse: { id: whMain, storeId: null },
            toWarehouse: { id: whBranchA, storeId: storeA },
            items: [{ id: "ti-1", quantity: 10 }, { id: "ti-2", quantity: 5 }],
          }),
          delete: deleteTransferMock,
        },
        stockTransferItem: { deleteMany: deleteItemsMock },
        stockMovement: { count: vi.fn().mockResolvedValue(0) },
        stockTransferReceipt: { count: vi.fn().mockResolvedValue(0) },
        missingStockCase: { count: vi.fn().mockResolvedValue(0) },
        stockBalance: { update: stockBalanceSpy, upsert: stockBalanceSpy },
        auditLog: { create: auditCreateMock },
      })
    );

    const res = await stockLifecycleService.deleteDraftTransfer(
      companyId,
      trfId,
      "u-sa",
      { id: "u-sa", role: UserRole.SUPER_ADMIN, storeId: null }
    );

    expect(res.deleted).toBe(true);
    expect(res.id).toBe(trfId);
    expect(res.transferNumber).toBe("ST-20261220-1234");
    expect(res.message).toBe("Draft stock transfer deleted successfully.");
    expect(deleteItemsMock).toHaveBeenCalledWith({ where: { transferId: trfId } });
    expect(deleteTransferMock).toHaveBeenCalledWith({ where: { id: trfId } });
    expect(stockBalanceSpy).not.toHaveBeenCalled();
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "u-sa",
          action: "STOCK_TRANSFER_DRAFT_DELETED",
          entityType: "STOCK_TRANSFER",
          entityId: trfId,
        }),
      })
    );
  });

  it("3. Rejects editing or deleting non-DRAFT transfers (IN_TRANSIT, PARTIALLY_RECEIVED, COMPLETED, REVERSED) with HTTP 409", async () => {
    for (const status of ["IN_TRANSIT", "DISPATCHED", "PARTIALLY_RECEIVED", "COMPLETED", "REVERSED", "CANCELLED"]) {
      vi.spyOn(prisma.warehouse, "findFirst").mockImplementation(async ({ where }: any) => {
        if (where?.id === whMain) return { id: whMain, companyId, name: "Main WH", isActive: true, store: null } as any;
        if (where?.id === whBranchA) return { id: whBranchA, companyId, name: "Branch A", isActive: true, store: null } as any;
        return null;
      });
      vi.spyOn(prisma.product, "findMany").mockResolvedValue([
        { id: prod1, name: "Kurta A", costPrice: 1000, sellingPrice: 2000, unit: { shortName: "Pcs", allowDecimal: false } } as any,
      ]);
      vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
        cb({
          $queryRaw: vi.fn().mockResolvedValue([{ id: trfId }]),
          stockTransfer: {
            findFirst: vi.fn().mockResolvedValue({
              id: trfId,
              companyId,
              transferNumber: "ST-20261220-9999",
              status,
              fromWarehouseId: whMain,
              toWarehouseId: whBranchA,
              fromWarehouse: { id: whMain, storeId: null },
              toWarehouse: { id: whBranchA, storeId: storeA },
              items: [],
            }),
          },
          stockMovement: { count: vi.fn().mockResolvedValue(0) },
          stockTransferReceipt: { count: vi.fn().mockResolvedValue(0) },
          missingStockCase: { count: vi.fn().mockResolvedValue(0) },
        })
      );

      const editRes = await runRouter(inventoryRouter, "PUT", `/transfers/${trfId}`, {
        headers: { authorization: `Bearer ${superAdminToken}` },
        body: {
          fromLocationType: "WAREHOUSE",
          fromWarehouseId: whMain,
          toLocationType: "WAREHOUSE",
          toWarehouseId: whBranchA,
          items: [{ productId: prod1, quantity: 3 }],
        },
      });
      expect(editRes.status).toBe(409);
      expect(editRes.body.message).toMatch(/Only DRAFT stock transfers can be edited/i);

      const delRes = await runRouter(inventoryRouter, "DELETE", `/transfers/${trfId}`, {
        headers: { authorization: `Bearer ${superAdminToken}` },
      });
      expect(delRes.status).toBe(409);
      expect(delRes.body.message).toMatch(/Only DRAFT stock transfers can be deleted/i);
    }
  });

  it("4. Blocks deleting a transfer that already has stock movements or receiving receipts with HTTP 409", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([{ id: trfId }]),
        stockTransfer: {
          findFirst: vi.fn().mockResolvedValue({
            id: trfId,
            companyId,
            transferNumber: "ST-20261220-7777",
            status: "DRAFT",
            fromWarehouseId: whMain,
            toWarehouseId: whBranchA,
            fromWarehouse: { id: whMain, storeId: null },
            toWarehouse: { id: whBranchA, storeId: storeA },
            items: [],
          }),
        },
        stockMovement: { count: vi.fn().mockResolvedValue(1) },
        stockTransferReceipt: { count: vi.fn().mockResolvedValue(0) },
        missingStockCase: { count: vi.fn().mockResolvedValue(0) },
      })
    );

    const delRes = await runRouter(inventoryRouter, "DELETE", `/transfers/${trfId}`, {
      headers: { authorization: `Bearer ${superAdminToken}` },
    });
    expect(delRes.status).toBe(409);
    expect(delRes.body.message).toMatch(/posted inventory transactions/i);
  });

  it("5. Enforces RBAC and branch scope: blocks ACCOUNTANT (403) and blocks other-branch CASHIER (403)", async () => {
    // Accountant blocked at router level
    const accEdit = await runRouter(inventoryRouter, "PUT", `/transfers/${trfId}`, {
      headers: { authorization: `Bearer ${accountantToken}` },
      body: { fromWarehouseId: whMain, toWarehouseId: whBranchA, items: [{ productId: prod1, quantity: 1 }] },
    });
    expect(accEdit.status).toBe(403);

    const accDel = await runRouter(inventoryRouter, "DELETE", `/transfers/${trfId}`, {
      headers: { authorization: `Bearer ${accountantToken}` },
    });
    expect(accDel.status).toBe(403);

    // Other-branch cashier blocked from deleting Branch A's draft
    vi.spyOn(prisma, "$transaction").mockImplementation(async (cb: any) =>
      cb({
        $queryRaw: vi.fn().mockResolvedValue([{ id: trfId }]),
        stockTransfer: {
          findFirst: vi.fn().mockResolvedValue({
            id: trfId,
            companyId,
            transferNumber: "ST-20261220-5555",
            status: "DRAFT",
            fromWarehouseId: whBranchA,
            toWarehouseId: whMain,
            fromWarehouse: { id: whBranchA, storeId: storeA },
            toWarehouse: { id: whMain, storeId: null },
            items: [],
          }),
        },
      })
    );

    const cashierDel = await runRouter(inventoryRouter, "DELETE", `/transfers/${trfId}`, {
      headers: { authorization: `Bearer ${otherBranchCashierToken}` },
    });
    expect(cashierDel.status).toBe(403);
    expect(cashierDel.body.message).toMatch(/not authorized to delete/i);
  });
});
