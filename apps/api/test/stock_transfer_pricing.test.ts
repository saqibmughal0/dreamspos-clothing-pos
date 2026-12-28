import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  DEFAULT_STOCK_TRANSFER_PRICING_CONFIG,
  getStockTransferPricingLabel,
  MissingTransferPriceError,
  normalizeStockTransferPricingConfig,
  resolveProductTransferPrice,
  resolveTransferItemsPricing,
} from "../src/utils/stockTransferPricing";
import { SettingsService } from "../src/modules/settings/settings.service";
import { StockLifecycleService } from "../src/modules/inventory/stockLifecycle.service";
import { InventoryService } from "../src/modules/inventory/inventory.service";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";

describe("Stock Transfer Pricing Control — Engine, Settings & Lifecycle", () => {
  const sampleProduct = {
    id: "prod-ad3078",
    name: "Embroidered Suit",
    sku: "SKU-AD3078",
    articleCode: "AD3078",
    costPrice: 4000,
    superWholesalePrice: 4200,
    wholesalePrice: 4500,
    sellingPrice: 8300,
  };

  it("1. Defaults to OFF with Wholesale Price selected", () => {
    expect(DEFAULT_STOCK_TRANSFER_PRICING_CONFIG).toEqual({
      enabled: false,
      defaultPricingCategory: "WHOLESALE",
    });
    expect(normalizeStockTransferPricingConfig(null)).toEqual({
      enabled: false,
      defaultPricingCategory: "WHOLESALE",
    });
  });

  it("2. Feature OFF preserves existing behavior (client unitPrice or sellingPrice, null pricingBasis)", () => {
    const map = new Map([[sampleProduct.id, sampleProduct]]);
    const resDefault = resolveTransferItemsPricing(
      { enabled: false, defaultPricingCategory: "WHOLESALE" },
      map,
      [{ productId: sampleProduct.id, quantity: 10 }]
    );
    expect(resDefault.pricingBasis).toBeNull();
    expect(resDefault.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(8300);
    expect(resDefault.resolvedByProductId.get(sampleProduct.id)?.appliedPricingCategory).toBeNull();

    const resClient = resolveTransferItemsPricing(
      { enabled: false, defaultPricingCategory: "WHOLESALE" },
      map,
      [{ productId: sampleProduct.id, quantity: 10, unitPrice: 7900 }]
    );
    expect(resClient.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(7900);
  });

  it("3. Feature ON enforces Wholesale, Super Wholesale, Cost, and Retail prices and ignores client overrides", () => {
    const map = new Map([[sampleProduct.id, sampleProduct]]);

    const wholesale = resolveTransferItemsPricing(
      { enabled: true, defaultPricingCategory: "WHOLESALE" },
      map,
      [{ productId: sampleProduct.id, quantity: 376, unitPrice: 99999 }]
    );
    expect(wholesale.pricingBasis).toBe("WHOLESALE");
    expect(wholesale.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(4500);
    expect(wholesale.resolvedByProductId.get(sampleProduct.id)?.subtotal).toBe(1692000);
    expect(wholesale.resolvedByProductId.get(sampleProduct.id)?.appliedPricingCategory).toBe("WHOLESALE");
    // Cost price remains untouched
    expect(wholesale.resolvedByProductId.get(sampleProduct.id)?.unitCost).toBe(4000);

    const superWh = resolveTransferItemsPricing(
      { enabled: true, defaultPricingCategory: "SUPER_WHOLESALE" },
      map,
      [{ productId: sampleProduct.id, quantity: 10, unitPrice: 1234 }]
    );
    expect(superWh.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(4200);
    expect(superWh.resolvedByProductId.get(sampleProduct.id)?.subtotal).toBe(42000);

    const cost = resolveTransferItemsPricing(
      { enabled: true, defaultPricingCategory: "COST" },
      map,
      [{ productId: sampleProduct.id, quantity: 5, unitPrice: 8300 }]
    );
    expect(cost.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(4000);
    expect(cost.resolvedByProductId.get(sampleProduct.id)?.subtotal).toBe(20000);

    const retail = resolveTransferItemsPricing(
      { enabled: true, defaultPricingCategory: "RETAIL" },
      map,
      [{ productId: sampleProduct.id, quantity: 2, unitPrice: 100 }]
    );
    expect(retail.resolvedByProductId.get(sampleProduct.id)?.unitPrice).toBe(8300);
    expect(retail.resolvedByProductId.get(sampleProduct.id)?.subtotal).toBe(16600);
  });

  it("4. Blocks missing configured price without silent fallback & lists all affected products in bulk", () => {
    const missingA = { ...sampleProduct, id: "p-a", articleCode: "AD3078", wholesalePrice: null };
    const missingB = { ...sampleProduct, id: "p-b", articleCode: "AD3099", wholesalePrice: null };
    const validC = { ...sampleProduct, id: "p-c", articleCode: "AD3100", wholesalePrice: 4500 };

    const singleCheck = resolveProductTransferPrice(missingA, "WHOLESALE");
    expect(singleCheck.valid).toBe(false);
    if (!singleCheck.valid) {
      expect(singleCheck.detail.message).toBe(
        "Wholesale Price is not configured for product AD3078. Please configure the Wholesale Price before confirming this stock transfer."
      );
    }

    const map = new Map([
      [missingA.id, missingA],
      [missingB.id, missingB],
      [validC.id, validC],
    ]);

    try {
      resolveTransferItemsPricing(
        { enabled: true, defaultPricingCategory: "WHOLESALE" },
        map,
        [
          { productId: missingA.id, quantity: 2 },
          { productId: validC.id, quantity: 3 },
          { productId: missingB.id, quantity: 4 },
        ]
      );
      expect.fail("Should have thrown MissingTransferPriceError");
    } catch (err: any) {
      expect(err).toBeInstanceOf(MissingTransferPriceError);
      expect(err.statusCode).toBe(400);
      expect(err.code).toBe("MISSING_TRANSFER_PRICE");
      expect(err.missingProducts.map((m: any) => m.articleCode)).toEqual(["AD3078", "AD3099"]);
      expect(err.message).toContain("AD3078");
      expect(err.message).toContain("AD3099");
    }
  });

  it("5. Explicitly configured zero price is distinguished from missing null price", () => {
    const zeroPriceProd = { ...sampleProduct, wholesalePrice: 0 };
    const res = resolveProductTransferPrice(zeroPriceProd, "WHOLESALE");
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.unitPrice).toBe(0);
    }
  });

  it("6. Super Admin only enforcement, category preservation when OFF, and audit logging", async () => {
    const settingsStore = new Map<string, string>();
    const auditLogs: any[] = [];

    const origFindMany = prisma.setting.findMany;
    const origFindUnique = prisma.setting.findUnique;
    const origUpsert = prisma.setting.upsert;
    const origAuditCreate = prisma.auditLog.create;

    try {
      (prisma.setting as any).findMany = vi.fn(async ({ where }: any) => {
        const out: any[] = [];
        for (const [k, v] of settingsStore.entries()) {
          if (k.startsWith(`${where.companyId}::BUSINESS::`)) {
            out.push({ companyId: where.companyId, group: "BUSINESS", key: k.split("::")[2], value: v });
          }
        }
        return out;
      });
      (prisma.setting as any).findUnique = vi.fn(async ({ where }: any) => {
        const key = `${where.companyId_group_key.companyId}::${where.companyId_group_key.group}::${where.companyId_group_key.key}`;
        const val = settingsStore.get(key);
        return val ? { value: val } : null;
      });
      (prisma.setting as any).upsert = vi.fn(async ({ where, create, update }: any) => {
        const key = `${where.companyId_group_key.companyId}::${where.companyId_group_key.group}::${where.companyId_group_key.key}`;
        settingsStore.set(key, settingsStore.has(key) ? update.value : create.value);
        return { value: settingsStore.get(key) };
      });
      (prisma.auditLog as any).create = vi.fn(async ({ data }: any) => {
        auditLogs.push(data);
        return data;
      });

      const svc = new SettingsService();

      // Non-Super Admin (even ADMIN) is blocked
      await expect(
        svc.updateSettings(
          "comp-1",
          { stockTransferPricing: { enabled: true, defaultPricingCategory: "WHOLESALE" } },
          { id: "u-admin", role: UserRole.ADMIN }
        )
      ).rejects.toThrow(/Only Super Admin/i);

      // Super Admin activates Super Wholesale Price
      const enabledSettings = await svc.updateSettings(
        "comp-1",
        { stockTransferPricing: { enabled: true, defaultPricingCategory: "SUPER_WHOLESALE" } },
        { id: "u-sa", role: UserRole.SUPER_ADMIN }
      );
      expect(enabledSettings.stockTransferPricing).toEqual({
        enabled: true,
        defaultPricingCategory: "SUPER_WHOLESALE",
      });
      expect(auditLogs.length).toBe(1);
      expect(auditLogs[0].action).toBe("STOCK_TRANSFER_PRICING_UPDATED");

      // Company isolation: comp-2 still has default OFF / WHOLESALE
      const comp2Cfg = await svc.getStockTransferPricingConfig("comp-2");
      expect(comp2Cfg).toEqual({ enabled: false, defaultPricingCategory: "WHOLESALE" });

      // Super Admin disables feature -> preserves SUPER_WHOLESALE for future activation
      const disabledSettings = await svc.updateSettings(
        "comp-1",
        { stockTransferPricing: { enabled: false, defaultPricingCategory: "SUPER_WHOLESALE" } },
        { id: "u-sa", role: UserRole.SUPER_ADMIN }
      );
      expect(disabledSettings.stockTransferPricing).toEqual({
        enabled: false,
        defaultPricingCategory: "SUPER_WHOLESALE",
      });
      expect(getStockTransferPricingLabel("WHOLESALE")).toBe("Wholesale Price");
      expect(getStockTransferPricingLabel(null)).toBeNull();
    } finally {
      (prisma.setting as any).findMany = origFindMany;
      (prisma.setting as any).findUnique = origFindUnique;
      (prisma.setting as any).upsert = origUpsert;
      (prisma.auditLog as any).create = origAuditCreate;
    }
  });

  it("7. Draft dispatch detects product price change before confirmation (409 DRAFT_PRICES_CHANGED) and allows confirmed reprice", async () => {
    const lifecycle = new StockLifecycleService();
    let currentWholesalePrice = 4500;
    const transferRecord: any = {
      id: "trf-draft-1",
      companyId: "comp-1",
      transferNumber: "ST-20261228-1001",
      fromWarehouseId: "wh-1",
      toWarehouseId: "wh-2",
      status: "DRAFT",
      shippingCharge: 0,
      pricingBasis: "WHOLESALE",
      fromWarehouse: { id: "wh-1", name: "Factory Warehouse", isActive: true, storeId: null },
      toWarehouse: { id: "wh-2", name: "Canal Point Store Inventory", isActive: true, storeId: "st-1" },
      items: [
        {
          id: "item-1",
          productId: "prod-ad3078",
          quantity: 10,
          unitCost: 4000,
          unitPrice: 4500,
          appliedPricingCategory: "WHOLESALE",
          subtotal: 45000,
          product: {
            id: "prod-ad3078",
            name: "Embroidered Suit",
            sku: "SKU-AD3078",
            articleCode: "AD3078",
            costPrice: 4000,
            wholesalePrice: 4800, // Changed after draft was saved!
            sellingPrice: 8300,
            unit: { shortName: "Pcs", allowDecimal: false },
          },
        },
      ],
    };

    const origFindUniqueSetting = prisma.setting.findUnique;
    const origTransaction = prisma.$transaction;

    try {
      (prisma.setting as any).findUnique = vi.fn(async () => ({
        value: JSON.stringify({ enabled: true, defaultPricingCategory: "WHOLESALE" }),
      }));

      let updatedItemData: any = null;
      let updatedTransferData: any = null;

      (prisma as any).$transaction = vi.fn(async (cb: any) => {
        const tx = {
          stockTransfer: {
            findFirst: vi.fn(async () => transferRecord),
            update: vi.fn(async ({ data }: any) => {
              updatedTransferData = data;
              return { ...transferRecord, ...data, receipts: [] };
            }),
          },
          stockBalance: {
            findUnique: vi.fn(async () => ({ quantity: 100, reservedQuantity: 0 })),
            updateMany: vi.fn(async () => ({ count: 1 })),
          },
          stockTransferItem: {
            update: vi.fn(async ({ data }: any) => {
              updatedItemData = data;
              return { ...transferRecord.items[0], ...data };
            }),
          },
          stockMovement: {
            create: vi.fn(async ({ data }: any) => data),
          },
        };
        return cb(tx);
      });

      // Without confirmUpdatedPrices -> 409 DRAFT_PRICES_CHANGED
      try {
        await lifecycle.dispatchTransfer("comp-1", "trf-draft-1", "u-sa", {
          id: "u-sa",
          role: UserRole.SUPER_ADMIN,
        });
        expect.fail("Should have thrown 409 DRAFT_PRICES_CHANGED");
      } catch (err: any) {
        expect(err.statusCode).toBe(409);
        expect(err.code).toBe("DRAFT_PRICES_CHANGED");
        expect(err.changes).toHaveLength(1);
        expect(err.changes[0].previousPrice).toBe(4500);
        expect(err.changes[0].updatedPrice).toBe(4800);
      }

      // With confirmUpdatedPrices: true -> dispatches and permanently snapshots 4800
      const dispatched = await lifecycle.dispatchTransfer(
        "comp-1",
        "trf-draft-1",
        "u-sa",
        { id: "u-sa", role: UserRole.SUPER_ADMIN },
        { confirmUpdatedPrices: true }
      );
      expect(dispatched.status).toBe("IN_TRANSIT");
      expect(updatedItemData.unitPrice).toBe(4800);
      expect(updatedItemData.appliedPricingCategory).toBe("WHOLESALE");
      expect(updatedItemData.subtotal).toBe(48000);
      expect(updatedTransferData.pricingBasis).toBe("WHOLESALE");
      expect(currentWholesalePrice).toBe(4500); // sanity
    } finally {
      (prisma.setting as any).findUnique = origFindUniqueSetting;
      (prisma as any).$transaction = origTransaction;
    }
  });
});
