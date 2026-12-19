import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { EventEmitter } from "events";
import { config } from "../src/config";
import {
  prisma,
  auditArchivedProducts,
  purgeEligibleArchivedProducts,
  parseArchivedCleanupArgs,
  resolveArchivedCleanupDatabaseUrl,
  ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN
} from "@dreamspos/database";
import fs from "fs";
import os from "os";
import path from "path";
import { UserRole } from "@dreamspos/shared";
import { productRouter } from "../src/modules/products/product.routes";
import { errorHandler } from "../src/middleware/errorHandler";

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
        errorHandler(err, req, res, () => {
          resolve({ status: err.statusCode || 500, body: { success: false, message: err.message } });
        });
      } else {
        resolve({ status: 404, body: { message: "Not Found" } });
      }
    });
  });
}

function createZeroDependencyCounts(overrides: Partial<Record<string, number>> = {}) {
  return {
    saleItem: { count: vi.fn().mockResolvedValue(overrides.saleItem ?? 0) },
    salesReturnItem: { count: vi.fn().mockResolvedValue(overrides.salesReturnItem ?? 0) },
    purchaseItem: { count: vi.fn().mockResolvedValue(overrides.purchaseItem ?? 0) },
    purchaseReturnItem: { count: vi.fn().mockResolvedValue(overrides.purchaseReturnItem ?? 0) },
    stockMovement: { count: vi.fn().mockResolvedValue(overrides.stockMovement ?? 0) },
    stockAdjustmentItem: { count: vi.fn().mockResolvedValue(overrides.stockAdjustmentItem ?? 0) },
    stockTransferItem: { count: vi.fn().mockResolvedValue(overrides.stockTransferItem ?? 0) },
    stockTransferReceiptItem: { count: vi.fn().mockResolvedValue(overrides.stockTransferReceiptItem ?? 0) },
    stockCountItem: { count: vi.fn().mockResolvedValue(overrides.stockCountItem ?? 0) },
    damagedStock: { count: vi.fn().mockResolvedValue(overrides.damagedStock ?? 0) },
    missingStockCase: { count: vi.fn().mockResolvedValue(overrides.missingStockCase ?? 0) },
    salesOrderItem: { count: vi.fn().mockResolvedValue(overrides.salesOrderItem ?? 0) },
    quotationItem: { count: vi.fn().mockResolvedValue(overrides.quotationItem ?? 0) },
  };
}

