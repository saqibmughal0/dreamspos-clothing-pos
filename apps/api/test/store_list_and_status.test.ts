import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { catalogRouter } from "../src/modules/catalog/catalog.routes";
import {
  resolveAuthorizedRegisterForOpen,
  resolveWarehouseForStore,
} from "../src/utils/branchScope";
import { PosService } from "../src/modules/pos/pos.service";
import { SalesOrderService } from "../src/modules/sales/salesOrder.service";
import { PurchaseService } from "../src/modules/purchases/purchase.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { StockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";

function runCatalogRouter(
  method: string,
  path: string,
  opts: { role?: UserRole; body?: any; query?: Record<string, string> } = {}
) {
  const token = jwt.sign(
    {
      id: "user-admin-1",
      companyId: "comp-1",
      storeId: null,
      role: opts.role || UserRole.ADMIN,
      email: "admin@test.local",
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
    catalogRouter.handle(req, res, (err: any) => {
      if (err) {
        resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

describe("Store Management — Live Stock Aggregation & Functional Active/Inactive Status", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. GET /stores aggregates linked warehouses via single grouped query, excludes unassigned central warehouse, and isolates branch balances", async () => {
    vi.spyOn(prisma.store, "findMany").mockResolvedValue([
      {
        id: "store-canal",
        companyId: "comp-1",
        name: "Canal Road",
        code: "STR-CR",
        isActive: true,
        registers: [],
        // Two linked warehouses for Canal Road
        warehouses: [
          { id: "wh-cr-1", name: "Canal Main Stockroom", code: "WH-CR1", isActive: true },
          { id: "wh-cr-2", name: "Canal Annex", code: "WH-CR2", isActive: true },
        ],
      },
      {
        id: "store-azam",
        companyId: "comp-1",
        name: "Azam Market",
        code: "STR-AZ",
        isActive: true,
        registers: [],
        warehouses: [{ id: "wh-az-1", name: "Azam Stockroom", code: "WH-AZ1", isActive: true }],
      },
      {
        id: "store-new",
        companyId: "comp-1",
        name: "New Branch",
        code: "STR-NEW",
        isActive: true,
        registers: [],
        warehouses: [],
      },
    ] as any);

    // Note: Central warehouse "wh-central" (storeId=null) has 9000 Pcs and is NOT queried under any store
    const groupBySpy = vi.spyOn(prisma.stockBalance, "groupBy").mockResolvedValue([
      { warehouseId: "wh-cr-1", _sum: { quantity: 280 } }, // e.g., 300 received - 20 sold
      { warehouseId: "wh-cr-2", _sum: { quantity: 170 } },
      { warehouseId: "wh-az-1", _sum: { quantity: 600 } },
    ] as any);

    const res = await runCatalogRouter("GET", "/stores");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(groupBySpy).toHaveBeenCalledTimes(1);
    expect(groupBySpy).toHaveBeenCalledWith({
      by: ["warehouseId"],
      where: {
        warehouseId: { in: ["wh-cr-1", "wh-cr-2", "wh-az-1"] },
        product: { companyId: "comp-1" },
      },
      _sum: { quantity: true },
    });

    const items = res.body.data.items;
    expect(items[0]).toMatchObject({ id: "store-canal", totalStock: 450, linkedWarehouseCount: 2, isActive: true });
    expect(items[1]).toMatchObject({ id: "store-azam", totalStock: 600, linkedWarehouseCount: 1, isActive: true });
    expect(items[2]).toMatchObject({ id: "store-new", totalStock: 0, linkedWarehouseCount: 0, isActive: true });
  });

  it("2. resolveWarehouseForStore prioritizes persisted storeId FK over name matching", async () => {
    const tx = {
      warehouse: {
        findMany: vi.fn().mockResolvedValue([
          { id: "wh-central", name: "Canal Road Central", code: "CENTRAL", storeId: null, isActive: true },
          { id: "wh-linked", name: "Warehouse Alpha", code: "WH-A", storeId: "store-canal", isActive: true },
        ]),
      },
      store: {
        findFirst: vi.fn().mockResolvedValue({ id: "store-canal", name: "Canal Road", code: "CR" }),
      },
    };

    const resolved = await resolveWarehouseForStore(tx, "comp-1", "store-canal");
    expect(resolved?.id).toBe("wh-linked");
  });

  it("3. PUT /stores/:id blocks deactivation while open shifts exist, and preserves stock/registers when deactivated cleanly", async () => {
    vi.spyOn(prisma.store, "findFirst").mockResolvedValue({
      id: "store-1",
      companyId: "comp-1",
      name: "Canal Road",
      isActive: true,
    } as any);
    vi.spyOn(prisma.cashRegisterSession, "count").mockResolvedValueOnce(1);

    const blocked = await runCatalogRouter("PUT", "/stores/store-1", {
      body: { name: "Canal Road", isActive: false },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/active cash register shift/i);

    // Once shift is closed (0 open shifts), deactivation succeeds without touching stock or registers
    vi.spyOn(prisma.cashRegisterSession, "count").mockResolvedValueOnce(0);
    const updateSpy = vi.spyOn(prisma.store, "update").mockResolvedValue({
      id: "store-1",
      companyId: "comp-1",
      name: "Canal Road",
      isActive: false,
    } as any);
    const stockDeleteSpy = vi.spyOn(prisma.stockBalance, "deleteMany");
    const regDeleteSpy = vi.spyOn(prisma.cashRegister, "deleteMany");

    const okDeactivate = await runCatalogRouter("PUT", "/stores/store-1", {
      body: { name: "Canal Road", isActive: false },
    });
    expect(okDeactivate.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "store-1" }, data: expect.objectContaining({ isActive: false }) })
    );
    expect(stockDeleteSpy).not.toHaveBeenCalled();
    expect(regDeleteSpy).not.toHaveBeenCalled();

    // Reactivating restores active status cleanly
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({
      id: "store-1",
      companyId: "comp-1",
      name: "Canal Road",
      isActive: false,
    } as any);
    vi.spyOn(prisma.store, "update").mockResolvedValueOnce({
      id: "store-1",
      companyId: "comp-1",
      name: "Canal Road",
      isActive: true,
    } as any);
    const reactivated = await runCatalogRouter("PUT", "/stores/store-1", {
      body: { name: "Canal Road", isActive: true },
    });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.data.isActive).toBe(true);
  });

  it("4. Inactive store blocks new register shift, POS checkout, Sales Order, Purchase, and inbound Stock Transfer", async () => {
    // 4a. Cashier assigned to inactive store cannot open a shift (no fallback to another branch)
    const txInactiveStore = {
      store: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      resolveAuthorizedRegisterForOpen(txInactiveStore, {
        companyId: "comp-1",
        userId: "u-csh",
        role: UserRole.CASHIER,
        userStoreId: "store-inactive",
      })
    ).rejects.toThrow(/inactive/i);

    // 4b. POS checkout rejects inactive store
    const posService = new PosService();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        cashRegisterSession: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sess-1",
            register: { id: "reg-1", storeId: "store-inactive", store: { id: "store-inactive", isActive: false } },
          }),
        },
      })
    );
    await expect(
      posService.checkout("comp-1", "u-csh", {
        storeId: "store-inactive",
        items: [{ productId: "p-1", quantity: 1, unitPrice: 1000 }],
        payments: [{ method: "CASH", amount: 1000 }],
      } as any)
    ).rejects.toThrow(/inactive/i);

    // 4c. Sales Order creation rejects inactive store
    const soService = new SalesOrderService();
    vi.spyOn(prisma.store, "findFirst").mockResolvedValueOnce({ id: "store-inactive", name: "Old Branch", isActive: false } as any);
    vi.spyOn(prisma.warehouse, "findFirst").mockResolvedValueOnce({ id: "wh-1", name: "Main WH", isActive: true } as any);
    await expect(
      soService.createOrder(
        "comp-1",
        "u-admin",
        { role: UserRole.ADMIN, userStoreId: null },
        { storeId: "store-inactive", warehouseId: "wh-1", items: [{ productId: "p-1", orderedQty: 1 }] }
      )
    ).rejects.toThrow(/inactive/i);

    // 4d. Purchase creation rejects warehouse linked to an inactive store
    const purchaseService = new PurchaseService();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        supplier: { findFirst: vi.fn().mockResolvedValue({ id: "sup-1" }) },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({
            id: "wh-branch",
            isActive: true,
            store: { id: "store-inactive", name: "Old Branch", isActive: false },
          }),
        },
      })
    );
    await expect(
      purchaseService.createPurchase("comp-1", {
        supplierId: "sup-1",
        warehouseId: "wh-branch",
        items: [{ productId: "p-1", quantity: 5, unitCost: 100 }],
      } as any)
    ).rejects.toThrow(/inactive/i);

    // 4e. Inbound Stock Transfer rejects destination warehouse linked to an inactive store
    const invService = new InventoryService();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) =>
      fn({
        warehouse: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ id: "wh-central", isActive: true })
            .mockResolvedValueOnce({
              id: "wh-branch",
              isActive: true,
              store: { id: "store-inactive", name: "Old Branch", isActive: false },
            }),
        },
      })
    );
    await expect(
      invService.createTransfer("comp-1", {
        fromWarehouseId: "wh-central",
        toWarehouseId: "wh-branch",
        items: [{ productId: "p-1", quantity: 2 }],
      } as any)
    ).rejects.toThrow(/inactive/i);

    // 4f. Draft Stock Transfer (Stock Lifecycle) also rejects destination warehouse linked to an inactive store
    const lcService = new StockLifecycleService();
    vi.spyOn(prisma.warehouse, "findFirst")
      .mockResolvedValueOnce({ id: "wh-central", isActive: true } as any)
      .mockResolvedValueOnce({
        id: "wh-branch",
        isActive: true,
        store: { id: "store-inactive", name: "Old Branch", isActive: false },
      } as any);
    await expect(
      lcService.createDraftTransfer("comp-1", {
        fromWarehouseId: "wh-central",
        toWarehouseId: "wh-branch",
        items: [{ productId: "p-1", quantity: 2 }],
      })
    ).rejects.toThrow(/inactive/i);
  });
});
