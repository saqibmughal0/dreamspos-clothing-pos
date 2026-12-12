import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { inventoryService } from "../src/modules/inventory/inventory.service";

describe("Manage Stock — Inventory Valuation & Movement Isolation", () => {
  const companyA = "aaaa1111-1111-4111-8111-111111111111";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Returns company-scoped stock breakdown with warehouses, variants, status, and mismatch detection", async () => {
    vi.spyOn(prisma.stockTransfer, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.damagedStock, "findMany").mockResolvedValue([] as any);
    const findManySpy = vi.spyOn(prisma.product, "findMany").mockResolvedValue([
      {
        id: "prod-1",
        companyId: companyA,
        name: "Product-1",
        sku: "SKU-001",
        articleCode: "ART-01",
        image: null,
        alertQuantity: 5,
        costPrice: 3000,
        sellingPrice: 6000,
        updatedAt: new Date(),
        category: { name: "Silk" },
        unit: { shortName: "Pc" },
        variants: [
          { id: "var-1", sku: "SKU-001-BLK-M", size: "M", color: "Black", stockQty: 4, isActive: true },
        ],
        stockBalances: [
          { warehouseId: "wh-1", quantity: 4, warehouse: { id: "wh-1", name: "Main Warehouse" } },
        ],
      },
      {
        id: "prod-2",
        companyId: companyA,
        name: "Mismatch Shirt",
        sku: "SKU-002",
        articleCode: "ART-02",
        image: null,
        alertQuantity: 2,
        costPrice: 1000,
        sellingPrice: 2000,
        updatedAt: new Date(),
        category: { name: "Cotton" },
        unit: { shortName: "Pc" },
        variants: [
          { id: "var-2", sku: "SKU-002-WHT-L", size: "L", color: "White", stockQty: 5, isActive: true },
        ],
        stockBalances: [
          { warehouseId: "wh-1", quantity: 3, warehouse: { id: "wh-1", name: "Main Warehouse" } },
        ],
      },
    ] as any);

    const result = await inventoryService.getValuation(companyA);

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: companyA, isActive: true },
      })
    );
    expect(result.items).toHaveLength(2);
    expect(result.items[0].quantity).toBe(4);
    expect(result.items[0].stockStatus).toBe("Low Stock");
    expect(result.items[0].stockMismatch).toBe(false);
    expect(result.items[0].warehouses[0].warehouseName).toBe("Main Warehouse");
    expect(result.items[1].stockMismatch).toBe(true);
    expect(result.items[1].warehouseStock).toBe(3);
    expect(result.items[1].variantStock).toBe(5);
  });

  it("2. Scopes stock movements query strictly by product.companyId", async () => {
    const findManySpy = vi.spyOn(prisma.stockMovement, "findMany").mockResolvedValue([] as any);
    const countSpy = vi.spyOn(prisma.stockMovement, "count").mockResolvedValue(0);

    const res = await inventoryService.getMovements(companyA, { page: 1, limit: 20 });

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          product: { companyId: companyA },
        }),
      })
    );
    expect(countSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          product: { companyId: companyA },
        }),
      })
    );
    expect(res.items).toEqual([]);
  });
});