describe("Smart Product Deletion, Duplicate Prevention & Archived Cleanup", () => {
  const companyId = "11111111-1111-4111-8111-111111111111";
  const categoryId = "22222222-2222-4222-8222-222222222222";
  const unitId = "33333333-3333-4333-8333-333333333333";
  const productId = "44444444-4444-4444-8444-444444444444";

  const adminToken = jwt.sign(
    { id: "admin-1", companyId, storeId: "store-1", role: UserRole.ADMIN, email: "admin@pos.local" },
    config.jwt.secret
  );
  const cashierToken = jwt.sign(
    { id: "cashier-1", companyId, storeId: "store-1", role: UserRole.CASHIER, email: "cashier@pos.local" },
    config.jwt.secret
  );
  const inventoryClerkToken = jwt.sign(
    { id: "clerk-1", companyId, storeId: "store-1", role: UserRole.INVENTORY_CLERK, email: "clerk@pos.local" },
    config.jwt.secret
  );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Permanently deletes an unused product (zero stock, zero history), logs audit, and allows recreating identical Name/SKU/ArticleCode/Barcode", async () => {
    const store = new Map<string, any>();
    const auditLogs: any[] = [];

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
            for (const p of store.values()) {
              if (where.id && typeof where.id === "string" && p.id !== where.id) continue;
              if (where.companyId && p.companyId !== where.companyId) continue;
              if (where.sku && p.sku !== where.sku) continue;
              if (where.barcode && p.barcode !== where.barcode) continue;
              return p;
            }
            return null;
          }),
          create: vi.fn().mockImplementation(async ({ data }: any) => {
            const created = { id: `prod-${store.size + 1}`, ...data, isActive: true };
            store.set(created.id, created);
            return created;
          }),
          delete: vi.fn().mockImplementation(async ({ where }: any) => {
            const existing = store.get(where.id);
            store.delete(where.id);
            return existing;
          }),
        },
        warehouse: { findFirst: vi.fn().mockResolvedValue({ id: "wh-1", name: "Main Warehouse" }) },
        stockBalance: {
          findMany: vi.fn().mockResolvedValue([{ warehouseId: "wh-1", quantity: 0, reservedQuantity: 0, warehouse: { name: "Main Warehouse" } }]),
          upsert: vi.fn().mockResolvedValue({}),
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        productVariant: {
          findMany: vi.fn().mockResolvedValue([]),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        auditLog: {
          create: vi.fn().mockImplementation(async ({ data }: any) => {
            auditLogs.push(data);
            return data;
          }),
        },
        ...createZeroDependencyCounts(),
      };
      return await fn(tx);
    });

    const payload = {
      name: "Embroidered Lawn Suit",
      sku: "ELS-001",
      articleCode: "ART-ELS-01",
      barcode: "8901234567890",
      categoryId,
      unitId,
      costPrice: 2500,
      sellingPrice: 3800,
      openingStock: 0,
    };

    const create1 = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: payload,
    });
    expect(create1.status).toBe(201);
    const createdId = create1.body.data.id;

    const delRes = await runRouter(productRouter, "DELETE", `/${createdId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.action).toBe("DELETED");
    expect(delRes.body.message).toContain("permanently deleted");
    expect(auditLogs.some((l) => l.action === "PRODUCT_DELETE" && l.entityId === createdId)).toBe(true);

    // Recreate with exact same Name, SKU, Article Code, and Barcode
    const create2 = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: payload,
    });
    expect(create2.status).toBe(201);
    expect(create2.body.data.sku).toBe(payload.sku);
    expect(create2.body.data.barcode).toBe(payload.barcode);
  });

  it("2. Returns field-specific 409 error for duplicate active SKU and duplicate active Barcode", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
            if (where.sku === "DUP-SKU") return { id: "other-1", name: "Existing", isActive: true };
            if (where.barcode === "999888777") return { id: "other-2", name: "Existing BC", isActive: true };
            return null;
          }),
        },
      };
      return await fn(tx);
    });

    const dupSkuRes = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        name: "Kurta A",
        sku: "DUP-SKU",
        barcode: "111222333",
        categoryId,
        unitId,
        costPrice: 1000,
        sellingPrice: 1500,
      },
    });
    expect(dupSkuRes.status).toBe(409);
    expect(dupSkuRes.body.message).toBe("A product with this SKU already exists.");

    const dupBarcodeRes = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        name: "Kurta B",
        sku: "UNIQUE-SKU",
        barcode: "999888777",
        categoryId,
        unitId,
        costPrice: 1000,
        sellingPrice: 1500,
      },
    });
    expect(dupBarcodeRes.status).toBe(409);
    expect(dupBarcodeRes.body.message).toBe("This barcode is already assigned to another product.");
  });

  it("3. Returns archived-specific 409 message when SKU or Barcode belongs to an archived product", async () => {
    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
            if (where.sku === "ARCH-SKU") return { id: "arch-1", name: "Old Suit", isActive: false };
            if (where.barcode === "555444333") return { id: "arch-2", name: "Old Suit 2", isActive: false };
            return null;
          }),
        },
      };
      return await fn(tx);
    });

    const archSkuRes = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        name: "New Suit",
        sku: "ARCH-SKU",
        categoryId,
        unitId,
        costPrice: 1000,
        sellingPrice: 1500,
      },
    });
    expect(archSkuRes.status).toBe(409);
    expect(archSkuRes.body.message).toBe("This SKU belongs to an archived product.");

    const archBcRes = await runRouter(productRouter, "POST", "/", {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        name: "New Suit 2",
        sku: "FRESH-SKU",
        barcode: "555444333",
        categoryId,
        unitId,
        costPrice: 1000,
        sellingPrice: 1500,
      },
    });
    expect(archBcRes.status).toBe(409);
    expect(archBcRes.body.message).toBe("This barcode belongs to an archived product.");
  });

  it("4. Blocks deletion with 409 when product has available or reserved stock in another branch", async () => {
    const deleteMock = vi.fn();
    const updateMock = vi.fn();

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: productId,
            name: "Kurta Multi-Branch",
            sku: "KMB-1",
            barcode: "12345",
            articleCode: "ART-1",
            isActive: true,
          }),
          delete: deleteMock,
          update: updateMock,
        },
        stockBalance: {
          findMany: vi.fn().mockResolvedValue([
            { warehouseId: "wh-1", quantity: 0, reservedQuantity: 0, warehouse: { name: "Canal Point" } },
            { warehouseId: "wh-2", quantity: 7, reservedQuantity: 2, warehouse: { name: "Azam Market" } },
          ]),
        },
        productVariant: { findMany: vi.fn().mockResolvedValue([]) },
        ...createZeroDependencyCounts(),
      };
      return await fn(tx);
    });

    const res = await runRouter(productRouter, "DELETE", `/${productId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain("Azam Market");
    expect(res.body.message).toContain("7 unit(s) in stock");
    expect(res.body.message).toContain("2 reserved");
    expect(deleteMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("5. Archives product with sales or purchase history (zero stock) and preserves historical records", async () => {
    const updateMock = vi.fn().mockResolvedValue({});
    const deleteMock = vi.fn();
    const auditMock = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: productId,
            name: "Sold Kurta",
            sku: "SK-01",
            barcode: "888777",
            articleCode: "ART-SK",
            isActive: true,
          }),
          update: updateMock,
          delete: deleteMock,
        },
        stockBalance: {
          findMany: vi.fn().mockResolvedValue([
            { warehouseId: "wh-1", quantity: 0, reservedQuantity: 0, warehouse: { name: "Main" } },
          ]),
        },
        productVariant: {
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        auditLog: { create: auditMock },
        ...createZeroDependencyCounts({ saleItem: 3, purchaseItem: 1 }),
      };
      return await fn(tx);
    });

    const res = await runRouter(productRouter, "DELETE", `/${productId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.action).toBe("ARCHIVED");
    expect(res.body.message).toContain("cannot be permanently deleted because it has transaction history");
    expect(updateMock).toHaveBeenCalledWith({ where: { id: productId }, data: { isActive: false } });
    expect(deleteMock).not.toHaveBeenCalled();
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "PRODUCT_ARCHIVE", entityId: productId }),
      })
    );
  });

  it("6. Rejects unauthorized roles (CASHIER, INVENTORY_CLERK) from delete-preview and permanent delete (403)", async () => {
    const cashierPreview = await runRouter(productRouter, "GET", `/${productId}/delete-preview`, {
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(cashierPreview.status).toBe(403);

    const clerkDelete = await runRouter(productRouter, "DELETE", `/${productId}`, {
      headers: { authorization: `Bearer ${inventoryClerkToken}` },
    });
    expect(clerkDelete.status).toBe(403);
  });

  it("7. Archived product cleanup utility dry-run classifies properly and execute mode deletes ONLY eligible archived products", async () => {
    const deletedIds: string[] = [];
    const mockDb = {
      product: {
        findMany: vi.fn().mockResolvedValue([
          { id: "arch-clean", companyId, name: "Clean Archived", sku: "AC-1", barcode: "BC-1", articleCode: null },
          { id: "arch-hist", companyId, name: "History Archived", sku: "AH-1", barcode: "BC-2", articleCode: null },
          { id: "arch-stock", companyId, name: "Stock Archived", sku: "AS-1", barcode: "BC-3", articleCode: null },
        ]),
        delete: vi.fn().mockImplementation(async ({ where }: any) => {
          deletedIds.push(where.id);
          return {};
        }),
      },
      stockBalance: {
        findMany: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where.productId === "arch-stock") return [{ quantity: 4, reservedQuantity: 0 }];
          return [{ quantity: 0, reservedQuantity: 0 }];
        }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      productVariant: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      saleItem: {
        count: vi.fn().mockImplementation(async ({ where }: any) => (where.productId === "arch-hist" ? 2 : 0)),
      },
      salesReturnItem: { count: vi.fn().mockResolvedValue(0) },
      purchaseItem: { count: vi.fn().mockResolvedValue(0) },
      purchaseReturnItem: { count: vi.fn().mockResolvedValue(0) },
      stockMovement: { count: vi.fn().mockResolvedValue(0) },
      stockAdjustmentItem: { count: vi.fn().mockResolvedValue(0) },
      stockTransferItem: { count: vi.fn().mockResolvedValue(0) },
      stockTransferReceiptItem: { count: vi.fn().mockResolvedValue(0) },
      stockCountItem: { count: vi.fn().mockResolvedValue(0) },
      damagedStock: { count: vi.fn().mockResolvedValue(0) },
      missingStockCase: { count: vi.fn().mockResolvedValue(0) },
      salesOrderItem: { count: vi.fn().mockResolvedValue(0) },
      quotationItem: { count: vi.fn().mockResolvedValue(0) },
      $transaction: vi.fn().mockImplementation(async (fn: any) => await fn(mockDb)),
    };

    // Dry-run does not delete anything
    const dryReport = await auditArchivedProducts(mockDb, { companyId });
    expect(dryReport.mode).toBe("DRY_RUN");
    expect(dryReport.eligibleCount).toBe(1);
    expect(dryReport.protectedCount).toBe(1);
    expect(dryReport.blockedByStockCount).toBe(1);
    expect(dryReport.deletedCount).toBe(0);
    expect(deletedIds).toEqual([]);

    // Execute without confirm token is blocked
    await expect(
      purgeEligibleArchivedProducts(mockDb, { companyId, execute: true, confirmToken: "WRONG" })
    ).rejects.toThrow("Execution blocked");

    // Execute with valid confirm token deletes ONLY arch-clean
    const execReport = await purgeEligibleArchivedProducts(mockDb, {
      companyId,
      execute: true,
      confirmToken: ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN,
    });
    expect(execReport.mode).toBe("EXECUTE");
    expect(execReport.deletedCount).toBe(1);
    expect(execReport.deletedProductIds).toEqual(["arch-clean"]);
    expect(deletedIds).toEqual(["arch-clean"]);
  });

  it("8. Acquires InnoDB row-level FOR UPDATE locks before evaluating product deletion to prevent concurrent stock/sale races", async () => {
    const rawQueries: string[] = [];
    const deleteMock = vi.fn().mockResolvedValue({});

    vi.spyOn(prisma, "$transaction").mockImplementation(async (fn: any) => {
      const tx = {
        $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray) => {
          rawQueries.push(strings.join("?"));
          return [];
        }),
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: productId,
            name: "Locked Product",
            sku: "LP-1",
            barcode: null,
            articleCode: null,
            isActive: true,
          }),
          delete: deleteMock,
        },
        stockBalance: {
          findMany: vi.fn().mockResolvedValue([]),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        productVariant: {
          findMany: vi.fn().mockResolvedValue([]),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        ...createZeroDependencyCounts(),
      };
      return await fn(tx);
    });

    const res = await runRouter(productRouter, "DELETE", `/${productId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.action).toBe("DELETED");
    expect(rawQueries.length).toBe(3);
    expect(rawQueries[0]).toContain("FROM products");
    expect(rawQueries[0]).toContain("FOR UPDATE");
    expect(rawQueries[1]).toContain("FROM stock_balances");
    expect(rawQueries[1]).toContain("FOR UPDATE");
    expect(rawQueries[2]).toContain("FROM product_variants");
    expect(rawQueries[2]).toContain("FOR UPDATE");
  });

  it("9. Cleanup CLI validates --env-file, --target-db, --execute guardrails, and --product-id scope", async () => {
    const parsed = parseArchivedCleanupArgs([
      "--env-file",
      "/home/ubuntu/mrbilal-pos/database/.env",
      "--target-db",
      "mrbilal_pos",
      "--product-id=prod-123",
      "--execute",
      `--confirm=${ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN}`,
    ]);
    expect(parsed).toEqual({
      execute: true,
      envFilePath: "/home/ubuntu/mrbilal-pos/database/.env",
      targetDb: "mrbilal_pos",
      productId: "prod-123",
      confirmToken: ARCHIVED_PRODUCT_CLEANUP_CONFIRM_TOKEN,
    });

    const tmpEnvPath = path.join(os.tmpdir(), `pos-cleanup-test-${Date.now()}.env`);
    const prevDbUrl = process.env.DATABASE_URL;
    fs.writeFileSync(
      tmpEnvPath,
      'DATABASE_URL="mysql://test_user:secret@127.0.0.1:3306/mrbilal_pos"\n',
      "utf8"
    );

    try {
      // Mismatched --target-db must abort immediately
      expect(() =>
        resolveArchivedCleanupDatabaseUrl({
          envFilePath: tmpEnvPath,
          targetDb: "wrong_db",
          execute: false,
        })
      ).toThrow(/Target database mismatch/);

      // --execute without --target-db must abort immediately
      expect(() =>
        resolveArchivedCleanupDatabaseUrl({
          envFilePath: tmpEnvPath,
          execute: true,
        })
      ).toThrow(/--target-db=mrbilal_pos is required/);

      // Matching --target-db succeeds and reports host & database safely
      const ok = resolveArchivedCleanupDatabaseUrl({
        envFilePath: tmpEnvPath,
        targetDb: "mrbilal_pos",
        execute: true,
      });
      expect(ok.host).toBe("127.0.0.1");
      expect(ok.database).toBe("mrbilal_pos");
    } finally {
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (fs.existsSync(tmpEnvPath)) fs.unlinkSync(tmpEnvPath);
    }

    // Verify --product-id scope never touches active products or other archived products
    const scopedDb = {
      product: {
        findFirst: vi.fn().mockResolvedValue({ id: "active-prod", isActive: true }),
        findMany: vi.fn().mockImplementation(async ({ where }: any) => {
          expect(where).toEqual({ isActive: false, id: "active-prod" });
          return [];
        }),
      },
    };
    const scopedReport = await auditArchivedProducts(scopedDb, { productId: "active-prod" });
    expect(scopedReport.scopedProductId).toBe("active-prod");
    expect(scopedReport.scopedProductStatus).toBe("ACTIVE_SKIPPED");
    expect(scopedReport.totalInactiveProducts).toBe(0);
    expect(scopedReport.deletedCount).toBe(0);
  });
});
