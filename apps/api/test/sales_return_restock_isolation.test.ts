import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { UserRole } from "@dreamspos/shared";
import { config } from "../src/config";
import { saleRouter } from "../src/modules/sales/sale.routes";
import { saleService } from "../src/modules/sales/sale.service";
import { prisma } from "@dreamspos/database";

function makeToken(role: UserRole, storeId: string | null, isSystemRole = true) {
  return jwt.sign(
    {
      id: `user-${role}-${storeId || "none"}`,
      companyId: "comp-1",
      email: `${role.toLowerCase()}@bilalofficial.com`,
      role,
      storeId,
      isSystemRole,
    },
    config.jwt.secret
  );
}

async function runRouter(
  method: string,
  url: string,
  token: string,
  body: any = {}
): Promise<{ status: number; body: any }> {
  return await new Promise((resolve) => {
    const req: any = {
      method: method.toUpperCase(),
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: { authorization: `Bearer ${token}` },
      body,
      query: {},
      params: {},
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      setHeader() {},
    };
    saleRouter(req, res, (err: any) => {
      resolve({ status: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
  });
}

describe("Sales Return — Strict Branch-Based Restock Warehouse Isolation", () => {
  const canalCashierToken = makeToken(UserRole.CASHIER, "st-canal", true);
  const azamCashierToken = makeToken(UserRole.CASHIER, "st-azam", true);
  const canalAdminToken = makeToken(UserRole.ADMIN, "st-canal", true);
  const genuineSuperToken = makeToken(UserRole.SUPER_ADMIN, null, true);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. GET /returns/context isolates restock warehouses to ONLY the user's assigned branch (zero Azam Market / Main Warehouse for Canal Point Cashier & Admin; all active for Super Admin)", async () => {
    for (const token of [canalCashierToken, canalAdminToken]) {
      vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({ storeId: "st-canal" } as any);
      vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([{ id: "st-canal", name: "Canal Point", code: "ST-01" }] as any);
      vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
        { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" },
      ] as any);

      const res = await runRouter("GET", "/returns/context", token);
      expect(res.status).toBe(200);
      expect(res.body.data.isUnrestricted).toBe(false);
      expect(res.body.data.warehouses).toEqual([
        { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" },
      ]);
    }

    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({ storeId: "st-azam" } as any);
    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([{ id: "st-azam", name: "Azam Market", code: "ST-02" }] as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      { id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-02", storeId: "st-azam" },
    ] as any);
    const azamRes = await runRouter("GET", "/returns/context", azamCashierToken);
    expect(azamRes.status).toBe(200);
    expect(azamRes.body.data.warehouses.map((w: any) => w.id)).toEqual(["wh-azam"]);

    vi.spyOn(prisma.store, "findMany").mockResolvedValueOnce([
      { id: "st-canal", name: "Canal Point", code: "ST-01" },
      { id: "st-azam", name: "Azam Market", code: "ST-02" },
    ] as any);
    vi.spyOn(prisma.warehouse, "findMany").mockResolvedValueOnce([
      { id: "wh-azam", name: "Azam Market Store Inventory", code: "STR-02", storeId: "st-azam" },
      { id: "wh-canal", name: "Canal Point Store Inventory", code: "STR-01", storeId: "st-canal" },
      { id: "wh-main", name: "Main Warehouse", code: "WH-01", storeId: null },
    ] as any);
    const saRes = await runRouter("GET", "/returns/context", genuineSuperToken);
    expect(saRes.status).toBe(200);
    expect(saRes.body.data.isUnrestricted).toBe(true);
    expect(saRes.body.data.warehouses).toHaveLength(3);
  });

  it("2. processReturn rejects cross-branch invoice (403) and rejects unauthorized restock warehouse (Main Warehouse / Azam Market) (403) with zero stock mutation", async () => {
    const stockUpsertSpy = vi.fn();

    // Case A: Canal Point Cashier/Admin attempts to return an Azam Market invoice -> 403
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-azam-1",
            storeId: "st-azam",
            status: "COMPLETED",
            items: [],
            returns: [],
          }),
        },
        stockBalance: { upsert: stockUpsertSpy },
      };
      return fn(tx);
    });

    await expect(
      saleService.processReturn(
        "comp-1",
        "st-canal",
        {
          saleId: "sale-azam-1",
          refundMethod: "BANK_TRANSFER",
          items: [{ saleItemId: "si-1", quantity: 1, isRestocked: true }],
        } as any,
        undefined,
        UserRole.ADMIN,
        false
      )
    ).rejects.toThrow("cannot process returns for an invoice belonging to another store/branch");

    // Case B: Canal Point Cashier attempts to restock Canal Point invoice into Main Warehouse (storeId: null) -> 403
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => {
      const tx = {
        sale: {
          findFirst: vi.fn().mockResolvedValue({
            id: "sale-canal-1",
            storeId: "st-canal",
            status: "COMPLETED",
            items: [],
            returns: [],
          }),
        },
        warehouse: {
          findFirst: vi.fn().mockResolvedValue({
            id: "wh-main",
            name: "Main Warehouse",
            storeId: null,
            isActive: true,
          }),
        },
        stockBalance: { upsert: stockUpsertSpy },
      };
      return fn(tx);
    });

    await expect(
      saleService.processReturn(
        "comp-1",
        "st-canal",
        {
          saleId: "sale-canal-1",
          warehouseId: "wh-main",
          refundMethod: "BANK_TRANSFER",
          items: [{ saleItemId: "si-1", quantity: 1, isRestocked: true }],
        } as any,
        undefined,
        UserRole.CASHIER,
        false
      )
    ).rejects.toThrow("Selected restock warehouse is not authorized for your assigned branch");

    expect(stockUpsertSpy).not.toHaveBeenCalled();
  });
});
